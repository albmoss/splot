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
}

export interface SyncRequest {
  since: number;
  changes: NoteChange[];
  merge?: boolean;
}

export interface SyncResponse {
  rev: number;
  notes: NoteRecord[];
  purged: string[];
  applied: string[];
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

export interface ApiTokenInfo {
  id: string;
  name: string;
  scope: TokenScope;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface FileUsage {
  files: number;
  bytes: number;
  limitBytes: number;
  maxFileBytes: number;
  month: { writes: number; reads: number; writeLimit: number; readLimit: number };
}
