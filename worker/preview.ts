const TIMEOUT_MS = 6_000;
const MAX_HTML = 512 * 1024;
export const MAX_PREVIEW_IMAGE = 5 * 1024 * 1024;
const USER_AGENT = "Mozilla/5.0 (compatible; NotatkiPreview/1.0)";
const IMAGE_TYPES = /^image\/(jpeg|png|gif|webp|avif)$/;
const MAX_REDIRECTS = 5;
const MICROLINK = "https://api.microlink.io/";
const MICROLINK_TIMEOUT_MS = 10_000;

export interface PageMeta {
  title: string | null;
  description: string | null;
  image: string | null;
}

function isPublicHost(raw: string): boolean {
  const host = raw.toLowerCase().replace(/\.+$/, "");
  if (!host || host.includes(":") || host === "localhost" || !host.includes(".")) return false;
  if (/\.(localhost|local|internal|home\.arpa)$/.test(host)) return false;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return true;
  const [a, b, c] = ipv4.slice(1).map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return true;
}

export function previewUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return isPublicHost(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  const out = new Uint8Array(Math.min(size, max));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, out.byteLength - offset);
    out.set(part, offset);
    offset += part.byteLength;
    if (offset >= out.byteLength) break;
  }
  return out;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function clean(text: string | undefined, max: number): string | null {
  if (!text) return null;
  const value = decodeEntities(text).replace(/\s+/g, " ").trim();
  return value ? value.slice(0, max) : null;
}

export function parseMeta(html: string, base: string): PageMeta {
  const meta = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map<string, string>();
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      attrs.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? "");
    }
    const key = (attrs.get("property") ?? attrs.get("name"))?.toLowerCase();
    const content = attrs.get("content");
    if (key && content && !meta.has(key)) meta.set(key, content);
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const rawImage = meta.get("og:image:secure_url") ?? meta.get("og:image") ?? meta.get("twitter:image");
  let image: string | null = null;
  if (rawImage) {
    try {
      image = previewUrl(new URL(decodeEntities(rawImage.trim()), base).href);
    } catch {}
  }
  return {
    title: clean(meta.get("og:title") ?? meta.get("twitter:title") ?? titleTag, 200),
    description: clean(meta.get("og:description") ?? meta.get("twitter:description") ?? meta.get("description"), 300),
    image,
  };
}

async function fetchPublic(startUrl: string, accept: string): Promise<{ res: Response; url: string } | null> {
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  let current = previewUrl(startUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS && current; hop++) {
    const res = await fetch(current, {
      headers: { "User-Agent": USER_AGENT, Accept: accept },
      redirect: "manual",
      signal: deadline,
    }).catch(() => null);
    if (!res) return null;
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      const location = res.headers.get("Location");
      if (!location) return null;
      try {
        current = previewUrl(new URL(location, current).href);
      } catch {
        return null;
      }
      continue;
    }
    return { res, url: current };
  }
  return null;
}

async function readDirect(url: string): Promise<PageMeta | null> {
  const fetched = await fetchPublic(url, "text/html,application/xhtml+xml");
  if (!fetched) return null;
  const { res, url: finalUrl } = fetched;
  if (!res.ok || !/html/i.test(res.headers.get("Content-Type") ?? "")) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  const bytes = await readCapped(res, MAX_HTML).catch(() => null);
  if (!bytes) return null;
  return parseMeta(new TextDecoder().decode(bytes), finalUrl);
}

interface MicrolinkReply {
  status?: string;
  data?: { title?: string; description?: string; image?: { url?: string } | null };
}

async function readMicrolink(url: string): Promise<PageMeta | null> {
  const res = await fetch(`${MICROLINK}?url=${encodeURIComponent(url)}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(MICROLINK_TIMEOUT_MS),
  }).catch(() => null);
  if (!res?.ok) return null;
  const reply = (await res.json().catch(() => null)) as MicrolinkReply | null;
  if (reply?.status !== "success" || !reply.data) return null;
  const image = reply.data.image?.url;
  return {
    title: clean(reply.data.title, 200),
    description: clean(reply.data.description, 300),
    image: image ? previewUrl(image) : null,
  };
}

const hasContent = (meta: PageMeta | null): meta is PageMeta => Boolean(meta && (meta.title || meta.image));

export async function readPage(url: string): Promise<PageMeta | null> {
  const direct = await readDirect(url);
  if (hasContent(direct)) return direct;
  const fallback = await readMicrolink(url);
  return hasContent(fallback) ? fallback : direct;
}

export async function readImage(url: string): Promise<{ data: ArrayBuffer; mime: string } | null> {
  const fetched = await fetchPublic(url, "image/*");
  if (!fetched) return null;
  const { res } = fetched;
  const mime = (res.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  const declared = Number(res.headers.get("Content-Length") ?? 0);
  if (!res.ok || !IMAGE_TYPES.test(mime) || declared > MAX_PREVIEW_IMAGE) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  const bytes = await readCapped(res, MAX_PREVIEW_IMAGE + 1).catch(() => null);
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_PREVIEW_IMAGE) return null;
  return { data: bytes.slice().buffer, mime };
}
