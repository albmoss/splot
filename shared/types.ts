export type NoteKind = "note" | "list" | "inspiration";

export const NOTE_KINDS: readonly NoteKind[] = ["note", "list", "inspiration"];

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

export type TokenScope = "read" | "read_write";
export type ApprovalMode = "none" | "edits" | "all";
export const APPROVAL_MODES: readonly ApprovalMode[] = ["none", "edits", "all"];

export interface TokenAccess {
  folders: (string | null)[] | null;
  board: boolean;
  ideas?: boolean;
}

export interface ApiTokenInfo extends TokenAccess {
  id: string;
  name: string;
  scope: TokenScope;
  approval: ApprovalMode;
  ideas: boolean;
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
