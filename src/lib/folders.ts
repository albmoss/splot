import { MAX_FOLDER_NAME } from "../../shared/types.ts";
import { db } from "./db.ts";
import { change, flushDraft } from "./notes.ts";
import { sync } from "./sync.ts";

export async function createFolder(name: string): Promise<string> {
  const clean = name.trim().slice(0, MAX_FOLDER_NAME);
  if (!clean) throw new Error("folder_name_required");
  const id = crypto.randomUUID();
  const now = Date.now();
  await db.folders.add({ id, name: clean, createdAt: now, updatedAt: now, deletedAt: null, rev: 0, dirty: 1 });
  sync.schedule();
  return id;
}

export async function renameFolder(id: string, name: string): Promise<void> {
  const clean = name.trim().slice(0, MAX_FOLDER_NAME);
  if (!clean) return;
  const updated = await db.transaction("rw", db.folders, async () => {
    const folder = await db.folders.get(id);
    if (!folder || folder.deletedAt !== null || folder.name === clean) return false;
    await db.folders.update(id, { name: clean, updatedAt: Math.max(Date.now(), folder.updatedAt + 1), dirty: 1 });
    return true;
  });
  if (updated) sync.schedule();
}

export async function deleteFolder(id: string): Promise<void> {
  await flushDraft();
  const updated = await db.transaction("rw", db.folders, db.notes, async () => {
    const folder = await db.folders.get(id);
    if (!folder || folder.deletedAt !== null) return false;
    const now = Date.now();
    await db.folders.update(id, { deletedAt: now, updatedAt: Math.max(now, folder.updatedAt + 1), dirty: 1 });
    const notes = await db.notes.filter((n) => n.folderId === id && n.deletedAt === null).toArray();
    for (const note of notes) {
      await db.notes.update(note.id, {
        deletedAt: now,
        pinned: false,
        updatedAt: Math.max(now, note.updatedAt + 1),
        dirty: 1,
      });
    }
    return true;
  });
  if (updated) sync.schedule();
}

export function moveToFolder(noteId: string, folderId: string | null): Promise<void> {
  return change(noteId, (note) => ((note.folderId ?? null) === folderId ? null : { folderId }));
}
