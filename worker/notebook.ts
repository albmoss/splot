import { DurableObject } from "cloudflare:workers";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { DAY_MS } from "../shared/text.ts";
import { agentApi } from "./agent.ts";
import {
  APPROVAL_MODES,
  isIdeaRating,
  isTokenScope,
  type ApiTokenInfo,
  type AppSettings,
  type ApprovalMode,
  type FileUsage,
  type LinkPreview,
  type SyncRequest,
  type TokenAccess,
  type TokenScope,
} from "../shared/types.ts";
import { passwordMatches, randomToken, sha256Hex } from "./crypto.ts";
import { previewUrl, readImage, readPage } from "./preview.ts";
import {
  asRecord,
  isInputError,
  parseCardInput,
  parseColumnInput,
  parseFeedInput,
  parsePanelInput,
  parsePromoteInput,
  SESSION_TTL_MS,
  Store,
  type CardCreate,
  type Sql,
  type StoredFile,
} from "./store.ts";

const SESSION_COOKIE = "__Host-notatki_session";
const MAX_LOGIN_FAILURES_PER_IP = 10;
const MAX_LOGIN_FAILURES_TOTAL = 100;
const AGENT_RATE_LIMIT = 120;
const MAX_SYNC_CHANGES = 200;
const MAX_FILE = 50 * 1024 * 1024;
const STORAGE_LIMIT = 9 * 1024 * 1024 * 1024;
const R2_WRITE_LIMIT = 450_000;
const R2_READ_LIMIT = 4_500_000;

function usageMonth(): string {
  return new Date().toISOString().slice(0, 7);
}
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INLINE_TYPES = /^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|quicktime|webm)|audio\/(mpeg|mp4|aac|wav)|application\/pdf)$/;

function fileMime(value: string | undefined): string {
  const mime = (value ?? "").split(";")[0].trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime) ? mime : "application/octet-stream";
}

function fileName(value: string | undefined): string {
  let name = "plik";
  try {
    name = decodeURIComponent(value ?? "") || name;
  } catch {}
  return name.replace(/[\u0000-\u001f\\/]/g, "_").slice(0, 200);
}

function fileInfo(file: StoredFile) {
  return { id: file.id, name: file.name, mime: file.mime, size: file.size, url: `/api/files/${file.id}` };
}

function fileMarkdown(file: StoredFile): string {
  const label = file.name.replace(/[[\]]/g, "");
  return /^image\//.test(file.mime) && INLINE_TYPES.test(file.mime) ? `![${label}](/api/files/${file.id})` : `[${label}](/api/files/${file.id})`;
}

function fileResponse(file: StoredFile, object: R2ObjectBody, ranged: boolean): Response {
  const inline = INLINE_TYPES.test(file.mime);
  const headers = new Headers({
    "Content-Type": inline ? file.mime : "application/octet-stream",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
  });
  if (file.mime !== "application/pdf") headers.set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (ranged && range) {
    const start = range.suffix !== undefined ? Math.max(0, object.size - range.suffix) : range.offset ?? 0;
    const length = range.suffix !== undefined ? object.size - start : range.length ?? object.size - start;
    headers.set("Content-Range", `bytes ${start}-${start + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

function sameOrigin(c: Context): boolean {
  const site = c.req.header("Sec-Fetch-Site");
  const origin = c.req.header("Origin");
  if (site && site !== "same-origin") return false;
  if (origin && origin !== new URL(c.req.url).origin) return false;
  return true;
}

function clientIp(c: Context): string {
  return c.req.header("CF-Connecting-IP") ?? "local";
}

export type AppEnv = {
  Bindings: Env;
  Variables: { sessionHash: string; token: ApiTokenInfo };
};

function tokenAccess(
  store: Store,
  value: { folders?: unknown; board?: unknown; ideas?: unknown; feed?: unknown; panels?: unknown },
): Partial<TokenAccess> | null {
  const out: Partial<TokenAccess> = {};
  if (value.folders !== undefined) {
    if (value.folders === null) out.folders = null;
    else if (Array.isArray(value.folders)) {
      const live = store.liveFolderIds();
      if (!value.folders.every((f) => f === null || (typeof f === "string" && live.has(f)))) return null;
      out.folders = [...new Set(value.folders as (string | null)[])];
    } else return null;
  }
  if (value.board !== undefined) {
    if (typeof value.board !== "boolean") return null;
    out.board = value.board;
  }
  if (value.ideas !== undefined) {
    if (typeof value.ideas !== "boolean") return null;
    out.ideas = value.ideas;
  }
  if (value.feed !== undefined) {
    if (typeof value.feed !== "boolean") return null;
    out.feed = value.feed;
  }
  if (value.panels !== undefined) {
    if (typeof value.panels !== "boolean") return null;
    out.panels = value.panels;
  }
  return out;
}

function isApproval(value: unknown): value is ApprovalMode {
  return APPROVAL_MODES.includes(value as ApprovalMode);
}

async function readJson<T>(c: Context): Promise<T | null> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return null;
  }
}

export class Notebook extends DurableObject<Env> {
  private store!: Store;
  private readonly app = new Hono<AppEnv>();
  private readonly rateWindows = new Map<string, { start: number; count: number }>();
  private reservedBytes = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const storage = ctx.storage;
    const sql: Sql = {
      all: <T>(query: string, ...params: unknown[]) =>
        storage.sql.exec(query, ...(params as SqlStorageValue[])).toArray() as T[],
      run: (query, ...params) => {
        storage.sql.exec(query, ...(params as SqlStorageValue[])).toArray();
      },
      tx: (fn) => storage.transactionSync(fn),
    };
    ctx.blockConcurrencyWhile(async () => {
      this.store = new Store(sql);
      if ((await storage.getAlarm()) === null) await storage.setAlarm(Date.now() + 60_000);
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.routes();
  }

  async fetch(request: Request): Promise<Response> {
    return this.app.fetch(request, this.env);
  }

  async alarm() {
    const now = Date.now();
    const purged = this.store.purgeExpired(now);
    if (purged > 0) this.broadcast();
    const orphans = this.store.orphanFiles(now);
    if (orphans.length) {
      await this.env.FILES.delete(orphans);
      this.store.deleteFiles(orphans);
    }
    await this.ctx.storage.setAlarm(now + DAY_MS);
  }

  async webSocketMessage() {}

  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code, "closing");
    } catch {}
  }

  private wsPayload(): string {
    return JSON.stringify({
      type: "rev",
      rev: this.store.currentRev(),
      proposals: this.store.pendingProposalCount(),
      ideas: this.store.unratedIdeaCount(),
      feedUnread: this.store.unreadFeedCount(),
      panelCards: this.store.totalPanelCardsCount(),
    });
  }

  private broadcast() {
    const message = this.wsPayload();
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message);
      } catch {}
    }
  }

  private writeSessionCookie(c: Context, token: string) {
    setCookie(c, SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
  }

  private requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (!sameOrigin(c)) return c.json({ error: "cross_site_request" }, 403);
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return c.json({ error: "unauthorized" }, 401);
    const hash = await sha256Hex(token);
    const state = this.store.checkSession(hash, Date.now());
    if (state === "invalid") {
      deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
      return c.json({ error: "unauthorized" }, 401);
    }
    if (state === "renewed") this.writeSessionCookie(c, token);
    c.set("sessionHash", hash);
    await next();
  };

  private requireToken: MiddlewareHandler<AppEnv> = async (c, next) => {
    const header = c.req.header("Authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) return c.json({ error: "missing_bearer_token" }, 401);
    const now = Date.now();
    const token = this.store.findToken(await sha256Hex(match[1]), now);
    if (!token) return c.json({ error: "invalid_token" }, 401);
    const window = this.rateWindows.get(token.id);
    if (!window || now - window.start > 60_000) {
      this.rateWindows.set(token.id, { start: now, count: 1 });
    } else if (++window.count > AGENT_RATE_LIMIT) {
      c.header("Retry-After", String(Math.ceil((window.start + 60_000 - now) / 1000)));
      return c.json({ error: "rate_limited" }, 429);
    }
    if (c.req.method !== "GET" && token.scope !== "read_write" && token.scope !== "full") {
      return c.json({ error: "read_only_token" }, 403);
    }
    c.set("token", token);
    await next();
  };

  private routes() {
    const app = this.app;

    app.use("*", async (c, next) => {
      await next();
      if (c.res.status === 101) return;
      if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Referrer-Policy", "no-referrer");
      if (!c.res.headers.has("Content-Security-Policy")) c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
      c.header("Strict-Transport-Security", "max-age=31536000");
    });
    const smallBody = bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: "payload_too_large" }, 413) });
    const fileBody = bodyLimit({ maxSize: MAX_FILE, onError: (c) => c.json({ error: "file_too_large", maxBytes: MAX_FILE }, 413) });
    app.use("*", (c, next) => (/^\/api(\/v1)?\/files(\/|$)/.test(c.req.path) ? fileBody(c, next) : smallBody(c, next)));

    const putFile = async (
      id: string,
      body: ReadableStream | ArrayBuffer | null,
      length: number,
      name: string,
      mime: string,
    ): Promise<StoredFile | "storage_full" | "monthly_limit"> => {
      const existing = this.store.getFile(id);
      if (existing) return existing;
      if (this.store.fileStats().bytes + this.reservedBytes + length > STORAGE_LIMIT) return "storage_full";
      if (!this.store.takeR2Operation("write", usageMonth(), R2_WRITE_LIMIT)) return "monthly_limit";
      this.reservedBytes += length;
      try {
        const object = await this.env.FILES.put(id, body, { httpMetadata: { contentType: mime }, customMetadata: { name } });
        const file = { id, name, mime, size: object.size, createdAt: Date.now() };
        this.store.addFile(file);
        return file;
      } finally {
        this.reservedBytes -= length;
      }
    };

    const storeUpload = async (c: Context<AppEnv>, id: string) => {
      const length = Number(c.req.header("Content-Length"));
      if (!Number.isFinite(length)) return c.json({ error: "length_required" }, 411);
      if (length === 0) return c.json({ error: "empty_file" }, 400);
      if (length > MAX_FILE) return c.json({ error: "file_too_large", maxBytes: MAX_FILE }, 413);
      const file = await putFile(id, c.req.raw.body, length, fileName(c.req.header("X-File-Name")), fileMime(c.req.header("Content-Type")));
      if (file === "storage_full") return c.json({ error: "storage_full", limitBytes: STORAGE_LIMIT }, 507);
      if (file === "monthly_limit") return c.json({ error: "monthly_limit" }, 429);
      return c.json({ file: fileInfo(file), markdown: fileMarkdown(file) }, 201);
    };

    const serveFile = async (c: Context<AppEnv>) => {
      const id = c.req.param("id") ?? "";
      const file = FILE_ID.test(id) ? this.store.getFile(id) : null;
      if (!file) return c.json({ error: "not_found" }, 404);
      if (!this.store.takeR2Operation("read", usageMonth(), R2_READ_LIMIT)) return c.json({ error: "monthly_limit" }, 429);
      const ranged = c.req.header("Range") !== undefined;
      let object: R2ObjectBody | null;
      try {
        object = await this.env.FILES.get(id, ranged ? { range: c.req.raw.headers } : undefined);
      } catch {
        return c.json({ error: "range_not_satisfiable" }, 416);
      }
      if (!object) return c.json({ error: "not_found" }, 404);
      return fileResponse(file, object, ranged);
    };

    app.post("/api/login", async (c) => {
      if (!sameOrigin(c)) return c.json({ error: "cross_site_request" }, 403);
      const now = Date.now();
      const ip = clientIp(c);
      const expected = c.env.APP_PASSWORD;
      if (!expected) return c.json({ error: "server_password_not_configured" }, 500);
      const failures = this.store.loginFailures(ip, now);
      if (failures.ip >= MAX_LOGIN_FAILURES_PER_IP || failures.total >= MAX_LOGIN_FAILURES_TOTAL) {
        return c.json({ error: "too_many_attempts" }, 429);
      }
      const body = await readJson<{ password?: unknown }>(c);
      const password = typeof body?.password === "string" ? body.password : "";
      if (!(await passwordMatches(password, expected))) {
        this.store.recordLoginFailure(ip, now);
        return c.json({ error: "wrong_password" }, 401);
      }
      this.store.clearLoginFailures(ip);
      const token = randomToken();
      this.store.createSession(await sha256Hex(token), c.req.header("User-Agent") ?? "", now);
      this.writeSessionCookie(c, token);
      return c.json({ ok: true });
    });

    app.post("/api/logout", async (c) => {
      if (!sameOrigin(c)) return c.json({ error: "cross_site_request" }, 403);
      const token = getCookie(c, SESSION_COOKIE);
      if (token) {
        const hash = await sha256Hex(token);
        this.store.deleteSession(hash);
        for (const ws of this.ctx.getWebSockets(hash)) {
          try {
            ws.close(1000, "logout");
          } catch {}
        }
      }
      deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
      return c.json({ ok: true });
    });

    const session = new Hono<AppEnv>();
    session.use("*", this.requireSession);

    const device = (c: Context<AppEnv>) => `user:${c.get("sessionHash").slice(0, 8)}`;

    session.get("/session", (c) => c.json({ ok: true }));

    session.post("/sync", async (c) => {
      const req = await readJson<SyncRequest>(c);
      if (!req || !Array.isArray(req.changes)) return c.json({ error: "bad_request" }, 400);
      if (req.changes.length > MAX_SYNC_CHANGES || (Array.isArray(req.folders) && req.folders.length > MAX_SYNC_CHANGES)) {
        return c.json({ error: "too_many_changes" }, 413);
      }
      const before = this.store.currentRev();
      const res = this.store.sync(req, device(c), Date.now());
      if (res.rev !== before) this.broadcast();
      return c.json(res);
    });

    session.get("/ws", (c) => {
      if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") return c.json({ error: "expected_websocket" }, 426);
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server, [c.get("sessionHash")]);
      server.send(this.wsPayload());
      return new Response(null, { status: 101, webSocket: client });
    });

    session.get("/notes/:id/versions", (c) => c.json({ versions: this.store.listVersions(c.req.param("id")) }));

    session.post("/notes/:id/versions/:versionId/restore", (c) => {
      const note = this.store.restoreVersion(c.req.param("id"), Number(c.req.param("versionId")), device(c), Date.now());
      if (!note) return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ note });
    });

    session.post("/notes/:id/purge", (c) => {
      if (!this.store.purgeNote(c.req.param("id"))) return c.json({ error: "not_in_trash" }, 404);
      this.broadcast();
      return c.json({ ok: true });
    });

    session.post("/trash/empty", (c) => {
      const count = this.store.emptyTrash();
      if (count > 0) this.broadcast();
      return c.json({ purged: count });
    });

    session.get("/tokens", (c) => c.json({ tokens: this.store.listTokens() }));

    session.post("/tokens", async (c) => {
      const body = await readJson<{
        name?: unknown;
        scope?: unknown;
        folders?: unknown;
        board?: unknown;
        ideas?: unknown;
        feed?: unknown;
        panels?: unknown;
        approval?: unknown;
      }>(c);
      const name = typeof body?.name === "string" ? body.name.trim().slice(0, 60) : "";
      if (!name) return c.json({ error: "name_required" }, 400);
      if (!isTokenScope(body?.scope)) return c.json({ error: "invalid_scope" }, 400);
      const scope: TokenScope = body.scope;
      const secret = `nt_${randomToken()}`;
      if (scope === "full") {
        const info = this.store.createToken(
          crypto.randomUUID(),
          name,
          "full",
          await sha256Hex(secret),
          Date.now(),
          { folders: null, board: true, ideas: true, feed: true, panels: true },
          "none",
        );
        return c.json({ token: info, secret });
      }
      const access = tokenAccess(this.store, body);
      if (!access) return c.json({ error: "invalid_access" }, 400);
      const approval = body.approval ?? "none";
      if (!isApproval(approval)) return c.json({ error: "invalid_approval" }, 400);
      const info = this.store.createToken(
        crypto.randomUUID(),
        name,
        scope,
        await sha256Hex(secret),
        Date.now(),
        {
          folders: access.folders ?? null,
          board: access.board ?? true,
          ideas: access.ideas ?? false,
          feed: access.feed ?? true,
          panels: access.panels ?? true,
        },
        approval,
      );
      return c.json({ token: info, secret });
    });

    session.patch("/tokens/:id", async (c) => {
      const body = await readJson<{
        scope?: unknown;
        folders?: unknown;
        board?: unknown;
        ideas?: unknown;
        feed?: unknown;
        panels?: unknown;
        approval?: unknown;
      }>(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      if (body.scope !== undefined && !isTokenScope(body.scope)) return c.json({ error: "invalid_scope" }, 400);
      if (body.scope === "full") {
        const token = this.store.updateToken(c.req.param("id"), {
          folders: null,
          board: true,
          ideas: true,
          feed: true,
          panels: true,
          scope: "full",
          approval: "none",
        });
        return token ? c.json({ token }) : c.json({ error: "not_found" }, 404);
      }
      if (body.approval !== undefined && !isApproval(body.approval)) return c.json({ error: "invalid_approval" }, 400);
      const access = tokenAccess(this.store, body);
      if (!access) return c.json({ error: "invalid_access" }, 400);
      const token = this.store.updateToken(c.req.param("id"), {
        ...access,
        scope: body.scope as TokenScope | undefined,
        approval: body.approval as ApprovalMode | undefined,
      });
      return token ? c.json({ token }) : c.json({ error: "not_found" }, 404);
    });

    session.delete("/tokens/:id", (c) => {
      if (!this.store.revokeToken(c.req.param("id"), Date.now())) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true });
    });

    const settings = (): AppSettings => ({ redactSecrets: this.store.setting("redact_secrets") !== "off" });

    session.get("/settings", (c) => c.json(settings()));

    session.put("/settings", async (c) => {
      const body = await readJson<{ redactSecrets?: unknown }>(c);
      if (typeof body?.redactSecrets !== "boolean") return c.json({ error: "bad_request" }, 400);
      this.store.setSetting("redact_secrets", body.redactSecrets ? "on" : "off");
      return c.json(settings());
    });

    session.get("/proposals", (c) => c.json({ proposals: this.store.pendingProposals() }));

    session.post("/proposals/:id/:decision{accept|reject}", (c) => {
      const result = this.store.decideProposal(c.req.param("id"), c.req.param("decision") === "accept", Date.now());
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      this.broadcast();
      if (result === "failed") return c.json({ error: "apply_failed" }, 409);
      return c.json({ ok: true });
    });

    session.get("/ideas", (c) => c.json({ ideas: this.store.listIdeas({ limit: 500 }) }));

    session.post("/ideas/:id/rate", async (c) => {
      const body = await readJson<{ rating?: unknown; reason?: unknown }>(c);
      if (!body || (body.rating !== null && !isIdeaRating(body.rating))) return c.json({ error: "invalid_rating" }, 400);
      if (body.reason !== undefined && body.reason !== null && typeof body.reason !== "string") {
        return c.json({ error: "invalid_reason" }, 400);
      }
      const idea = this.store.rateIdea(c.req.param("id"), body.rating, body.reason ?? null, Date.now());
      if (idea === "not_found") return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ idea });
    });

    session.post("/ideas/:id/promote", (c) => {
      const result = this.store.promoteIdea(c.req.param("id"), device(c), Date.now(), crypto.randomUUID());
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json(result);
    });

    session.delete("/ideas/:id", (c) => {
      if (!this.store.deleteIdea(c.req.param("id"), Date.now())) return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ ok: true });
    });

    session.get("/feed", (c) => c.json({ items: this.store.listFeedItems({ limit: 500 }) }));

    session.post("/feed", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parseFeedInput(body, true);
      if (isInputError(parsed)) return c.json(parsed, parsed.error === "summary_too_long" ? 413 : 400);
      const item = this.store.createFeedItem({ id: crypto.randomUUID(), ...parsed, source: "owner", now: Date.now() }, device(c));
      this.broadcast();
      return c.json({ item }, 201);
    });

    session.patch("/feed/:id", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parseFeedInput(body, false);
      if (isInputError(parsed)) return c.json(parsed, parsed.error === "summary_too_long" ? 413 : 400);
      if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
      const item = this.store.updateFeedItem(c.req.param("id"), parsed, Date.now(), device(c));
      if (item === "not_found") return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ item });
    });

    session.post("/feed/:id/promote", async (c) => {
      const raw = await readJson<unknown>(c);
      const body = raw === null ? {} : asRecord(raw);
      if (!body) return c.json({ error: "bad_request" }, 400);
      const opts = parsePromoteInput(body);
      if (isInputError(opts)) return c.json(opts, 400);
      const result = this.store.promoteFeedItem(c.req.param("id"), opts, Date.now(), device(c));
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "panel_not_found") return c.json({ error: "panel_not_found" }, 404);
      if (result === "panel_ambiguous") return c.json({ error: "ambiguous_panel" }, 409);
      if (result === "column_not_found") return c.json({ error: "column_not_found" }, 404);
      if (result === "column_ambiguous") return c.json({ error: "ambiguous_column" }, 409);
      this.broadcast();
      return c.json(result);
    });

    session.delete("/feed/:id", (c) => {
      if (!this.store.deleteFeedItem(c.req.param("id"), Date.now(), device(c))) return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ ok: true });
    });

    session.get("/panels", (c) => c.json({ panels: this.store.listPanelsWithData() }));

    session.post("/panels", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parsePanelInput(body, true);
      if (isInputError(parsed)) return c.json(parsed, 400);
      const panel = this.store.createPanel(parsed, Date.now(), device(c));
      this.broadcast();
      return c.json({ panel }, 201);
    });

    session.patch("/panels/:id", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parsePanelInput(body, false);
      if (isInputError(parsed)) return c.json(parsed, 400);
      if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
      const panel = this.store.updatePanel(c.req.param("id"), parsed, Date.now(), device(c));
      if (panel === "not_found") return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ panel });
    });

    session.delete("/panels/:id", (c) => {
      if (!this.store.deletePanel(c.req.param("id"), Date.now(), device(c))) return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ ok: true });
    });

    session.post("/panels/:id/columns", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parseColumnInput(body, true);
      if (isInputError(parsed)) return c.json(parsed, 400);
      const column = this.store.createPanelColumn(c.req.param("id"), parsed, Date.now(), device(c));
      if (column === "panel_not_found") return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ column }, 201);
    });

    session.patch("/panels/:id/columns/:colId", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parseColumnInput(body, false);
      if (isInputError(parsed)) return c.json(parsed, 400);
      if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
      const column = this.store.updatePanelColumn(c.req.param("id"), c.req.param("colId"), parsed, Date.now(), device(c));
      if (column === "not_found") return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ column });
    });

    session.delete("/panels/:id/columns/:colId", (c) => {
      if (!this.store.deletePanelColumn(c.req.param("id"), c.req.param("colId"), Date.now(), device(c))) return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ ok: true });
    });

    session.post("/panels/:id/cards", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parseCardInput(body, true);
      if (isInputError(parsed)) return c.json(parsed, 400);
      if (!parsed.columnId) return c.json({ error: "column_required" }, 400);
      const card = this.store.createPanelCard(c.req.param("id"), parsed as CardCreate, Date.now(), device(c));
      if (card === "panel_not_found") return c.json({ error: "not_found" }, 404);
      if (card === "column_not_found") return c.json({ error: "column_not_found" }, 404);
      this.broadcast();
      return c.json({ card }, 201);
    });

    session.patch("/panels/:id/cards/:cardId", async (c) => {
      const body = asRecord(await readJson<unknown>(c));
      if (!body) return c.json({ error: "bad_request" }, 400);
      const parsed = parseCardInput(body, false);
      if (isInputError(parsed)) return c.json(parsed, 400);
      if (Object.keys(parsed).length === 0) return c.json({ error: "nothing_to_update" }, 400);
      const card = this.store.updatePanelCard(c.req.param("id"), c.req.param("cardId"), parsed, Date.now(), device(c));
      if (card === "not_found") return c.json({ error: "not_found" }, 404);
      if (card === "column_not_found") return c.json({ error: "column_not_found" }, 404);
      this.broadcast();
      return c.json({ card });
    });

    session.delete("/panels/:id/cards/:cardId", (c) => {
      if (!this.store.deletePanelCard(c.req.param("id"), c.req.param("cardId"), Date.now(), device(c))) return c.json({ error: "not_found" }, 404);
      this.broadcast();
      return c.json({ ok: true });
    });

    session.put("/files/:id", async (c) => {
      const id = c.req.param("id");
      if (!FILE_ID.test(id)) return c.json({ error: "bad_file_id" }, 400);
      return storeUpload(c, id);
    });

    session.get("/usage", (c) => {
      const stats = this.store.fileStats();
      const ops = this.store.r2Operations(usageMonth());
      const usage: FileUsage = {
        files: stats.count,
        bytes: stats.bytes,
        limitBytes: STORAGE_LIMIT,
        maxFileBytes: MAX_FILE,
        month: { writes: ops.write, reads: ops.read, writeLimit: R2_WRITE_LIMIT, readLimit: R2_READ_LIMIT },
      };
      return c.json(usage);
    });

    session.post("/debug/trace", async (c) => {
      if (!sameOrigin(c)) return c.json({ error: "cross_site_request" }, 403);
      const text = await c.req.text();
      if (text.length > 2_000_000) return c.json({ error: "too_large" }, 413);
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return c.json({ error: "bad_request" }, 400);
      }
      const id = parsed && typeof parsed === "object" && "session" in parsed ? parsed.session : null;
      if (typeof id !== "string" || !/^[\w-]{1,40}$/.test(id)) return c.json({ error: "bad_request" }, 400);
      const options = { httpMetadata: { contentType: "application/json" } };
      await Promise.all([this.env.FILES.put(`debug/trace-${id}.json`, text, options), this.env.FILES.put("debug/trace-latest.json", text, options)]);
      return c.json({ ok: true });
    });

    const previewForUrl = async (rawUrl: unknown): Promise<LinkPreview | null> => {
      const url = previewUrl(rawUrl);
      if (!url) return null;
      const page = await readPage(url);
      const result: LinkPreview = { url, title: page?.title ?? null, description: page?.description ?? null, image: null };
      const image = page?.image ? await readImage(page.image) : null;
      if (image) {
        const name = `${new URL(url).hostname.replace(/^www\./, "")}.${image.mime.slice(6).replace("jpeg", "jpg")}`;
        const file = await putFile(crypto.randomUUID(), image.data, image.data.byteLength, name, image.mime);
        if (typeof file !== "string") result.image = fileMarkdown(file);
      }
      return result;
    };

    const preview = async (c: Context<AppEnv>): Promise<LinkPreview | null> => {
      const body = await readJson<{ url?: unknown }>(c);
      return previewForUrl(body?.url);
    };

    session.post("/preview", async (c) => {
      const result = await preview(c);
      return result ? c.json(result) : c.json({ error: "bad_url" }, 400);
    });

    session.get("/files/:id", serveFile);

    app.use("/api/v1/*", this.requireToken);
    app.route(
      "/api/v1",
      agentApi({ store: () => this.store, broadcast: () => this.broadcast(), serveFile, storeUpload, preview, previewForUrl }),
    );
    app.route("/api", session);
    app.notFound((c) => c.json({ error: "not_found" }, 404));
    app.onError((err, c) => {
      console.error(err);
      return c.json({ error: "internal_error" }, 500);
    });
  }
}
