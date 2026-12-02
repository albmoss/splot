import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { contentWarnings, DAY_MS, normalizeAgentMarkdown, TRASH_DAYS } from "../shared/text.ts";
import type { FolderChange, NoteChange } from "../shared/types.ts";
import { MAX_VERSIONS, SNAPSHOT_GAP_MS, Store, type Sql } from "../worker/store.ts";

function makeStore(db = new DatabaseSync(":memory:")): Store {
  const sql: Sql = {
    all: <T>(query: string, ...params: unknown[]) => db.prepare(query).all(...(params as never[])) as T[],
    run: (query, ...params) => {
      db.prepare(query).run(...(params as never[]));
    },
    tx: (fn) => {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return new Store(sql);
}

function change(id: string, body: string, updatedAt: number, baseRev: number): NoteChange {
  return { id, body, pinned: false, createdAt: updatedAt, editedAt: updatedAt, updatedAt, deletedAt: null, baseRev };
}

const ID = "note-0001";

test("newer edit wins and the overwritten concurrent version lands in history", () => {
  const store = makeStore();
  const t0 = 1_000_000;
  const created = store.sync({ since: 0, changes: [change(ID, "Zakupy\nmleko", t0, 0)] }, "user", t0);
  const rev = created.notes[0].rev;

  store.sync({ since: rev, changes: [change(ID, "Zakupy\nmleko\nchleb", t0 + 5_000, rev)] }, "user", t0 + 5_000);
  const res = store.sync({ since: rev, changes: [change(ID, "Zakupy\nmleko\njajka", t0 + 9_000, rev)] }, "user", t0 + 9_000);

  assert.equal(res.notes.find((n) => n.id === ID)?.body, "Zakupy\nmleko\njajka");
  const versions = store.listVersions(ID);
  assert.equal(versions[0].reason, "conflict");
  assert.equal(versions[0].body, "Zakupy\nmleko\nchleb");
});

test("an older offline edit loses but is kept in history and the response carries the winner", () => {
  const store = makeStore();
  const t0 = 2_000_000;
  const created = store.sync({ since: 0, changes: [change(ID, "Plan", t0, 0)] }, "user", t0);
  const rev = created.notes[0].rev;
  const latest = store.sync({ since: rev, changes: [change(ID, "Plan B", t0 + 60_000, rev)] }, "user", t0 + 60_000);

  const res = store.sync(
    { since: latest.rev, changes: [change(ID, "Plan A offline", t0 + 30_000, rev)] },
    "user",
    t0 + 120_000,
  );

  assert.equal(res.notes.find((n) => n.id === ID)?.body, "Plan B");
  assert.equal(store.listVersions(ID)[0].body, "Plan A offline");
});

test("continuous typing does not flood history; a gap creates one snapshot", () => {
  const store = makeStore();
  const t0 = 3_000_000;
  let rev = store.sync({ since: 0, changes: [change(ID, "a", t0, 0)] }, "user", t0).rev;
  for (let i = 1; i <= 20; i++) {
    rev = store.sync({ since: rev, changes: [change(ID, "a".repeat(i + 1), t0 + i * 1_000, rev)] }, "user", t0 + i * 1_000).rev;
  }
  assert.equal(store.listVersions(ID).length, 0);

  const later = t0 + SNAPSHOT_GAP_MS + 30_000;
  store.sync({ since: rev, changes: [change(ID, "nowa treść", later, rev)] }, "user", later);
  assert.equal(store.listVersions(ID).length, 1);
  assert.equal(store.listVersions(ID)[0].body, "a".repeat(21));
});

test("purged notes propagate as tombstones and cannot be resurrected by a stale client", () => {
  const store = makeStore();
  const t0 = 4_000_000;
  const rev = store.sync({ since: 0, changes: [{ ...change(ID, "stara", t0, 0), deletedAt: t0 }] }, "user", t0).rev;
  assert.ok(store.purgeNote(ID));

  const res = store.sync({ since: rev, changes: [change(ID, "stara", t0 + 1, rev)] }, "user", t0 + 10);
  assert.deepEqual(res.purged, [ID]);
  assert.equal(store.getNote(ID), null);
});

test("an edit based on the latest rev wins even when the device clock is behind", () => {
  const store = makeStore();
  const t0 = 5_000_000;
  const rev = store.sync({ since: 0, changes: [change(ID, "Lista", t0, 0)] }, "user:a", t0).rev;
  const res = store.sync({ since: rev, changes: [change(ID, "Lista\nmleko", t0 - 120_000, rev)] }, "user:b", t0 + 1_000);
  assert.deepEqual(res.applied, [ID]);
  assert.equal(store.getNote(ID)?.body, "Lista\nmleko");
});

test("a stale base rev from the same author still keeps the overwritten text in history", () => {
  const store = makeStore();
  const t0 = 6_000_000;
  const rev = store.sync({ since: 0, changes: [change(ID, "v1", t0, 0)] }, "user", t0).rev;
  store.sync({ since: rev, changes: [change(ID, "v2 z telefonu", t0 + 1_000, rev)] }, "user", t0 + 1_000);
  store.sync({ since: rev, changes: [change(ID, "v2 z komputera", t0 + 2_000, rev)] }, "user", t0 + 2_000);
  assert.equal(store.getNote(ID)?.body, "v2 z komputera");
  assert.equal(store.listVersions(ID)[0].body, "v2 z telefonu");
  assert.equal(store.listVersions(ID)[0].reason, "conflict");
});

test("a trash date far in the past cannot trigger an immediate purge", () => {
  const store = makeStore();
  const now = 400 * DAY_MS;
  store.sync({ since: 0, changes: [{ ...change(ID, "notatka", now, 0), deletedAt: now - 90 * DAY_MS }] }, "user", now);
  assert.equal(store.purgeExpired(now + DAY_MS), 0);
  assert.equal(store.purgeExpired(now + (TRASH_DAYS + 1) * DAY_MS), 1);
});

test("history keeps only the newest versions per note", () => {
  const store = makeStore();
  const t0 = 7_000_000;
  store.createNote("start", false, null, "note", "agent:test", t0, ID);
  for (let i = 1; i <= MAX_VERSIONS + 5; i++) {
    store.updateNote(ID, { body: `wersja ${i}` }, i % 2 ? "agent:a" : "agent:b", t0 + i);
  }
  const versions = store.listVersions(ID);
  assert.equal(versions.length, MAX_VERSIONS);
  assert.equal(versions[0].body, `wersja ${MAX_VERSIONS + 4}`);
});

test("agent text with single newlines becomes separate lines, code and lists stay intact", () => {
  assert.equal(normalizeAgentMarkdown("Tytuł\ndruga linia\ntrzecia"), "Tytuł\n\ndruga linia\n\ntrzecia");
  assert.equal(normalizeAgentMarkdown("Zakupy\n- mleko\n- chleb"), "Zakupy\n- mleko\n- chleb");
  assert.equal(normalizeAgentMarkdown("```\na\nb\n```"), "```\na\nb\n```");
  assert.equal(normalizeAgentMarkdown("| a | b |\n| - | - |\n| 1 | 2 |"), "| a | b |\n| - | - |\n| 1 | 2 |");
  assert.equal(normalizeAgentMarkdown("- lista\nzwykła linia\n> cytat\ntekst"), "- lista\n\nzwykła linia\n> cytat\n\ntekst");
});

test("a merging client's stale change is refused untouched and the current row comes back", () => {
  const store = makeStore();
  const t0 = 8_000_000;
  const rev = store.sync({ since: 0, changes: [change(ID, "Zakupy", t0, 0)] }, "user:a", t0).rev;
  store.updateNote(ID, { append: "masło" }, "agent:test", t0 + 1_000);
  const res = store.sync({ since: rev, changes: [change(ID, "Zakupy na sobotę", t0 + 5_000, rev)], merge: true }, "user:a", t0 + 5_000);
  assert.deepEqual(res.applied, []);
  assert.equal(res.notes.find((n) => n.id === ID)?.body, "Zakupy\n\nmasło");
  assert.equal(store.listVersions(ID).filter((v) => v.reason === "conflict").length, 0);
});

test("only unreferenced files are reported as orphans after the grace period", () => {
  const store = makeStore();
  const t0 = 5_000_000;
  const kept = "11111111-1111-4111-8111-111111111111";
  const orphan = "22222222-2222-4222-8222-222222222222";
  store.addFile({ id: kept, name: "zdjecie.jpg", mime: "image/jpeg", size: 1234, createdAt: t0 });
  store.addFile({ id: orphan, name: "stary.pdf", mime: "application/pdf", size: 3, createdAt: t0 });
  store.sync({ since: 0, changes: [change(ID, `Wakacje\n\n![zdjecie.jpg](/api/files/${kept})`, t0, 0)] }, "user", t0);

  assert.deepEqual(store.orphanFiles(t0 + 1_000), []);
  assert.deepEqual(store.orphanFiles(t0 + DAY_MS + 1), [orphan]);
  store.deleteFiles([orphan]);
  assert.equal(store.getFile(kept)?.size, 1234);
  assert.equal(store.getFile(orphan), null);
});

test("R2 operations stop at the monthly cap and start again next month", () => {
  const store = makeStore();
  assert.equal(store.takeR2Operation("write", "2026-11", 2), true);
  assert.equal(store.takeR2Operation("write", "2026-11", 2), true);
  assert.equal(store.takeR2Operation("write", "2026-11", 2), false);
  assert.equal(store.takeR2Operation("read", "2026-11", 2), true);
  assert.deepEqual(store.r2Operations("2026-11"), { write: 2, read: 1 });
  assert.equal(store.takeR2Operation("write", "2026-12", 2), true);
});

const FOLDER = "folder-0001";

function folder(name: string, updatedAt: number, deletedAt: number | null = null): FolderChange {
  return { id: FOLDER, name, createdAt: updatedAt, updatedAt, deletedAt };
}

test("folders sync last writer wins, clamp future dates and stay as deleted rows", () => {
  const store = makeStore();
  const t0 = 9_000_000;
  const created = store.sync({ since: 0, changes: [], folders: [folder("  Praca  ", t0)] }, "user:a", t0);
  assert.equal(created.folders.length, 1);
  assert.equal(created.folders[0].name, "Praca");
  assert.equal(created.folders[0].rev, created.rev);

  const stale = store.sync({ since: created.rev, changes: [], folders: [folder("Stara", t0 - 1_000)] }, "user:b", t0 + 1_000);
  assert.equal(stale.rev, created.rev);
  assert.deepEqual(stale.folders.map((f) => f.name), ["Praca"]);

  const renamed = store.sync({ since: created.rev, changes: [], folders: [folder("Projekty", t0 + 2_000)] }, "user:b", t0 + 2_000);
  assert.ok(renamed.rev > created.rev);
  assert.equal(renamed.folders[0].name, "Projekty");

  const future = store.sync({ since: renamed.rev, changes: [], folders: [folder("Jutro", t0 + 10 * DAY_MS)] }, "user:c", t0 + 3_000);
  assert.equal(future.folders[0].updatedAt, t0 + 63_000);

  const invalid = store.sync({ since: future.rev, changes: [], folders: [folder("   ", t0 + 90_000)] }, "user:c", t0 + 90_000);
  assert.equal(invalid.rev, future.rev);
  assert.deepEqual(invalid.folders, []);

  const deleted = store.sync({ since: future.rev, changes: [], folders: [folder("Jutro", t0 + 100_000, t0 + 100_000)] }, "user:a", t0 + 100_000);
  assert.equal(deleted.folders[0].deletedAt, t0 + 100_000);
  assert.deepEqual(store.listFolders(), []);
  const fresh = store.sync({ since: 0, changes: [] }, "user:d", t0 + 200_000);
  assert.deepEqual(fresh.folders.map((f) => [f.id, f.deletedAt]), [[FOLDER, t0 + 100_000]]);
});

test("a note change without folderId keeps the server folder, null moves it back", () => {
  const store = makeStore();
  const t0 = 10_000_000;
  store.sync({ since: 0, changes: [], folders: [folder("Praca", t0)] }, "user:a", t0);
  const rev = store.sync({ since: 0, changes: [{ ...change(ID, "Plan", t0, 0), folderId: FOLDER }] }, "user:a", t0).notes[0].rev;
  assert.equal(store.getNote(ID)?.folderId, FOLDER);

  const old = store.sync({ since: rev, changes: [change(ID, "Plan B", t0 + 1_000, rev)] }, "user:old", t0 + 1_000);
  assert.deepEqual(old.applied, [ID]);
  assert.equal(store.getNote(ID)?.folderId, FOLDER);
  assert.equal(store.getNote(ID)?.body, "Plan B");

  store.updateNote(ID, { append: "agent" }, "agent:test", t0 + 2_000);
  assert.equal(store.getNote(ID)?.folderId, FOLDER);
  const version = store.listVersions(ID)[0];
  store.restoreVersion(ID, version.id, "user:a", t0 + 3_000);
  assert.equal(store.getNote(ID)?.folderId, FOLDER);

  const current = store.getNote(ID)!;
  store.sync({ since: 0, changes: [{ ...change(ID, current.body, t0 + 4_000, current.rev), folderId: null }] }, "user:a", t0 + 4_000);
  assert.equal(store.getNote(ID)?.folderId, null);

  const moved = store.getNote(ID)!;
  const ghost = store.sync(
    { since: 0, changes: [{ ...change(ID, moved.body, t0 + 5_000, moved.rev), folderId: "ghost-folder" }], merge: true },
    "user:a",
    t0 + 5_000,
  );
  assert.deepEqual(ghost.applied, [ID]);
  assert.equal(store.getNote(ID)?.folderId, "ghost-folder");
});

test("agent folder filter, counts and unknown folders", () => {
  const store = makeStore();
  const t0 = 11_000_000;
  store.createFolder("Praca", t0, FOLDER);
  assert.ok(typeof store.createNote("W folderze", false, FOLDER, "note", "agent:t", t0, "note-folder") === "object");
  store.createNote("Domyślna", false, null, "note", "agent:t", t0 + 1, "note-default");
  store.sync({ since: 0, changes: [{ ...change("note-ghost", "Duch", t0 + 2, 0), folderId: "ghost-folder" }] }, "user:a", t0 + 2);
  store.createNote("W koszu", false, FOLDER, "note", "agent:t", t0 + 3, "note-trashed");
  store.updateNote("note-trashed", { deleted: true }, "agent:t", t0 + 4);

  const ids = (folderId: string | null) => {
    const notes = store.listNotes({ folder: folderId });
    return notes === "unknown_folder" ? notes : notes.map((n) => n.id).sort();
  };
  assert.deepEqual(ids(FOLDER), ["note-folder"]);
  assert.deepEqual(ids(null), ["note-default", "note-ghost"]);
  assert.equal(ids("ghost-folder"), "unknown_folder");
  assert.deepEqual(store.listFolders().map((f) => ({ ...f })), [{ id: FOLDER, name: "Praca", count: 1 }]);

  assert.equal(store.createNote("x", false, "ghost-folder", "note", "agent:t", t0 + 5, "note-x"), "unknown_folder");
  assert.equal(store.getNote("note-x"), null);
  assert.equal(store.updateNote("note-default", { folderId: "ghost-folder" }, "agent:t", t0 + 5), "unknown_folder");
  const moved = store.updateNote("note-default", { folderId: FOLDER }, "agent:t", t0 + 6);
  assert.equal(typeof moved === "object" && moved.folderId, FOLDER);
  const kept = store.updateNote("note-default", { append: "dalej" }, "agent:t", t0 + 7);
  assert.equal(typeof kept === "object" && kept.folderId, FOLDER);
  const back = store.updateNote("note-default", { folderId: null }, "agent:t", t0 + 8);
  assert.equal(typeof back === "object" && back.folderId, null);

  store.sync({ since: 0, changes: [], folders: [{ ...folder("Praca", t0 + 10_000, t0 + 10_000), createdAt: t0 }] }, "user:a", t0 + 10_000);
  assert.equal(ids(FOLDER), "unknown_folder");
  assert.deepEqual(ids(null), ["note-default", "note-folder", "note-ghost"]);
  assert.equal(store.createNote("y", false, FOLDER, "note", "agent:t", t0 + 11_000, "note-y"), "unknown_folder");
  assert.equal(store.liveFolderIds().size, 0);
});

test("an existing notes table gains folder_id and kind once", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE notes (
    id TEXT PRIMARY KEY, body TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL, edited_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER,
    rev INTEGER NOT NULL, updated_by TEXT NOT NULL
  )`);
  db.exec(`INSERT INTO notes VALUES ('${ID}', 'stara', 0, '[]', 1, 1, 1, NULL, 1, 'user')`);
  makeStore(db);
  const store = makeStore(db);
  assert.equal(store.getNote(ID)?.folderId, null);
  assert.equal(store.getNote(ID)?.kind, "note");
  const columns = db.prepare("PRAGMA table_info(notes)").all();
  assert.equal(columns.filter((c) => c.name === "folder_id").length, 1);
  assert.equal(columns.filter((c) => c.name === "kind").length, 1);
});

test("kind survives changes from clients that do not send it, inspirations never sit in a folder", () => {
  const store = makeStore();
  const t0 = 12_000_000;
  store.createFolder("Praca", t0, FOLDER);
  const list = store.sync({ since: 0, changes: [{ ...change("note-list", "Zakupy\n\n- [ ] mleko", t0, 0), kind: "list", folderId: FOLDER }] }, "user:a", t0);
  assert.equal(list.notes[0].kind, "list");
  const rev = list.notes[0].rev;
  const edited = store.sync({ since: rev, changes: [change("note-list", "Zakupy\n\n- [x] mleko", t0 + 1, rev)] }, "user:old", t0 + 1);
  assert.equal(edited.notes[0].kind, "list");
  assert.equal(edited.notes[0].folderId, FOLDER);

  const idea = store.sync({ since: 0, changes: [{ ...change("note-idea", "https://example.com", t0 + 2, 0), kind: "inspiration", folderId: FOLDER }] }, "user:a", t0 + 2);
  assert.equal(idea.notes.find((n) => n.id === "note-idea")?.folderId, null);
  store.createNote("Gust", true, null, "inspiration", "agent:t", t0 + 3, "note-taste");
  store.createNote("Zwykła", false, null, "note", "agent:t", t0 + 4, "note-plain");

  const ids = (query: Parameters<Store["listNotes"]>[0]) => {
    const notes = store.listNotes(query);
    return notes === "unknown_folder" ? notes : notes.map((n) => n.id).sort();
  };
  assert.deepEqual(ids({ kind: "inspiration" }), ["note-idea", "note-taste"]);
  assert.deepEqual(ids({ kind: "list" }), ["note-list"]);
  assert.deepEqual(ids({ folder: null }), ["note-plain"]);
  const moved = store.updateNote("note-taste", { folderId: FOLDER }, "agent:t", t0 + 5);
  assert.equal(typeof moved === "object" && moved.folderId, null);
  const converted = store.updateNote("note-plain", { kind: "list" }, "agent:t", t0 + 6);
  assert.equal(typeof converted === "object" && converted.kind, "list");
  const bad = store.sync({ since: 0, changes: [{ ...change("note-bad", "x", t0 + 7, 0), kind: "board" as never }] }, "user:a", t0 + 7);
  assert.equal(bad.applied.includes("note-bad"), false);
});

test("an agent edit with a stale baseRev is refused and changes nothing", () => {
  const store = makeStore();
  const t0 = 13_000_000;
  const created = store.createNote("Gust\n\nMinimalizm", true, null, "inspiration", "agent:t", t0, "note-taste");
  assert.ok(typeof created === "object");
  const rev = store.sync({ since: 0, changes: [change("note-taste", "Gust\n\nMinimalizm, jasno", t0 + 1, created.rev)] }, "user:a", t0 + 1).rev;
  assert.equal(store.updateNote("note-taste", { append: "ciemny motyw", baseRev: created.rev }, "agent:t", t0 + 2), "conflict");
  assert.equal(store.getNote("note-taste")?.body, "Gust\n\nMinimalizm, jasno");
  const fresh = store.updateNote("note-taste", { append: "ciemny motyw", baseRev: rev }, "agent:t", t0 + 3);
  assert.equal(typeof fresh === "object" && fresh.body, "Gust\n\nMinimalizm, jasno\n\nciemny motyw");
});

test("an unknown folderId is ignored for inspirations but rejected for notes", () => {
  const store = makeStore();
  const t0 = 14_000_000;
  const idea = store.createNote("Linear", false, "no-such-folder", "inspiration", "agent:t", t0, "note-idea");
  assert.equal(typeof idea === "object" && idea.folderId, null);
  assert.equal(store.createNote("Zwykła", false, "no-such-folder", "note", "agent:t", t0, "note-plain"), "unknown_folder");
  const patched = store.updateNote("note-idea", { folderId: "no-such-folder" }, "agent:t", t0 + 1);
  assert.equal(typeof patched === "object" && patched.folderId, null);
  assert.equal(store.updateNote("note-idea", { kind: "note", folderId: "no-such-folder" }, "agent:t", t0 + 2), "unknown_folder");
});

test("content warnings flag external images and raw HTML, not code or app markup", () => {
  assert.deepEqual(contentWarnings("Kolor\n\n![x](/api/files/0b9a1d3e-1111-4222-8333-444455556666)\n\n<https://linear.app>"), []);
  assert.deepEqual(contentWarnings("Kolor <u>ważny</u> i `<div>` oraz\n\n```\n<img src=x>\n```"), []);
  assert.deepEqual(contentWarnings("![og](https://linear.app/og.png)"), ["external_image"]);
  assert.deepEqual(contentWarnings('Tekst <img src="https://x/y.png"> i <br>'), ["raw_html"]);
});

test("a folder-scoped token sees only its folder, never #prywatne, and files only from visible notes", () => {
  const store = makeStore();
  const t0 = 15_000_000;
  const work = store.createFolder("Praca", t0, "folder-work");
  store.createFolder("Dom", t0, "folder-home");
  store.createNote("Plan\n\n![a](/api/files/aaaaaaaa-1111-4222-8333-444455556666)", false, work.id, "note", "user", t0, "note-plan");
  store.createNote("Hasła #prywatne", false, work.id, "note", "user", t0, "note-private");
  store.createNote("Remont\n\n[[Plan]]", false, "folder-home", "note", "user", t0, "note-home");
  store.createNote("Gust", false, null, "inspiration", "user", t0, "note-board");
  const access = { folders: [work.id], board: false };
  const visible = store.listNotes({}, access);
  assert.deepEqual(Array.isArray(visible) && visible.map((n) => n.id), ["note-plan"]);
  assert.equal(store.getNote("note-home", access), null);
  assert.equal(store.resolveNoteId("note-pr", access), "not_found");
  assert.deepEqual(store.listFolders(access).map((f) => [f.name, f.count]), [["Praca", 1]]);
  assert.deepEqual(store.listTags(access), []);
  assert.ok(store.fileVisible("aaaaaaaa-1111-4222-8333-444455556666", access));
  assert.ok(!store.fileVisible("aaaaaaaa-1111-4222-8333-444455556666", { folders: ["folder-home"], board: true }));
  assert.ok(!store.inScope("note", "folder-home", access));
  assert.ok(!store.inScope("inspiration", null, access));
  assert.deepEqual(store.backlinks("Plan", access), []);
  assert.deepEqual(store.backlinks("plan").map((n) => n.id), ["note-home"]);
  const all = store.listNotes({}, { folders: null, board: true });
  assert.ok(Array.isArray(all) && !all.some((n) => n.id === "note-private"));

  const fresh = store.createFolder("Nowy", t0 + 1, "folder-new");
  store.createNote("Tajne z nowego", false, fresh.id, "note", "user", t0 + 2, "note-new");
  const scopedTok = store.createToken("tok-scoped", "agent", "read_write", "h-scoped", t0, { folders: [work.id], board: false }, "none");
  const boardOnlyTok = store.createToken("tok-board", "prop", "read_write", "h-board", t0, { folders: [], board: true }, "all");
  assert.equal(store.getNote("note-new", scopedTok), null);
  assert.ok(!store.inScope("note", fresh.id, scopedTok));
  const boardVisible = store.listNotes({}, boardOnlyTok);
  assert.deepEqual(Array.isArray(boardVisible) && boardVisible.map((n) => n.id), ["note-board"]);
  assert.equal(store.getNote("note-new", boardOnlyTok), null);
  const updated = store.updateToken(scopedTok.id, { folders: [work.id, fresh.id] });
  assert.ok(updated);
  assert.equal(store.getNote("note-new", updated)?.id, "note-new");
});

test("an accepted proposal merges with the user's edit made in the meantime, a rejected one changes nothing", () => {
  const store = makeStore();
  const t0 = 16_000_000;
  const token = store.createToken("tok-1", "jose", "read_write", "hash", t0, { folders: null, board: true }, "edits");
  const note = store.createNote("Zakupy\n\nmleko", false, null, "note", "user", t0, "note-shop");
  assert.ok(typeof note === "object");
  const base = { body: note.body, rev: note.rev };
  const add = store.addProposal(token, note.id, "update", { body: "Zakupy\n\nmleko\n\nchleb" }, base, t0 + 1, "prop-add");
  const drop = store.addProposal(token, note.id, "delete", { deleted: true }, base, t0 + 1, "prop-drop");
  assert.equal(store.pendingProposalCount(), 2);
  store.sync({ since: 0, changes: [change(note.id, "Zakupy na sobotę\n\nmleko", t0 + 2, note.rev)] }, "user:a", t0 + 2);
  assert.equal(store.decideProposal(drop.id, false, t0 + 3), "rejected");
  const accepted = store.decideProposal(add.id, true, t0 + 3);
  assert.equal(typeof accepted === "object" && accepted.body, "Zakupy na sobotę\n\nmleko\n\nchleb");
  assert.equal(store.getNote(note.id)?.deletedAt, null);
  assert.equal(store.pendingProposalCount(), 0);
  assert.deepEqual(
    store.tokenProposals(token.id).map((p) => [p.id, p.title, p.status]),
    [
      [add.id, "Zakupy", "accepted"],
      [drop.id, "Zakupy", "rejected"],
    ],
  );
  assert.equal(store.decideProposal(add.id, true, t0 + 4), "not_found");
});

test("api_tokens table gains ideas column once and defaults existing tokens to ideas enabled", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, scope TEXT NOT NULL,
    created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER
  )`);
  db.exec(`INSERT INTO api_tokens VALUES ('t1', 'legacy', 'h1', 'read_write', 100, NULL, NULL)`);
  makeStore(db);
  const store = makeStore(db);
  const cols = db.prepare("PRAGMA table_info(api_tokens)").all();
  assert.equal(cols.filter((c) => c.name === "ideas").length, 1);
  const token = store.findToken("h1", 200);
  assert.equal(token?.ideas, true);
  assert.equal(store.listTokens()[0]?.ideas, true);
});

test("ideas lifecycle: create, prefix lookup, filter, rate, promote idempotently, and delete", () => {
  const store = makeStore();
  const t0 = 17_000_000;
  const imgA = "aaaa1111-1111-4111-8111-111111111111";
  const imgB = "bbbb2222-2222-4222-8222-222222222222";
  store.addFile({ id: imgA, name: "kurtka.jpg", mime: "image/jpeg", size: 500, createdAt: t0 });
  store.addFile({ id: imgB, name: "biurko.jpg", mime: "image/jpeg", size: 600, createdAt: t0 });

  const idea1 = store.createIdea({
    id: "11111111-aaaa-4111-8111-111111111111",
    category: "styl",
    title: "Kurtka z lnu",
    body: "Lekka na wiosnę",
    url: "https://example.com/kurtka",
    images: [`/api/files/${imgA}`],
    source: "assistant",
    tokenId: "tok-1",
    now: t0,
  });
  const idea2 = store.createIdea({
    id: "11111122-bbbb-4222-8222-222222222222",
    category: "pokoj",
    title: "Lampa na biurko",
    body: "Ciepłe światło 2700K",
    url: null,
    images: [`/api/files/${imgB}`],
    source: "assistant",
    tokenId: "tok-1",
    now: t0 + 1_000,
  });

  assert.equal(store.unratedIdeaCount(), 2);
  assert.equal(store.resolveIdeaId("111111"), "ambiguous");
  assert.equal(store.resolveIdeaId("11111111"), idea1.id);

  assert.deepEqual(store.listIdeas({ category: "styl" }).map((i) => i.id), [idea1.id]);
  assert.deepEqual(store.listIdeas({ q: "2700k" }).map((i) => i.id), [idea2.id]);

  const liked = store.rateIdea(idea1.id, "like", "  Fajny krój  ", t0 + 2_000);
  assert.ok(typeof liked === "object");
  assert.equal(liked.rating, "like");
  assert.equal(liked.reason, "Fajny krój");
  assert.equal(store.unratedIdeaCount(), 1);
  assert.deepEqual(store.listIdeas({ rating: "rated", since: t0 + 2_000 }).map((i) => i.id), [idea1.id]);
  assert.deepEqual(store.listIdeas({ rating: "unrated" }).map((i) => i.id), [idea2.id]);

  const updated = store.updateIdea(idea1.id, { title: "Lniana kurtka" });
  assert.ok(typeof updated === "object");
  assert.equal(updated.rating, "like");
  assert.equal(updated.reason, "Fajny krój");

  const promoted1 = store.promoteIdea(idea1.id, "user:a", t0 + 3_000, "insp-0001");
  assert.ok(typeof promoted1 === "object");
  assert.equal(promoted1.note.kind, "inspiration");
  assert.equal(promoted1.note.folderId, null);
  assert.match(promoted1.note.body, /Lniana kurtka/);
  assert.match(promoted1.note.body, /https:\/\/example\.com\/kurtka/);
  assert.match(promoted1.note.body, /!\[kurtka\.jpg\]\(\/api\/files\/aaaa1111-1111-4111-8111-111111111111\)/);

  const promotedAgain = store.promoteIdea(idea1.id, "user:a", t0 + 4_000, "insp-0002");
  assert.ok(typeof promotedAgain === "object");
  assert.equal(promotedAgain.note.id, "insp-0001");

  store.updateNote("insp-0001", { deleted: true }, "user:a", t0 + 5_000);
  const rePromoted = store.promoteIdea(idea1.id, "user:a", t0 + 6_000, "insp-0003");
  assert.ok(typeof rePromoted === "object");
  assert.equal(rePromoted.note.id, "insp-0003");

  assert.equal(store.rateIdea(idea2.id, "dislike", "Za mała", t0 + 7_000) !== "not_found", true);
  assert.equal(store.unratedIdeaCount(), 0);
  const cleared = store.rateIdea(idea2.id, null, null, t0 + 8_000);
  assert.ok(typeof cleared === "object");
  assert.equal(cleared.rating, null);
  assert.equal(cleared.reason, null);
  assert.equal(store.unratedIdeaCount(), 1);

  assert.equal(store.deleteIdea(idea2.id, t0 + 9_000), true);
  assert.equal(store.getIdea(idea2.id), null);
  assert.equal(store.unratedIdeaCount(), 0);
});

test("pending proposals and live ideas protect files from orphan cleanup and expose proposal targets", () => {
  const store = makeStore();
  const t0 = 18_000_000;
  const propFile = "cccc3333-3333-4333-8333-333333333333";
  const ideaFile = "dddd4444-4444-4444-8444-444444444444";
  store.addFile({ id: propFile, name: "prop.jpg", mime: "image/jpeg", size: 100, createdAt: t0 });
  store.addFile({ id: ideaFile, name: "idea.jpg", mime: "image/jpeg", size: 100, createdAt: t0 });

  const work = store.createFolder("Praca", t0, "folder-work-01");
  const token = store.createToken("tok-1", "assistant", "read_write", "h1", t0, { folders: null, board: true, ideas: true }, "all");
  store.addProposal(
    token,
    "prop-insp-1",
    "create",
    { body: `Nowa rzecz\n\n![prop.jpg](/api/files/${propFile})`, kind: "inspiration", folderId: null },
    { body: "", rev: 0 },
    t0 + 1,
    "prop-1",
  );
  store.addProposal(
    token,
    "prop-note-1",
    "create",
    { body: "Notatka do pracy", kind: "note", folderId: work.id },
    { body: "", rev: 0 },
    t0 + 2,
    "prop-2",
  );
  store.createIdea({
    id: "idea-file-1",
    category: "moodboard",
    title: "Mood",
    body: "",
    url: null,
    images: [`/api/files/${ideaFile}`],
    source: "assistant",
    tokenId: token.id,
    now: t0 + 3,
  });

  const pending = store.pendingProposals();
  assert.equal(pending[0].id, "prop-2");
  assert.equal(pending[0].kind, "note");
  assert.equal(pending[0].folderName, "Praca");
  assert.equal(pending[1].id, "prop-1");
  assert.equal(pending[1].kind, "inspiration");
  assert.equal(pending[1].folderName, null);

  assert.equal(store.fileVisible(ideaFile, { folders: null, board: true, ideas: true }), true);
  assert.equal(store.fileVisible(ideaFile, { folders: null, board: true, ideas: false }), false);
  assert.deepEqual(store.orphanFiles(t0 + DAY_MS + 100), []);

  store.decideProposal("prop-1", false, t0 + DAY_MS + 200);
  store.deleteIdea("idea-file-1", t0 + DAY_MS + 200);
  assert.deepEqual(store.orphanFiles(t0 + DAY_MS + 300).sort(), [propFile, ideaFile].sort());
});
