import {
  isPanelCardStyle,
  isPanelColor,
  isPanelLayout,
  type NoteRecord,
  type PanelCardStyle,
  type PanelColor,
  type PanelLayout,
} from "./types.ts";

export interface FeedPageEntry {
  id: string;
  title: string;
  url: string | null;
  summary: string;
  tags: string[];
  read: boolean;
  readAt: number | null;
  source: string;
  promotedNoteId: string | null;
  promotedCardId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface FeedPageData {
  title: string;
  items: FeedPageEntry[];
}

export interface PanelsPageColumn {
  id: string;
  name: string;
  color: PanelColor;
}

export interface PanelsPageCard {
  position?: { x: number; y: number };
  id: string;
  columnId: string;
  title: string;
  url: string | null;
  description: string;
  subcategory: string;
  tags: string[];
  sourceFeedNoteId: string | null;
  sourceFeedItemId: string | null;
  createdAt: number;
}

export interface PanelsPageData {
  title: string;
  layout: PanelLayout | "canvas";
  cardStyle: PanelCardStyle;
  columns: PanelsPageColumn[];
  cards: PanelsPageCard[];
}

export interface GalleryPageItem {
  id: string;
  title: string;
  url: string | null;
  image: string | null;
  note: string;
  tag: string;
  createdAt: number;
}

export interface GalleryPageData {
  title: string;
  items: GalleryPageItem[];
}

export const DEFAULT_LINK_COLUMNS: readonly { name: string; color: PanelColor }[] = [
  { name: "design", color: "purple" },
  { name: "ai", color: "blue" },
  { name: "nauka", color: "teal" },
  { name: "seo", color: "green" },
  { name: "cv i praca", color: "indigo" },
  { name: "studia", color: "coral" },
];

export function isStructuredKind(kind: string): kind is "feed" | "panels" | "gallery" {
  return kind === "feed" || kind === "panels" || kind === "gallery";
}

export function pageType(note: Pick<NoteRecord, "kind" | "body">) {
  if (note.kind !== "note") return note.kind;
  return isTableBody(note.body) ? "table" : "note";
}

export function isTableBody(body: string): boolean {
  const start = body.trimStart().split(/\r?\n/, 5).filter((line) => line.trim());
  const header = start[0]?.startsWith("|") ? 0 : 1;
  return !!start[header]?.startsWith("|") && /^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(start[header + 1] ?? "");
}

function firstTitleLine(body: string, fallback: string): string {
  for (const raw of body.split("\n")) {
    const clean = raw.replace(/^#{1,6}\s+/, "").trim();
    if (!clean) continue;
    if (clean.startsWith("```")) break;
    return clean.slice(0, 120);
  }
  return fallback;
}

function extractFenceJson(body: string, lang: string): unknown {
  const re = new RegExp("```" + lang + "\\s*\\n([\\s\\S]*?)\\n```");
  const match = re.exec(body);
  if (!match) return null;
  try {
    return JSON.parse(match[1]!);
  } catch {
    return null;
  }
}

function wrapFence(title: string, lang: string, payload: unknown): string {
  const cleanTitle = title.replace(/\r?\n/g, " ").trim() || "Bez tytułu";
  return `${cleanTitle}\n\n\`\`\`${lang}\n${JSON.stringify(payload)}\n\`\`\``;
}

export function parseFeedPage(body: string): FeedPageData {
  const title = firstTitleLine(body, "Feed");
  const raw = extractFenceJson(body, "splot-feed") as { items?: unknown } | null;
  const items: FeedPageEntry[] = [];
  if (raw && Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      if (typeof e.id !== "string" || typeof e.title !== "string") continue;
      items.push({
        id: e.id,
        title: e.title,
        url: typeof e.url === "string" && e.url.trim() ? e.url : null,
        summary: typeof e.summary === "string" ? e.summary : "",
        tags: Array.isArray(e.tags) ? e.tags.filter((t): t is string => typeof t === "string") : [],
        read: e.read === true,
        readAt: typeof e.readAt === "number" ? e.readAt : null,
        source: typeof e.source === "string" ? e.source : "owner",
        promotedNoteId: typeof e.promotedNoteId === "string" ? e.promotedNoteId : null,
        promotedCardId: typeof e.promotedCardId === "string" ? e.promotedCardId : null,
        createdAt: typeof e.createdAt === "number" ? e.createdAt : Date.now(),
        updatedAt: typeof e.updatedAt === "number" ? e.updatedAt : Date.now(),
      });
    }
  }
  return { title, items };
}

export function serializeFeedPage(data: FeedPageData): string {
  return wrapFence(data.title || "Feed", "splot-feed", { items: data.items });
}

export function createEmptyFeedBody(title = "Feed"): string {
  return serializeFeedPage({ title: title.trim() || "Feed", items: [] });
}

export function parsePanelsPage(body: string): PanelsPageData {
  const title = firstTitleLine(body, "Panele");
  const raw = extractFenceJson(body, "splot-panels") as Record<string, unknown> | null;
  const layout = raw && (raw.layout === "canvas" || isPanelLayout(raw.layout)) ? raw.layout : "board";
  const cardStyle: PanelCardStyle = raw && isPanelCardStyle(raw.cardStyle) ? raw.cardStyle : "rect";
  const columns: PanelsPageColumn[] = [];
  if (raw && Array.isArray(raw.columns)) {
    for (const col of raw.columns) {
      if (!col || typeof col !== "object") continue;
      const c = col as Record<string, unknown>;
      if (typeof c.id !== "string" || typeof c.name !== "string") continue;
      columns.push({
        id: c.id,
        name: c.name,
        color: isPanelColor(c.color) ? c.color : "slate",
      });
    }
  }
  const cards: PanelsPageCard[] = [];
  if (raw && Array.isArray(raw.cards)) {
    for (const card of raw.cards) {
      if (!card || typeof card !== "object") continue;
      const k = card as Record<string, unknown>;
      if (typeof k.id !== "string" || typeof k.columnId !== "string" || typeof k.title !== "string") continue;
      const xy = k.position as { x?: number; y?: number } | null;
      cards.push({
        ...(xy && typeof xy.x === "number" && Number.isFinite(xy.x) && typeof xy.y === "number" && Number.isFinite(xy.y)
          ? { position: { x: xy.x, y: xy.y } } : {}),
        id: k.id,
        columnId: k.columnId,
        title: k.title,
        url: typeof k.url === "string" && k.url.trim() ? k.url : null,
        description: typeof k.description === "string" ? k.description : "",
        subcategory: typeof k.subcategory === "string" ? k.subcategory : "",
        tags: Array.isArray(k.tags) ? k.tags.filter((t): t is string => typeof t === "string") : [],
        sourceFeedNoteId: typeof k.sourceFeedNoteId === "string" ? k.sourceFeedNoteId : null,
        sourceFeedItemId: typeof k.sourceFeedItemId === "string" ? k.sourceFeedItemId : null,
        createdAt: typeof k.createdAt === "number" ? k.createdAt : Date.now(),
      });
    }
  }
  return { title, layout, cardStyle, columns, cards };
}

export function serializePanelsPage(data: PanelsPageData): string {
  return wrapFence(data.title || "Panele", "splot-panels", {
    layout: data.layout,
    cardStyle: data.cardStyle,
    columns: data.columns,
    cards: data.cards,
  });
}

export function createStarterPanelsBody(title = "Linki", withDefaults = false): string {
  const columns: PanelsPageColumn[] = withDefaults
    ? DEFAULT_LINK_COLUMNS.map((c) => ({ id: crypto.randomUUID(), name: c.name, color: c.color }))
    : [];
  return serializePanelsPage({
    title: title.trim() || "Linki",
    layout: withDefaults ? "board" : "grid",
    cardStyle: "rect",
    columns,
    cards: [],
  });
}

export function parseGalleryPage(body: string): GalleryPageData {
  const title = firstTitleLine(body, "Galeria");
  const raw = extractFenceJson(body, "splot-gallery") as { items?: unknown } | null;
  const items: GalleryPageItem[] = [];
  if (raw && Array.isArray(raw.items)) {
    for (const item of raw.items) {
      if (!item || typeof item !== "object") continue;
      const g = item as Record<string, unknown>;
      if (typeof g.id !== "string" || typeof g.title !== "string") continue;
      items.push({
        id: g.id,
        title: g.title,
        url: typeof g.url === "string" && g.url.trim() ? g.url : null,
        image: typeof g.image === "string" && g.image.trim() ? g.image : null,
        note: typeof g.note === "string" ? g.note : "",
        tag: typeof g.tag === "string" ? g.tag : "",
        createdAt: typeof g.createdAt === "number" ? g.createdAt : Date.now(),
      });
    }
  }
  return { title, items };
}

export function serializeGalleryPage(data: GalleryPageData): string {
  return wrapFence(data.title || "Galeria", "splot-gallery", { items: data.items });
}

export function createEmptyGalleryBody(title = "Galeria"): string {
  return serializeGalleryPage({ title: title.trim() || "Galeria", items: [] });
}

export function plainMarkdownExcerpt(markdown: string, max = 180): string {
  const withoutHeadings = markdown.replace(/^[ \t]*#{1,6}[ \t]+.*$/gm, "").trim();
  const source = withoutHeadings || markdown;
  const text = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, " ")
    .replace(/^[ \t]*(?:>[ \t]?)+/gm, "")
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+)/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function pageSummaryText(kind: string, body: string): string {
  if (kind === "feed") {
    const data = parseFeedPage(body);
    const unread = data.items.filter((i) => !i.read).length;
    if (data.items.length === 0) return "Brak wpisów";
    return unread > 0 ? `${unread} do przeczytania · ${data.items.length}` : `${data.items.length} przeczytanych`;
  }
  if (kind === "panels") {
    const data = parsePanelsPage(body);
    if (data.cards.length === 0) return `${data.columns.length} kolumn`;
    return `${data.cards.length} kart · ${data.columns.length} kolumn`;
  }
  if (kind === "gallery") {
    const data = parseGalleryPage(body);
    return data.items.length === 0 ? "Pusta galeria" : `${data.items.length} pozycji`;
  }
  return "";
}
