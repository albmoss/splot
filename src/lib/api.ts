import type {
  ApiTokenInfo,
  AppSettings,
  ApprovalMode,
  FileUsage,
  Idea,
  IdeaRating,
  LinkPreview,
  NoteRecord,
  NoteVersion,
  Proposal,
  SyncRequest,
  SyncResponse,
  TokenAccess,
  TokenScope,
} from "../../shared/types.ts";
import { demoApi, IS_DEMO } from "./demo.ts";

export type TokenSettings = Omit<TokenAccess, "ideas"> & { ideas: boolean; scope: TokenScope; approval: ApprovalMode };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `http_${res.status}`);
  return data as T;
}

const realApi = {
  login: (password: string) => call<{ ok: true }>("POST", "/login", { password }),
  logout: () => call<{ ok: true }>("POST", "/logout"),
  session: () => call<{ ok: true }>("GET", "/session"),
  sync: (req: SyncRequest) => call<SyncResponse>("POST", "/sync", req),
  versions: (id: string) => call<{ versions: NoteVersion[] }>("GET", `/notes/${id}/versions`),
  restoreVersion: (id: string, versionId: number) =>
    call<{ note: NoteRecord }>("POST", `/notes/${id}/versions/${versionId}/restore`),
  purge: (id: string) => call<{ ok: true }>("POST", `/notes/${id}/purge`),
  emptyTrash: () => call<{ purged: number }>("POST", "/trash/empty"),
  tokens: () => call<{ tokens: ApiTokenInfo[] }>("GET", "/tokens"),
  createToken: (name: string, settings: TokenSettings) =>
    call<{ token: ApiTokenInfo; secret: string }>("POST", "/tokens", { name, ...settings }),
  updateToken: (id: string, settings: Partial<TokenSettings>) => call<{ token: ApiTokenInfo }>("PATCH", `/tokens/${id}`, settings),
  revokeToken: (id: string) => call<{ ok: true }>("DELETE", `/tokens/${id}`),
  settings: () => call<AppSettings>("GET", "/settings"),
  saveSettings: (settings: AppSettings) => call<AppSettings>("PUT", "/settings", settings),
  proposals: () => call<{ proposals: Proposal[] }>("GET", "/proposals"),
  decide: (id: string, accept: boolean) => call<{ ok: true }>("POST", `/proposals/${id}/${accept ? "accept" : "reject"}`),
  ideas: () => call<{ ideas: Idea[] }>("GET", "/ideas"),
  rateIdea: (id: string, rating: IdeaRating | null, reason?: string | null) =>
    call<{ idea: Idea }>("POST", `/ideas/${id}/rate`, { rating, ...(reason !== undefined ? { reason } : {}) }),
  promoteIdea: (id: string) => call<{ idea: Idea; note: NoteRecord }>("POST", `/ideas/${id}/promote`),
  deleteIdea: (id: string) => call<{ ok: true }>("DELETE", `/ideas/${id}`),
  usage: () => call<FileUsage>("GET", "/usage"),
  preview: (url: string) => call<LinkPreview>("POST", "/preview", { url }),
};

export const api: typeof realApi = IS_DEMO ? demoApi : realApi;
