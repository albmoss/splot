import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMeta, previewUrl, readImage, readPage } from "../worker/preview.ts";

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

test("previewUrl rejects localhost, local names and private IP ranges", () => {
  for (const bad of [
    "http://localhost:5173/",
    "http://LOCALHOST./",
    "http://127.0.0.1/admin",
    "http://0.0.0.0/",
    "http://0x7f000001/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://100.64.0.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://intranet/secret",
    "http://printer.local/",
  ]) {
    assert.equal(previewUrl(bad), null, bad);
  }
  assert.equal(previewUrl("https://172.32.0.1/ok"), "https://172.32.0.1/ok");
  assert.equal(previewUrl("https://93.184.216.34/page"), "https://93.184.216.34/page");
  assert.equal(parseMeta('<meta property="og:image" content="http://127.0.0.1/a.png">', "https://example.com").image, null);
});

test("readPage and readImage stop redirects into private hosts and follow public ones", async () => {
  const realFetch = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    seen.push(url);
    if (url === "https://example.com/ssrf") {
      return new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/secret" } });
    }
    if (url === "https://example.com/img-ssrf") {
      return new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest" } });
    }
    if (url === "https://example.com/start") {
      return new Response(null, { status: 302, headers: { Location: "/blog/post" } });
    }
    if (url === "https://example.com/blog/post") {
      return new Response('<meta property="og:title" content="OK"><meta property="og:image" content="cover.jpg">', {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    if (url === "https://api.microlink.io/?url=https%3A%2F%2Fexample.com%2Fblocked") {
      return Response.json({ status: "success", data: { title: "Zablokowana", image: { url: "http://10.0.0.1/og.png" } } });
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(await readPage("https://example.com/ssrf"), null);
    assert.equal(await readImage("https://example.com/img-ssrf"), null);
    assert.deepEqual(await readPage("https://example.com/start"), {
      title: "OK",
      description: null,
      image: "https://example.com/blog/cover.jpg",
    });
    assert.deepEqual(await readPage("https://example.com/blocked"), { title: "Zablokowana", description: null, image: null });
    assert.deepEqual(seen, [
      "https://example.com/ssrf",
      "https://api.microlink.io/?url=https%3A%2F%2Fexample.com%2Fssrf",
      "https://example.com/img-ssrf",
      "https://example.com/start",
      "https://example.com/blog/post",
      "https://example.com/blocked",
      "https://api.microlink.io/?url=https%3A%2F%2Fexample.com%2Fblocked",
    ]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
