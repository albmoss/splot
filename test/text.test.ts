import assert from "node:assert/strict";
import { test } from "node:test";
import { linkTargets } from "../shared/links.ts";
import { applyReplacements, matchingLines } from "../shared/text.ts";

test("a replacement must match exactly once, and a list applies in order", () => {
  const body = "Profil\n\nRozmowa po polsku.\n\nKod po angielsku.";
  assert.equal(
    applyReplacements(body, [
      { old: "Rozmowa po polsku", new: "Rozmowa po polsku (zawsze)" },
      { old: "(zawsze).", new: "(zawsze)!" },
    ]),
    "Profil\n\nRozmowa po polsku (zawsze)!\n\nKod po angielsku.",
  );
  assert.deepEqual(applyReplacements(body, [{ old: "po ", new: "w " }]), { error: "replace_ambiguous", index: 0 });
  assert.deepEqual(applyReplacements(body, [{ old: "Profil", new: "P" }, { old: "brak", new: "x" }]), { error: "replace_not_found", index: 1 });
});

test("search shows the lines that match the most words, not the title", () => {
  const body = "Studia\n\nDyski tylko po VPN z domu.\n\nNa PC jest profil VPN „PJATK VPN”.\n\nPlan zajęć.";
  assert.deepEqual(matchingLines(body, "vpn pc"), ["Dyski tylko po VPN z domu.", "Na PC jest profil VPN „PJATK VPN”."]);
  assert.deepEqual(matchingLines(body, "studia"), ["Dyski tylko po VPN z domu."]);
  assert.match(matchingLines(`T\n\n${"a".repeat(300)} szukane ${"b".repeat(300)}`, "szukane")[0], /^….*szukane.*…$/);
});

test("links are found with and without the editor's old escaping", () => {
  assert.deepEqual(linkTargets("Zobacz [[Gust]], \\[\\[Profil|mój\\]\\] i [[ gust ]]"), ["gust", "profil"]);
});
