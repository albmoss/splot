import type {
  ApiTokenInfo,
  AppSettings,
  ApprovalMode,
  FeedItem,
  FileUsage,
  Idea,
  IdeaRating,
  LinkPreview,
  NoteRecord,
  NoteVersion,
  Panel,
  PanelCard,
  PanelCardStyle,
  PanelColor,
  PanelColumn,
  PanelLayout,
  PanelWithData,
  Proposal,
  SyncRequest,
  SyncResponse,
  TokenAccess,
  TokenScope,
} from "../../shared/types.ts";
import { demoApi, IS_DEMO } from "./demo.ts";

export type TokenSettings = Omit<TokenAccess, "ideas" | "feed" | "panels"> & {
  ideas: boolean;
  feed: boolean;
  panels: boolean;
  scope: TokenScope;
  approval: ApprovalMode;
};

export interface FeedInput {
  title: string;
  url?: string | null;
  summary?: string;
  tags?: string[];
  read?: boolean;
}

export interface FeedPatchInput {
  title?: string;
  url?: string | null;
  summary?: string;
  tags?: string[];
  read?: boolean;
}

export interface PromoteFeedInput {
  panelId?: string;
  columnId?: string;
  subcategory?: string;
  description?: string;
}

export interface PanelInput {
  name: string;
  layout?: PanelLayout;
  cardStyle?: PanelCardStyle;
  columns?: { name: string; color?: PanelColor }[];
}

export interface PanelPatchInput {
  name?: string;
  layout?: PanelLayout;
  cardStyle?: PanelCardStyle;
  position?: number;
}

export interface ColumnInput {
  name: string;
  color?: PanelColor;
  position?: number;
}

export interface ColumnPatchInput {
  name?: string;
  color?: PanelColor;
  position?: number;
}

export interface CardInput {
  columnId: string;
  title: string;
  url?: string | null;
  description?: string;
  subcategory?: string;
  tags?: string[];
  position?: number;
}

export interface CardPatchInput {
  columnId?: string;
  title?: string;
  url?: string | null;
  description?: string;
  subcategory?: string;
  tags?: string[];
  position?: number;
}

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
  feed: () => call<{ items: FeedItem[] }>("GET", "/feed"),
  createFeedItem: (input: FeedInput) => call<{ item: FeedItem }>("POST", "/feed", input),
  updateFeedItem: (id: string, patch: FeedPatchInput) => call<{ item: FeedItem }>("PATCH", `/feed/${id}`, patch),
  promoteFeedItem: (id: string, input: PromoteFeedInput = {}) =>
    call<{ item: FeedItem; card: PanelCard; panel: Panel; column: PanelColumn }>("POST", `/feed/${id}/promote`, input),
  deleteFeedItem: (id: string) => call<{ ok: true }>("DELETE", `/feed/${id}`),
  panels: () => call<{ panels: PanelWithData[] }>("GET", "/panels"),
  createPanel: (input: PanelInput) => call<{ panel: PanelWithData }>("POST", "/panels", input),
  updatePanel: (id: string, patch: PanelPatchInput) => call<{ panel: Panel }>("PATCH", `/panels/${id}`, patch),
  deletePanel: (id: string) => call<{ ok: true }>("DELETE", `/panels/${id}`),
  createPanelColumn: (panelId: string, input: ColumnInput) =>
    call<{ column: PanelColumn }>("POST", `/panels/${panelId}/columns`, input),
  updatePanelColumn: (panelId: string, colId: string, patch: ColumnPatchInput) =>
    call<{ column: PanelColumn }>("PATCH", `/panels/${panelId}/columns/${colId}`, patch),
  deletePanelColumn: (panelId: string, colId: string) =>
    call<{ ok: true }>("DELETE", `/panels/${panelId}/columns/${colId}`),
  createPanelCard: (panelId: string, input: CardInput) =>
    call<{ card: PanelCard }>("POST", `/panels/${panelId}/cards`, input),
  updatePanelCard: (panelId: string, cardId: string, patch: CardPatchInput) =>
    call<{ card: PanelCard }>("PATCH", `/panels/${panelId}/cards/${cardId}`, patch),
  deletePanelCard: (panelId: string, cardId: string) =>
    call<{ ok: true }>("DELETE", `/panels/${panelId}/cards/${cardId}`),
  usage: () => call<FileUsage>("GET", "/usage"),
  preview: (url: string) => call<LinkPreview>("POST", "/preview", { url }),
};

export const api: typeof realApi = IS_DEMO ? demoApi : realApi;
