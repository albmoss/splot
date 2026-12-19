import { Hono, type Context } from "hono";
import { inspirationBody } from "../shared/board.ts";
import { pageSummaryText } from "../shared/pages.ts";
import { redactSecrets, restoreSecrets } from "../shared/secrets.ts";
import {
  appendBlock,
  applyReplacements,
  contentWarnings,
  matchingLines,
  matchesQuery,
  MAX_BODY,
  normalizeAgentMarkdown,
  noteSnippet,
  noteTitle,
  taskProgress,
  type Replacement,
} from "../shared/text.ts";
import {
  IDEA_CATEGORIES,
  isIdeaCategory,
  isNoteKind,
  MAX_FOLDER_NAME,
  MAX_IDEA_BODY,
  MAX_IDEA_IMAGES,
  MAX_IDEA_TITLE,
  type ApiTokenInfo,
  type FeedItem,
  type Idea,
  type IdeaCategory,
  type IdeaRating,
  type LinkPreview,
  type NoteKind,
  type NoteRecord,
  type PanelCard,
  type PanelColumn,
  type PanelWithData,
} from "../shared/types.ts";
import {
  asRecord,
  effectiveToken,
  folderName,
  isInputError,
  parseCardInput,
  parseColumnInput,
  parseFeedInput,
  parsePanelInput,
  parsePromoteInput,
  plainSummary,
  type CardCreate,
  type IdeaPatch,
  type NotePatch,
  type ProposalPayload,
  type Store,
} from "./store.ts";

export type AgentEnv = {
  Variables: { token: ApiTokenInfo };
};

export interface AgentDeps<E extends AgentEnv = AgentEnv> {
  store: () => Store;
  broadcast: () => void;
  serveFile: (c: Context<E>) => Promise<Response>;
  storeUpload: (c: Context<E>, id: string) => Promise<Response>;
  preview: (c: Context<E>) => Promise<LinkPreview | null>;
  previewForUrl?: (rawUrl: unknown) => Promise<LinkPreview | null>;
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

const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const IDEA_IMAGE_RE = new RegExp(`^(?:!\\[[^\\]]*\\]\\()?(?:\\/api\\/files\\/)?(${UUID_PATTERN})\\)?$`, "i");

function normalizeIdeaUrl(value: unknown): string | null | "invalid" {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return "invalid";
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2048) return "invalid";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "invalid";
  } catch {
    return "invalid";
  }
}

function parseIdeaImages(value: unknown, store: Store): string[] | { error: string } {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return { error: "invalid_image" };
  if (value.length > MAX_IDEA_IMAGES) return { error: "too_many_images" };
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return { error: "invalid_image" };
    const match = IDEA_IMAGE_RE.exec(item.trim());
    if (!match) return { error: "invalid_image" };
    const uuid = match[1].toLowerCase();
    if (!store.getFile(uuid)) return { error: "unknown_file" };
    const src = `/api/files/${uuid}`;
    if (!out.includes(src)) out.push(src);
  }
  return out;
}

function parseSince(value: string | undefined): number | null | "invalid" {
  if (value === undefined || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : "invalid";
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : "invalid";
}

function ideaSummary(idea: Idea, full: boolean) {
  const out: Record<string, unknown> = { id: short(idea.id), category: idea.category, title: idea.title };
  if (idea.url) out.url = idea.url;
  if (idea.images.length) out.images = idea.images;
  if (full) {
    if (idea.body) out.body = idea.body;
  } else if (idea.body) {
    const snippet = (noteTitle(idea.body) || idea.body.replace(/\s+/g, " ").trim()).slice(0, 160);
    if (snippet) out.snippet = snippet;
  }
  out.source = idea.source;
  out.created = minute(idea.createdAt);
  if (idea.rating) out.rating = idea.rating;
  if (idea.reason) out.reason = idea.reason;
  if (idea.ratedAt !== null) out.rated = minute(idea.ratedAt);
  if (idea.promotedNoteId) out.promoted = short(idea.promotedNoteId);
  return out;
}

function canManageFolders(token: ApiTokenInfo): boolean {
  return token.scope === "full" || token.folders === null;
}

function feedSummary(item: FeedItem, full: boolean) {
  const out: Record<string, unknown> = { id: short(item.id), title: item.title };
  if (item.url) out.url = item.url;
  if (item.tags.length) out.tags = item.tags;
  if (item.read) out.read = true;
  if (full) {
    if (item.summary) out.summary = item.summary;
  } else if (item.summary) {
    const snippet = plainSummary(item.summary, 160);
    if (snippet) out.snippet = snippet;
  }
  out.source = item.source;
  out.created = minute(item.createdAt);
  if (item.readAt !== null) out.readAt = minute(item.readAt);
  if (item.promotedCardId) out.promotedCard = short(item.promotedCardId);
  if (item.promotedPanelId) out.promotedPanel = short(item.promotedPanelId);
  return out;
}

function columnSummary(col: PanelColumn) {
  return { id: short(col.id), name: col.name, color: col.color, position: col.position };
}

function cardSummary(card: PanelCard, full: boolean, columns?: Map<string, string>) {
  const out: Record<string, unknown> = {
    id: short(card.id),
    columnId: short(card.columnId),
    title: card.title,
  };
  const colName = columns?.get(card.columnId);
  if (colName) out.column = colName;
  if (card.url) out.url = card.url;
  if (card.subcategory) out.subcategory = card.subcategory;
  if (card.tags.length) out.tags = card.tags;
  if (full) {
    if (card.description) out.description = card.description;
    out.position = card.position;
    if (card.sourceFeedId) out.sourceFeed = short(card.sourceFeedId);
    out.created = minute(card.createdAt);
    out.updated = minute(card.updatedAt);
  } else if (card.description) {
    out.description = card.description.length > 160 ? `${card.description.slice(0, 159)}…` : card.description;
  }
  return out;
}

function panelSummary(panel: PanelWithData, full: boolean) {
  const out: Record<string, unknown> = {
    id: short(panel.id),
    name: panel.name,
    layout: panel.layout,
    cardStyle: panel.cardStyle,
    columns: panel.columns.map(columnSummary),
    cardsCount: panel.cards.length,
  };
  if (full) {
    const colMap = new Map(panel.columns.map((c) => [c.id, c.name]));
    out.cards = panel.cards.map((c) => cardSummary(c, true, colMap));
  }
  return out;
}

export function agentApi<E extends AgentEnv = AgentEnv>(deps: AgentDeps<E>) {
  const agent = new Hono<E>();
  const store = () => deps.store();
  const tok = (c: Context<E>) => effectiveToken(c.get("token"));
  const author = (c: Context<E>) => `agent:${tok(c).name}`;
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
  const backlinks = (c: Context<E>, note: NoteRecord) =>
    store()
      .backlinks(noteTitle(note.body), tok(c))
      .filter((n) => n.id !== note.id)
      .map((n) => ({ id: short(n.id), title: noteTitle(visible(n.body)) }));

  const fullNote = (c: Context<E>, note: NoteRecord) => {
    const text = visible(note.body);
    const { title: _title, ...meta } = summary(note, text, store().folderNames());
    const links = backlinks(c, note);
    return { ...meta, ...(links.length ? { backlinks: links } : {}), body: text };
  };

  const written = (c: Context<E>, note: NoteRecord, warnings: string[]) => {
    const text = visible(note.body);
    const out = c.req.query("full") === "1" ? fullNote(c, note) : { id: short(note.id), rev: note.rev, title: noteTitle(text) };
    return { note: out, ...(warnings.length ? { warnings } : {}) };
  };

  const resolveFolder = (c: Context<E>, ref: unknown): string | null | Response => {
    if (ref === null || ref === "none") return null;
    if (typeof ref !== "string") return c.json({ error: "unknown_folder" }, 400);
    const id = store().resolveFolder(ref);
    if (id === "unknown_folder") return c.json({ error: "unknown_folder" }, 400);
    if (id === "ambiguous") return c.json({ error: "ambiguous_folder" }, 409);
    return id;
  };

  const target = (c: Context<E>): NoteRecord | Response => {
    const token = tok(c);
    const id = store().resolveNoteId(c.req.param("id") ?? "", token);
    if (id === "not_found") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_id" }, 409);
    return store().getNote(id, token) ?? c.json({ error: "not_found" }, 404);
  };

  agent.get("/notes", (c) => {
    const token = tok(c);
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
            if (!q) return [head, noteSnippet(text) || pageSummaryText(n.kind, text)].filter(Boolean).join(" | ");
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
        const snippet = q ? matchingLines(text, q).join(" … ") : noteSnippet(text) || pageSummaryText(n.kind, text);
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
    const token = tok(c);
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
      folderId = token.folders.find((id: string | null): id is string => id !== null && store().liveFolderIds().has(id)) ?? null;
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

  const update = (c: Context<E>, note: NoteRecord, patch: NotePatch, warnings: string[]) => {
    const token = tok(c);
    const bodyChanged = patch.body !== undefined && patch.body !== note.body;
    const metadataChanged =
      (patch.pinned !== undefined && patch.pinned !== note.pinned) ||
      (patch.deleted !== undefined && patch.deleted !== (note.deletedAt !== null)) ||
      (patch.kind !== undefined && patch.kind !== note.kind) ||
      (patch.folderId !== undefined && patch.folderId !== note.folderId);
    if (token.approval !== "none" && (bodyChanged || metadataChanged)) {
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
    const token = tok(c);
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
    c.json({ folders: store().listFolders(tok(c)).map((f) => ({ id: short(f.id), name: f.name, count: f.count })) }),
  );

  agent.post("/folders", async (c) => {
    if (!canManageFolders(tok(c))) return c.json({ error: "out_of_scope" }, 403);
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

  agent.patch("/folders/:id", async (c) => {
    if (!canManageFolders(tok(c))) return c.json({ error: "out_of_scope" }, 403);
    const id = store().resolveFolder(c.req.param("id") ?? "");
    if (id === "unknown_folder") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_folder" }, 409);
    const body = await readJson<{ name?: unknown }>(c);
    const name = folderName(body?.name);
    if (!name) {
      const tooLong = typeof body?.name === "string" && body.name.trim().length > MAX_FOLDER_NAME;
      return tooLong ? c.json({ error: "name_too_long", maxLength: MAX_FOLDER_NAME }, 400) : c.json({ error: "name_required" }, 400);
    }
    const before = store().currentRev();
    const folder = store().renameFolder(id, name, Date.now());
    if (!folder) return c.json({ error: "not_found" }, 404);
    if (store().currentRev() !== before) deps.broadcast();
    return c.json({ folder: { id: short(folder.id), name: folder.name } });
  });

  agent.delete("/folders/:id", (c) => {
    if (!canManageFolders(tok(c))) return c.json({ error: "out_of_scope" }, 403);
    const id = store().resolveFolder(c.req.param("id") ?? "");
    if (id === "unknown_folder") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_folder" }, 409);
    if (!store().deleteFolder(id, Date.now(), author(c))) return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ ok: true });
  });

  agent.get("/tags", (c) => c.json({ tags: Object.fromEntries(store().listTags(tok(c)).map((t) => [t.tag, t.count])) }));

  agent.get("/proposals", (c) =>
    c.json({
      proposals: store()
        .tokenProposals(tok(c).id)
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

  agent.get("/files/:id", async (c) => (store().fileVisible(c.req.param("id"), tok(c)) ? deps.serveFile(c) : c.json({ error: "not_found" }, 404)));

  agent.post("/files", (c) => deps.storeUpload(c, crypto.randomUUID()));

  agent.post("/preview", async (c) => {
    const result = await deps.preview(c);
    if (!result) return c.json({ error: "bad_url" }, 400);
    return c.json({ ...result, markdown: inspirationBody({ images: [], url: result.url, preview: result, note: "" }) });
  });

  const requireIdeas = (c: Context<E>): Response | null => {
    const token = tok(c);
    return token.scope === "full" || token.ideas ? null : c.json({ error: "out_of_scope" }, 403);
  };

  const resolveIdea = (c: Context<E>): Idea | Response => {
    const id = store().resolveIdeaId(c.req.param("id") ?? "");
    if (id === "not_found") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_id" }, 409);
    return store().getIdea(id) ?? c.json({ error: "not_found" }, 404);
  };

  agent.get("/ideas", (c) => {
    const denied = requireIdeas(c);
    if (denied) return denied;
    const category = c.req.query("category");
    if (category !== undefined && !isIdeaCategory(category)) {
      return c.json({ error: "invalid_category", allowed: IDEA_CATEGORIES }, 400);
    }
    const rating = c.req.query("rating");
    if (rating !== undefined && rating !== "unrated" && rating !== "rated" && rating !== "like" && rating !== "dislike") {
      return c.json({ error: "invalid_rating" }, 400);
    }
    const since = parseSince(c.req.query("since"));
    if (since === "invalid") return c.json({ error: "invalid_since" }, 400);
    const limit = Number(c.req.query("limit") ?? 50);
    const ideas = store().listIdeas({
      category: category as IdeaCategory | undefined,
      rating: rating as "unrated" | "rated" | IdeaRating | undefined,
      since: since ?? undefined,
      q: c.req.query("q"),
      limit: Number.isFinite(limit) ? limit : 50,
    });
    if (c.req.query("format") === "lines") {
      return c.text(
        ideas
          .map((i) =>
            [short(i.id), i.category, i.rating ?? "unrated", i.title, i.reason ?? (i.body ? noteTitle(i.body) : "")]
              .filter(Boolean)
              .join(" | "),
          )
          .join("\n"),
      );
    }
    const full = c.req.query("full") === "1";
    return c.json({ ideas: ideas.map((i) => ideaSummary(i, full)) });
  });

  agent.get("/ideas/:id", (c) => {
    const denied = requireIdeas(c);
    if (denied) return denied;
    const idea = resolveIdea(c);
    if (idea instanceof Response) return idea;
    return c.json({ idea: ideaSummary(idea, true) });
  });

  agent.post("/ideas", async (c) => {
    const denied = requireIdeas(c);
    if (denied) return denied;
    const token = tok(c);
    const body = await readJson<{
      title?: unknown;
      category?: unknown;
      body?: unknown;
      url?: unknown;
      images?: unknown;
      preview?: unknown;
      author?: unknown;
    }>(c);
    if (!body) return c.json({ error: "bad_request" }, 400);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return c.json({ error: "title_required" }, 400);
    if (title.length > MAX_IDEA_TITLE) return c.json({ error: "title_too_long", maxLength: MAX_IDEA_TITLE }, 400);
    const category = body.category === undefined ? "inne" : body.category;
    if (!isIdeaCategory(category)) return c.json({ error: "invalid_category", allowed: IDEA_CATEGORIES }, 400);
    if (body.body !== undefined && body.body !== null && typeof body.body !== "string") return c.json({ error: "bad_request" }, 400);
    let text = typeof body.body === "string" ? normalizeAgentMarkdown(body.body) : "";
    if (text.length > MAX_IDEA_BODY) return c.json({ error: "body_too_large", maxLength: MAX_IDEA_BODY }, 413);
    const url = normalizeIdeaUrl(body.url);
    if (url === "invalid") return c.json({ error: "invalid_url" }, 400);
    const images = parseIdeaImages(body.images, store());
    if (!Array.isArray(images)) return c.json({ error: images.error }, 400);
    const source = typeof body.author === "string" && body.author.trim() ? body.author.trim().slice(0, 40) : token.name;
    if (body.preview === true && url && deps.previewForUrl) {
      const page = await deps.previewForUrl(url);
      if (page?.image) {
        const match = /!\[[^\]]*\]\((\/api\/files\/[0-9a-f-]{36})\)/.exec(page.image);
        if (match && !images.includes(match[1]) && images.length < MAX_IDEA_IMAGES) images.push(match[1]);
      }
      if (!text.trim() && page?.description) text = page.description;
    }
    const warnings = contentWarnings(text);
    const idea = store().createIdea({
      id: crypto.randomUUID(),
      category,
      title,
      body: text,
      url,
      images,
      source,
      tokenId: token.id,
      now: Date.now(),
    });
    deps.broadcast();
    const full = c.req.query("full") === "1";
    return c.json(
      {
        idea: full
          ? ideaSummary(idea, true)
          : { id: short(idea.id), category: idea.category, title: idea.title, created: minute(idea.createdAt) },
        ...(warnings.length ? { warnings } : {}),
      },
      201,
    );
  });

  agent.patch("/ideas/:id", async (c) => {
    const denied = requireIdeas(c);
    if (denied) return denied;
    const idea = resolveIdea(c);
    if (idea instanceof Response) return idea;
    const body = await readJson<{
      title?: unknown;
      category?: unknown;
      body?: unknown;
      url?: unknown;
      images?: unknown;
    }>(c);
    if (!body) return c.json({ error: "bad_request" }, 400);
    const patch: IdeaPatch = {};
    const warnings: string[] = [];
    if (body.title !== undefined) {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) return c.json({ error: "title_required" }, 400);
      if (title.length > MAX_IDEA_TITLE) return c.json({ error: "title_too_long", maxLength: MAX_IDEA_TITLE }, 400);
      patch.title = title;
    }
    if (body.category !== undefined) {
      if (!isIdeaCategory(body.category)) return c.json({ error: "invalid_category", allowed: IDEA_CATEGORIES }, 400);
      patch.category = body.category;
    }
    if (body.body !== undefined) {
      if (body.body !== null && typeof body.body !== "string") return c.json({ error: "bad_request" }, 400);
      const text = typeof body.body === "string" ? normalizeAgentMarkdown(body.body) : "";
      if (text.length > MAX_IDEA_BODY) return c.json({ error: "body_too_large", maxLength: MAX_IDEA_BODY }, 413);
      warnings.push(...contentWarnings(text));
      patch.body = text;
    }
    if (body.url !== undefined) {
      const url = normalizeIdeaUrl(body.url);
      if (url === "invalid") return c.json({ error: "invalid_url" }, 400);
      patch.url = url;
    }
    if (body.images !== undefined) {
      const images = parseIdeaImages(body.images, store());
      if (!Array.isArray(images)) return c.json({ error: images.error }, 400);
      patch.images = images;
    }
    if (Object.keys(patch).length === 0) return c.json({ error: "nothing_to_update" }, 400);
    const updated = store().updateIdea(idea.id, patch);
    if (updated === "not_found") return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    const full = c.req.query("full") === "1";
    return c.json({
      idea: full ? ideaSummary(updated, true) : { id: short(updated.id), category: updated.category, title: updated.title },
      ...(warnings.length ? { warnings } : {}),
    });
  });

  agent.delete("/ideas/:id", (c) => {
    const denied = requireIdeas(c);
    if (denied) return denied;
    const idea = resolveIdea(c);
    if (idea instanceof Response) return idea;
    if (!store().deleteIdea(idea.id, Date.now())) return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ ok: true });
  });

  const requireFeed = (c: Context<E>): Response | null => {
    const token = tok(c);
    if (store().privateFeed()) return c.json({ error: "out_of_scope" }, 403);
    return token.scope === "full" || token.feed ? null : c.json({ error: "out_of_scope" }, 403);
  };

  const resolveFeed = (c: Context<E>): FeedItem | Response => {
    const id = store().resolveFeedId(c.req.param("id") ?? "");
    if (id === "not_found") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_id" }, 409);
    return store().getFeedItem(id) ?? c.json({ error: "not_found" }, 404);
  };

  agent.get("/feed", (c) => {
    const denied = requireFeed(c);
    if (denied) return denied;
    const status = c.req.query("status");
    if (status !== undefined && status !== "unread" && status !== "read" && status !== "all") {
      return c.json({ error: "invalid_status" }, 400);
    }
    const since = parseSince(c.req.query("since"));
    if (since === "invalid") return c.json({ error: "invalid_since" }, 400);
    const limit = Number(c.req.query("limit") ?? 50);
    const items = store().listFeedItems({
      status: status as "unread" | "read" | "all" | undefined,
      tag: c.req.query("tag"),
      since: since ?? undefined,
      q: c.req.query("q"),
      limit: Number.isFinite(limit) ? limit : 50,
    });
    if (c.req.query("format") === "lines") {
      return c.text(
        items
          .map((i) =>
            [
              short(i.id),
              i.read ? "read" : "unread",
              i.title,
              i.tags.length ? i.tags.map((t) => `#${t}`).join(" ") : "",
              i.summary ? plainSummary(i.summary, 120) : (i.url ?? ""),
            ]
              .filter(Boolean)
              .join(" | "),
          )
          .join("\n"),
      );
    }
    const full = c.req.query("full") === "1";
    return c.json({ items: items.map((i) => feedSummary(i, full)) });
  });

  agent.get("/feed/:id", (c) => {
    const denied = requireFeed(c);
    if (denied) return denied;
    const item = resolveFeed(c);
    if (item instanceof Response) return item;
    return c.json({ item: feedSummary(item, true) });
  });

  agent.post("/feed", async (c) => {
    const denied = requireFeed(c);
    if (denied) return denied;
    const token = tok(c);
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const parsed = parseFeedInput(body, true);
    if (isInputError(parsed)) return c.json(parsed, parsed.error === "summary_too_long" ? 413 : 400);
    const source = typeof body.author === "string" && body.author.trim() ? body.author.trim().slice(0, 40) : token.name;
    const item = store().createFeedItem({ id: crypto.randomUUID(), ...parsed, source, now: Date.now() }, author(c));
    deps.broadcast();
    const full = c.req.query("full") === "1";
    return c.json(
      { item: full ? feedSummary(item, true) : { id: short(item.id), title: item.title, created: minute(item.createdAt) } },
      201,
    );
  });

  agent.patch("/feed/:id", async (c) => {
    const denied = requireFeed(c);
    if (denied) return denied;
    const item = resolveFeed(c);
    if (item instanceof Response) return item;
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const parsed = parseFeedInput(body, false);
    if (isInputError(parsed)) return c.json(parsed, parsed.error === "summary_too_long" ? 413 : 400);
    if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
    const updated = store().updateFeedItem(item.id, parsed, Date.now(), author(c));
    if (updated === "not_found") return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    const full = c.req.query("full") === "1";
    return c.json({ item: full ? feedSummary(updated, true) : { id: short(updated.id), title: updated.title, read: updated.read } });
  });

  agent.post("/feed/:id/promote", async (c) => {
    const denied = requireFeed(c);
    if (denied) return denied;
    const item = resolveFeed(c);
    if (item instanceof Response) return item;
    const raw = await readJson<unknown>(c);
    const body = raw === null ? {} : asRecord(raw);
    if (!body) return c.json({ error: "bad_request" }, 400);
    const opts = parsePromoteInput(body);
    if (isInputError(opts)) return c.json(opts, 400);
    const result = store().promoteFeedItem(item.id, opts, Date.now(), author(c));
    if (result === "not_found") return c.json({ error: "not_found" }, 404);
    if (result === "panel_not_found") return c.json({ error: "panel_not_found" }, 404);
    if (result === "panel_ambiguous") return c.json({ error: "ambiguous_panel" }, 409);
    if (result === "column_not_found") return c.json({ error: "column_not_found" }, 404);
    if (result === "column_ambiguous") return c.json({ error: "ambiguous_column" }, 409);
    deps.broadcast();
    const full = c.req.query("full") === "1";
    const colMap = new Map([[result.column.id, result.column.name]]);
    return c.json({
      item: feedSummary(result.item, full),
      card: cardSummary(result.card, full, colMap),
      panel: { id: short(result.panel.id), name: result.panel.name },
      column: columnSummary(result.column),
    });
  });

  agent.delete("/feed/:id", (c) => {
    const denied = requireFeed(c);
    if (denied) return denied;
    const item = resolveFeed(c);
    if (item instanceof Response) return item;
    if (!store().deleteFeedItem(item.id, Date.now(), author(c))) return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ ok: true });
  });

  const requirePanels = (c: Context<E>): Response | null => {
    const token = tok(c);
    return token.scope === "full" || token.panels ? null : c.json({ error: "out_of_scope" }, 403);
  };

  const resolvePanel = (c: Context<E>): PanelWithData | Response => {
    const id = store().resolvePanelRef(c.req.param("id") ?? "");
    if (id === "not_found") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_panel" }, 409);
    if (store().privatePanelIds().has(id)) return c.json({ error: "not_found" }, 404);
    return store().getPanelWithData(id) ?? c.json({ error: "not_found" }, 404);
  };

  const resolveColumn = (c: Context<E>, panelId: string, ref: string): string | Response => {
    const id = store().resolveColumnRef(panelId, ref);
    if (id === "not_found") return c.json({ error: "column_not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_column" }, 409);
    return id;
  };

  const resolveCard = (c: Context<E>, panelId: string): string | Response => {
    const id = store().resolveCardId(panelId, c.req.param("cardId") ?? "");
    if (id === "not_found") return c.json({ error: "not_found" }, 404);
    if (id === "ambiguous") return c.json({ error: "ambiguous_id" }, 409);
    return id;
  };

  agent.get("/panels", (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const hidden = store().privatePanelIds();
    const panels = store().listPanelsWithData().filter((panel) => !hidden.has(panel.id));
    if (c.req.query("format") === "lines") {
      return c.text(
        panels
          .map((p) =>
            [short(p.id), p.name, `${p.columns.length} cols`, `${p.cards.length} cards`, p.columns.map((col) => col.name).join(", ")]
              .filter(Boolean)
              .join(" | "),
          )
          .join("\n"),
      );
    }
    const full = c.req.query("full") === "1";
    return c.json({ panels: panels.map((p) => panelSummary(p, full)) });
  });

  agent.get("/panels/:id", (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    let cards = panel.cards;
    const colQuery = c.req.query("column");
    if (colQuery !== undefined && colQuery.trim()) {
      const colId = resolveColumn(c, panel.id, colQuery);
      if (colId instanceof Response) return colId;
      cards = cards.filter((card) => card.columnId === colId);
    }
    const subQuery = c.req.query("subcategory");
    if (subQuery !== undefined && subQuery.trim()) {
      const targetSub = subQuery.trim().toLowerCase();
      cards = cards.filter((card) => card.subcategory.trim().toLowerCase() === targetSub);
    }
    const q = c.req.query("q")?.trim();
    if (q) {
      cards = cards.filter((card) =>
        matchesQuery([card.title, card.description, card.url ?? "", card.subcategory, ...card.tags].join("\n"), q),
      );
    }
    const colMap = new Map(panel.columns.map((col) => [col.id, col.name]));
    if (c.req.query("format") === "lines") {
      return c.text(
        cards
          .map((card) =>
            [short(card.id), colMap.get(card.columnId) ?? "", card.subcategory, card.title, card.url ?? ""]
              .filter(Boolean)
              .join(" | "),
          )
          .join("\n"),
      );
    }
    return c.json({
      panel: {
        id: short(panel.id),
        name: panel.name,
        layout: panel.layout,
        cardStyle: panel.cardStyle,
        columns: panel.columns.map(columnSummary),
        cards: cards.map((card) => cardSummary(card, true, colMap)),
      },
    });
  });

  agent.post("/panels", async (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const parsed = parsePanelInput(body, true);
    if (isInputError(parsed)) return c.json(parsed, 400);
    const panel = store().createPanel(parsed, Date.now(), author(c));
    deps.broadcast();
    return c.json({ panel: panelSummary(panel, true) }, 201);
  });

  agent.patch("/panels/:id", async (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const parsed = parsePanelInput(body, false);
    if (isInputError(parsed)) return c.json(parsed, 400);
    if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
    const updated = store().updatePanel(panel.id, parsed, Date.now(), author(c));
    if (updated === "not_found") return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({
      panel: { id: short(updated.id), name: updated.name, layout: updated.layout, cardStyle: updated.cardStyle, position: updated.position },
    });
  });

  agent.delete("/panels/:id", (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    if (!store().deletePanel(panel.id, Date.now(), author(c))) return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ ok: true });
  });

  agent.post("/panels/:id/columns", async (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const parsed = parseColumnInput(body, true);
    if (isInputError(parsed)) return c.json(parsed, 400);
    const column = store().createPanelColumn(panel.id, parsed, Date.now(), author(c));
    if (column === "panel_not_found") return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ column: columnSummary(column) }, 201);
  });

  agent.patch("/panels/:id/columns/:colId", async (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    const colId = resolveColumn(c, panel.id, c.req.param("colId") ?? "");
    if (colId instanceof Response) return colId;
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const parsed = parseColumnInput(body, false);
    if (isInputError(parsed)) return c.json(parsed, 400);
    if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
    const column = store().updatePanelColumn(panel.id, colId, parsed, Date.now(), author(c));
    if (column === "not_found") return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ column: columnSummary(column) });
  });

  agent.delete("/panels/:id/columns/:colId", (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    const colId = resolveColumn(c, panel.id, c.req.param("colId") ?? "");
    if (colId instanceof Response) return colId;
    if (!store().deletePanelColumn(panel.id, colId, Date.now(), author(c))) return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ ok: true });
  });

  agent.post("/panels/:id/cards", async (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const rawCol = body.columnId ?? body.column;
    if (typeof rawCol !== "string" || !rawCol.trim()) return c.json({ error: "column_required" }, 400);
    const colId = resolveColumn(c, panel.id, rawCol);
    if (colId instanceof Response) return colId;
    const parsed = parseCardInput({ ...body, columnId: colId }, true);
    if (isInputError(parsed)) return c.json(parsed, 400);
    const card = store().createPanelCard(panel.id, { ...parsed, columnId: colId } as CardCreate, Date.now(), author(c));
    if (card === "panel_not_found") return c.json({ error: "not_found" }, 404);
    if (card === "column_not_found") return c.json({ error: "column_not_found" }, 404);
    deps.broadcast();
    const colMap = new Map(panel.columns.map((col) => [col.id, col.name]));
    return c.json({ card: cardSummary(card, c.req.query("full") === "1", colMap) }, 201);
  });

  agent.patch("/panels/:id/cards/:cardId", async (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    const cardId = resolveCard(c, panel.id);
    if (cardId instanceof Response) return cardId;
    const body = asRecord(await readJson<unknown>(c));
    if (!body) return c.json({ error: "bad_request" }, 400);
    const rawCol = body.columnId !== undefined ? body.columnId : body.column;
    let resolvedColId: string | undefined;
    if (rawCol !== undefined) {
      if (typeof rawCol !== "string" || !rawCol.trim()) return c.json({ error: "invalid_column" }, 400);
      const col = resolveColumn(c, panel.id, rawCol);
      if (col instanceof Response) return col;
      resolvedColId = col;
    }
    const parsed = parseCardInput(resolvedColId ? { ...body, columnId: resolvedColId } : body, false);
    if (isInputError(parsed)) return c.json(parsed, 400);
    if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
    const card = store().updatePanelCard(panel.id, cardId, parsed, Date.now(), author(c));
    if (card === "not_found") return c.json({ error: "not_found" }, 404);
    if (card === "column_not_found") return c.json({ error: "column_not_found" }, 404);
    deps.broadcast();
    const colMap = new Map(panel.columns.map((col) => [col.id, col.name]));
    return c.json({ card: cardSummary(card, c.req.query("full") === "1", colMap) });
  });

  agent.delete("/panels/:id/cards/:cardId", (c) => {
    const denied = requirePanels(c);
    if (denied) return denied;
    const panel = resolvePanel(c);
    if (panel instanceof Response) return panel;
    const cardId = resolveCard(c, panel.id);
    if (cardId instanceof Response) return cardId;
    if (!store().deletePanelCard(panel.id, cardId, Date.now(), author(c))) return c.json({ error: "not_found" }, 404);
    deps.broadcast();
    return c.json({ ok: true });
  });

  return agent;
}
