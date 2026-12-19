export type NoteKind = "note" | "list" | "inspiration" | "feed" | "panels" | "gallery";

export const NOTE_KINDS: readonly NoteKind[] = ["note", "list", "inspiration", "feed", "panels", "gallery"];

export function isNoteKind(value: unknown): value is NoteKind {
  return typeof value === "string" && (NOTE_KINDS as readonly string[]).includes(value);
}

export interface NoteRecord {
  id: string;
  body: string;
  pinned: boolean;
  tags: string[];
  createdAt: number;
  editedAt: number;
  updatedAt: number;
  deletedAt: number | null;
  rev: number;
  updatedBy: string;
  folderId: string | null;
  kind: NoteKind;
}

export interface NoteChange {
  id: string;
  body: string;
  pinned: boolean;
  createdAt: number;
  editedAt: number;
  updatedAt: number;
  deletedAt: number | null;
  baseRev: number;
  folderId?: string | null;
  kind?: NoteKind;
}

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
}

export const MAX_FOLDER_NAME = 80;

export interface FolderRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  rev: number;
}

export interface FolderChange {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncRequest {
  since: number;
  changes: NoteChange[];
  merge?: boolean;
  folders?: FolderChange[];
}

export interface SyncResponse {
  rev: number;
  notes: NoteRecord[];
  purged: string[];
  applied: string[];
  folders: FolderRecord[];
}

export type VersionReason = "auto" | "conflict" | "restore" | "agent";

export interface NoteVersion {
  id: number;
  noteId: string;
  body: string;
  savedAt: number;
  createdAt: number;
  reason: VersionReason;
  author: string;
}

export type TokenScope = "read" | "read_write" | "full";
export const TOKEN_SCOPES: readonly TokenScope[] = ["read", "read_write", "full"];
export type ApprovalMode = "none" | "edits" | "all";
export const APPROVAL_MODES: readonly ApprovalMode[] = ["none", "edits", "all"];

export function isTokenScope(value: unknown): value is TokenScope {
  return typeof value === "string" && (TOKEN_SCOPES as readonly string[]).includes(value);
}

export interface TokenAccess {
  folders: (string | null)[] | null;
  board: boolean;
  ideas?: boolean;
  feed?: boolean;
  panels?: boolean;
}

export interface ApiTokenInfo extends TokenAccess {
  id: string;
  name: string;
  scope: TokenScope;
  approval: ApprovalMode;
  ideas: boolean;
  feed: boolean;
  panels: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export type ProposalAction = "create" | "update" | "delete";
export type ProposalStatus = "pending" | "accepted" | "rejected";

export interface Proposal {
  id: string;
  tokenName: string;
  noteId: string;
  action: ProposalAction;
  kind: NoteKind;
  folderName: string | null;
  title: string;
  before: string;
  after: string | null;
  changes?: { pinned?: boolean; restored?: boolean; moved?: boolean; kind?: NoteKind };
  createdAt: number;
  status: ProposalStatus;
}

export type IdeaCategory = "styl" | "moodboard" | "projekty" | "pokoj" | "inne";
export const IDEA_CATEGORIES: readonly IdeaCategory[] = ["styl", "moodboard", "projekty", "pokoj", "inne"];
export type IdeaRating = "like" | "dislike";
export const MAX_IDEA_TITLE = 200;
export const MAX_IDEA_BODY = 20_000;
export const MAX_IDEA_REASON = 1_000;
export const MAX_IDEA_IMAGES = 12;

export function isIdeaCategory(value: unknown): value is IdeaCategory {
  return typeof value === "string" && (IDEA_CATEGORIES as readonly string[]).includes(value);
}

export function isIdeaRating(value: unknown): value is IdeaRating {
  return value === "like" || value === "dislike";
}

export interface Idea {
  id: string;
  category: IdeaCategory;
  title: string;
  body: string;
  url: string | null;
  images: string[];
  source: string;
  createdAt: number;
  rating: IdeaRating | null;
  reason: string | null;
  ratedAt: number | null;
  promotedNoteId: string | null;
}

export interface AppSettings {
  redactSecrets: boolean;
}

export interface FileUsage {
  files: number;
  bytes: number;
  limitBytes: number;
  maxFileBytes: number;
  month: { writes: number; reads: number; writeLimit: number; readLimit: number };
}

export const MAX_FEED_TITLE = 200;
export const MAX_FEED_SUMMARY = 40_000;
export const MAX_FEED_TAGS = 20;
export const MAX_FEED_TAG_LEN = 40;

export interface FeedItem {
  id: string;
  title: string;
  url: string | null;
  summary: string;
  tags: string[];
  read: boolean;
  readAt: number | null;
  source: string;
  promotedCardId: string | null;
  promotedPanelId: string | null;
  createdAt: number;
  updatedAt: number;
}

export type PanelLayout = "board" | "grid";
export const PANEL_LAYOUTS: readonly PanelLayout[] = ["board", "grid"];
export type PanelCardStyle = "rect" | "square";
export const PANEL_CARD_STYLES: readonly PanelCardStyle[] = ["rect", "square"];
export type PanelColor = "blue" | "indigo" | "purple" | "teal" | "green" | "coral" | "slate";
export const PANEL_COLORS: readonly PanelColor[] = ["blue", "indigo", "purple", "teal", "green", "coral", "slate"];

export const MAX_PANEL_NAME = 80;
export const MAX_COLUMN_NAME = 60;
export const MAX_CARD_TITLE = 160;
export const MAX_CARD_DESC = 2_000;
export const MAX_SUBCATEGORY = 60;

export function isPanelLayout(value: unknown): value is PanelLayout {
  return typeof value === "string" && (PANEL_LAYOUTS as readonly string[]).includes(value);
}

export function isPanelCardStyle(value: unknown): value is PanelCardStyle {
  return typeof value === "string" && (PANEL_CARD_STYLES as readonly string[]).includes(value);
}

export function isPanelColor(value: unknown): value is PanelColor {
  return typeof value === "string" && (PANEL_COLORS as readonly string[]).includes(value);
}

export interface Panel {
  id: string;
  name: string;
  layout: PanelLayout;
  cardStyle: PanelCardStyle;
  position: number;
  createdAt: number;
  updatedAt: number;
}

export interface PanelColumn {
  id: string;
  panelId: string;
  name: string;
  color: PanelColor;
  position: number;
  createdAt: number;
  updatedAt: number;
}

export interface PanelCard {
  id: string;
  panelId: string;
  columnId: string;
  title: string;
  url: string | null;
  description: string;
  subcategory: string;
  tags: string[];
  position: number;
  sourceFeedId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface PanelWithData extends Panel {
  columns: PanelColumn[];
  cards: PanelCard[];
}
