import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Hono } from "hono";
import type { ApiTokenInfo } from "../shared/types.ts";
import { agentApi, type AgentEnv } from "../worker/agent.ts";
import { Store, type Sql } from "../worker/store.ts";

function makeStore(): Store {
  const db = new DatabaseSync(":memory:");
  const sql: Sql = {
    all: <T>(query: string, ...params: unknown[]) => db.prepare(query).all(...(params as never[])) as T[],
    run: (query, ...params) => {
      db.prepare(query).run(...(params as never[]));
    },
    tx: (fn) => {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return new Store(sql);
}

function makeHarness(tokens: Map<string, ApiTokenInfo>) {
  const store = makeStore();
  let broadcasts = 0;
  const previewFileId = "eeeeeeee-5555-4555-8555-555555555555";
  const app = new Hono<AgentEnv>();
  app.use("/api/v1/*", async (c, next) => {
    const header = c.req.header("Authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const token = match ? tokens.get(match[1]) : undefined;
    if (!token) return c.json({ error: "invalid_token" }, 401);
    if (c.req.method !== "GET" && token.scope !== "read_write") return c.json({ error: "read_only_token" }, 403);
    c.set("token", token);
    await next();
  });
  app.route(
    "/api/v1",
    agentApi({
      store: () => store,
      broadcast: () => {
        broadcasts++;
      },
      serveFile: async (c) => c.body("file-ok", 200),
      storeUpload: async (c, id) => {
        store.addFile({ id, name: c.req.header("X-File-Name") ?? "img.jpg", mime: "image/jpeg", size: 42, createdAt: Date.now() });
        return c.json({ file: { id, url: `/api/files/${id}` }, markdown: `![img](/api/files/${id})` }, 201);
      },
      preview: async () => null,
      previewForUrl: async (rawUrl) => {
        store.addFile({ id: previewFileId, name: "preview.jpg", mime: "image/jpeg", size: 120, createdAt: Date.now() });
        return {
          url: String(rawUrl),
          title: "Preview Title",
          description: "Opis strony z podglądu",
          image: `![preview.jpg](/api/files/${previewFileId})`,
        };
      },
    }),
  );
  const req = (path: string, token: string, init?: RequestInit) =>
    app.request(`http://localhost/api/v1${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  return { store, req, broadcasts: () => broadcasts, previewFileId };
}

test("POST /ideas bypasses proposal approval, keeps existing /notes compatible, and reads owner ratings", async () => {
  const t0 = 1_700_000_000_000;
  const fullToken: ApiTokenInfo = {
    id: "tok-assistant",
    name: "assistant",
    scope: "read_write",
    folders: null,
    board: true,
    ideas: true,
    approval: "all",
    createdAt: t0,
    lastUsedAt: null,
  };
  const readOnlyToken: ApiTokenInfo = { ...fullToken, id: "tok-ro", name: "reader", scope: "read" };
  const noIdeasToken: ApiTokenInfo = { ...fullToken, id: "tok-noideas", name: "notes-only", ideas: false };

  const { store, req, broadcasts, previewFileId } = makeHarness(
    new Map([
      ["full", fullToken],
      ["ro", readOnlyToken],
      ["noideas", noIdeasToken],
    ]),
  );

  const noteRes = await req("/notes", "full", { method: "POST", body: JSON.stringify({ body: "Propozycja do notatek" }) });
  assert.equal(noteRes.status, 202);
  assert.equal(store.pendingProposalCount(), 1);

  const imgId = "11112222-3333-4444-8555-666677778888";
  store.addFile({ id: imgId, name: "spodnie.jpg", mime: "image/jpeg", size: 123, createdAt: t0 });

  const ideaRes = await req("/ideas", "full", {
    method: "POST",
    body: JSON.stringify({
      category: "styl",
      title: "Szerokie spodnie wełniane",
      url: "https://example.com/pants",
      images: [`![spodnie.jpg](/api/files/${imgId})`],
      body: "Pasują do płaszcza",
    }),
  });
  assert.equal(ideaRes.status, 201);
  const created = (await ideaRes.json()) as { idea: { id: string; category: string; title: string } };
  assert.equal(created.idea.category, "styl");
  assert.equal(store.pendingProposalCount(), 1);
  assert.equal(store.listNotes({ kind: "inspiration" }).length, 0);

  const previewIdeaRes = await req("/ideas?full=1", "full", {
    method: "POST",
    body: JSON.stringify({
      category: "pokoj",
      title: "Biurko dębowe",
      url: "https://example.com/desk",
      preview: true,
    }),
  });
  assert.equal(previewIdeaRes.status, 201);
  const previewCreated = (await previewIdeaRes.json()) as { idea: { id: string; images: string[]; body: string } };
  assert.deepEqual(previewCreated.idea.images, [`/api/files/${previewFileId}`]);
  assert.equal(previewCreated.idea.body, "Opis strony z podglądu");

  const fullId = store.resolveIdeaId(created.idea.id);
  assert.notEqual(fullId, "not_found");
  store.rateIdea(fullId, "like", "Dobry krój", t0 + 5_000);

  const ratedLines = await req(`/ideas?rating=rated&since=${t0 + 4_000}&format=lines`, "ro");
  assert.equal(ratedLines.status, 200);
  const text = await ratedLines.text();
  assert.match(text, /\| styl \| like \| Szerokie spodnie wełniane \| Dobry krój/);

  const patchRes = await req(`/ideas/${created.idea.id}?full=1`, "full", {
    method: "PATCH",
    body: JSON.stringify({ title: "Spodnie z wełny" }),
  });
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()) as { idea: { title: string; rating: string; reason: string } };
  assert.equal(patched.idea.title, "Spodnie z wełny");
  assert.equal(patched.idea.rating, "like");
  assert.equal(patched.idea.reason, "Dobry krój");

  assert.equal((await req("/ideas", "noideas")).status, 403);
  assert.equal((await req(`/files/${imgId}`, "noideas")).status, 404);
  assert.equal((await req(`/files/${imgId}`, "full")).status, 200);
  assert.equal((await req("/ideas", "ro", { method: "POST", body: JSON.stringify({ title: "X" }) })).status, 403);

  assert.equal((await req("/ideas", "full", { method: "POST", body: JSON.stringify({ title: "X", category: "bad" }) })).status, 400);
  assert.equal(
    (await req("/ideas", "full", { method: "POST", body: JSON.stringify({ title: "X", images: ["/api/files/99999999-9999-4999-8999-999999999999"] }) })).status,
    400,
  );

  const delRes = await req(`/ideas/${previewCreated.idea.id}`, "full", { method: "DELETE" });
  assert.equal(delRes.status, 200);
  assert.equal((await req(`/ideas/${previewCreated.idea.id}`, "full")).status, 404);
  assert.ok(broadcasts() >= 4);
});
