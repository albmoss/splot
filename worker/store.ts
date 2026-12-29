import { inspirationBody } from "../shared/board.ts";
import { linkKey, linkTargets } from "../shared/links.ts";
import { mergeText } from "../shared/merge.ts";
import {
  isStructuredKind,
  isTableBody,
  parseFeedPage,
  parsePanelsPage,
  serializeFeedPage,
  serializePanelsPage,
  type FeedPageEntry,
  type PanelsPageCard,
  type PanelsPageColumn,
} from "../shared/pages.ts";
import { redactSecrets } from "../shared/secrets.ts";
import { appendBlock, DAY_MS, extractTags, matchesQuery, MAX_BODY, MAX_QUERY, noteTitle, privateBody, TRASH_DAYS } from "../shared/text.ts";
import {
  isIdeaCategory,
  isNoteKind,
  isPanelCardStyle,
  isPanelColor,
  isPanelLayout,
  MAX_CARD_DESC,
  MAX_CARD_TITLE,
  MAX_COLUMN_NAME,
  MAX_FEED_SUMMARY,
  MAX_FEED_TAG_LEN,
  MAX_FEED_TAGS,
  MAX_FEED_TITLE,
  MAX_FOLDER_NAME,
  MAX_IDEA_REASON,
  MAX_PANEL_NAME,
  MAX_SUBCATEGORY,
  PANEL_CARD_STYLES,
  PANEL_COLORS,
  PANEL_LAYOUTS,
  type ApiTokenInfo,
  type ApprovalMode,
  type FeedItem,
  type FolderChange,
  type FolderRecord,
  type Idea,
  type IdeaCategory,
  type IdeaRating,
  type NoteChange,
  type NoteKind,
  type NoteRecord,
  type NoteVersion,
  type Panel,
  type PanelCard,
  type PanelCardStyle,
  type PanelColor,
  type PanelColumn,
  type PanelLayout,
  type PanelWithData,
  type Proposal,
  type ProposalAction,
  type ProposalStatus,
  type SyncRequest,
  type SyncResponse,
  type TokenAccess,
  type TokenScope,
  type VersionReason,
} from "../shared/types.ts";

export interface Sql {
  all<T>(query: string, ...params: unknown[]): T[];
  run(query: string, ...params: unknown[]): void;
  tx<T>(fn: () => T): T;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    tags TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    edited_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    folder_id TEXT,
    kind TEXT NOT NULL DEFAULT 'note'
  )`,
  `CREATE INDEX IF NOT EXISTS notes_rev ON notes(rev)`,
  `CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS folders_rev ON folders(rev)`,
  `CREATE TABLE IF NOT EXISTS note_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id TEXT NOT NULL,
    body TEXT NOT NULL,
    kind TEXT,
    saved_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    reason TEXT NOT NULL,
    author TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS note_versions_note ON note_versions(note_id, id)`,
  `CREATE TABLE IF NOT EXISTS tombstones (id TEXT PRIMARY KEY, rev INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
  `INSERT OR IGNORE INTO counters (name, value) VALUES ('rev', 0)`,
  `CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY,
    device TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    renewed_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_attempts_ip ON login_attempts(ip, at)`,
  `CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `DROP TABLE IF EXISTS file_chunks`,
  `CREATE TABLE IF NOT EXISTS r2_usage (
    month TEXT NOT NULL,
    kind TEXT NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (month, kind)
  )`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS proposals (
    id TEXT PRIMARY KEY,
    token_id TEXT NOT NULL,
    token_name TEXT NOT NULL,
    note_id TEXT NOT NULL,
    action TEXT NOT NULL,
    payload TEXT NOT NULL,
    base_body TEXT NOT NULL,
    base_rev INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    decided_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS proposals_status ON proposals (status, created_at)`,
  `CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL DEFAULT 'inne',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    url TEXT,
    images TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL,
    token_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    rating TEXT,
    reason TEXT,
    rated_at INTEGER,
    promoted_note_id TEXT,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS ideas_created ON ideas (deleted_at, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS ideas_rating ON ideas (deleted_at, rating, rated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS feed_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT,
    summary TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    read INTEGER NOT NULL DEFAULT 0,
    read_at INTEGER,
    source TEXT NOT NULL DEFAULT 'owner',
    promoted_card_id TEXT,
    promoted_panel_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS feed_items_status ON feed_items (deleted_at, read, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS panels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    layout TEXT NOT NULL DEFAULT 'board',
    card_style TEXT NOT NULL DEFAULT 'rect',
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS panels_live ON panels (deleted_at, position)`,
  `CREATE TABLE IF NOT EXISTS panel_columns (
    id TEXT PRIMARY KEY,
    panel_id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'slate',
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS panel_columns_panel ON panel_columns (panel_id, deleted_at, position)`,
  `CREATE TABLE IF NOT EXISTS panel_cards (
    id TEXT PRIMARY KEY,
    panel_id TEXT NOT NULL,
    column_id TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT,
    description TEXT NOT NULL DEFAULT '',
    subcategory TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    position INTEGER NOT NULL DEFAULT 0,
    source_feed_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS panel_cards_panel ON panel_cards (panel_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS panel_cards_column ON panel_cards (column_id, deleted_at, position)`,
];

export const HIDDEN_TAG = "prywatne";
const DEFAULT_FOLDER_SQL =
  "(folder_id IS NULL OR NOT EXISTS (SELECT 1 FROM folders WHERE folders.id = notes.folder_id AND folders.deleted_at IS NULL))";

export const SNAPSHOT_GAP_MS = 10 * 60_000;
export const FILE_ORPHAN_GRACE_MS = DAY_MS;
export type R2OperationKind = "write" | "read";

export interface StoredFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
}
export const SESSION_TTL_MS = 400 * DAY_MS;
export const MAX_VERSIONS = 200;
const FUTURE_SKEW_MS = 60_000;
const LOGIN_WINDOW_MS = 15 * 60_000;
const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

interface NoteRow {
  id: string;
  body: string;
  pinned: number;
  tags: string;
  created_at: number;
  edited_at: number;
  updated_at: number;
  deleted_at: number | null;
  rev: number;
  updated_by: string;
  folder_id: string | null;
  kind: string;
}

interface FolderRow {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  rev: number;
}

export interface FolderSummary {
  id: string;
  name: string;
  count: number;
}

interface VersionRow {
  id: number;
  note_id: string;
  body: string;
  kind: NoteKind | null;
  saved_at: number;
  created_at: number;
  reason: VersionReason;
  author: string;
}

interface TokenRow {
  id: string;
  name: string;
  scope: TokenScope;
  created_at: number;
  last_used_at: number | null;
  folders: string | null;
  board: number;
  approval: ApprovalMode;
  ideas: number;
  feed: number;
  panels: number;
}

const TOKEN_COLUMNS = "id, name, scope, created_at, last_used_at, folders, board, approval, ideas, feed, panels";

export function effectiveToken(token: ApiTokenInfo): ApiTokenInfo {
  if (token.scope !== "full") return token;
  return { ...token, folders: null, board: true, ideas: true, feed: true, panels: true, approval: "none" };
}

function normalizeAccess(access: TokenAccess | undefined): TokenAccess | undefined {
  if (!access) return undefined;
  if ((access as Partial<ApiTokenInfo>).scope === "full") {
    return { folders: null, board: true, ideas: true, feed: true, panels: true };
  }
  return access;
}

function toToken(row: TokenRow, lastUsedAt = row.last_used_at): ApiTokenInfo {
  return effectiveToken({
    id: row.id,
    name: row.name,
    scope: row.scope,
    folders: row.folders === null ? null : (JSON.parse(row.folders) as (string | null)[]),
    board: row.board === 1,
    ideas: row.ideas !== 0,
    feed: row.feed !== 0,
    panels: row.panels !== 0,
    approval: row.approval,
    createdAt: row.created_at,
    lastUsedAt,
  });
}

interface IdeaRow {
  id: string;
  category: string;
  title: string;
  body: string;
  url: string | null;
  images: string;
  source: string;
  token_id: string;
  created_at: number;
  rating: string | null;
  reason: string | null;
  rated_at: number | null;
  promoted_note_id: string | null;
  deleted_at: number | null;
}

export interface IdeaQuery {
  category?: IdeaCategory;
  rating?: "unrated" | "rated" | IdeaRating;
  since?: number;
  q?: string;
  limit?: number;
}

export interface IdeaPatch {
  category?: IdeaCategory;
  title?: string;
  body?: string;
  url?: string | null;
  images?: string[];
}

function toIdea(row: IdeaRow): Idea {
  return {
    id: row.id,
    category: isIdeaCategory(row.category) ? row.category : "inne",
    title: row.title,
    body: row.body,
    url: row.url,
    images: JSON.parse(row.images) as string[],
    source: row.source,
    createdAt: row.created_at,
    rating: row.rating === "like" || row.rating === "dislike" ? row.rating : null,
    reason: row.reason,
    ratedAt: row.rated_at,
    promotedNoteId: row.promoted_note_id,
  };
}

interface ProposalRow {
  id: string;
  token_id: string;
  token_name: string;
  note_id: string;
  action: ProposalAction;
  payload: string;
  base_body: string;
  base_rev: number;
  created_at: number;
  status: ProposalStatus;
}

export interface ProposalPayload {
  body?: string;
  pinned?: boolean;
  deleted?: boolean;
  folderId?: string | null;
  kind?: NoteKind;
}

export interface AgentProposal {
  id: string;
  noteId: string;
  title: string;
  action: ProposalAction;
  status: ProposalStatus;
  createdAt: number;
}

export interface NoteQuery {
  q?: string;
  tag?: string;
  trash?: boolean;
  limit?: number;
  folder?: string | null;
  kind?: NoteKind;
  redact?: boolean;
}

export interface NotePatch {
  body?: string;
  append?: string;
  pinned?: boolean;
  deleted?: boolean;
  folderId?: string | null;
  kind?: NoteKind;
  baseRev?: number;
}

export function folderName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= MAX_FOLDER_NAME ? name : null;
}

export type InputError = { error: string; maxLength?: number; allowed?: readonly string[] };

export function isInputError(value: unknown): value is InputError {
  return typeof value === "object" && value !== null && typeof (value as { error?: unknown }).error === "string";
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function normalizeLinkUrl(value: unknown): string | null | "invalid" {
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

export function normalizeTags(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  const list: unknown[] | null = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : null;
  if (!list) return null;
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") return null;
    const tag = item.trim().replace(/^#+/, "").trim().toLowerCase().slice(0, MAX_FEED_TAG_LEN).trim();
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_FEED_TAGS) break;
  }
  return out;
}

export function plainSummary(markdown: string, max = 200): string {
  const withoutHeadings = markdown.replace(/^[ \t]*#{1,6}[ \t]+.*$/gm, "").trim();
  const source = withoutHeadings || markdown;
  const text = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, " ")
    .replace(/^[ \t]*(?:>[ \t]?)+/gm, "")
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+)/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function readText(value: unknown, field: string, max: number, required: boolean): string | undefined | InputError {
  if (value === undefined) return required ? { error: `${field}_required` } : undefined;
  if (value === null && !required) return "";
  if (typeof value !== "string") return { error: `invalid_${field}` };
  const trimmed = value.trim();
  if (required && !trimmed) return { error: `${field}_required` };
  if (trimmed.length > max) return { error: `${field}_too_long`, maxLength: max };
  return trimmed;
}

function readPosition(value: unknown): number | undefined | InputError {
  if (value === undefined) return undefined;
  return Number.isInteger(value) && (value as number) >= 0 ? (value as number) : { error: "invalid_position" };
}

export interface FeedPatch {
  title?: string;
  url?: string | null;
  summary?: string;
  tags?: string[];
  read?: boolean;
}

export interface FeedCreate extends FeedPatch {
  title: string;
}

export function parseFeedInput(body: Record<string, unknown>, create: true): FeedCreate | InputError;
export function parseFeedInput(body: Record<string, unknown>, create: false): FeedPatch | InputError;
export function parseFeedInput(body: Record<string, unknown>, create: boolean): FeedPatch | InputError {
  const out: FeedPatch = {};
  const title = readText(body.title, "title", MAX_FEED_TITLE, create || body.title !== undefined);
  if (isInputError(title)) return title;
  if (title !== undefined) out.title = title;
  if (body.url !== undefined) {
    const url = normalizeLinkUrl(body.url);
    if (url === "invalid") return { error: "invalid_url" };
    out.url = url;
  }
  if (body.summary !== undefined && body.summary !== null) {
    if (typeof body.summary !== "string") return { error: "invalid_summary" };
    const summary = body.summary.trim();
    if (summary.length > MAX_FEED_SUMMARY) return { error: "summary_too_long", maxLength: MAX_FEED_SUMMARY };
    out.summary = summary;
  } else if (body.summary === null) out.summary = "";
  if (body.tags !== undefined) {
    const tags = normalizeTags(body.tags);
    if (!tags) return { error: "invalid_tags" };
    out.tags = tags;
  }
  if (body.read !== undefined) {
    if (typeof body.read !== "boolean") return { error: "invalid_read" };
    out.read = body.read;
  }
  return out;
}

export interface ColumnPatch {
  name?: string;
  color?: PanelColor;
  position?: number;
}

export interface ColumnCreate extends ColumnPatch {
  id?: string;
  name: string;
}

export function parseColumnInput(body: Record<string, unknown>, create: true): ColumnCreate | InputError;
export function parseColumnInput(body: Record<string, unknown>, create: false): ColumnPatch | InputError;
export function parseColumnInput(body: Record<string, unknown>, create: boolean): ColumnPatch | InputError {
  const out: ColumnPatch = {};
  const name = readText(body.name, "name", MAX_COLUMN_NAME, create || body.name !== undefined);
  if (isInputError(name)) return name;
  if (name !== undefined) out.name = name;
  if (body.color !== undefined) {
    if (!isPanelColor(body.color)) return { error: "invalid_color", allowed: PANEL_COLORS };
    out.color = body.color;
  }
  const position = readPosition(body.position);
  if (isInputError(position)) return position;
  if (position !== undefined) out.position = position;
  return out;
}

export interface PanelPatch {
  name?: string;
  layout?: PanelLayout;
  cardStyle?: PanelCardStyle;
  position?: number;
}

export interface PanelCreate extends PanelPatch {
  id?: string;
  name: string;
  columns?: ColumnCreate[];
}

const MAX_INITIAL_COLUMNS = 50;

export function parsePanelInput(body: Record<string, unknown>, create: true): PanelCreate | InputError;
export function parsePanelInput(body: Record<string, unknown>, create: false): PanelPatch | InputError;
export function parsePanelInput(body: Record<string, unknown>, create: boolean): PanelPatch | PanelCreate | InputError {
  const out: PanelPatch & { columns?: ColumnCreate[] } = {};
  const name = readText(body.name, "name", MAX_PANEL_NAME, create || body.name !== undefined);
  if (isInputError(name)) return name;
  if (name !== undefined) out.name = name;
  if (body.layout !== undefined) {
    if (!isPanelLayout(body.layout)) return { error: "invalid_layout", allowed: PANEL_LAYOUTS };
    out.layout = body.layout;
  }
  if (body.cardStyle !== undefined) {
    if (!isPanelCardStyle(body.cardStyle)) return { error: "invalid_card_style", allowed: PANEL_CARD_STYLES };
    out.cardStyle = body.cardStyle;
  }
  const position = readPosition(body.position);
  if (isInputError(position)) return position;
  if (position !== undefined) out.position = position;
  if (create && body.columns !== undefined) {
    if (!Array.isArray(body.columns) || body.columns.length > MAX_INITIAL_COLUMNS) return { error: "invalid_columns" };
    const columns: ColumnCreate[] = [];
    for (const raw of body.columns) {
      const record = typeof raw === "string" ? { name: raw } : asRecord(raw);
      if (!record) return { error: "invalid_columns" };
      const column = parseColumnInput(record, true);
      if (isInputError(column)) return column;
      columns.push({ name: column.name, ...(column.color ? { color: column.color } : {}) });
    }
    out.columns = columns;
  }
  return out;
}

export interface CardPatch {
  columnId?: string;
  title?: string;
  url?: string | null;
  description?: string;
  subcategory?: string;
  tags?: string[];
  position?: number;
}

export interface CardCreate extends CardPatch {
  id?: string;
  columnId: string;
  title: string;
  sourceFeedId?: string | null;
}

export function parseCardInput(body: Record<string, unknown>, create: boolean): CardPatch | InputError {
  const out: CardPatch = {};
  if (body.columnId !== undefined) {
    if (typeof body.columnId !== "string" || !body.columnId.trim()) return { error: "invalid_column" };
    out.columnId = body.columnId.trim();
  }
  const title = readText(body.title, "title", MAX_CARD_TITLE, create || body.title !== undefined);
  if (isInputError(title)) return title;
  if (title !== undefined) out.title = title;
  if (body.url !== undefined) {
    const url = normalizeLinkUrl(body.url);
    if (url === "invalid") return { error: "invalid_url" };
    out.url = url;
  }
  const description = readText(body.description, "description", MAX_CARD_DESC, false);
  if (isInputError(description)) return description;
  if (description !== undefined) out.description = description;
  const subcategory = readText(body.subcategory, "subcategory", MAX_SUBCATEGORY, false);
  if (isInputError(subcategory)) return subcategory;
  if (subcategory !== undefined) out.subcategory = subcategory;
  if (body.tags !== undefined) {
    const tags = normalizeTags(body.tags);
    if (!tags) return { error: "invalid_tags" };
    out.tags = tags;
  }
  const position = readPosition(body.position);
  if (isInputError(position)) return position;
  if (position !== undefined) out.position = position;
  return out;
}

export interface FeedQuery {
  status?: "unread" | "read" | "all";
  tag?: string;
  since?: number;
  q?: string;
  limit?: number;
}

export interface PromoteFeedOptions {
  panelId?: string;
  columnId?: string;
  panel?: string;
  column?: string;
  subcategory?: string;
  description?: string;
}

export function parsePromoteInput(body: Record<string, unknown>): PromoteFeedOptions | InputError {
  const out: PromoteFeedOptions = {};
  for (const key of ["panelId", "columnId", "panel", "column"] as const) {
    if (body[key] !== undefined && body[key] !== null) {
      if (typeof body[key] !== "string") return { error: `invalid_${key}` };
      const trimmed = body[key].trim();
      if (trimmed) out[key] = trimmed;
    }
  }
  const description = readText(body.description, "description", MAX_CARD_DESC, false);
  if (isInputError(description)) return description;
  if (description !== undefined) out.description = description;
  const subcategory = readText(body.subcategory, "subcategory", MAX_SUBCATEGORY, false);
  if (isInputError(subcategory)) return subcategory;
  if (subcategory !== undefined) out.subcategory = subcategory;
  return out;
}

export type PromoteFeedResult = { item: FeedItem; card: PanelCard; panel: Panel; column: PanelColumn };

export const DEFAULT_PANEL_NAME = "Linki";
export const DEFAULT_PANEL_COLUMNS: readonly { name: string; color: PanelColor }[] = [
  { name: "design", color: "purple" },
  { name: "ai", color: "blue" },
  { name: "nauka", color: "teal" },
  { name: "seo", color: "green" },
  { name: "cv i praca", color: "indigo" },
  { name: "studia", color: "coral" },
];

interface FeedRow {
  id: string;
  title: string;
  url: string | null;
  summary: string;
  tags: string;
  read: number;
  read_at: number | null;
  source: string;
  promoted_card_id: string | null;
  promoted_panel_id: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface PanelRow {
  id: string;
  name: string;
  layout: string;
  card_style: string;
  position: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface ColumnRow {
  id: string;
  panel_id: string;
  name: string;
  color: string;
  position: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface CardRow {
  id: string;
  panel_id: string;
  column_id: string;
  title: string;
  url: string | null;
  description: string;
  subcategory: string;
  tags: string;
  position: number;
  source_feed_id: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

function toFeed(row: FeedRow): FeedItem {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    summary: row.summary,
    tags: JSON.parse(row.tags) as string[],
    read: row.read === 1,
    readAt: row.read_at,
    source: row.source,
    promotedCardId: row.promoted_card_id,
    promotedPanelId: row.promoted_panel_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toPanel(row: PanelRow): Panel {
  return {
    id: row.id,
    name: row.name,
    layout: isPanelLayout(row.layout) ? row.layout : "board",
    cardStyle: isPanelCardStyle(row.card_style) ? row.card_style : "rect",
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toColumn(row: ColumnRow): PanelColumn {
  return {
    id: row.id,
    panelId: row.panel_id,
    name: row.name,
    color: isPanelColor(row.color) ? row.color : "slate",
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toCard(row: CardRow): PanelCard {
  return {
    id: row.id,
    panelId: row.panel_id,
    columnId: row.column_id,
    title: row.title,
    url: row.url,
    description: row.description,
    subcategory: row.subcategory,
    tags: JSON.parse(row.tags) as string[],
    position: row.position,
    sourceFeedId: row.source_feed_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function pickRef<T extends { id: string; name: string }>(rows: T[], ref: string): string | "not_found" | "ambiguous" {
  const value = ref.trim();
  if (!value) return "not_found";
  const exact = rows.find((r) => r.id === value);
  if (exact) return exact.id;
  const lower = value.toLowerCase();
  const named = rows.filter((r) => r.name.trim().toLowerCase() === lower);
  if (named.length) return named.length > 1 ? "ambiguous" : named[0].id;
  if (lower.length < 6 || !/^[0-9a-f-]+$/.test(lower)) return "not_found";
  const prefixed = rows.filter((r) => r.id.startsWith(lower));
  if (prefixed.length === 0) return "not_found";
  return prefixed.length > 1 ? "ambiguous" : prefixed[0].id;
}

function toRecord(row: NoteRow): NoteRecord {
  return {
    id: row.id,
    body: row.body,
    pinned: row.pinned === 1,
    tags: JSON.parse(row.tags) as string[],
    createdAt: row.created_at,
    editedAt: row.edited_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    rev: row.rev,
    updatedBy: row.updated_by,
    folderId: row.folder_id,
    kind: isNoteKind(row.kind) ? row.kind : "note",
  };
}

function toFolder(row: FolderRow): FolderRecord {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    rev: row.rev,
  };
}

function toVersion(row: VersionRow): NoteVersion {
  return {
    id: row.id,
    noteId: row.note_id,
    body: row.body,
    savedAt: row.saved_at,
    createdAt: row.created_at,
    reason: row.reason,
    author: row.author,
  };
}

function isValidChange(c: NoteChange): boolean {
  return (
    typeof c?.id === "string" &&
    ID_PATTERN.test(c.id) &&
    typeof c.body === "string" &&
    c.body.length <= MAX_BODY &&
    typeof c.pinned === "boolean" &&
    Number.isFinite(c.createdAt) &&
    Number.isFinite(c.editedAt) &&
    Number.isFinite(c.updatedAt) &&
    (c.deletedAt === null || Number.isFinite(c.deletedAt)) &&
    Number.isInteger(c.baseRev) &&
    (c.folderId === undefined || c.folderId === null || (typeof c.folderId === "string" && ID_PATTERN.test(c.folderId))) &&
    (c.kind === undefined || isNoteKind(c.kind))
  );
}

function isValidFolder(f: FolderChange): boolean {
  return (
    typeof f?.id === "string" &&
    ID_PATTERN.test(f.id) &&
    folderName(f.name) !== null &&
    Number.isFinite(f.createdAt) &&
    Number.isFinite(f.updatedAt) &&
    (f.deletedAt === null || Number.isFinite(f.deletedAt))
  );
}

export class Store {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
    for (const statement of SCHEMA) sql.run(statement);
    const columns = new Set(sql.all<{ name: string }>("PRAGMA table_info(notes)").map((column) => column.name));
    if (!columns.has("folder_id")) sql.run("ALTER TABLE notes ADD COLUMN folder_id TEXT");
    if (!columns.has("kind")) sql.run("ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'note'");
    const versionColumns = sql.all<{ name: string }>("PRAGMA table_info(note_versions)");
    if (!versionColumns.some(column => column.name === "kind")) sql.run("ALTER TABLE note_versions ADD COLUMN kind TEXT");
    const tokenColumns = new Set(sql.all<{ name: string }>("PRAGMA table_info(api_tokens)").map((column) => column.name));
    if (!tokenColumns.has("folders")) sql.run("ALTER TABLE api_tokens ADD COLUMN folders TEXT");
    if (!tokenColumns.has("board")) sql.run("ALTER TABLE api_tokens ADD COLUMN board INTEGER NOT NULL DEFAULT 1");
    if (!tokenColumns.has("approval")) sql.run("ALTER TABLE api_tokens ADD COLUMN approval TEXT NOT NULL DEFAULT 'none'");
    if (!tokenColumns.has("ideas")) sql.run("ALTER TABLE api_tokens ADD COLUMN ideas INTEGER NOT NULL DEFAULT 1");
    if (!tokenColumns.has("feed")) sql.run("ALTER TABLE api_tokens ADD COLUMN feed INTEGER NOT NULL DEFAULT 1");
    if (!tokenColumns.has("panels")) sql.run("ALTER TABLE api_tokens ADD COLUMN panels INTEGER NOT NULL DEFAULT 1");
  }

  currentRev(): number {
    return this.sql.all<{ value: number }>("SELECT value FROM counters WHERE name = 'rev'")[0].value;
  }

  private nextRev(): number {
    this.sql.run("UPDATE counters SET value = value + 1 WHERE name = 'rev'");
    return this.currentRev();
  }

  private row(id: string): NoteRow | undefined {
    return this.sql.all<NoteRow>("SELECT * FROM notes WHERE id = ?", id)[0];
  }

  private isPurged(id: string): boolean {
    return this.sql.all("SELECT 1 FROM tombstones WHERE id = ?", id).length > 0;
  }

  private addVersion(row: Pick<NoteRow, "id" | "body" | "kind" | "edited_at" | "updated_by">, reason: VersionReason, now: number) {
    if (!row.body.trim()) return;
    this.sql.run(
      "INSERT INTO note_versions (note_id, body, kind, saved_at, created_at, reason, author) VALUES (?, ?, ?, ?, ?, ?, ?)",
      row.id,
      row.body,
      row.kind,
      row.edited_at,
      now,
      reason,
      row.updated_by,
    );
    this.sql.run(
      `DELETE FROM note_versions WHERE note_id = ? AND id <= (
         SELECT id FROM note_versions WHERE note_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?
       )`,
      row.id,
      row.id,
      MAX_VERSIONS,
    );
  }

  private maybeSnapshot(existing: NoteRow, author: string, now: number) {
    const last = this.sql.all<{ created_at: number }>(
      "SELECT created_at FROM note_versions WHERE note_id = ? ORDER BY id DESC LIMIT 1",
      existing.id,
    )[0];
    const reference = last?.created_at ?? existing.created_at;
    if (existing.updated_by !== author || now - reference >= SNAPSHOT_GAP_MS) {
      this.addVersion(existing, "auto", now);
    }
  }

  private write(row: Omit<NoteRow, "rev" | "tags">): NoteRow {
    const rev = this.nextRev();
    const tags = JSON.stringify(extractTags(row.body));
    const folderId = row.kind === "inspiration" ? null : row.folder_id;
    this.sql.run(
      `INSERT INTO notes (id, body, pinned, tags, created_at, edited_at, updated_at, deleted_at, rev, updated_by, folder_id, kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET body = excluded.body, pinned = excluded.pinned, tags = excluded.tags,
         edited_at = excluded.edited_at, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
         rev = excluded.rev, updated_by = excluded.updated_by, folder_id = excluded.folder_id, kind = excluded.kind`,
      row.id,
      row.body,
      row.pinned,
      tags,
      row.created_at,
      row.edited_at,
      row.updated_at,
      row.deleted_at,
      rev,
      row.updated_by,
      folderId,
      row.kind,
    );
    return { ...row, folder_id: folderId, tags, rev };
  }

  private folderRow(id: string): FolderRow | undefined {
    return this.sql.all<FolderRow>("SELECT * FROM folders WHERE id = ?", id)[0];
  }

  private writeFolder(row: Omit<FolderRow, "rev">): FolderRow {
    const rev = this.nextRev();
    this.sql.run(
      `INSERT INTO folders (id, name, created_at, updated_at, deleted_at, rev) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at, rev = excluded.rev`,
      row.id,
      row.name,
      row.created_at,
      row.updated_at,
      row.deleted_at,
      rev,
    );
    return { ...row, rev };
  }

  private applyFolder(f: FolderChange, now: number) {
    const ceiling = now + FUTURE_SKEW_MS;
    const existing = this.folderRow(f.id);
    const updatedAt = Math.min(f.updatedAt, ceiling);
    if (existing && updatedAt <= existing.updated_at) return;
    this.writeFolder({
      id: f.id,
      name: folderName(f.name) ?? "",
      created_at: existing?.created_at ?? Math.min(f.createdAt, ceiling),
      updated_at: updatedAt,
      deleted_at: f.deletedAt === null ? null : Math.min(f.deletedAt, ceiling),
    });
  }

  private applyChange(c: NoteChange, author: string, now: number, merge: boolean): boolean {
    if (this.isPurged(c.id)) return false;
    const ceiling = now + FUTURE_SKEW_MS;
    const existing = this.row(c.id);
    const next = {
      id: c.id,
      body: c.body,
      pinned: c.pinned ? 1 : 0,
      created_at: Math.min(c.createdAt, ceiling),
      edited_at: Math.min(c.editedAt, ceiling),
      updated_at: Math.min(c.updatedAt, ceiling),
      deleted_at:
        c.deletedAt === null || c.deletedAt === existing?.deleted_at
          ? c.deletedAt
          : Math.min(Math.max(c.deletedAt, now - DAY_MS), ceiling),
      updated_by: author,
      folder_id: c.folderId === undefined ? (existing?.folder_id ?? null) : c.folderId,
      kind: c.kind ?? existing?.kind ?? "note",
    };
    if (!existing) {
      this.write(next);
      return true;
    }
    const fastForward = c.baseRev === existing.rev;
    if (merge && !fastForward) return false;
    if (fastForward || next.updated_at > existing.updated_at) {
      if (c.body !== existing.body || next.kind !== existing.kind) {
        if (!fastForward) this.addVersion(existing, "conflict", now);
        else if (next.kind !== existing.kind || (next.kind === "note" && isTableBody(existing.body) !== isTableBody(next.body))) {
          this.addVersion(existing, "auto", now);
        }
        else this.maybeSnapshot(existing, author, now);
      }
      this.write({
        ...next,
        created_at: existing.created_at,
        updated_at: Math.max(next.updated_at, existing.updated_at + 1),
      });
      return true;
    }
    if (c.body !== existing.body || next.kind !== existing.kind) this.addVersion(next, "conflict", now);
    return false;
  }

  sync(req: SyncRequest, author: string, now: number): SyncResponse {
    return this.sql.tx(() => {
      const pushed: string[] = [];
      const applied: string[] = [];
      for (const change of req.changes ?? []) {
        if (!isValidChange(change)) continue;
        if (this.applyChange(change, author, now, req.merge === true)) applied.push(change.id);
        pushed.push(change.id);
      }
      const pushedFolders: string[] = [];
      for (const folder of Array.isArray(req.folders) ? req.folders : []) {
        if (!isValidFolder(folder)) continue;
        this.applyFolder(folder, now);
        pushedFolders.push(folder.id);
      }
      const since = Number.isInteger(req.since) ? req.since : 0;
      const rows = this.sql.all<NoteRow>("SELECT * FROM notes WHERE rev > ? ORDER BY rev", since);
      const seen = new Set(rows.map((r) => r.id));
      const purged = this.sql.all<{ id: string }>("SELECT id FROM tombstones WHERE rev > ?", since).map((r) => r.id);
      const purgedSet = new Set(purged);
      for (const id of pushed) {
        if (seen.has(id)) continue;
        const row = this.row(id);
        if (row) rows.push(row);
        else if (!purgedSet.has(id) && this.isPurged(id)) purged.push(id);
      }
      const folderRows = this.sql.all<FolderRow>("SELECT * FROM folders WHERE rev > ? ORDER BY rev", since);
      const seenFolders = new Set(folderRows.map((r) => r.id));
      for (const id of pushedFolders) {
        if (seenFolders.has(id)) continue;
        const row = this.folderRow(id);
        if (row) {
          folderRows.push(row);
          seenFolders.add(id);
        }
      }
      return {
        rev: this.currentRev(),
        notes: rows.map(toRecord),
        purged,
        applied,
        folders: folderRows.map(toFolder),
      };
    });
  }

  private scopeWhere(rawAccess: TokenAccess | undefined, params: unknown[]): string {
    const access = normalizeAccess(rawAccess);
    if (!access) return "1";
    const parts = [`NOT EXISTS (SELECT 1 FROM json_each(notes.tags) WHERE value = '${HIDDEN_TAG}')`];
    if (access.folders === null) {
      if (!access.board) parts.push("kind != 'inspiration'");
    } else {
      const ids = access.folders.filter((f): f is string => f !== null);
      const folder: string[] = [];
      if (ids.length) {
        folder.push(`folder_id IN (${ids.map(() => "?").join(", ")})`);
        params.push(...ids);
      }
      if (access.folders.includes(null)) folder.push(DEFAULT_FOLDER_SQL);
      parts.push(`(${access.board ? "kind = 'inspiration'" : "0"} OR (kind != 'inspiration' AND (${folder.join(" OR ") || "0"})))`);
    }
    return parts.join(" AND ");
  }

  getNote(id: string, access?: TokenAccess): NoteRecord | null {
    const params: unknown[] = [id];
    const scope = this.scopeWhere(access, params);
    const row = this.sql.all<NoteRow>(`SELECT * FROM notes WHERE id = ? AND ${scope}`, ...params)[0];
    return row ? toRecord(row) : null;
  }

  resolveNoteId(ref: string, access?: TokenAccess): string | "not_found" | "ambiguous" {
    const id = ref.trim().toLowerCase();
    if (!/^[0-9a-f-]{6,36}$/.test(id)) return "not_found";
    const params: unknown[] = [`${id}%`];
    const scope = this.scopeWhere(access, params);
    const rows = this.sql.all<{ id: string }>(`SELECT id FROM notes WHERE id LIKE ? AND ${scope} LIMIT 2`, ...params);
    if (rows.length === 0) return "not_found";
    return rows.length > 1 ? "ambiguous" : rows[0].id;
  }

  listNotes(query: NoteQuery = {}, access?: TokenAccess): NoteRecord[] | "unknown_folder" {
    if (typeof query.folder === "string" && !this.isLiveFolder(query.folder)) return "unknown_folder";
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 100) || 100, 1), 500);
    const tag = query.tag?.replace(/^#/, "").toLowerCase().slice(0, MAX_QUERY);
    const q = query.q?.trim().slice(0, MAX_QUERY);
    const where = [`deleted_at IS ${query.trash ? "NOT NULL" : "NULL"}`];
    const params: unknown[] = [];
    if (tag) {
      where.push("EXISTS (SELECT 1 FROM json_each(notes.tags) WHERE value = ?)");
      params.push(tag);
    }
    if (query.folder === null) {
      where.push(`kind != 'inspiration' AND ${DEFAULT_FOLDER_SQL}`);
    } else if (query.folder !== undefined) {
      where.push("folder_id = ?");
      params.push(query.folder);
    }
    if (query.kind) {
      where.push("kind = ?");
      params.push(query.kind);
    }
    where.push(this.scopeWhere(access, params));
    const order = `ORDER BY pinned DESC, edited_at DESC`;
    if (!q) {
      return this.sql
        .all<NoteRow>(`SELECT * FROM notes WHERE ${where.join(" AND ")} ${order} LIMIT ?`, ...params, limit)
        .map(toRecord);
    }
    const ids = this.sql.all<{ id: string }>(`SELECT id FROM notes WHERE ${where.join(" AND ")} ${order}`, ...params);
    const notes: NoteRecord[] = [];
    for (const { id } of ids) {
      const row = this.row(id);
      if (row && matchesQuery(query.redact ? redactSecrets(row.body) : row.body, q)) notes.push(toRecord(row));
      if (notes.length >= limit) break;
    }
    return notes;
  }

  backlinks(title: string, access?: TokenAccess): NoteRecord[] {
    const key = linkKey(title);
    if (!key) return [];
    const params: unknown[] = [];
    const scope = this.scopeWhere(access, params);
    return this.sql
      .all<NoteRow>(
        `SELECT * FROM notes WHERE deleted_at IS NULL AND (instr(body, '[[') > 0 OR instr(body, '\\[\\[') > 0) AND ${scope} ORDER BY edited_at DESC`,
        ...params,
      )
      .filter((row) => linkTargets(row.body).includes(key))
      .map(toRecord);
  }

  listTags(access?: TokenAccess): { tag: string; count: number }[] {
    const params: unknown[] = [];
    const scope = this.scopeWhere(access, params);
    return this.sql.all<{ tag: string; count: number }>(
      `SELECT j.value AS tag, COUNT(*) AS count FROM notes, json_each(notes.tags) AS j
       WHERE notes.deleted_at IS NULL AND ${scope} GROUP BY j.value ORDER BY j.value`,
      ...params,
    );
  }

  listFolders(rawAccess?: TokenAccess): FolderSummary[] {
    const access = normalizeAccess(rawAccess);
    const params: unknown[] = [];
    const scope = this.scopeWhere(access, params);
    const folders = this.sql.all<FolderSummary>(
      `SELECT f.id, f.name, (SELECT COUNT(*) FROM notes WHERE notes.folder_id = f.id AND notes.deleted_at IS NULL AND ${scope}) AS count
       FROM folders AS f WHERE f.deleted_at IS NULL ORDER BY f.created_at, f.id`,
      ...params,
    );
    return access?.folders ? folders.filter((f) => access.folders?.includes(f.id)) : folders;
  }

  liveFolderIds(): Set<string> {
    return new Set(this.sql.all<{ id: string }>("SELECT id FROM folders WHERE deleted_at IS NULL").map((r) => r.id));
  }

  folderNames(): Map<string, string> {
    return new Map(this.sql.all<{ id: string; name: string }>("SELECT id, name FROM folders WHERE deleted_at IS NULL").map((r) => [r.id, r.name]));
  }

  resolveFolder(ref: string): string | "unknown_folder" | "ambiguous" {
    const value = ref.trim();
    const exact = this.sql.all<{ id: string }>("SELECT id FROM folders WHERE deleted_at IS NULL AND id = ?", value);
    if (exact.length) return exact[0].id;
    const lower = value.toLowerCase();
    const matches = [...this.folderNames()].filter(
      ([id, name]) => name.toLowerCase() === lower || (lower.length >= 6 && /^[0-9a-f-]+$/.test(lower) && id.startsWith(lower)),
    );
    if (matches.length === 0) return "unknown_folder";
    return matches.length > 1 ? "ambiguous" : matches[0][0];
  }

  inScope(kind: NoteKind, folderId: string | null, rawAccess: TokenAccess): boolean {
    const access = normalizeAccess(rawAccess)!;
    if (kind === "inspiration") return access.board;
    if (access.folders === null) return true;
    if (folderId !== null && this.isLiveFolder(folderId)) return access.folders.includes(folderId);
    return access.folders.includes(null);
  }

  fileVisible(fileId: string, rawAccess: TokenAccess): boolean {
    const access = normalizeAccess(rawAccess)!;
    const params: unknown[] = [fileId];
    const scope = this.scopeWhere(access, params);
    if (this.sql.all(`SELECT 1 FROM notes WHERE deleted_at IS NULL AND instr(body, ?) > 0 AND ${scope} LIMIT 1`, ...params).length > 0) {
      return true;
    }
    if (access.ideas ?? true) {
      return (
        this.sql.all(
          "SELECT 1 FROM ideas WHERE deleted_at IS NULL AND (instr(images, ?) > 0 OR instr(body, ?) > 0) LIMIT 1",
          fileId,
          fileId,
        ).length > 0
      );
    }
    return false;
  }

  private isLiveFolder(id: string): boolean {
    return this.sql.all("SELECT 1 FROM folders WHERE id = ? AND deleted_at IS NULL", id).length > 0;
  }

  createFolder(name: string, now: number, id: string): FolderRecord {
    return this.sql.tx(() =>
      toFolder(this.writeFolder({ id, name, created_at: now, updated_at: now, deleted_at: null })),
    );
  }

  renameFolder(id: string, name: string, now: number): FolderRecord | null {
    return this.sql.tx(() => {
      const existing = this.folderRow(id);
      if (!existing || existing.deleted_at !== null) return null;
      if (existing.name === name) return toFolder(existing);
      return toFolder(
        this.writeFolder({
          id: existing.id,
          name,
          created_at: existing.created_at,
          updated_at: Math.max(now, existing.updated_at + 1),
          deleted_at: null,
        }),
      );
    });
  }

  deleteFolder(id: string, now: number, author = "agent"): boolean {
    return this.sql.tx(() => {
      const existing = this.folderRow(id);
      if (!existing || existing.deleted_at !== null) return false;
      this.writeFolder({
        id: existing.id,
        name: existing.name,
        created_at: existing.created_at,
        updated_at: Math.max(now, existing.updated_at + 1),
        deleted_at: now,
      });
      const notes = this.sql.all<NoteRow>("SELECT * FROM notes WHERE folder_id = ? AND deleted_at IS NULL", id);
      for (const note of notes) {
        this.write({
          id: note.id,
          body: note.body,
          pinned: 0,
          created_at: note.created_at,
          edited_at: note.edited_at,
          updated_at: Math.max(now, note.updated_at + 1),
          deleted_at: now,
          updated_by: author,
          folder_id: note.folder_id,
          kind: note.kind,
        });
      }
      return true;
    });
  }

  createNote(
    body: string,
    pinned: boolean,
    folderId: string | null,
    kind: NoteKind,
    author: string,
    now: number,
    id: string,
  ): NoteRecord | "unknown_folder" {
    return this.sql.tx(() => {
      if (kind !== "inspiration" && folderId !== null && !this.isLiveFolder(folderId)) return "unknown_folder";
      return toRecord(
        this.write({
          id,
          body,
          pinned: pinned ? 1 : 0,
          created_at: now,
          edited_at: now,
          updated_at: now,
          deleted_at: null,
          updated_by: author,
          folder_id: folderId,
          kind,
        }),
      );
    });
  }

  updateNote(
    id: string,
    patch: NotePatch,
    author: string,
    now: number,
  ): NoteRecord | "not_found" | "too_large" | "in_trash" | "unknown_folder" | "conflict" {
    return this.sql.tx(() => {
      const existing = this.row(id);
      if (!existing) return "not_found";
      if (patch.baseRev !== undefined && patch.baseRev !== existing.rev) return "conflict";
      const kind = patch.kind ?? existing.kind;
      if (kind !== "inspiration" && typeof patch.folderId === "string" && !this.isLiveFolder(patch.folderId)) return "unknown_folder";
      let body = existing.body;
      if (typeof patch.body === "string") body = patch.body;
      if (typeof patch.append === "string" && patch.append) body = appendBlock(body, patch.append);
      if (body.length > MAX_BODY) return "too_large";
      const bodyChanged = body !== existing.body;
      const deletedAt =
        patch.deleted === undefined ? existing.deleted_at : patch.deleted ? (existing.deleted_at ?? now) : null;
      if (bodyChanged && deletedAt !== null) return "in_trash";
      const pinned = patch.pinned === undefined ? existing.pinned : patch.pinned ? 1 : 0;
      const folderId = kind === "inspiration" ? null : patch.folderId === undefined ? existing.folder_id : patch.folderId;
      if (
        !bodyChanged &&
        deletedAt === existing.deleted_at &&
        pinned === existing.pinned &&
        folderId === existing.folder_id &&
        kind === existing.kind
      ) {
        return toRecord(existing);
      }
      if (bodyChanged || kind !== existing.kind) {
        this.addVersion(existing, "agent", now);
      }
      return toRecord(
        this.write({
          id,
          body,
          pinned,
          created_at: existing.created_at,
          edited_at: bodyChanged ? now : existing.edited_at,
          updated_at: Math.max(now, existing.updated_at + 1),
          deleted_at: deletedAt,
          updated_by: author,
          folder_id: folderId,
          kind,
        }),
      );
    });
  }

  listVersions(noteId: string): NoteVersion[] {
    return this.sql
      .all<VersionRow>("SELECT * FROM note_versions WHERE note_id = ? ORDER BY id DESC LIMIT 200", noteId)
      .map(toVersion);
  }

  restoreVersion(noteId: string, versionId: number, author: string, now: number): NoteRecord | null {
    return this.sql.tx(() => {
      const existing = this.row(noteId);
      const version = this.sql.all<VersionRow>(
        "SELECT * FROM note_versions WHERE id = ? AND note_id = ?",
        versionId,
        noteId,
      )[0];
      if (!existing || !version) return null;
      this.addVersion(existing, "restore", now);
      // Versions saved before page conversion had no kind column.
      const legacyKind = /```splot-(feed|panels|gallery)\s*\n[\s\S]*?\n```/.exec(version.body)?.[1];
      const restoredKind = version.kind ?? (isNoteKind(legacyKind) ? legacyKind : isStructuredKind(existing.kind) ? "note" : existing.kind);
      return toRecord(
        this.write({
          id: noteId,
          body: version.body,
          pinned: existing.pinned,
          created_at: existing.created_at,
          edited_at: now,
          updated_at: Math.max(now, existing.updated_at + 1),
          deleted_at: existing.deleted_at,
          updated_by: author,
          folder_id: existing.folder_id,
          kind: restoredKind,
        }),
      );
    });
  }

  private purge(id: string) {
    const row = this.row(id);
    if (row?.kind === "feed" && JSON.parse(row.tags).includes(HIDDEN_TAG)) {
      const ids = parseFeedPage(row.body).items.map((item) => item.id);
      this.sql.run(
        "UPDATE feed_items SET deleted_at = ? WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))",
        row.deleted_at, JSON.stringify(ids),
      );
    }
    this.sql.run("DELETE FROM notes WHERE id = ?", id);
    this.sql.run("DELETE FROM note_versions WHERE note_id = ?", id);
    this.sql.run("INSERT OR REPLACE INTO tombstones (id, rev) VALUES (?, ?)", id, this.nextRev());
  }

  purgeNote(id: string): boolean {
    return this.sql.tx(() => {
      const row = this.row(id);
      if (!row || row.deleted_at === null) return false;
      this.purge(id);
      return true;
    });
  }

  emptyTrash(): number {
    return this.sql.tx(() => {
      const ids = this.sql.all<{ id: string }>("SELECT id FROM notes WHERE deleted_at IS NOT NULL");
      for (const { id } of ids) this.purge(id);
      return ids.length;
    });
  }

  purgeExpired(now: number): number {
    return this.sql.tx(() => {
      const ids = this.sql.all<{ id: string }>(
        "SELECT id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?",
        now - TRASH_DAYS * DAY_MS,
      );
      for (const { id } of ids) this.purge(id);
      this.sql.run("DELETE FROM sessions WHERE expires_at < ?", now);
      this.sql.run("DELETE FROM login_attempts WHERE at < ?", now - LOGIN_WINDOW_MS);
      return ids.length;
    });
  }

  addFile(file: StoredFile) {
    this.sql.run(
      "INSERT OR IGNORE INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)",
      file.id,
      file.name,
      file.mime,
      file.size,
      file.createdAt,
    );
  }

  getFile(id: string): StoredFile | null {
    const row = this.sql.all<{ id: string; name: string; mime: string; size: number; created_at: number }>(
      "SELECT id, name, mime, size, created_at FROM files WHERE id = ?",
      id,
    )[0];
    return row ? { id: row.id, name: row.name, mime: row.mime, size: row.size, createdAt: row.created_at } : null;
  }

  orphanFiles(now: number): string[] {
    return this.sql
      .all<{ id: string }>(
        `SELECT id FROM files WHERE created_at < ?
          AND NOT EXISTS (SELECT 1 FROM notes WHERE instr(notes.body, files.id) > 0)
          AND NOT EXISTS (SELECT 1 FROM note_versions WHERE instr(note_versions.body, files.id) > 0)
          AND NOT EXISTS (SELECT 1 FROM proposals WHERE proposals.status = 'pending' AND instr(proposals.payload, files.id) > 0)
          AND NOT EXISTS (SELECT 1 FROM ideas WHERE ideas.deleted_at IS NULL AND (instr(ideas.images, files.id) > 0 OR instr(ideas.body, files.id) > 0))
          LIMIT 1000`,
        now - FILE_ORPHAN_GRACE_MS,
      )
      .map((row) => row.id);
  }

  deleteFiles(ids: string[]) {
    this.sql.tx(() => {
      for (const id of ids) this.sql.run("DELETE FROM files WHERE id = ?", id);
    });
  }

  fileStats(): { count: number; bytes: number } {
    const row = this.sql.all<{ count: number; bytes: number | null }>("SELECT COUNT(*) AS count, SUM(size) AS bytes FROM files")[0];
    return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
  }

  takeR2Operation(kind: R2OperationKind, month: string, limit: number): boolean {
    return this.sql.tx(() => {
      const used = this.r2Operations(month)[kind];
      if (used >= limit) return false;
      this.sql.run(
        "INSERT INTO r2_usage (month, kind, count) VALUES (?, ?, 1) ON CONFLICT (month, kind) DO UPDATE SET count = count + 1",
        month,
        kind,
      );
      return true;
    });
  }

  r2Operations(month: string): Record<R2OperationKind, number> {
    const out: Record<R2OperationKind, number> = { write: 0, read: 0 };
    for (const row of this.sql.all<{ kind: R2OperationKind; count: number }>("SELECT kind, count FROM r2_usage WHERE month = ?", month)) {
      out[row.kind] = row.count;
    }
    return out;
  }

  createToken(
    id: string,
    name: string,
    scope: TokenScope,
    tokenHash: string,
    now: number,
    access: TokenAccess = { folders: null, board: true, ideas: true, feed: true, panels: true },
    approval: ApprovalMode = "none",
  ): ApiTokenInfo {
    const full = scope === "full";
    const folders = full ? null : access.folders;
    const board = full ? true : access.board;
    const ideas = full ? true : (access.ideas ?? true);
    const feed = full ? true : (access.feed ?? true);
    const panels = full ? true : (access.panels ?? true);
    const effApproval: ApprovalMode = full ? "none" : approval;
    this.sql.run(
      "INSERT INTO api_tokens (id, name, token_hash, scope, created_at, folders, board, approval, ideas, feed, panels) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      name,
      tokenHash,
      scope,
      now,
      folders === null ? null : JSON.stringify(folders),
      board ? 1 : 0,
      effApproval,
      ideas ? 1 : 0,
      feed ? 1 : 0,
      panels ? 1 : 0,
    );
    return effectiveToken({
      id,
      name,
      scope,
      folders,
      board,
      ideas,
      feed,
      panels,
      approval: effApproval,
      createdAt: now,
      lastUsedAt: null,
    });
  }

  updateToken(id: string, change: Partial<TokenAccess> & { scope?: TokenScope; approval?: ApprovalMode }): ApiTokenInfo | null {
    const row = this.sql.all<TokenRow>(`SELECT ${TOKEN_COLUMNS} FROM api_tokens WHERE id = ? AND revoked_at IS NULL`, id)[0];
    if (!row) return null;
    const scope = change.scope ?? row.scope;
    const full = scope === "full";
    const folders = full ? null : change.folders === undefined ? row.folders : change.folders === null ? null : JSON.stringify(change.folders);
    const board = full ? 1 : change.board === undefined ? row.board : change.board ? 1 : 0;
    const ideas = full ? 1 : change.ideas === undefined ? row.ideas : change.ideas ? 1 : 0;
    const feed = full ? 1 : change.feed === undefined ? row.feed : change.feed ? 1 : 0;
    const panels = full ? 1 : change.panels === undefined ? row.panels : change.panels ? 1 : 0;
    const approval: ApprovalMode = full ? "none" : (change.approval ?? row.approval);
    this.sql.run(
      "UPDATE api_tokens SET folders = ?, board = ?, ideas = ?, feed = ?, panels = ?, scope = ?, approval = ? WHERE id = ?",
      folders,
      board,
      ideas,
      feed,
      panels,
      scope,
      approval,
      id,
    );
    return toToken({ ...row, folders, board, ideas, feed, panels, scope, approval });
  }

  listTokens(): ApiTokenInfo[] {
    return this.sql
      .all<TokenRow>(`SELECT ${TOKEN_COLUMNS} FROM api_tokens WHERE revoked_at IS NULL ORDER BY created_at DESC`)
      .map((r) => toToken(r));
  }

  findToken(tokenHash: string, now: number): ApiTokenInfo | null {
    const row = this.sql.all<TokenRow>(`SELECT ${TOKEN_COLUMNS} FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL`, tokenHash)[0];
    if (!row) return null;
    if (!row.last_used_at || now - row.last_used_at > 60_000) {
      this.sql.run("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", now, row.id);
    }
    return toToken(row, now);
  }

  revokeToken(id: string, now: number): boolean {
    const exists = this.sql.all("SELECT 1 FROM api_tokens WHERE id = ? AND revoked_at IS NULL", id).length > 0;
    if (exists) this.sql.run("UPDATE api_tokens SET revoked_at = ? WHERE id = ?", now, id);
    return exists;
  }

  setting(key: string): string | null {
    return this.sql.all<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)[0]?.value ?? null;
  }

  setSetting(key: string, value: string) {
    this.sql.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value);
  }

  addProposal(
    token: ApiTokenInfo,
    noteId: string,
    action: ProposalAction,
    payload: ProposalPayload,
    base: { body: string; rev: number },
    now: number,
    id: string,
  ): AgentProposal {
    this.sql.run(
      `INSERT INTO proposals (id, token_id, token_name, note_id, action, payload, base_body, base_rev, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      token.id,
      token.name,
      noteId,
      action,
      JSON.stringify(payload),
      base.body,
      base.rev,
      now,
    );
    return { id, noteId, title: noteTitle(payload.body ?? base.body), action, status: "pending", createdAt: now };
  }

  pendingProposalCount(): number {
    return this.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM proposals WHERE status = 'pending'")[0]?.n ?? 0;
  }

  pendingProposals(): Proposal[] {
    const folders = this.folderNames();
    return this.sql.all<ProposalRow>("SELECT * FROM proposals WHERE status = 'pending' ORDER BY created_at DESC").map((row) => {
      const payload = JSON.parse(row.payload) as ProposalPayload;
      const existing = this.row(row.note_id);
      const kind: NoteKind = isNoteKind(payload.kind)
        ? payload.kind
        : existing && isNoteKind(existing.kind)
          ? existing.kind
          : "note";
      const fid = kind === "inspiration" ? null : payload.folderId !== undefined ? payload.folderId : (existing?.folder_id ?? null);
      const folderName = fid ? (folders.get(fid) ?? null) : null;
      const after = row.action === "delete" ? null : (payload.body ?? row.base_body);
      return {
        id: row.id,
        tokenName: row.token_name,
        noteId: row.note_id,
        action: row.action,
        kind,
        folderName,
        title: noteTitle(after ?? row.base_body),
        before: row.base_body,
        after,
        changes: existing ? {
          pinned: payload.pinned !== undefined && payload.pinned !== Boolean(existing.pinned) ? payload.pinned : undefined,
          restored: payload.deleted === false && existing.deleted_at !== null,
          moved: payload.folderId !== undefined && fid !== existing.folder_id,
          kind: kind !== existing.kind ? kind : undefined,
        } : undefined,
        createdAt: row.created_at,
        status: row.status,
      };
    });
  }

  tokenProposals(tokenId: string): AgentProposal[] {
    return this.sql
      .all<ProposalRow>("SELECT * FROM proposals WHERE token_id = ? AND NOT EXISTS (SELECT 1 FROM notes, json_each(notes.tags) tag WHERE notes.id = proposals.note_id AND tag.value = ?) AND note_id NOT IN (SELECT id FROM tombstones) ORDER BY created_at DESC LIMIT 50", tokenId, HIDDEN_TAG)
      .map((row) => {
        const payload = JSON.parse(row.payload) as ProposalPayload;
        return {
          id: row.id,
          noteId: row.note_id,
          title: noteTitle(row.action === "delete" ? row.base_body : (payload.body ?? row.base_body)),
          action: row.action,
          status: row.status,
          createdAt: row.created_at,
        };
      });
  }

  decideProposal(id: string, accept: boolean, now: number): NoteRecord | "rejected" | "not_found" | "failed" {
    const row = this.sql.all<ProposalRow>("SELECT * FROM proposals WHERE id = ? AND status = 'pending'", id)[0];
    if (!row) return "not_found";
    const close = (status: ProposalStatus) => this.sql.run("UPDATE proposals SET status = ?, decided_at = ? WHERE id = ?", status, now, id);
    if (!accept) {
      close("rejected");
      return "rejected";
    }
    const payload = JSON.parse(row.payload) as ProposalPayload;
    const author = `agent:${row.token_name}`;
    const current = this.row(row.note_id);
    let result: NoteRecord | string = "not_found";
    if (row.action === "create") {
      result = this.createNote(payload.body ?? "", payload.pinned === true, payload.folderId ?? null, payload.kind ?? "note", author, now, row.note_id);
    } else if (current) {
      const body =
        payload.body === undefined || current.rev === row.base_rev ? payload.body : mergeText(row.base_body, payload.body, current.body);
      result = this.updateNote(row.note_id, { ...payload, body, deleted: row.action === "delete" ? true : payload.deleted }, author, now);
    }
    close(typeof result === "string" ? "rejected" : "accepted");
    return typeof result === "string" ? "failed" : result;
  }

  unratedIdeaCount(): number {
    return this.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM ideas WHERE deleted_at IS NULL AND rating IS NULL")[0]?.n ?? 0;
  }

  getIdea(id: string): Idea | null {
    const row = this.sql.all<IdeaRow>("SELECT * FROM ideas WHERE id = ? AND deleted_at IS NULL", id)[0];
    return row ? toIdea(row) : null;
  }

  resolveIdeaId(ref: string): string | "not_found" | "ambiguous" {
    const id = ref.trim().toLowerCase();
    if (!/^[0-9a-f-]{6,36}$/.test(id)) return "not_found";
    const rows = this.sql.all<{ id: string }>("SELECT id FROM ideas WHERE deleted_at IS NULL AND id LIKE ? LIMIT 2", `${id}%`);
    if (rows.length === 0) return "not_found";
    return rows.length > 1 ? "ambiguous" : rows[0].id;
  }

  listIdeas(query: IdeaQuery = {}): Idea[] {
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 100) || 100, 1), 500);
    const where = ["deleted_at IS NULL"];
    const params: unknown[] = [];
    if (query.category) {
      where.push("category = ?");
      params.push(query.category);
    }
    if (query.rating === "unrated") {
      where.push("rating IS NULL");
    } else if (query.rating === "rated") {
      where.push("rating IS NOT NULL");
    } else if (query.rating === "like" || query.rating === "dislike") {
      where.push("rating = ?");
      params.push(query.rating);
    }
    const ratedOrder = query.rating === "rated" || query.rating === "like" || query.rating === "dislike";
    if (query.since !== undefined) {
      where.push(ratedOrder ? "rated_at >= ?" : "created_at >= ?");
      params.push(query.since);
    }
    const order = ratedOrder ? "ORDER BY rated_at DESC, created_at DESC" : "ORDER BY created_at DESC";
    const q = query.q?.trim().slice(0, MAX_QUERY);
    if (!q) {
      return this.sql.all<IdeaRow>(`SELECT * FROM ideas WHERE ${where.join(" AND ")} ${order} LIMIT ?`, ...params, limit).map(toIdea);
    }
    const rows = this.sql.all<IdeaRow>(`SELECT * FROM ideas WHERE ${where.join(" AND ")} ${order}`, ...params);
    const out: Idea[] = [];
    for (const row of rows) {
      if (matchesQuery([row.title, row.body, row.url ?? "", row.reason ?? ""].join("\n"), q)) out.push(toIdea(row));
      if (out.length >= limit) break;
    }
    return out;
  }

  createIdea(input: {
    id: string;
    category: IdeaCategory;
    title: string;
    body: string;
    url: string | null;
    images: string[];
    source: string;
    tokenId: string;
    now: number;
  }): Idea {
    this.sql.run(
      `INSERT INTO ideas (id, category, title, body, url, images, source, token_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.id,
      input.category,
      input.title,
      input.body,
      input.url,
      JSON.stringify(input.images),
      input.source,
      input.tokenId,
      input.now,
    );
    return {
      id: input.id,
      category: input.category,
      title: input.title,
      body: input.body,
      url: input.url,
      images: input.images,
      source: input.source,
      createdAt: input.now,
      rating: null,
      reason: null,
      ratedAt: null,
      promotedNoteId: null,
    };
  }

  updateIdea(id: string, patch: IdeaPatch): Idea | "not_found" {
    const existing = this.getIdea(id);
    if (!existing) return "not_found";
    const category = patch.category ?? existing.category;
    const title = patch.title ?? existing.title;
    const body = patch.body ?? existing.body;
    const url = patch.url === undefined ? existing.url : patch.url;
    const images = patch.images === undefined ? existing.images : patch.images;
    this.sql.run(
      "UPDATE ideas SET category = ?, title = ?, body = ?, url = ?, images = ? WHERE id = ? AND deleted_at IS NULL",
      category,
      title,
      body,
      url,
      JSON.stringify(images),
      id,
    );
    return { ...existing, category, title, body, url, images };
  }

  rateIdea(id: string, rating: IdeaRating | null, reason: string | null, now: number): Idea | "not_found" {
    const existing = this.getIdea(id);
    if (!existing) return "not_found";
    if (rating === null) {
      this.sql.run("UPDATE ideas SET rating = NULL, reason = NULL, rated_at = NULL WHERE id = ? AND deleted_at IS NULL", id);
      return { ...existing, rating: null, reason: null, ratedAt: null };
    }
    const trimmed = typeof reason === "string" && reason.trim() ? reason.trim().slice(0, MAX_IDEA_REASON) : null;
    this.sql.run("UPDATE ideas SET rating = ?, reason = ?, rated_at = ? WHERE id = ? AND deleted_at IS NULL", rating, trimmed, now, id);
    return { ...existing, rating, reason: trimmed, ratedAt: now };
  }

  promoteIdea(id: string, author: string, now: number, noteId: string): { idea: Idea; note: NoteRecord } | "not_found" {
    return this.sql.tx(() => {
      const idea = this.getIdea(id);
      if (!idea) return "not_found";
      if (idea.promotedNoteId) {
        const existing = this.row(idea.promotedNoteId);
        if (existing && existing.deleted_at === null) return { idea, note: toRecord(existing) };
      }
      const images = idea.images.map((src) => {
        const match = /^\/api\/files\/([0-9a-f-]{36})$/.exec(src);
        const label = (match ? (this.getFile(match[1])?.name ?? "zdjecie") : "zdjecie").replace(/[[\]]/g, "");
        return `![${label}](${src})`;
      });
      const body = inspirationBody({
        images,
        url: idea.url,
        preview: null,
        note: [idea.title, idea.body].filter(Boolean).join("\n\n"),
      });
      const note = toRecord(
        this.write({
          id: noteId,
          body,
          pinned: 0,
          created_at: now,
          edited_at: now,
          updated_at: now,
          deleted_at: null,
          updated_by: author,
          folder_id: null,
          kind: "inspiration",
        }),
      );
      this.sql.run("UPDATE ideas SET promoted_note_id = ? WHERE id = ?", note.id, idea.id);
      return { idea: { ...idea, promotedNoteId: note.id }, note };
    });
  }

  deleteIdea(id: string, now: number): boolean {
    const existing = this.getIdea(id);
    if (!existing) return false;
    this.sql.run("UPDATE ideas SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", now, id);
    return true;
  }

  unreadFeedCount(): number {
    return this.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM feed_items WHERE deleted_at IS NULL AND read = 0")[0]?.n ?? 0;
  }

  getFeedItem(id: string): FeedItem | null {
    const row = this.sql.all<FeedRow>("SELECT * FROM feed_items WHERE id = ? AND deleted_at IS NULL", id)[0];
    return row ? toFeed(row) : null;
  }

  resolveFeedId(ref: string): string | "not_found" | "ambiguous" {
    const trimmed = ref.trim();
    if (!trimmed) return "not_found";
    const exact = this.sql.all<{ id: string }>("SELECT id FROM feed_items WHERE deleted_at IS NULL AND id = ?", trimmed);
    if (exact.length) return exact[0].id;
    const id = trimmed.toLowerCase();
    if (!/^[0-9a-f-]{6,36}$/.test(id)) return "not_found";
    const rows = this.sql.all<{ id: string }>("SELECT id FROM feed_items WHERE deleted_at IS NULL AND id LIKE ? LIMIT 2", `${id}%`);
    if (rows.length === 0) return "not_found";
    return rows.length > 1 ? "ambiguous" : rows[0].id;
  }

  listFeedItems(query: FeedQuery = {}): FeedItem[] {
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 100) || 100, 1), 500);
    const where = ["deleted_at IS NULL"];
    const params: unknown[] = [];
    if (query.status === "unread") where.push("read = 0");
    else if (query.status === "read") where.push("read = 1");
    const tag = query.tag?.trim().replace(/^#+/, "").toLowerCase().slice(0, MAX_FEED_TAG_LEN);
    if (tag) {
      where.push("EXISTS (SELECT 1 FROM json_each(feed_items.tags) WHERE value = ?)");
      params.push(tag);
    }
    if (query.since !== undefined) {
      where.push("created_at >= ?");
      params.push(query.since);
    }
    const order = "ORDER BY created_at DESC";
    const q = query.q?.trim().slice(0, MAX_QUERY);
    if (!q) {
      return this.sql.all<FeedRow>(`SELECT * FROM feed_items WHERE ${where.join(" AND ")} ${order} LIMIT ?`, ...params, limit).map(toFeed);
    }
    const rows = this.sql.all<FeedRow>(`SELECT * FROM feed_items WHERE ${where.join(" AND ")} ${order}`, ...params);
    const out: FeedItem[] = [];
    for (const row of rows) {
      const tags = JSON.parse(row.tags) as string[];
      if (matchesQuery([row.title, row.summary, row.url ?? "", ...tags].join("\n"), q)) out.push(toFeed(row));
      if (out.length >= limit) break;
    }
    return out;
  }

  private feedMirror() {
    return this.sql.all<NoteRow>(
      "SELECT * FROM notes WHERE kind = 'feed' AND deleted_at IS NULL ORDER BY created_at ASC, id ASC LIMIT 1",
    )[0];
  }

  privateFeed(): boolean {
    const mirror = this.feedMirror();
    if (mirror && JSON.parse(mirror.tags).includes(HIDDEN_TAG)) return true;
    return this.sql.all(
      `SELECT 1 FROM notes WHERE kind = 'feed' AND deleted_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM json_each(notes.tags) WHERE value = ?)
       AND EXISTS (SELECT 1 FROM feed_items WHERE deleted_at IS NULL AND instr(notes.body, feed_items.id) > 0) LIMIT 1`,
      HIDDEN_TAG,
    ).length > 0;
  }

  privatePanelIds(): Set<string> {
    return new Set(this.sql.all<{ id: string }>(
      "SELECT id FROM notes WHERE kind = 'panels' AND EXISTS (SELECT 1 FROM json_each(notes.tags) WHERE value = ?) UNION SELECT panels.id FROM panels JOIN tombstones USING (id)", HIDDEN_TAG,
    ).map(({ id }) => id));
  }

  private mirrorFeedToNote(now: number, author: string) {
    const existing = this.feedMirror();
    const title = existing ? parseFeedPage(existing.body).title : "Takeawaye";
    const items: FeedPageEntry[] = this.sql
      .all<FeedRow>("SELECT * FROM feed_items WHERE deleted_at IS NULL ORDER BY created_at DESC")
      .map(toFeed)
      .map((item) => ({
        id: item.id,
        title: item.title,
        url: item.url,
        summary: item.summary,
        tags: item.tags,
        read: item.read,
        readAt: item.readAt,
        source: item.source,
        promotedNoteId: item.promotedPanelId,
        promotedCardId: item.promotedCardId,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }));
    const body = serializeFeedPage({ title, items });
    this.write({
      id: existing ? existing.id : crypto.randomUUID(),
      body: existing && JSON.parse(existing.tags).includes(HIDDEN_TAG) ? privateBody(body) : body,
      pinned: existing?.pinned ?? 0,
      created_at: existing?.created_at ?? now,
      edited_at: now,
      updated_at: existing ? Math.max(now, existing.updated_at + 1) : now,
      deleted_at: null,
      updated_by: author,
      folder_id: existing?.folder_id ?? null,
      kind: "feed",
    });
  }

  private mirrorPanelToNote(panelId: string, now: number, author: string, requestedLayout?: PanelLayout) {
    const panel = this.getPanelWithData(panelId);
    const existing = this.row(panelId);
    if (!panel) {
      if (!existing || existing.deleted_at !== null) return;
      this.write({
        id: existing.id,
        body: existing.body,
        pinned: 0,
        created_at: existing.created_at,
        edited_at: existing.edited_at,
        updated_at: Math.max(now, existing.updated_at + 1),
        deleted_at: now,
        updated_by: author,
        folder_id: existing.folder_id,
        kind: existing.kind,
      });
      return;
    }
    const feedNoteId = panel.cards.some((c) => c.sourceFeedId !== null)
      ? (this.sql.all<{ id: string }>(
          "SELECT id FROM notes WHERE kind = 'feed' AND deleted_at IS NULL ORDER BY created_at ASC, id ASC LIMIT 1",
        )[0]?.id ?? null)
      : null;
    const columns: PanelsPageColumn[] = panel.columns.map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
    }));
    const previous = existing && parsePanelsPage(existing.body);
    const positions = new Map(previous?.cards.map((card) => [card.id, card.position]));
    const cards: PanelsPageCard[] = panel.cards.map((c) => ({
      position: positions.get(c.id),
      id: c.id,
      columnId: c.columnId,
      title: c.title,
      url: c.url,
      description: c.description,
      subcategory: c.subcategory,
      tags: c.tags,
      sourceFeedNoteId: c.sourceFeedId ? feedNoteId : null,
      sourceFeedItemId: c.sourceFeedId,
      createdAt: c.createdAt,
    }));
    const body = serializePanelsPage({
      title: panel.name,
      layout: requestedLayout ?? (previous?.layout === "canvas" ? "canvas" : panel.layout),
      cardStyle: panel.cardStyle,
      columns,
      cards,
    });
    this.write({
      id: panelId,
      body: existing && JSON.parse(existing.tags).includes(HIDDEN_TAG) ? privateBody(body) : body,
      pinned: existing?.pinned ?? 0,
      created_at: existing?.created_at ?? panel.createdAt,
      edited_at: now,
      updated_at: existing ? Math.max(now, existing.updated_at + 1) : now,
      deleted_at: null,
      updated_by: author,
      folder_id: existing?.folder_id ?? null,
      kind: "panels",
    });
  }

  createFeedItem(
    input: {
      id: string;
      title: string;
      url?: string | null;
      summary?: string;
      tags?: string[];
      read?: boolean;
      source?: string;
      now: number;
    },
    author = "owner",
  ): FeedItem {
    return this.sql.tx(() => {
      const url = input.url ?? null;
      const summary = input.summary ?? "";
      const tags = input.tags ?? [];
      const read = input.read === true;
      const readAt = read ? input.now : null;
      const source = input.source ?? "owner";
      this.sql.run(
        `INSERT INTO feed_items (id, title, url, summary, tags, read, read_at, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.id,
        input.title,
        url,
        summary,
        JSON.stringify(tags),
        read ? 1 : 0,
        readAt,
        source,
        input.now,
        input.now,
      );
      this.mirrorFeedToNote(input.now, author);
      return {
        id: input.id,
        title: input.title,
        url,
        summary,
        tags,
        read,
        readAt,
        source,
        promotedCardId: null,
        promotedPanelId: null,
        createdAt: input.now,
        updatedAt: input.now,
      };
    });
  }

  updateFeedItem(id: string, patch: FeedPatch, now: number, author = "owner"): FeedItem | "not_found" {
    return this.sql.tx(() => {
      const existing = this.getFeedItem(id);
      if (!existing) return "not_found";
      const title = patch.title ?? existing.title;
      const url = patch.url === undefined ? existing.url : patch.url;
      const summary = patch.summary ?? existing.summary;
      const tags = patch.tags ?? existing.tags;
      const read = patch.read === undefined ? existing.read : patch.read;
      const readAt = patch.read === undefined ? existing.readAt : patch.read ? (existing.read ? (existing.readAt ?? now) : now) : null;
      const updatedAt = Math.max(now, existing.updatedAt + 1);
      this.sql.run(
        "UPDATE feed_items SET title = ?, url = ?, summary = ?, tags = ?, read = ?, read_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
        title,
        url,
        summary,
        JSON.stringify(tags),
        read ? 1 : 0,
        readAt,
        updatedAt,
        id,
      );
      this.mirrorFeedToNote(now, author);
      return { ...existing, title, url, summary, tags, read, readAt, updatedAt };
    });
  }

  deleteFeedItem(id: string, now: number, author = "owner"): boolean {
    return this.sql.tx(() => {
      const existing = this.getFeedItem(id);
      if (!existing) return false;
      this.sql.run("UPDATE feed_items SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL", now, Math.max(now, existing.updatedAt + 1), id);
      this.mirrorFeedToNote(now, author);
      return true;
    });
  }

  promoteFeedItem(
    id: string,
    opts: PromoteFeedOptions,
    now: number,
    author = "owner",
  ): PromoteFeedResult | "not_found" | "panel_not_found" | "panel_ambiguous" | "column_not_found" | "column_ambiguous" {
    return this.sql.tx(() => {
      const item = this.getFeedItem(id);
      if (!item) return "not_found";
      const panelRef = opts.panelId ?? opts.panel;
      let panel: Panel;
      if (panelRef !== undefined && panelRef.trim()) {
        const resolved = this.resolvePanelRef(panelRef);
        if (resolved === "not_found") return "panel_not_found";
        if (resolved === "ambiguous") return "panel_ambiguous";
        const row = this.sql.all<PanelRow>("SELECT * FROM panels WHERE id = ? AND deleted_at IS NULL", resolved)[0];
        if (!row) return "panel_not_found";
        panel = toPanel(row);
      } else {
        const first = this.sql.all<PanelRow>("SELECT * FROM panels WHERE deleted_at IS NULL ORDER BY position ASC, created_at ASC LIMIT 1")[0];
        if (first) {
          panel = toPanel(first);
        } else {
          const created = this.insertPanel(
            {
              name: DEFAULT_PANEL_NAME,
              layout: "board",
              cardStyle: "rect",
              columns: DEFAULT_PANEL_COLUMNS.map((c) => ({ name: c.name, color: c.color })),
            },
            now,
          );
          const { columns: _c, cards: _k, ...base } = created;
          panel = base;
        }
      }
      if (author.startsWith("agent:") && this.privatePanelIds().has(panel.id)) return "panel_not_found";
      const columns = this.sql
        .all<ColumnRow>("SELECT * FROM panel_columns WHERE panel_id = ? AND deleted_at IS NULL ORDER BY position ASC, created_at ASC", panel.id)
        .map(toColumn);
      const colRef = opts.columnId ?? opts.column;
      let column: PanelColumn;
      if (colRef !== undefined && colRef.trim()) {
        const resolved = pickRef(columns, colRef);
        if (resolved === "not_found") return "column_not_found";
        if (resolved === "ambiguous") return "column_ambiguous";
        column = columns.find((c) => c.id === resolved)!;
      } else {
        const tagSet = new Set(item.tags.map((t) => t.trim().toLowerCase()));
        const matched = columns.find((c) => tagSet.has(c.name.trim().toLowerCase()));
        if (matched) {
          column = matched;
        } else if (columns.length > 0) {
          column = columns[0];
        } else {
          column = this.insertPanelColumn(panel.id, { name: "inne", color: "slate" }, now);
        }
      }
      const colKey = column.name.trim().toLowerCase();
      const description = opts.description !== undefined ? opts.description.trim().slice(0, MAX_CARD_DESC) : plainSummary(item.summary, 200);
      const subcategory =
        opts.subcategory !== undefined
          ? opts.subcategory.trim().slice(0, MAX_SUBCATEGORY)
          : (item.tags.find((t) => t.trim().toLowerCase() !== colKey) ?? "").slice(0, MAX_SUBCATEGORY);
      const subKey = subcategory.trim().toLowerCase();
      const extraTags = item.tags.filter((t) => {
        const key = t.trim().toLowerCase();
        return key !== colKey && key !== subKey;
      });
      const card = this.insertPanelCard(
        panel.id,
        {
          columnId: column.id,
          title: item.title.slice(0, MAX_CARD_TITLE),
          url: item.url,
          description,
          subcategory,
          tags: extraTags,
          sourceFeedId: item.id,
        },
        now,
      );
      const updatedAt = Math.max(now, item.updatedAt + 1);
      this.sql.run(
        "UPDATE feed_items SET promoted_card_id = ?, promoted_panel_id = ?, updated_at = ? WHERE id = ?",
        card.id,
        panel.id,
        updatedAt,
        item.id,
      );
      this.mirrorFeedToNote(now, author);
      this.mirrorPanelToNote(panel.id, now, author);
      return {
        item: { ...item, promotedCardId: card.id, promotedPanelId: panel.id, updatedAt },
        card,
        panel,
        column,
      };
    });
  }

  private insertPanel(input: PanelCreate, now: number): PanelWithData {
    const id = input.id ?? crypto.randomUUID();
    const layout = input.layout ?? "board";
    const cardStyle = input.cardStyle ?? "rect";
    const position =
      input.position ?? (this.sql.all<{ pos: number }>("SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM panels WHERE deleted_at IS NULL")[0]?.pos ?? 0);
    this.sql.run(
      `INSERT INTO panels (id, name, layout, card_style, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.name,
      layout,
      cardStyle,
      position,
      now,
      now,
    );
    const columns: PanelColumn[] = [];
    for (let i = 0; i < (input.columns?.length ?? 0); i++) {
      const col = input.columns![i];
      columns.push(this.insertPanelColumn(id, { ...col, position: col.position ?? i }, now));
    }
    return { id, name: input.name, layout, cardStyle, position, createdAt: now, updatedAt: now, columns, cards: [] };
  }

  private insertPanelColumn(panelId: string, input: ColumnCreate, now: number): PanelColumn {
    const id = input.id ?? crypto.randomUUID();
    const color = input.color ?? "slate";
    const position =
      input.position ??
      (this.sql.all<{ pos: number }>("SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM panel_columns WHERE panel_id = ? AND deleted_at IS NULL", panelId)[0]
        ?.pos ?? 0);
    this.sql.run(
      `INSERT INTO panel_columns (id, panel_id, name, color, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      panelId,
      input.name,
      color,
      position,
      now,
      now,
    );
    return { id, panelId, name: input.name, color, position, createdAt: now, updatedAt: now };
  }

  private insertPanelCard(panelId: string, input: CardCreate, now: number): PanelCard {
    const id = input.id ?? crypto.randomUUID();
    const url = input.url ?? null;
    const description = input.description ?? "";
    const subcategory = input.subcategory ?? "";
    const tags = input.tags ?? [];
    const sourceFeedId = input.sourceFeedId ?? null;
    const position =
      input.position ??
      (this.sql.all<{ pos: number }>("SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM panel_cards WHERE column_id = ? AND deleted_at IS NULL", input.columnId)[0]
        ?.pos ?? 0);
    this.sql.run(
      `INSERT INTO panel_cards (id, panel_id, column_id, title, url, description, subcategory, tags, position, source_feed_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      panelId,
      input.columnId,
      input.title,
      url,
      description,
      subcategory,
      JSON.stringify(tags),
      position,
      sourceFeedId,
      now,
      now,
    );
    return {
      id,
      panelId,
      columnId: input.columnId,
      title: input.title,
      url,
      description,
      subcategory,
      tags,
      position,
      sourceFeedId,
      createdAt: now,
      updatedAt: now,
    };
  }

  totalPanelCardsCount(): number {
    return (
      this.sql.all<{ n: number }>(
        `SELECT COUNT(*) AS n FROM panel_cards c
         JOIN panel_columns col ON col.id = c.column_id AND col.deleted_at IS NULL
         JOIN panels p ON p.id = c.panel_id AND p.deleted_at IS NULL
         WHERE c.deleted_at IS NULL`,
      )[0]?.n ?? 0
    );
  }

  listPanelsWithData(): PanelWithData[] {
    const panels = this.sql.all<PanelRow>("SELECT * FROM panels WHERE deleted_at IS NULL ORDER BY position ASC, created_at ASC").map(toPanel);
    if (!panels.length) return [];
    const colRows = this.sql.all<ColumnRow>("SELECT * FROM panel_columns WHERE deleted_at IS NULL ORDER BY position ASC, created_at ASC");
    const cardRows = this.sql.all<CardRow>("SELECT * FROM panel_cards WHERE deleted_at IS NULL ORDER BY position ASC, created_at ASC");
    const colsByPanel = new Map<string, PanelColumn[]>();
    const liveCols = new Set<string>();
    for (const row of colRows) {
      const col = toColumn(row);
      liveCols.add(col.id);
      const list = colsByPanel.get(col.panelId);
      if (list) list.push(col);
      else colsByPanel.set(col.panelId, [col]);
    }
    const cardsByPanel = new Map<string, PanelCard[]>();
    for (const row of cardRows) {
      if (!liveCols.has(row.column_id)) continue;
      const card = toCard(row);
      const list = cardsByPanel.get(card.panelId);
      if (list) list.push(card);
      else cardsByPanel.set(card.panelId, [card]);
    }
    return panels.map((p) => ({ ...p, columns: colsByPanel.get(p.id) ?? [], cards: cardsByPanel.get(p.id) ?? [] }));
  }

  getPanelWithData(id: string): PanelWithData | null {
    const row = this.sql.all<PanelRow>("SELECT * FROM panels WHERE id = ? AND deleted_at IS NULL", id)[0];
    if (!row) return null;
    const columns = this.sql
      .all<ColumnRow>("SELECT * FROM panel_columns WHERE panel_id = ? AND deleted_at IS NULL ORDER BY position ASC, created_at ASC", id)
      .map(toColumn);
    const liveCols = new Set(columns.map((c) => c.id));
    const cards = this.sql
      .all<CardRow>("SELECT * FROM panel_cards WHERE panel_id = ? AND deleted_at IS NULL ORDER BY position ASC, created_at ASC", id)
      .filter((r) => liveCols.has(r.column_id))
      .map(toCard);
    return { ...toPanel(row), columns, cards };
  }

  resolvePanelRef(ref: string): string | "not_found" | "ambiguous" {
    const rows = this.sql.all<{ id: string; name: string }>("SELECT id, name FROM panels WHERE deleted_at IS NULL");
    return pickRef(rows, ref);
  }

  resolveColumnRef(panelId: string, ref: string): string | "not_found" | "ambiguous" {
    const rows = this.sql.all<{ id: string; name: string }>("SELECT id, name FROM panel_columns WHERE panel_id = ? AND deleted_at IS NULL", panelId);
    return pickRef(rows, ref);
  }

  resolveCardId(panelId: string, ref: string): string | "not_found" | "ambiguous" {
    const trimmed = ref.trim();
    if (!trimmed) return "not_found";
    const exact = this.sql.all<{ id: string }>("SELECT id FROM panel_cards WHERE panel_id = ? AND deleted_at IS NULL AND id = ?", panelId, trimmed);
    if (exact.length) return exact[0].id;
    const id = trimmed.toLowerCase();
    if (!/^[0-9a-f-]{6,36}$/.test(id)) return "not_found";
    const rows = this.sql.all<{ id: string }>(
      "SELECT id FROM panel_cards WHERE panel_id = ? AND deleted_at IS NULL AND id LIKE ? LIMIT 2",
      panelId,
      `${id}%`,
    );
    if (rows.length === 0) return "not_found";
    return rows.length > 1 ? "ambiguous" : rows[0].id;
  }

  createPanel(input: PanelCreate, now: number, author = "owner"): PanelWithData {
    return this.sql.tx(() => {
      const panel = this.insertPanel(input, now);
      this.mirrorPanelToNote(panel.id, now, author);
      return panel;
    });
  }

  updatePanel(id: string, patch: PanelPatch, now: number, author = "owner"): Panel | "not_found" {
    return this.sql.tx(() => {
      const row = this.sql.all<PanelRow>("SELECT * FROM panels WHERE id = ? AND deleted_at IS NULL", id)[0];
      if (!row) return "not_found";
      const existing = toPanel(row);
      const name = patch.name ?? existing.name;
      const layout = patch.layout ?? existing.layout;
      const cardStyle = patch.cardStyle ?? existing.cardStyle;
      const position = patch.position ?? existing.position;
      const updatedAt = Math.max(now, existing.updatedAt + 1);
      this.sql.run(
        "UPDATE panels SET name = ?, layout = ?, card_style = ?, position = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
        name,
        layout,
        cardStyle,
        position,
        updatedAt,
        id,
      );
      this.mirrorPanelToNote(id, now, author, patch.layout);
      return { ...existing, name, layout, cardStyle, position, updatedAt };
    });
  }

  deletePanel(id: string, now: number, author = "owner"): boolean {
    return this.sql.tx(() => {
      const row = this.sql.all<PanelRow>("SELECT * FROM panels WHERE id = ? AND deleted_at IS NULL", id)[0];
      if (!row) return false;
      const updatedAt = Math.max(now, row.updated_at + 1);
      this.sql.run("UPDATE panels SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL", now, updatedAt, id);
      this.sql.run("UPDATE panel_columns SET deleted_at = ?, updated_at = ? WHERE panel_id = ? AND deleted_at IS NULL", now, now, id);
      this.sql.run("UPDATE panel_cards SET deleted_at = ?, updated_at = ? WHERE panel_id = ? AND deleted_at IS NULL", now, now, id);
      this.mirrorPanelToNote(id, now, author);
      return true;
    });
  }

  createPanelColumn(panelId: string, input: ColumnCreate, now: number, author = "owner"): PanelColumn | "panel_not_found" {
    return this.sql.tx(() => {
      if (this.sql.all("SELECT 1 FROM panels WHERE id = ? AND deleted_at IS NULL", panelId).length === 0) return "panel_not_found";
      const col = this.insertPanelColumn(panelId, input, now);
      this.mirrorPanelToNote(panelId, now, author);
      return col;
    });
  }

  updatePanelColumn(panelId: string, colId: string, patch: ColumnPatch, now: number, author = "owner"): PanelColumn | "not_found" {
    return this.sql.tx(() => {
      const row = this.sql.all<ColumnRow>("SELECT * FROM panel_columns WHERE id = ? AND panel_id = ? AND deleted_at IS NULL", colId, panelId)[0];
      if (!row) return "not_found";
      const existing = toColumn(row);
      const name = patch.name ?? existing.name;
      const color = patch.color ?? existing.color;
      const position = patch.position ?? existing.position;
      const updatedAt = Math.max(now, existing.updatedAt + 1);
      this.sql.run(
        "UPDATE panel_columns SET name = ?, color = ?, position = ?, updated_at = ? WHERE id = ? AND panel_id = ? AND deleted_at IS NULL",
        name,
        color,
        position,
        updatedAt,
        colId,
        panelId,
      );
      this.mirrorPanelToNote(panelId, now, author);
      return { ...existing, name, color, position, updatedAt };
    });
  }

  deletePanelColumn(panelId: string, colId: string, now: number, author = "owner"): boolean {
    return this.sql.tx(() => {
      const row = this.sql.all<ColumnRow>("SELECT * FROM panel_columns WHERE id = ? AND panel_id = ? AND deleted_at IS NULL", colId, panelId)[0];
      if (!row) return false;
      const updatedAt = Math.max(now, row.updated_at + 1);
      this.sql.run(
        "UPDATE panel_columns SET deleted_at = ?, updated_at = ? WHERE id = ? AND panel_id = ? AND deleted_at IS NULL",
        now,
        updatedAt,
        colId,
        panelId,
      );
      this.sql.run("UPDATE panel_cards SET deleted_at = ?, updated_at = ? WHERE panel_id = ? AND column_id = ? AND deleted_at IS NULL", now, now, panelId, colId);
      this.mirrorPanelToNote(panelId, now, author);
      return true;
    });
  }

  createPanelCard(panelId: string, input: CardCreate, now: number, author = "owner"): PanelCard | "panel_not_found" | "column_not_found" {
    return this.sql.tx(() => {
      if (this.sql.all("SELECT 1 FROM panels WHERE id = ? AND deleted_at IS NULL", panelId).length === 0) return "panel_not_found";
      if (this.sql.all("SELECT 1 FROM panel_columns WHERE id = ? AND panel_id = ? AND deleted_at IS NULL", input.columnId, panelId).length === 0) {
        return "column_not_found";
      }
      const card = this.insertPanelCard(panelId, input, now);
      this.mirrorPanelToNote(panelId, now, author);
      return card;
    });
  }

  updatePanelCard(panelId: string, cardId: string, patch: CardPatch, now: number, author = "owner"): PanelCard | "not_found" | "column_not_found" {
    return this.sql.tx(() => {
      const row = this.sql.all<CardRow>("SELECT * FROM panel_cards WHERE id = ? AND panel_id = ? AND deleted_at IS NULL", cardId, panelId)[0];
      if (!row) return "not_found";
      const existing = toCard(row);
      const columnId = patch.columnId ?? existing.columnId;
      const movingColumn = columnId !== existing.columnId;
      if (movingColumn) {
        if (this.sql.all("SELECT 1 FROM panel_columns WHERE id = ? AND panel_id = ? AND deleted_at IS NULL", columnId, panelId).length === 0) {
          return "column_not_found";
        }
      }
      const title = patch.title ?? existing.title;
      const url = patch.url === undefined ? existing.url : patch.url;
      const description = patch.description ?? existing.description;
      const subcategory = patch.subcategory ?? existing.subcategory;
      const tags = patch.tags ?? existing.tags;
      const position =
        patch.position !== undefined
          ? patch.position
          : movingColumn
            ? (this.sql.all<{ pos: number }>("SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM panel_cards WHERE column_id = ? AND deleted_at IS NULL", columnId)[0]
                ?.pos ?? 0)
            : existing.position;
      const updatedAt = Math.max(now, existing.updatedAt + 1);
      this.sql.run(
        `UPDATE panel_cards SET column_id = ?, title = ?, url = ?, description = ?, subcategory = ?, tags = ?, position = ?, updated_at = ?
         WHERE id = ? AND panel_id = ? AND deleted_at IS NULL`,
        columnId,
        title,
        url,
        description,
        subcategory,
        JSON.stringify(tags),
        position,
        updatedAt,
        cardId,
        panelId,
      );
      this.mirrorPanelToNote(panelId, now, author);
      return { ...existing, columnId, title, url, description, subcategory, tags, position, updatedAt };
    });
  }

  deletePanelCard(panelId: string, cardId: string, now: number, author = "owner"): boolean {
    return this.sql.tx(() => {
      const row = this.sql.all<CardRow>("SELECT * FROM panel_cards WHERE id = ? AND panel_id = ? AND deleted_at IS NULL", cardId, panelId)[0];
      if (!row) return false;
      this.sql.run(
        "UPDATE panel_cards SET deleted_at = ?, updated_at = ? WHERE id = ? AND panel_id = ? AND deleted_at IS NULL",
        now,
        Math.max(now, row.updated_at + 1),
        cardId,
        panelId,
      );
      this.mirrorPanelToNote(panelId, now, author);
      return true;
    });
  }

  createSession(idHash: string, device: string, now: number) {
    this.sql.run(
      "INSERT INTO sessions (id_hash, device, created_at, renewed_at, expires_at) VALUES (?, ?, ?, ?, ?)",
      idHash,
      device.slice(0, 200),
      now,
      now,
      now + SESSION_TTL_MS,
    );
  }

  checkSession(idHash: string, now: number): "valid" | "renewed" | "invalid" {
    const row = this.sql.all<{ renewed_at: number; expires_at: number }>(
      "SELECT renewed_at, expires_at FROM sessions WHERE id_hash = ?",
      idHash,
    )[0];
    if (!row || row.expires_at < now) return "invalid";
    if (now - row.renewed_at > DAY_MS) {
      this.sql.run(
        "UPDATE sessions SET renewed_at = ?, expires_at = ? WHERE id_hash = ?",
        now,
        now + SESSION_TTL_MS,
        idHash,
      );
      return "renewed";
    }
    return "valid";
  }

  deleteSession(idHash: string) {
    this.sql.run("DELETE FROM sessions WHERE id_hash = ?", idHash);
  }

  loginFailures(ip: string, now: number): { ip: number; total: number } {
    const since = now - LOGIN_WINDOW_MS;
    const row = this.sql.all<{ ip: number; total: number }>(
      "SELECT COALESCE(SUM(ip = ?), 0) AS ip, COUNT(*) AS total FROM login_attempts WHERE at > ?",
      ip,
      since,
    )[0];
    return { ip: row.ip, total: row.total };
  }

  recordLoginFailure(ip: string, now: number) {
    this.sql.run("INSERT INTO login_attempts (ip, at) VALUES (?, ?)", ip, now);
  }

  clearLoginFailures(ip: string) {
    this.sql.run("DELETE FROM login_attempts WHERE ip = ?", ip);
  }
}
