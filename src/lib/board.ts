import { plainLines } from "../../shared/text.ts";

const IMAGE_MD = /!\[[^\]]*\]\((\/api\/files\/[0-9a-f-]{36})\)/g;
const LINK_RE = /<(https?:\/\/[^<>\s]+)>|\]\((https?:\/\/[^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)|(https?:\/\/[^\s<>"']+)/;
const BARE_LINK_LINE = /^<?https?:\/\/\S+>?$/;

export interface Tile {
  images: string[];
  host: string | null;
  lines: string[];
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function tileOf(body: string): Tile {
  const images = [...body.matchAll(IMAGE_MD)].map((match) => match[1]);
  const withoutFiles = body.replace(/!?\[[^\]]*\]\(\/api\/files\/[0-9a-f-]{36}\)/g, "");
  const link = LINK_RE.exec(withoutFiles);
  const lines = plainLines(withoutFiles).filter((line) => !BARE_LINK_LINE.test(line));
  return { images, host: hostOf(link?.[1] ?? link?.[2] ?? link?.[3]), lines };
}

export function normalizeLink(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const candidate = /^https?:\/\//i.test(text) ? text : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(text) ? `https://${text}` : null;
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
