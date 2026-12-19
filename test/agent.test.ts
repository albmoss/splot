import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Hono } from "hono";
import { createEmptyFeedBody, createEmptyGalleryBody, createStarterPanelsBody, parseFeedPage, parsePanelsPage } from "../shared/pages.ts";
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
    if (c.req.method !== "GET" && token.scope !== "read_write" && token.scope !== "full") {
      return c.json({ error: "read_only_token" }, 403);
    }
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

test("note approval covers metadata changes and direct tokens still write immediately", async () => {
  const token: ApiTokenInfo = {
    id: "agent", name: "editor", scope: "read_write", folders: null, board: true,
    ideas: false, feed: true, panels: true, approval: "edits", createdAt: 1, lastUsedAt: null,
  };
  const { store, req } = makeHarness(new Map([
    ["review", token], ["direct", { ...token, id: "direct", approval: "none" as const }],
  ]));
  const id = "11111111-1111-4111-8111-111111111111";
  store.createNote("Zakupy", false, null, "note", "user", 1, id);
  const patch = (key: string, body: object) => req(`/notes/${id}`, key, { method: "PATCH", body: JSON.stringify(body) });
  assert.equal((await patch("review", { pinned: true })).status, 202);
  const [proposal] = store.pendingProposals();
  assert.equal(proposal.changes?.pinned, true);
  assert.equal(store.getNote(id)?.pinned, false);
  store.decideProposal(proposal.id, true, Date.now());
  assert.equal(store.getNote(id)?.pinned, true);
  assert.equal((await patch("review", { kind: "list" })).status, 202);
  const [conversion] = store.pendingProposals();
  assert.equal(conversion.changes?.kind, "list");
  store.decideProposal(conversion.id, false, Date.now());
  assert.equal(store.getNote(id)?.kind, "note");
  const folder = store.createFolder("Dom", Date.now(), "22222222-2222-4222-8222-222222222222");
  assert.equal((await patch("review", { folder: folder.id })).status, 202);
  const [move] = store.pendingProposals();
  assert.equal(move.changes?.moved, true);
  assert.equal(move.folderName, "Dom");
  assert.equal(store.getNote(id)?.folderId, null);
  store.decideProposal(move.id, true, Date.now());
  assert.equal(store.getNote(id)?.folderId, folder.id);
  assert.equal((await req("/notes", "review", { method: "POST", body: JSON.stringify({ body: "Nowa" }) })).status, 201);
  assert.equal((await patch("direct", { pinned: false })).status, 200);
  assert.equal(store.getNote(id)?.pinned, false);
  assert.equal(store.pendingProposalCount(), 0);
});

test("POST /ideas bypasses proposal approval, keeps existing /notes compatible, and reads owner ratings", async () => {
  const t0 = 1_700_000_000_000;
  const fullToken: ApiTokenInfo = {
    id: "tok-assistant",
    name: "assistant",
    scope: "read_write",
    folders: null,
    board: true,
    ideas: true,
    feed: true,
    panels: true,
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

test("full scope token bypasses approval and restrictions, manages folders, and still hides #prywatne", async () => {
  const t0 = 1_710_000_000_000;
  const superToken: ApiTokenInfo = {
    id: "tok-full",
    name: "root-agent",
    scope: "full",
    folders: [],
    board: false,
    ideas: false,
    feed: false,
    panels: false,
    approval: "all",
    createdAt: t0,
    lastUsedAt: null,
  };
  const folderLimitedToken: ApiTokenInfo = {
    id: "tok-lim",
    name: "limited",
    scope: "read_write",
    folders: [null],
    board: false,
    ideas: true,
    feed: false,
    panels: false,
    approval: "none",
    createdAt: t0,
    lastUsedAt: null,
  };
  const readOnlyToken: ApiTokenInfo = {
    ...folderLimitedToken,
    id: "tok-ro",
    name: "ro",
    scope: "read",
    folders: null,
    feed: true,
    panels: true,
  };

  const { store, req } = makeHarness(
    new Map([
      ["super", superToken],
      ["limited", folderLimitedToken],
      ["ro", readOnlyToken],
    ]),
  );

  store.createNote("Sekret #prywatne", false, null, "note", "user", t0, "11111111-1111-4111-8111-111111111111");

  const createFolderRes = await req("/folders", "super", { method: "POST", body: JSON.stringify({ name: "Projekty" }) });
  assert.equal(createFolderRes.status, 201);
  const createdFolder = (await createFolderRes.json()) as { folder: { id: string; name: string } };
  assert.equal(createdFolder.folder.name, "Projekty");

  assert.equal((await req("/folders", "limited", { method: "POST", body: JSON.stringify({ name: "X" }) })).status, 403);
  assert.equal((await req(`/folders/${createdFolder.folder.id}`, "limited", { method: "PATCH", body: JSON.stringify({ name: "Y" }) })).status, 403);
  assert.equal((await req(`/folders/${createdFolder.folder.id}`, "limited", { method: "DELETE" })).status, 403);
  assert.equal((await req(`/folders/${createdFolder.folder.id}`, "ro", { method: "DELETE" })).status, 403);

  const noteRes = await req("/notes", "super", {
    method: "POST",
    body: JSON.stringify({ body: "Plan Q1\n\nzadania", folder: "Projekty" }),
  });
  assert.equal(noteRes.status, 201);
  assert.equal(store.pendingProposalCount(), 0);
  const createdNote = (await noteRes.json()) as { note: { id: string; rev: number } };

  const patchNoteRes = await req(`/notes/${createdNote.note.id}`, "super", {
    method: "PATCH",
    body: JSON.stringify({ append: "więcej" }),
  });
  assert.equal(patchNoteRes.status, 200);
  assert.equal(store.pendingProposalCount(), 0);

  const listNotesRes = await req("/notes", "super");
  assert.equal(listNotesRes.status, 200);
  const listed = (await listNotesRes.json()) as { notes: { id: string; title: string }[] };
  assert.equal(listed.notes.length, 1);
  assert.equal(listed.notes[0].title, "Plan Q1");
  assert.equal((await req("/notes/11111111", "super")).status, 404);

  const renameRes = await req(`/folders/${createdFolder.folder.id}`, "super", {
    method: "PATCH",
    body: JSON.stringify({ name: "Praca" }),
  });
  assert.equal(renameRes.status, 200);
  assert.equal(((await renameRes.json()) as { folder: { name: string } }).folder.name, "Praca");

  const delFolderRes = await req("/folders/Praca", "super", { method: "DELETE" });
  assert.equal(delFolderRes.status, 200);
  const trashedList = (await (await req("/notes?trash=1", "super")).json()) as { notes: { id: string }[] };
  assert.equal(trashedList.notes.length, 1);
  assert.equal(trashedList.notes[0].id, createdNote.note.id);

  assert.equal((await req("/feed", "limited")).status, 403);
  assert.equal((await req("/feed", "limited", { method: "POST", body: JSON.stringify({ title: "A" }) })).status, 403);
  assert.equal((await req("/panels", "limited")).status, 403);
  assert.equal((await req("/panels", "limited", { method: "POST", body: JSON.stringify({ name: "P" }) })).status, 403);

  assert.equal((await req("/feed", "super")).status, 200);
  assert.equal((await req("/panels", "super")).status, 200);
});

test("agent /feed and /panels full lifecycle with promotion, filtering, and column resolution", async () => {
  const t0 = 1_720_000_000_000;
  const rwToken: ApiTokenInfo = {
    id: "tok-rw",
    name: "agent-rw",
    scope: "read_write",
    folders: null,
    board: true,
    ideas: true,
    feed: true,
    panels: true,
    approval: "all",
    createdAt: t0,
    lastUsedAt: null,
  };
  const roToken: ApiTokenInfo = { ...rwToken, id: "tok-ro", name: "reader", scope: "read" };

  const { store, req, broadcasts } = makeHarness(
    new Map([
      ["rw", rwToken],
      ["ro", roToken],
    ]),
  );

  const f1Res = await req("/feed?full=1", "rw", {
    method: "POST",
    body: JSON.stringify({
      title: "Agentic Coding Guide",
      url: "https://example.com/guide",
      summary: "## Summary\n\nPractical **patterns** for coding agents.",
      tags: ["AI", "workflow"],
    }),
  });
  assert.equal(f1Res.status, 201);
  const f1 = ((await f1Res.json()) as { item: { id: string; tags: string[]; source: string } }).item;
  assert.deepEqual(f1.tags, ["ai", "workflow"]);
  assert.equal(f1.source, "agent-rw");
  assert.equal(store.pendingProposalCount(), 0);

  const f2Res = await req("/feed", "rw", {
    method: "POST",
    body: JSON.stringify({
      title: "CSS Grid Tricks",
      url: "https://example.com/css",
      summary: "Subgrid examples",
      tags: "design, css",
      read: true,
      author: "rss",
    }),
  });
  assert.equal(f2Res.status, 201);
  const f2 = ((await f2Res.json()) as { item: { id: string } }).item;

  assert.equal((await req("/feed", "ro", { method: "POST", body: JSON.stringify({ title: "Nope" }) })).status, 403);

  const unreadLines = await (await req("/feed?status=unread&format=lines", "ro")).text();
  assert.match(unreadLines, /unread \| Agentic Coding Guide \| #ai #workflow/);
  assert.doesNotMatch(unreadLines, /CSS Grid Tricks/);

  const tagJson = (await (await req("/feed?tag=design&full=1", "ro")).json()) as { items: { id: string; source: string; read: boolean }[] };
  assert.equal(tagJson.items.length, 1);
  assert.equal(tagJson.items[0].id, f2.id);
  assert.equal(tagJson.items[0].source, "rss");
  assert.equal(tagJson.items[0].read, true);

  const readPatch = await req(`/feed/${f1.id}?full=1`, "rw", { method: "PATCH", body: JSON.stringify({ read: true }) });
  assert.equal(readPatch.status, 200);
  const readPatched = ((await readPatch.json()) as { item: { read: boolean; readAt: string } }).item;
  assert.equal(readPatched.read, true);
  assert.ok(readPatched.readAt);

  const promoteRes = await req(`/feed/${f1.id}/promote?full=1`, "rw", { method: "POST", body: JSON.stringify({}) });
  assert.equal(promoteRes.status, 200);
  const promoted = (await promoteRes.json()) as {
    item: { promotedCard: string; promotedPanel: string };
    card: { id: string; column: string; subcategory: string; sourceFeed: string };
    panel: { id: string; name: string };
    column: { id: string; name: string; color: string };
  };
  assert.equal(promoted.panel.name, "Linki");
  assert.equal(promoted.column.name, "ai");
  assert.equal(promoted.card.subcategory, "workflow");
  assert.equal(promoted.card.sourceFeed, f1.id);
  assert.equal(promoted.item.promotedCard, promoted.card.id);
  assert.equal(promoted.item.promotedPanel, promoted.panel.id);

  const delFeedRes = await req(`/feed/${f2.id}`, "rw", { method: "DELETE" });
  assert.equal(delFeedRes.status, 200);
  assert.equal((await req(`/feed/${f2.id}`, "ro")).status, 404);

  const createPanelRes = await req("/panels", "rw", {
    method: "POST",
    body: JSON.stringify({
      name: "Nauka",
      layout: "grid",
      cardStyle: "square",
      columns: [{ name: "Kursy", color: "teal" }, "Książki"],
    }),
  });
  assert.equal(createPanelRes.status, 201);
  const panel = ((await createPanelRes.json()) as { panel: { id: string; name: string; columns: { id: string; name: string }[] } }).panel;
  assert.equal(panel.columns.length, 2);

  const panelsLines = await (await req("/panels?format=lines", "ro")).text();
  assert.match(panelsLines, /Linki \| 6 cols \| 1 cards/);
  assert.match(panelsLines, /Nauka \| 2 cols \| 0 cards/);

  const addColRes = await req(`/panels/${panel.name}/columns`, "rw", {
    method: "POST",
    body: JSON.stringify({ name: "Wideo", color: "coral" }),
  });
  assert.equal(addColRes.status, 201);
  const wideoCol = ((await addColRes.json()) as { column: { id: string; name: string } }).column;

  const patchColRes = await req(`/panels/Nauka/columns/${wideoCol.id}`, "rw", {
    method: "PATCH",
    body: JSON.stringify({ name: "Filmy", color: "indigo" }),
  });
  assert.equal(patchColRes.status, 200);

  const addCardRes = await req("/panels/Nauka/cards?full=1", "rw", {
    method: "POST",
    body: JSON.stringify({
      column: "Kursy",
      title: "MIT 6.824",
      url: "https://pdos.csail.mit.edu/6.824/",
      subcategory: "distributed",
      description: "Distributed Systems",
      tags: ["systems", "go"],
    }),
  });
  assert.equal(addCardRes.status, 201);
  const card = ((await addCardRes.json()) as { card: { id: string; column: string; subcategory: string } }).card;
  assert.equal(card.column, "Kursy");
  assert.equal(card.subcategory, "distributed");

  const filteredPanel = (await (await req("/panels/Nauka?column=Kursy&subcategory=distributed&q=systems", "ro")).json()) as {
    panel: { cards: { id: string }[] };
  };
  assert.deepEqual(filteredPanel.panel.cards.map((c) => c.id), [card.id]);

  const moveCardRes = await req(`/panels/Nauka/cards/${card.id}?full=1`, "rw", {
    method: "PATCH",
    body: JSON.stringify({ column: "Filmy", title: "MIT 6.824 Lectures" }),
  });
  assert.equal(moveCardRes.status, 200);
  const movedCard = ((await moveCardRes.json()) as { card: { column: string; title: string } }).card;
  assert.equal(movedCard.column, "Filmy");
  assert.equal(movedCard.title, "MIT 6.824 Lectures");

  const patchPanelRes = await req(`/panels/${panel.id}`, "rw", {
    method: "PATCH",
    body: JSON.stringify({ name: "Edukacja", layout: "board" }),
  });
  assert.equal(patchPanelRes.status, 200);

  assert.equal((await req(`/panels/Edukacja/cards/${card.id}`, "rw", { method: "DELETE" })).status, 200);
  assert.equal((await req(`/panels/Edukacja/columns/${wideoCol.id}`, "rw", { method: "DELETE" })).status, 200);
  assert.equal((await req(`/panels/${panel.id}`, "rw", { method: "DELETE" })).status, 200);
  assert.equal((await req(`/panels/${panel.id}`, "ro")).status, 404);
  assert.ok(broadcasts() >= 10);
});

test("POST /notes supports feed, panels, and gallery in folders and /feed + /panels mirror into notes", async () => {
  const t0 = 1_730_000_000_000;
  const fullToken: ApiTokenInfo = {
    id: "tok-full-pages",
    name: "agent-pages",
    scope: "full",
    folders: null,
    board: true,
    ideas: true,
    feed: true,
    panels: true,
    approval: "none",
    createdAt: t0,
    lastUsedAt: null,
  };
  const workFolderId = "11111111-2222-4333-8444-555555555555";
  const limitedToken: ApiTokenInfo = {
    id: "tok-lim-pages",
    name: "limited-pages",
    scope: "read_write",
    folders: [workFolderId],
    board: false,
    ideas: false,
    feed: false,
    panels: false,
    approval: "none",
    createdAt: t0,
    lastUsedAt: null,
  };

  const { store, req } = makeHarness(
    new Map([
      ["full", fullToken],
      ["limited", limitedToken],
    ]),
  );

  store.createFolder("Praca", t0, workFolderId);

  const feedPageRes = await req("/notes?full=1", "limited", {
    method: "POST",
    body: JSON.stringify({ body: createEmptyFeedBody("News"), kind: "feed", folder: "Praca" }),
  });
  assert.equal(feedPageRes.status, 201);
  const feedPage = ((await feedPageRes.json()) as { note: { id: string; kind: string; folder: string } }).note;
  assert.equal(feedPage.kind, "feed");
  assert.equal(feedPage.folder, "Praca");

  const panelsPageRes = await req("/notes?full=1", "limited", {
    method: "POST",
    body: JSON.stringify({ body: createStarterPanelsBody("Bookmarks"), kind: "panels", folder: "Praca" }),
  });
  assert.equal(panelsPageRes.status, 201);
  const panelsPage = ((await panelsPageRes.json()) as { note: { id: string; kind: string; folder: string } }).note;
  assert.equal(panelsPage.kind, "panels");
  assert.equal(panelsPage.folder, "Praca");

  const galleryPageRes = await req("/notes?full=1", "limited", {
    method: "POST",
    body: JSON.stringify({ body: createEmptyGalleryBody("Inspo"), kind: "gallery", folder: "Praca" }),
  });
  assert.equal(galleryPageRes.status, 201);
  const galleryPage = ((await galleryPageRes.json()) as { note: { id: string; kind: string; folder: string } }).note;
  assert.equal(galleryPage.kind, "gallery");
  assert.equal(galleryPage.folder, "Praca");

  const outOfScopeGallery = await req("/notes", "limited", {
    method: "POST",
    body: JSON.stringify({ body: createEmptyGalleryBody("Default"), kind: "gallery", folder: null }),
  });
  assert.equal(outOfScopeGallery.status, 403);

  const galleryList = (await (await req("/notes?kind=gallery", "limited")).json()) as {
    notes: { id: string; kind: string; folder: string; snippet?: string }[];
  };
  assert.equal(galleryList.notes.length, 1);
  assert.equal(galleryList.notes[0].id, galleryPage.id);
  assert.equal(galleryList.notes[0].snippet, "Pusta galeria");

  const revBeforeFeed = store.currentRev();
  const postFeedRes = await req("/feed", "full", {
    method: "POST",
    body: JSON.stringify({ title: "Cloudflare DO", url: "https://developers.cloudflare.com", summary: "SQLite storage", tags: ["cf"] }),
  });
  assert.equal(postFeedRes.status, 201);
  const syncFeed = store.sync({ since: revBeforeFeed, changes: [] }, "user:a", t0 + 100);
  assert.ok(syncFeed.rev > revBeforeFeed);
  const mirroredFeedNote = syncFeed.notes.find((n) => n.kind === "feed");
  assert.ok(mirroredFeedNote);
  assert.equal(mirroredFeedNote.id.slice(0, 8), feedPage.id);
  assert.equal(mirroredFeedNote.folderId, workFolderId);
  const parsedMirroredFeed = parseFeedPage(mirroredFeedNote.body);
  assert.equal(parsedMirroredFeed.title, "News");
  assert.equal(parsedMirroredFeed.items.length, 1);
  assert.equal(parsedMirroredFeed.items[0].title, "Cloudflare DO");

  const revBeforePanel = store.currentRev();
  const postPanelRes = await req("/panels", "full", {
    method: "POST",
    body: JSON.stringify({ name: "Tools", columns: [{ name: "AI", color: "blue" }] }),
  });
  assert.equal(postPanelRes.status, 201);
  const createdPanel = ((await postPanelRes.json()) as { panel: { id: string } }).panel;
  const syncPanel = store.sync({ since: revBeforePanel, changes: [] }, "user:a", t0 + 200);
  assert.ok(syncPanel.rev > revBeforePanel);
  const mirroredPanelNote = syncPanel.notes.find((n) => n.kind === "panels" && n.id.startsWith(createdPanel.id));
  assert.ok(mirroredPanelNote);
  assert.equal(parsePanelsPage(mirroredPanelNote.body).title, "Tools");

  const addCardRes = await req(`/panels/${createdPanel.id}/cards`, "full", {
    method: "POST",
    body: JSON.stringify({ column: "AI", title: "Cursor", url: "https://cursor.com" }),
  });
  assert.equal(addCardRes.status, 201);
  const updatedPanelNote = store.getNote(mirroredPanelNote.id)!;
  assert.equal(parsePanelsPage(updatedPanelNote.body).cards.length, 1);
  assert.equal(parsePanelsPage(updatedPanelNote.body).cards[0].title, "Cursor");

  store.updateNote(updatedPanelNote.id, { append: "#prywatne" }, "user:a", t0 + 300);
  assert.equal((await req(`/notes/${createdPanel.id}`, "full")).status, 404);
  assert.equal((await req(`/panels/${createdPanel.id}`, "full")).status, 404);
  assert.equal((await req(`/panels/${createdPanel.id}`, "full", { method: "DELETE" })).status, 404);
  assert.deepEqual(((await (await req("/panels", "full")).json()) as { panels: unknown[] }).panels, []);
  assert.equal((await req(`/feed/${parsedMirroredFeed.items[0].id}/promote`, "full", {
    method: "POST", body: JSON.stringify({ panel: "Tools" }),
  })).status, 404);
  store.updateNote(mirroredFeedNote.id, { append: "#prywatne" }, "user:a", t0 + 301);
  assert.equal((await req("/feed", "full")).status, 403);
  assert.equal((await req("/feed", "full", { method: "POST", body: JSON.stringify({ title: "Hidden" }) })).status, 403);
  store.updateNote(mirroredFeedNote.id, { deleted: true }, "user:a", t0 + 302);
  assert.equal((await req("/feed", "full")).status, 403);
  assert.equal(store.purgeNote(mirroredFeedNote.id), true);
  assert.equal((await req(`/feed/${parsedMirroredFeed.items[0].id}`, "full")).status, 404);
  store.updateNote(updatedPanelNote.id, { body: updatedPanelNote.body }, "user:a", t0 + 302);
  const delPanelRes = await req(`/panels/${createdPanel.id}`, "full", { method: "DELETE" });
  assert.equal(delPanelRes.status, 200);
  assert.notEqual(store.getNote(mirroredPanelNote.id)?.deletedAt, null);
});
