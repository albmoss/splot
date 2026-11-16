import Dexie, { type EntityTable } from "dexie";
import { mergeText } from "../../shared/merge.ts";
import { extractTags } from "../../shared/text.ts";
import type { NoteRecord } from "../../shared/types.ts";

export interface NoteBase {
  body: string;
  pinned: boolean;
  deletedAt: number | null;
}

export interface LocalNote extends NoteRecord {
  dirty: 0 | 1;
  base?: NoteBase;
  incoming?: NoteRecord;
}

export function baseOf(note: NoteRecord): NoteBase {
  return { body: note.body, pinned: note.pinned, deletedAt: note.deletedAt };
}

export function fromServer(note: NoteRecord): LocalNote {
  return { ...note, dirty: 0, base: baseOf(note) };
}

export function mergeNote(note: LocalNote, remote: NoteRecord, localBody: string, normalize = (text: string) => text): LocalNote {
  const base = note.base ?? baseOf(remote);
  const body = mergeText(normalize(base.body), localBody, normalize(remote.body));
  const pinned = note.pinned !== base.pinned ? note.pinned : remote.pinned;
  const deletedAt = note.deletedAt !== base.deletedAt ? note.deletedAt : remote.deletedAt;
  const same = body === remote.body && pinned === remote.pinned && deletedAt === remote.deletedAt;
  if (same) return { ...remote, dirty: 0, base: baseOf(remote) };
  const now = Date.now();
  return {
    ...remote,
    body,
    tags: extractTags(body),
    pinned,
    deletedAt,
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

export const db = new Dexie("notatki") as Dexie & {
  notes: EntityTable<LocalNote, "id">;
  meta: EntityTable<MetaEntry, "key">;
  files: EntityTable<LocalFile, "id">;
};

db.version(1).stores({
  notes: "id, dirty, editedAt, deletedAt",
  meta: "key",
});

db.version(2).stores({
  files: "id, pending",
});

export async function getMeta<T extends MetaEntry["value"]>(key: string, fallback: T): Promise<T> {
  return ((await db.meta.get(key))?.value as T | undefined) ?? fallback;
}

export async function setMeta(key: string, value: MetaEntry["value"]) {
  await db.meta.put({ key, value });
}
