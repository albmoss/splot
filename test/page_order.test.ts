import assert from "node:assert/strict";
import { test } from "node:test";
import type { NoteRecord } from "../shared/types.ts";
import { defaultOrder, movePage, orderPages, pageType } from "../src/lib/pageOrder.ts";
import { pageJournal, pagePreview, STARTER_TABLE } from "../src/lib/pagePreview.ts";
import { createEmptyFeedBody, createEmptyGalleryBody, createStarterPanelsBody, parsePanelsPage, serializePanelsPage } from "../shared/pages.ts";

function page(id: string, editedAt: number, kind: NoteRecord["kind"] = "note", pinned = false): NoteRecord {
  return {
    id, kind, pinned, editedAt, createdAt: editedAt, updatedAt: editedAt,
    body: id, tags: [], folderId: null, rev: 1, updatedBy: "test", deletedAt: null,
  };
}

test("type groups keep pinned pages above all types and newest pages first", () => {
  const pages = [page("a", 1, "feed", true), page("b", 2), page("c", 3, "feed"), page("d", 4)];
  assert.deepEqual(orderPages(pages, defaultOrder).map((n) => n.id), ["a", "d", "c", "b"]);
  assert.deepEqual(orderPages(pages, { mode: "type", ids: [] }).map((n) => n.id), ["a", "d", "b", "c"]);
});

test("a Markdown table can start a page or follow a title", () => {
  const table = "| A | B |\n| --- | :---: |\n| 1 | 2 |";
  assert.equal(pageType({ kind: "note", body: table }), "table");
  assert.equal(pageType({ kind: "note", body: `Title\n\n${table}` }), "table");
  assert.equal(pageType({ kind: "note", body: `Title\n\nText\n\n${table}` }), "note");
  assert.equal(pageType({ kind: "note", body: "| A | B |" }), "note");
});

test("the journal folds unused templates and keeps named or customized pages", () => {
  const panels = parsePanelsPage(createStarterPanelsBody("Linki", true));
  assert.equal(pagePreview({ kind: "panels", body: serializePanelsPage(panels) }).empty, true);
  panels.columns[0].name = "Kursy";
  assert.equal(pagePreview({ kind: "panels", body: serializePanelsPage(panels) }).empty, false);
  assert.equal(pagePreview({ kind: "gallery", body: createEmptyGalleryBody() }).empty, true);
  assert.equal(pagePreview({ kind: "feed", body: createEmptyFeedBody("Artykuły") }).empty, false);
  assert.equal(pagePreview({ kind: "note", body: STARTER_TABLE }).empty, true);
  assert.equal(pagePreview({ kind: "note", body: STARTER_TABLE.replace("|  |", "| 42 |") }).detail, "42");
  assert.equal(pagePreview({ kind: "note", body: "Tytuł" }).empty, false);
});

test("journal navigation follows the visible order and never folds the active draft or a pin", () => {
  const notes = [page("p", 2, "note", true), page("a", 3), page("b", 2), page("c", 1)];
  for (const note of notes) if (note.id !== "a") note.body = "";
  const previews = new Map(notes.map((note) => [note.id, pagePreview(note)]));
  const folded = pageJournal(notes, previews, false, "b");
  assert.equal(folded.emptyCount, 1);
  assert.deepEqual(folded.listed.map((n) => n.id), ["p", "a", "b"]);
  const expanded = pageJournal(notes, previews, true, "b");
  assert.deepEqual(expanded.listed.map((n) => n.id), ["p", "b", "c", "a"]);
});

test("journal summaries show the next task and unread headline without markup", () => {
  const list = pagePreview({ kind: "list", body: "Zakupy\n- [x] Kawa\n- [ ] **Chleb**" });
  assert.equal(list.detail, "1 z 2 · Chleb");
  const items = [{ id: "1", title: "Starszy", read: true }, { id: "2", title: "Nowy", read: false }];
  const body = ["Lektury", "", "```splot-feed", JSON.stringify({ items }), "```"].join("\n");
  assert.equal(pagePreview({ kind: "feed", body }).detail, "Nowy");
  assert.deepEqual(pagePreview({ kind: "feed", body }).headlines, ["Nowy"]);
  assert.equal(list.progress, 0.5);
  const table = pagePreview({ kind: "note", body: "Budżet\n\n| Nazwa | Cena |\n| --- | --- |\n| Chleb | 5 |" });
  assert.deepEqual(table.cells, ["Nazwa", "Cena"]);
  assert.equal(table.title, "Budżet");
});

test("manual order survives edits, ignores absent pages and puts new arrivals first", () => {
  const pages = [page("a", 1), page("b", 2), page("c", 3), page("p", 0, "list", true)];
  assert.deepEqual(movePage(pages, "a", "c", true), ["b", "c", "a", "p"]);
  assert.deepEqual(movePage(pages, "c", "a", false), ["c", "a", "b", "p"]);
  assert.equal(movePage(pages, "p", "a", false), null);
  assert.equal(movePage(pages, "missing", "a", false), null);
  pages[0].editedAt = 50;
  const sorted = orderPages(pages, { mode: "manual", ids: ["b", "deleted", "a"] });
  assert.deepEqual(sorted.map((n) => n.id), ["p", "c", "b", "a"]);
});

test("a fresh panel is an empty grid and older boards preserve their columns", () => {
  const page = parsePanelsPage(createStarterPanelsBody());
  assert.equal(page.layout, "grid");
  assert.deepEqual(page.cards, []);
  assert.deepEqual(page.columns, []);
  const legacy = parsePanelsPage(createStarterPanelsBody("Linki", true));
  assert.equal(legacy.layout, "board");
  assert.deepEqual(parsePanelsPage(serializePanelsPage(legacy)), legacy);
});

test("all views respect independent pinned and manual positions across page types", () => {
  const pages = [page("a", 1, "feed", true), page("b", 2, "note", true), page("c", 3), page("d", 4)];
  for (const mode of ["date", "type", "manual"] as const) {
    const order = { mode, ids: ["c", "d", "b", "a"], pins: ["a", "b"] };
    assert.deepEqual(orderPages(pages, order).map(n => n.id), ["a", "b", ...(mode === "manual" ? ["c", "d"] : ["d", "c"])]);
    assert.deepEqual(orderPages(pages, { mode, ids: order.ids }).slice(0, 2).map(n => n.id), ["b", "a"]);
  }
});

test("editing pinned notes preserves their positions in every view", () => {
  const pages = [page("a", 1, "note", true), page("b", 2, "note", true), page("c", 3)];
  for (const mode of ["date", "type", "manual"] as const) {
    const order = { mode, ids: ["a", "b"] };
    const ids = (rows: NoteRecord[]) => orderPages(rows, order).map((note) => note.id);
    assert.deepEqual(ids([{ ...pages[0], editedAt: 10 }, ...pages.slice(1)]), ids(pages));
  }
});
