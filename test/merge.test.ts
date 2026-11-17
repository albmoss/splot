import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeText } from "../shared/merge.ts";
import type { NoteRecord } from "../shared/types.ts";
import { fromServer, mergeNote, type LocalNote } from "../src/lib/db.ts";

const base = "Zakupy\n\nmleko\n\nchleb";

test("an agent append survives while the user edits another line", () => {
  const local = "Zakupy na sobotę\n\nmleko\n\nchleb";
  const remote = "Zakupy\n\nmleko\n\nchleb\n\nmasło od agenta";
  assert.equal(mergeText(base, local, remote), "Zakupy na sobotę\n\nmleko\n\nchleb\n\nmasło od agenta");
});

test("an agent append survives while the user types in the last line", () => {
  const local = "Zakupy\n\nmleko\n\nchleb razowy";
  const remote = "Zakupy\n\nmleko\n\nchleb\n\nmasło od agenta";
  assert.equal(mergeText(base, local, remote), "Zakupy\n\nmleko\n\nchleb razowy\n\nmasło od agenta");
});

test("both sides appending keeps both texts, the user's first", () => {
  const local = `${base}\n\njajka`;
  const remote = `${base}\n\nser`;
  const merged = mergeText(base, local, remote);
  assert.ok(merged.startsWith(`${base}\n\njajka`));
  assert.ok(merged.includes("ser"));
});

test("when both rewrite the same line the user's version stays", () => {
  assert.equal(mergeText(base, "Zakupy\n\nmleko 2%\n\nchleb", "Zakupy\n\nmleko owsiane\n\nchleb"), "Zakupy\n\nmleko 2%\n\nchleb");
});

test("a remote deletion elsewhere applies", () => {
  assert.equal(mergeText(base, "Zakupy!\n\nmleko\n\nchleb", "Zakupy\n\nchleb"), "Zakupy!\n\nchleb");
});

function record(body: string, folderId: string | null, rev = 1): NoteRecord {
  return { id: "note-0001", body, pinned: false, tags: [], createdAt: 1, editedAt: 1, updatedAt: 1, deletedAt: null, rev, updatedBy: "user", folderId, kind: "note" };
}

test("a local folder move survives a remote edit", () => {
  const local: LocalNote = { ...fromServer(record(base, null)), folderId: "folder-a", updatedAt: 2, dirty: 1 };
  const merged = mergeNote(local, record(`${base}\n\nser`, null, 2), local.body);
  assert.equal(merged.folderId, "folder-a");
  assert.equal(merged.body, `${base}\n\nser`);
  assert.equal(merged.dirty, 1);
});

test("a remote folder move applies when the local folder is unchanged", () => {
  const local: LocalNote = { ...fromServer(record(base, "folder-a")), body: `${base}\n\njajka`, updatedAt: 2, dirty: 1 };
  const merged = mergeNote(local, record(base, "folder-b", 2), local.body);
  assert.equal(merged.folderId, "folder-b");
  assert.equal(merged.body, `${base}\n\njajka`);
});

test("a local folder move alone stays dirty, matching folders settle clean", () => {
  const moved: LocalNote = { ...fromServer(record(base, null)), folderId: "folder-a", updatedAt: 2, dirty: 1 };
  assert.equal(mergeNote(moved, record(base, null, 2), moved.body).dirty, 1);
  assert.equal(mergeNote(moved, record(base, "folder-a", 2), moved.body).dirty, 0);
});

test("rows cached before folders existed read a missing folder as the default", () => {
  const legacy = {
    id: "note-0001",
    body: base,
    pinned: false,
    tags: [],
    createdAt: 1,
    editedAt: 1,
    updatedAt: 2,
    deletedAt: null,
    rev: 1,
    updatedBy: "user",
    dirty: 1,
    base: { body: base, pinned: false, deletedAt: null },
  } as unknown as LocalNote;
  const merged = mergeNote(legacy, record(base, "folder-b", 2), legacy.body);
  assert.equal(merged.folderId, "folder-b");
  assert.equal(merged.dirty, 0);
});
