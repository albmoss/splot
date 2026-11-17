import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMeta, previewUrl } from "../worker/preview.ts";

test("link preview reads Open Graph tags in any attribute order and resolves relative images", () => {
  const html = `<html><head><title>Fallback</title>
    <meta content="Kuchnia &amp; jadalnia" property="og:title">
    <meta name='description' content='Jasne drewno, dużo światła'>
    <meta property="og:image" content="/img/kuchnia.jpg?w=800&amp;q=80" />
  </head></html>`;
  assert.deepEqual(parseMeta(html, "https://example.com/blog/post"), {
    title: "Kuchnia & jadalnia",
    description: "Jasne drewno, dużo światła",
    image: "https://example.com/img/kuchnia.jpg?w=800&q=80",
  });
  assert.equal(parseMeta("<title>\n  Tylko tytuł </title>", "https://example.com").title, "Tylko tytuł");
  assert.equal(previewUrl("javascript:alert(1)"), null);
  assert.equal(previewUrl(" https://example.com/a "), "https://example.com/a");
});
