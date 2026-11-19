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
}

export interface ApiTokenInfo extends TokenAccess {
  id: string;
  name: string;
  scope: TokenScope;
  approval: ApprovalMode;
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
  title: string;
  before: string;
  after: string | null;
  createdAt: number;
  status: ProposalStatus;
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
