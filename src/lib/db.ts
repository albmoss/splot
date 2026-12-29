import Dexie, { type EntityTable } from "dexie";
import { mergeText } from "../../shared/merge.ts";
import { isStructuredKind } from "../../shared/pages.ts";
import { extractTags } from "../../shared/text.ts";
import type { FolderRecord, NoteKind, NoteRecord } from "../../shared/types.ts";
import type { PageHistory } from "./pageHistory.ts";

export interface NoteBase {
  body: string;
  pinned: boolean;
  deletedAt: number | null;
  folderId: string | null;
  kind?: NoteKind;
}

export interface LocalNote extends NoteRecord {
  dirty: 0 | 1;
  base?: NoteBase;
  incoming?: NoteRecord;
}

export interface LocalFolder extends FolderRecord {
  dirty: 0 | 1;
}

export function baseOf(note: NoteRecord): NoteBase {
  return {
    body: note.body,
    pinned: note.pinned,
    deletedAt: note.deletedAt,
    folderId: note.folderId ?? null,
    kind: note.kind ?? "note",
  };
}

export function fromServer(note: NoteRecord): LocalNote {
  return { ...note, folderId: note.folderId ?? null, kind: note.kind ?? "note", dirty: 0, base: baseOf(note) };
}

export function mergeNote(note: LocalNote, remote: NoteRecord, localBody: string, normalize = (text: string) => text): LocalNote {
  const base = note.base ?? baseOf(remote);
  const baseKind = base.kind ?? remote.kind ?? "note";
  const remoteKind = remote.kind ?? "note";
  const localKind = note.kind ?? "note";
  const nextKind = localKind !== baseKind ? localKind : remoteKind;
  const incompatibleBody =
    isStructuredKind(localKind) !== isStructuredKind(remoteKind) ||
    (isStructuredKind(localKind) && localKind !== remoteKind);
  const body = incompatibleBody
    ? (localKind !== baseKind ? localBody : remote.body)
    : mergeText(normalize(base.body), localBody, normalize(remote.body));
  const pinned = note.pinned !== base.pinned ? note.pinned : remote.pinned;
  const deletedAt = note.deletedAt !== base.deletedAt ? note.deletedAt : remote.deletedAt;
  const localFolder = note.folderId ?? null;
  const remoteFolder = remote.folderId ?? null;
  const folderId = localFolder !== (base.folderId ?? null) ? localFolder : remoteFolder;
  const same =
    body === remote.body &&
    nextKind === remoteKind &&
    pinned === remote.pinned &&
    deletedAt === remote.deletedAt &&
    folderId === remoteFolder;
  if (same) return fromServer(remote);
  const now = Date.now();
  return {
    ...remote,
    kind: nextKind,
    body,
    tags: extractTags(body),
    pinned,
    deletedAt,
    folderId,
    editedAt: body === remote.body ? remote.editedAt : Math.max(now, note.editedAt),
    updatedAt: Math.max(now, remote.updatedAt + 1, note.updatedAt + 1),
    dirty: 1,
    base: baseOf(remote),
  };
}

interface MetaEntry {
  key: string;
  value: number | string | boolean;
}

export interface LocalFile {
  id: string;
  name: string;
  mime: string;
  data?: ArrayBuffer;
  blob?: Blob;
  pending: 0 | 1;
  createdAt: number;
}

const demoEnv = (import.meta as { env?: { MODE?: string; VITE_DEMO?: string } }).env;

export const db = new Dexie(demoEnv?.MODE === "demo" || demoEnv?.VITE_DEMO === "1" ? "splot-demo" : "notatki") as Dexie & {
  notes: EntityTable<LocalNote, "id">;
  meta: EntityTable<MetaEntry, "key">;
  files: EntityTable<LocalFile, "id">;
  folders: EntityTable<LocalFolder, "id">;
  pageHistory: EntityTable<PageHistory, "id">;
};

db.version(1).stores({
  notes: "id, dirty, editedAt, deletedAt",
  meta: "key",
});

db.version(2).stores({
  files: "id, pending",
});

db.version(3)
  .stores({
    folders: "id, dirty",
  })
  .upgrade((tx) => tx.table("meta").put({ key: "lastRev", value: 0 }));

db.version(4)
  .stores({})
  .upgrade((tx) =>
    tx
      .table("notes")
      .toCollection()
      .modify((note: Partial<LocalNote>) => {
        note.kind ??= "note";
      }),
  );

db.version(5).stores({ pageHistory: "id" });

export async function getMeta<T extends MetaEntry["value"]>(key: string, fallback: T): Promise<T> {
  return ((await db.meta.get(key))?.value as T | undefined) ?? fallback;
}

export async function setMeta(key: string, value: MetaEntry["value"]) {
  await db.meta.put({ key, value });
}
