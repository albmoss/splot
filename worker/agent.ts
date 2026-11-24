import { Hono, type Context } from "hono";
import { inspirationBody } from "../shared/board.ts";
import { redactSecrets, restoreSecrets } from "../shared/secrets.ts";
import {
  appendBlock,
  applyReplacements,
  contentWarnings,
  matchingLines,
  MAX_BODY,
  normalizeAgentMarkdown,
  noteSnippet,
  noteTitle,
  taskProgress,
  type Replacement,
} from "../shared/text.ts";
import { isNoteKind, MAX_FOLDER_NAME, type LinkPreview, type NoteKind, type NoteRecord } from "../shared/types.ts";
import type { AppEnv } from "./notebook.ts";
import { folderName, type NotePatch, type ProposalPayload, type Store } from "./store.ts";

export interface AgentDeps {
  store: () => Store;
  broadcast: () => void;
  serveFile: (c: Context<AppEnv>) => Promise<Response>;
  storeUpload: (c: Context<AppEnv>, id: string) => Promise<Response>;
  preview: (c: Context<AppEnv>) => Promise<LinkPreview | null>;
}

const short = (id: string) => id.slice(0, 8);
const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16);

async function readJson<T>(c: Context): Promise<T | null> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return null;
  }
}

function replacements(value: unknown): Replacement[] | null | undefined {
  if (value === undefined) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const valid = list.every((r) => r && typeof r === "object" && typeof r.old === "string" && r.old && typeof r.new === "string");
  return valid && list.length > 0 ? (list as Replacement[]) : null;
}

export function agentApi(deps: AgentDeps) {
  const agent = new Hono<AppEnv>();
  const store = () => deps.store();
  const author = (c: Context<AppEnv>) => `agent:${c.get("token").name}`;
  const redacting = () => store().setting("redact_secrets") !== "off";
  const visible = (body: string) => (redacting() ? redactSecrets(body) : body);

  const summary = (note: NoteRecord, text: string, folders: Map<string, string>) => {
    const out: Record<string, unknown> = { id: short(note.id), title: noteTitle(text) };
    if (note.kind !== "note") out.kind = note.kind;
    const folder = note.folderId === null ? undefined : folders.get(note.folderId);
    if (folder) out.folder = folder;
    if (note.tags.length) out.tags = note.tags;
    if (note.pinned) out.pinned = true;
    if (note.kind === "list") out.progress = taskProgress(text);
    out.edited = minute(note.editedAt);
    if (note.deletedAt !== null) out.deleted = minute(note.deletedAt);
    out.rev = note.rev;
    return out;
  };
  const backlinks = (c: Context<AppEnv>, note: NoteRecord) =>
    store()
      .backlinks(noteTitle(note.body), c.get("token"))
      .filter((n) => n.id !== note.id)
      .map((n) => ({ id: short(n.id), title: noteTitle(visible(n.body)) }));

  const fullNote = (c: Context<AppEnv>, note: NoteRecord) => {
    const text = visible(note.body);
    const { title: _title, ...meta } = summary(note, text, store().folderNames());
    const links = backlinks(c, note);
    return { ...meta, ...(links.length ? { backlinks: links } : {}), body: text };
  };

  const written = (c: Context<AppEnv>, note: NoteRecord, warnings: string[]) => {
    const text = visible(note.body);
    const out = c.req.query("full") === "1" ? fullNote(c, note) : { id: short(note.id), rev: note.rev, title: noteTitle(text) };
    return { note: out, ...(warnings.length ? { warnings } : {}) };
  };

  const resolveFolder = (c: Context<AppEnv>, ref: unknown): string | null | Response => {
    if (ref === null || ref === "none") return null;
    if (typeof ref !== "string") return c.json({ error: "unknown_folder" }, 400);
    const id = store().resolveFolder(ref);
    if (id === "unknown_folder") return c.json({ error: "unknown_folder" }, 400);
    if (id === "ambiguous") return c.json({ error: "ambiguous_folder" }, 409);
    return id;
  };

  const target = (c: Context<AppEnv>): NoteRecord | Response => {
    const id = store().resolveNoteId(c.req.param("id") ?? "", c.get("token"));
    if (id === "not_found") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_id" }, 409);
    return store().getNote(id, c.get("token")) ?? c.json({ error: "not_found" }, 404);
  };

  agent.get("/notes", (c) => {
    const token = c.get("token");
    const limit = Number(c.req.query("limit") ?? 50);
    const kind = c.req.query("kind");
    if (kind !== undefined && !isNoteKind(kind)) return c.json({ error: "invalid_kind" }, 400);
    const folderRef = c.req.query("folder");
    const folder = folderRef === undefined ? undefined : resolveFolder(c, folderRef);
    if (folder instanceof Response) return folder;
    const q = c.req.query("q");
    const notes = store().listNotes(
      {
        q,
        tag: c.req.query("tag"),
        trash: c.req.query("trash") === "1",
        limit: Number.isFinite(limit) ? limit : 50,
        folder,
        kind,
        redact: redacting(),
      },
      token,
    );
    if (notes === "unknown_folder") return c.json({ error: "unknown_folder" }, 400);
    if (c.req.query("format") === "lines") {
      return c.text(
        notes
          .map((n) => {
            const text = visible(n.body);
            const head = `${short(n.id)} | ${noteTitle(text)}`;
            if (!q) return [head, noteSnippet(text)].filter(Boolean).join(" | ");
            return [head, ...matchingLines(text, q).map((line) => `  ${line}`)].join("\n");
          })
          .join("\n"),
      );
    }
    const full = c.req.query("full") === "1";
    const folders = store().folderNames();
    return c.json({
      notes: notes.map((n) => {
        const text = visible(n.body);
        const snippet = q ? matchingLines(text, q).join(" … ") : noteSnippet(text);
        return { ...summary(n, text, folders), ...(full ? { body: text } : snippet ? { snippet } : {}) };
      }),
    });
  });

  agent.get("/notes/:id", (c) => {
    const note = target(c);
    if (note instanceof Response) return note;
    const full = fullNote(c, note);
    if (c.req.query("format") !== "md") return c.json({ note: full });
    const { body, backlinks: links, ...meta } = full as Record<string, unknown> & {
      body: string;
      backlinks?: { id: string; title: string }[];
    };
    const lines = Object.entries(meta)
      .filter(([key]) => key !== "progress" && key !== "tags")
      .map(([key, value]) => `${key}: ${value}`);
    if (links) lines.push(`backlinks: ${links.map((l) => `${l.id} ${l.title}`).join("; ")}`);
    return c.body(`---\n${lines.join("\n")}\n---\n${body}`, 200, { "Content-Type": "text/markdown; charset=UTF-8" });
  });

  agent.post("/notes", async (c) => {
    const token = c.get("token");
    const body = await readJson<{ body?: unknown; pinned?: unknown; folder?: unknown; kind?: unknown }>(c);
    if (typeof body?.body !== "string" || !body.body.trim()) return c.json({ error: "body_required" }, 400);
    const kind = body.kind ?? "note";
    if (!isNoteKind(kind)) return c.json({ error: "invalid_kind" }, 400);
    let folderId: string | null = null;
    const warnings: string[] = [];
    if (kind === "inspiration") {
      if (body.folder !== undefined && body.folder !== null) warnings.push("folder_ignored");
    } else if (body.folder !== undefined) {
      const folder = resolveFolder(c, body.folder);
      if (folder instanceof Response) return folder;
      folderId = folder;
    } else if (token.folders && !token.folders.includes(null)) {
      folderId = token.folders.find((id): id is string => id !== null && store().liveFolderIds().has(id)) ?? null;
    }
    if (!store().inScope(kind, folderId, token)) return c.json({ error: "out_of_scope" }, 403);
    const normalized = normalizeAgentMarkdown(body.body);
    const text = redacting() ? restoreSecrets(normalized, "") : normalized;
    if (text === null) return c.json({ error: "unknown_secret" }, 400);
    if (text.length > MAX_BODY) return c.json({ error: "body_too_large", maxLength: MAX_BODY }, 413);
    warnings.unshift(...contentWarnings(text));
    const pinned = body.pinned === true;
    if (token.approval === "all") {
      const id = crypto.randomUUID();
      const proposal = store().addProposal(token, id, "create", { body: text, pinned, folderId, kind }, { body: "", rev: 0 }, Date.now(), crypto.randomUUID());
      deps.broadcast();
      return c.json({ proposal: { id: short(proposal.id), status: proposal.status }, ...(warnings.length ? { warnings } : {}) }, 202);
    }
    const note = store().createNote(text, pinned, folderId, kind, author(c), Date.now(), crypto.randomUUID());
    if (note === "unknown_folder") return c.json({ error: "unknown_folder" }, 400);
    deps.broadcast();
    return c.json(written(c, note, warnings), 201);
  });

  const update = (c: Context<AppEnv>, note: NoteRecord, patch: NotePatch, warnings: string[]) => {
    const token = c.get("token");
    const bodyChanged = patch.body !== undefined && patch.body !== note.body;
    if (token.approval !== "none" && (bodyChanged || (patch.deleted === true && note.deletedAt === null))) {
      const payload: ProposalPayload = { ...patch, body: bodyChanged ? patch.body : undefined };
      const action = patch.deleted === true && !bodyChanged ? "delete" : "update";
      const proposal = store().addProposal(token, note.id, action, payload, { body: note.body, rev: note.rev }, Date.now(), crypto.randomUUID());
      deps.broadcast();
      return c.json({ proposal: { id: short(proposal.id), status: proposal.status }, ...(warnings.length ? { warnings } : {}) }, 202);
    }
    const before = store().currentRev();
    const result = store().updateNote(note.id, patch, author(c), Date.now());
    if (result === "not_found") return c.json({ error: "not_found" }, 404);
    if (result === "too_large") return c.json({ error: "body_too_large", maxLength: MAX_BODY }, 413);
    if (result === "in_trash") return c.json({ error: "note_in_trash" }, 409);
    if (result === "unknown_folder") return c.json({ error: "unknown_folder" }, 400);
    if (result === "conflict") return c.json({ error: "conflict" }, 409);
    if (store().currentRev() !== before) deps.broadcast();
    return c.json(written(c, result, warnings));
  };

  agent.patch("/notes/:id", async (c) => {
    const token = c.get("token");
    const note = target(c);
    if (note instanceof Response) return note;
    const body = await readJson<{
      body?: unknown;
      append?: unknown;
      replace?: unknown;
      pinned?: unknown;
      deleted?: unknown;
      folder?: unknown;
      kind?: unknown;
      baseRev?: unknown;
    }>(c);
    if (!body) return c.json({ error: "bad_request" }, 400);
    if (body.baseRev !== undefined && !Number.isInteger(body.baseRev)) return c.json({ error: "invalid_base_rev" }, 400);
    if (body.baseRev !== undefined && body.baseRev !== note.rev) return c.json({ error: "conflict", note: fullNote(c, note) }, 409);
    if (body.kind !== undefined && !isNoteKind(body.kind)) return c.json({ error: "invalid_kind" }, 400);
    const edits = replacements(body.replace);
    if (edits === null) return c.json({ error: "invalid_replace" }, 400);
    const patch: NotePatch = {
      pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
      deleted: typeof body.deleted === "boolean" ? body.deleted : undefined,
      kind: body.kind as NoteKind | undefined,
    };
    const warnings: string[] = [];
    if (body.folder !== undefined) {
      const folder = resolveFolder(c, body.folder);
      if (folder instanceof Response) return folder;
      patch.folderId = folder;
      if ((patch.kind ?? note.kind) === "inspiration") warnings.push("folder_ignored");
    }
    const kind = patch.kind ?? note.kind;
    const folderId = kind === "inspiration" ? null : patch.folderId === undefined ? note.folderId : patch.folderId;
    if (!store().inScope(kind, folderId, token)) return c.json({ error: "out_of_scope" }, 403);
    const append = typeof body.append === "string" && body.append.trim() ? normalizeAgentMarkdown(body.append) : undefined;
    if (typeof body.body === "string" || edits || append) {
      let text = typeof body.body === "string" ? normalizeAgentMarkdown(body.body) : visible(note.body);
      if (edits) {
        const replaced = applyReplacements(text, edits);
        if (typeof replaced !== "string") return c.json(replaced, 409);
        text = replaced;
      }
      if (append) text = appendBlock(text, append);
      const restored = redacting() ? restoreSecrets(text, note.body) : text;
      if (restored === null) return c.json({ error: "unknown_secret" }, 400);
      if (restored.length > MAX_BODY) return c.json({ error: "body_too_large", maxLength: MAX_BODY }, 413);
      patch.body = restored;
      warnings.unshift(...contentWarnings([typeof body.body === "string" ? body.body : "", ...(edits ?? []).map((e) => e.new), append ?? ""].join("\n")));
    }
    if (Object.values(patch).every((v) => v === undefined)) return c.json({ error: "nothing_to_update" }, 400);
    return update(c, note, patch, warnings);
  });

  agent.delete("/notes/:id", (c) => {
    const note = target(c);
    return note instanceof Response ? note : update(c, note, { deleted: true }, []);
  });

  agent.get("/notes/:id/versions", (c) => {
    const note = target(c);
    if (note instanceof Response) return note;
    return c.json({
      versions: store()
        .listVersions(note.id)
        .map((v) => ({ id: v.id, savedAt: minute(v.savedAt), author: v.author, body: visible(v.body) })),
    });
  });

  agent.get("/folders", (c) =>
    c.json({ folders: store().listFolders(c.get("token")).map((f) => ({ id: short(f.id), name: f.name, count: f.count })) }),
  );

  agent.post("/folders", async (c) => {
    if (c.get("token").folders !== null) return c.json({ error: "out_of_scope" }, 403);
    const body = await readJson<{ name?: unknown }>(c);
    const name = folderName(body?.name);
    if (!name) {
      const tooLong = typeof body?.name === "string" && body.name.trim().length > MAX_FOLDER_NAME;
      return tooLong ? c.json({ error: "name_too_long", maxLength: MAX_FOLDER_NAME }, 400) : c.json({ error: "name_required" }, 400);
    }
    const folder = store().createFolder(name, Date.now(), crypto.randomUUID());
    deps.broadcast();
    return c.json({ folder: { id: short(folder.id), name: folder.name } }, 201);
  });

  agent.get("/tags", (c) => c.json({ tags: Object.fromEntries(store().listTags(c.get("token")).map((t) => [t.tag, t.count])) }));

  agent.get("/proposals", (c) =>
    c.json({
      proposals: store()
        .tokenProposals(c.get("token").id)
        .map((p) => ({
          id: short(p.id),
          note: short(p.noteId),
          title: visible(p.title),
          action: p.action,
          status: p.status,
          created: minute(p.createdAt),
        })),
    }),
  );

  agent.get("/files/:id", async (c) => (store().fileVisible(c.req.param("id"), c.get("token")) ? deps.serveFile(c) : c.json({ error: "not_found" }, 404)));

  agent.post("/files", (c) => deps.storeUpload(c, crypto.randomUUID()));

  agent.post("/preview", async (c) => {
    const result = await deps.preview(c);
    if (!result) return c.json({ error: "bad_url" }, 400);
    return c.json({ ...result, markdown: inspirationBody({ images: [], url: result.url, preview: result, note: "" }) });
  });

  return agent;
}
