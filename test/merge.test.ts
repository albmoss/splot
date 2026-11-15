import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeText } from "../shared/merge.ts";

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
