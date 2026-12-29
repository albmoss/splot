import assert from "node:assert/strict";
import { test } from "node:test";
import { convertPageContent } from "../shared/pageConvert.ts";
import { privateBody } from "../shared/text.ts";
import { matchesPage, originalView, recordEdit, type PageHistory } from "../src/lib/pageHistory.ts";

const list = {
  id: "shopping",
  kind: "list" as const,
  body: "Przed wyjazdem\n\n## Dom\n\n- [ ] Kupić: **kawę** — 1 kg\n  - [x] [Sklep](https://example.com)\n\n- [x] Żarówki",
};
const feed = { id: list.id, ...convertPageContent(list.kind, list.body, "feed") };

test("returning through several unedited views recovers the exact list, including nesting and blank lines", () => {
  const first = recordEdit(undefined, list, feed, true);
  const panels = convertPageContent(feed.kind, feed.body, "panels");
  const next = recordEdit(first, feed, panels, true);
  assert.equal(originalView(next, panels, "list")?.body, list.body);
  assert.equal(originalView(next, panels, "feed")?.body, feed.body);
  assert.equal(originalView(first, { ...feed, body: privateBody(feed.body) }, "list")?.body, list.body);
});

test("local edits, remote changes and new edits after undo prevent stale restores", () => {
  const converted = recordEdit(undefined, list, feed, true);
  const edited = { ...feed, body: feed.body.replace("Przed wyjazdem", "Nowy tytuł") };
  assert.ok(!matchesPage(converted, edited));
  assert.equal(originalView(converted, edited, "list"), null);
  const changed = recordEdit(converted, feed, edited, false);
  assert.equal(originalView(changed, edited, "list"), null);
  const branch = recordEdit({ ...changed, cursor: 0 }, list, { ...list, body: "Inna lista" }, false);
  assert.equal(branch.frames.length, 2);
  assert.equal(branch.cursor, 1);
  assert.equal(branch.frames[1]!.body, "Inna lista");
});

test("large notes keep a bounded history with at least the last undo", () => {
  let page = list;
  let history: PageHistory | undefined;
  for (let i = 0; i < 10; i++) {
    const next = { ...page, body: String(i).repeat(900_000) };
    history = recordEdit(history, page, next, false);
    page = next;
  }
  assert.ok(history && history.cursor > 0);
  assert.ok(history.frames.reduce((n, f) => n + f.body.length, 0) <= 4_000_000);
});
