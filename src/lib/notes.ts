import { isStructuredKind } from "../../shared/pages.ts";
import { extractTags, MAX_BODY, pageContent, privateBody } from "../../shared/text.ts";
import type { NoteKind } from "../../shared/types.ts";
import { db, type LocalNote } from "./db.ts";
import { clearDraft, hasDraft, readDraft } from "./draft.ts";
import { matchesPage, recordEdit } from "./pageHistory.ts";
import { sync } from "./sync.ts";

export async function change(id: string, patch: (note: LocalNote) => Partial<LocalNote> | null, action: "edit" | "convert" = "edit") {
  const updated = await db.transaction("rw", db.notes, db.pageHistory, async () => {
    const note = await db.notes.get(id);
    if (!note) return false;
    const fields = patch(note);
    if (!fields) return false;
    if (fields.body !== undefined && pageContent(note.body) !== note.body) {
      fields.body = privateBody(fields.body);
      if (fields.body.length > MAX_BODY) throw new Error("Page too long");
      fields.tags = extractTags(fields.body);
    }
    const kind = fields.kind ?? note.kind;
    const body = fields.body ?? note.body;
    if (kind !== note.kind || pageContent(body) !== pageContent(note.body)) {
      const history = await db.pageHistory.get(id);
      await db.pageHistory.put(recordEdit(history, note, { kind, body }, action === "convert"));
    }
    await db.notes.update(id, { ...fields, updatedAt: Math.max(Date.now(), note.updatedAt + 1), dirty: 1 });
    return true;
  });
  if (updated) sync.schedule();
}

export async function stepPageHistory(id: string, direction: -1 | 1) {
  const updated = await db.transaction("rw", db.notes, db.pageHistory, async () => {
    const note = await db.notes.get(id);
    const history = await db.pageHistory.get(id);
    if (!note || note.deletedAt || note.incoming || hasDraft(id) || !matchesPage(history, note)) return false;
    const cursor = history.cursor + direction;
    const frame = history.frames[cursor];
    if (!frame) return false;
    // A private tag inside Markdown may be hidden inside a structured page's JSON.
    const body = note.tags.includes("prywatne") ? privateBody(frame.body) : frame.body;
    if (body.length > MAX_BODY) throw new Error("Page too long");
    const now = Date.now();
    await db.notes.update(id, {
      kind: frame.kind, body, tags: extractTags(body), editedAt: now,
      updatedAt: Math.max(now, note.updatedAt + 1), dirty: 1,
    });
    await db.pageHistory.update(id, { cursor });
    return true;
  });
  if (updated) sync.schedule();
  return updated;
}

export async function createNote(body = "", folderId: string | null = null, kind: NoteKind = "note"): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await db.notes.add({
    id,
    body,
    pinned: false,
    tags: extractTags(body),
    createdAt: now,
    editedAt: now,
    updatedAt: now,
    deletedAt: null,
    rev: 0,
    updatedBy: "user",
    folderId: kind === "inspiration" ? null : folderId,
    kind,
    dirty: body ? 1 : 0,
  });
  if (body) sync.schedule();
  return id;
}

function saveBody(id: string, body: string) {
  return change(id, (note) =>
    note.body === body ? null : { body: body.slice(0, MAX_BODY), tags: extractTags(body), editedAt: Date.now() },
  );
}

export async function flushDraft() {
  const draft = readDraft();
  if (!draft) return;
  await saveBody(draft.id, draft.body);
  clearDraft(draft);
}

export async function setPrivate(id: string, enabled: boolean) {
  await flushDraft();
  await db.transaction("rw", db.notes, async () => {
    const note = await db.notes.get(id);
    if (!note || note.deletedAt) return;
    const body = enabled ? privateBody(note.body) : pageContent(note.body);
    if (body.length > MAX_BODY) throw new Error("Page too long");
    if (!enabled && extractTags(body).includes("prywatne")) throw new Error("Inline tag");
    await db.notes.update(id, {
      body, tags: extractTags(body), dirty: 1, updatedAt: Math.max(Date.now(), note.updatedAt + 1),
    });
  });
  sync.schedule();
}

export function setPinned(id: string, pinned: boolean) {
  return change(id, (note) => (note.pinned === pinned ? null : { pinned }));
}

export async function moveToTrash(id: string) {
  await flushDraft();
  return change(id, (note) => (note.deletedAt ? null : { deletedAt: Date.now(), pinned: false }));
}

export function restoreFromTrash(id: string) {
  return change(id, (note) => (note.deletedAt ? { deletedAt: null } : null));
}

export async function discardIfEmpty(id: string) {
  await flushDraft();
  const note = await db.notes.get(id);
  if (!note || note.deletedAt || isStructuredKind(note.kind) || note.body.trim()) return;
  if (note.rev === 0) await db.transaction("rw", db.notes, db.pageHistory, async () => {
    await db.notes.delete(id);
    await db.pageHistory.delete(id);
  });
  else await moveToTrash(id);
}
