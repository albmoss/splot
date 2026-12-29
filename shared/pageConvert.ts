import {
  createEmptyFeedBody,
  createEmptyGalleryBody,
  createStarterPanelsBody,
  DEFAULT_LINK_COLUMNS,
  pageType,
  parseFeedPage,
  parseGalleryPage,
  parsePanelsPage,
  serializeFeedPage as writeFeed,
  serializeGalleryPage as writeGallery,
  serializePanelsPage as writePanels,
  type FeedPageEntry,
  type GalleryPageItem,
  type PanelsPageCard,
  type PanelsPageColumn,
} from "./pages.ts";
import { LINK_RE } from "./links.ts";
import { extractTags, noteTitle, pageContent, plainLines } from "./text.ts";
import {
  MAX_CARD_DESC,
  MAX_CARD_TITLE,
  MAX_COLUMN_NAME,
  MAX_FEED_SUMMARY,
  MAX_FEED_TAG_LEN,
  MAX_FEED_TAGS,
  MAX_FEED_TITLE,
  MAX_SUBCATEGORY,
  PANEL_COLORS,
  type NoteKind,
  type NoteRecord,
  type PanelColor,
} from "./types.ts";

export type PageTargetType = "note" | "list" | "table" | "panels" | "feed" | "gallery";

export const PAGE_TYPE_ORDER: readonly PageTargetType[] = [
  "note",
  "list",
  "table",
  "panels",
  "feed",
  "gallery",
];

export const PAGE_TYPE_LABELS: Record<PageTargetType, string> = {
  note: "Notatka",
  list: "Lista",
  table: "Tabela",
  panels: "Panele",
  feed: "Feed",
  gallery: "Galeria",
};

const STARTER_TABLE = [
  "| Kolumna 1 | Kolumna 2 | Kolumna 3 |",
  "| --- | --- | --- |",
  "|  |  |  |",
  "|  |  |  |",
].join("\n");

const TABLE_SEP_RE = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;
const FENCE_RE = /^\s*(```|~~~)/;
const TASK_RE = /^(\s*)[-*+]\s+\[([ xX])\](?:\s+(.*))?$/;
const BULLET_RE = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED_RE = /^(\s*)\d+[.)]\s+(.*)$/;
const HEADING_RE = /^\s*(#{1,6})\s+(.*)$/;
const IMAGE_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;
const MD_LINK_RE = /(?<!!)\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/api\/files\/[^)\s]+)\)/;
const BARE_URL_RE = /https?:\/\/[^\s<>()]+/i;
const TASK_URL_RE = /https?:\/\/(?:[^\s<>()]|\([^()\s]*\))+/i;
const FILE_REF_RE = /\/api\/files\/[A-Za-z0-9._-]+/g;
const STATUS_HEADER_RE = /^(?:status|stan|gotowe|done|wykonane|przeczytane)$/i;
const STATUS_DONE_RE = /^(?:☑|✓|✔|x|done|tak|gotowe|zrobione|przeczytane|true)$/i;
const STATUS_TODO_RE = /^(?:☐|nie|todo|do zrobienia|false|pending|-)$/i;

export function currentPageType(note: Pick<NoteRecord, "kind" | "body">): PageTargetType {
  const type = pageType(note);
  return type === "inspiration" ? "note" : type;
}

function stripTrailingPunctuation(url: string): string {
  return url.replace(/[.,;:!?]+$/, "");
}

function extractFileRefs(text: string): string[] {
  const refs = new Set<string>();
  for (const match of text.matchAll(FILE_REF_RE)) refs.add(match[0]);
  return [...refs];
}

function extractImages(text: string): { alt: string; src: string; raw: string }[] {
  const out: { alt: string; src: string; raw: string }[] = [];
  for (const match of text.matchAll(IMAGE_RE)) {
    const src = match[2]!.trim();
    if (src) out.push({ alt: match[1]!.trim(), src, raw: match[0] });
  }
  return out;
}

function removeImages(text: string): string {
  return text.replace(IMAGE_RE, "").replace(/[ \t]{2,}/g, " ").trim();
}

function dedupeTags(rawTags: string[]): string[] {
  const out: string[] = [];
  for (const raw of rawTags) {
    const tag = raw.trim().replace(/^#+/, "").toLowerCase().slice(0, MAX_FEED_TAG_LEN).trim();
    if (!tag || tag === "prywatne" || out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= MAX_FEED_TAGS) break;
  }
  return out;
}

function stripInlineTags(text: string): string {
  const cleaned = text.replace(/(?<![\p{L}\p{N}_&/#])#([\p{L}\p{N}_-]*\p{L}[\p{L}\p{N}_-]*)/gu, "").replace(/\s{2,}/g, " ").trim();
  return cleaned || text.trim();
}

// Keep long paragraphs in the detail field and split overflow into editable items.
function fitTitle(raw: string, detail: string, limit: number) {
  const title = singleLine(raw) || "Bez tytułu";
  if (title.length <= limit) return { title, detail: detail.trim() };
  const preview = title.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  return {
    title: preview + "…",
    detail: detail.includes(raw) ? detail.trim() : [raw, detail].filter(Boolean).join("\n\n").trim(),
  };
}

function splitDetail(text: string, limit: number): string[] {
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > limit) {
    const chunk = text.slice(start, start + limit);
    const boundary = Math.max(chunk.lastIndexOf("\n"), chunk.lastIndexOf(" "));
    let end = start + (boundary >= limit / 2 ? boundary + 1 : limit);
    const nearEnd = text.slice(end - 100, end + 12);
    const file = nearEnd.lastIndexOf("/api/files/", 99);
    if (file >= 0 && !/[\s)]/.test(nearEnd.slice(file, 100))) end -= 100 - file;
    if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    parts.push(text.slice(start, end));
    start = end;
  }
  parts.push(text.slice(start));
  return parts;
}

function serializePanelsPage(data: Parameters<typeof writePanels>[0]) {
  const cards = data.cards.flatMap(card => splitDetail(card.description, MAX_CARD_DESC).map((description, i) => ({
    ...card, id: i ? crypto.randomUUID() : card.id, description,
  })));
  return writePanels({ ...data, cards });
}

function serializeFeedPage(data: Parameters<typeof writeFeed>[0]) {
  const items = data.items.flatMap(item => splitDetail(item.summary, MAX_FEED_SUMMARY).map((summary, i) => ({
    ...item, id: i ? crypto.randomUUID() : item.id, summary,
  })));
  return writeFeed({ ...data, items });
}

function serializeGalleryPage(data: Parameters<typeof writeGallery>[0]) {
  const items = data.items.flatMap(item => splitDetail(item.note, 1000).map((note, i) => ({
    ...item, id: i ? crypto.randomUUID() : item.id, note,
  })));
  return writeGallery({ ...data, items });
}

function singleLine(text: string): string {
  return text.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
}

function escapeTableCell(value: string): string {
  return singleLine(value).replace(/\|/g, "\\|");
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutEnd = inner.endsWith("|") && !inner.endsWith("\\|") ? inner.slice(0, -1) : inner;
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < withoutEnd.length; i++) {
    if (withoutEnd[i] === "\\" && withoutEnd[i + 1] === "|") {
      current += "|";
      i++;
    } else if (withoutEnd[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += withoutEnd[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function buildTable(headers: string[], rows: string[][]): string {
  const cols = headers.length;
  const headerRow = `| ${headers.map(escapeTableCell).join(" | ")} |`;
  const sepRow = `| ${headers.map(() => "---").join(" | ")} |`;
  const bodyRows = (rows.length > 0 ? rows : [Array.from({ length: cols }, () => "")]).map((row) => {
    const padded = Array.from({ length: cols }, (_, i) => escapeTableCell(row[i] ?? ""));
    return `| ${padded.join(" | ")} |`;
  });
  return [headerRow, sepRow, ...bodyRows].join("\n");
}

interface ExtractedTable {
  headers: string[];
  rows: string[][];
  rawTable: string;
  before: string;
  after: string;
}

function extractFirstTable(body: string): ExtractedTable | null {
  const lines = body.split("\n");
  let inFence = false;
  for (let i = 0; i < lines.length - 1; i++) {
    if (FENCE_RE.test(lines[i]!)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const line = lines[i]!.trim();
    const next = lines[i + 1]!.trim();
    if (line.startsWith("|") && TABLE_SEP_RE.test(next)) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      let end = i + 2;
      while (end < lines.length) {
        const rowLine = lines[end]!.trim();
        if (!rowLine.startsWith("|")) break;
        rows.push(splitTableRow(rowLine));
        end++;
      }
      return {
        headers,
        rows,
        rawTable: lines.slice(i, end).join("\n"),
        before: lines.slice(0, i).join("\n").trim(),
        after: lines.slice(end).join("\n").trim(),
      };
    }
  }
  return null;
}

function isStarterTableData(table: ExtractedTable): boolean {
  const defaultHeaders =
    table.headers.length === 3 &&
    table.headers[0] === "Kolumna 1" &&
    table.headers[1] === "Kolumna 2" &&
    table.headers[2] === "Kolumna 3";
  const allRowsEmpty = table.rows.every((row) => row.every((cell) => cell.trim() === ""));
  return defaultHeaders && allRowsEmpty && !table.after.trim();
}

function splitMarkdownTitle(body: string): { title: string; titleRaw: string; rest: string } {
  const lines = body.split("\n");
  let firstIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.trim()) {
      firstIdx = i;
      break;
    }
  }
  if (firstIdx < 0) return { title: "", titleRaw: "", rest: "" };
  const first = lines[firstIdx]!.trim();
  const nextNonEmpty = lines.slice(firstIdx + 1).find((l) => l.trim())?.trim() ?? "";

  const isTableStart = first.startsWith("|") && TABLE_SEP_RE.test(nextNonEmpty);
  const isListOrTask = TASK_RE.test(first) || BULLET_RE.test(first) || ORDERED_RE.test(first);
  const isSubHeading = /^#{2,6}\s+/.test(first);
  const isCodeOrImage = FENCE_RE.test(first) || /^!\[/.test(first) || /^>\s?/.test(first);

  if (isTableStart || isListOrTask || isSubHeading || isCodeOrImage) {
    return { title: "", titleRaw: "", rest: body.trim() };
  }

  const rest = lines.slice(firstIdx + 1).join("\n").trim();
  const hasRichInline = Boolean(
    extractImages(first).length > 0 ||
    MD_LINK_RE.test(first) ||
    BARE_URL_RE.test(first) ||
    extractFileRefs(first).length > 0,
  );
  if (first.length > 120 || (!rest && hasRichInline)) {
    return { title: "", titleRaw: "", rest: body.trim() };
  }

  const cleanTitle = first.replace(/^#\s+/, "").trim();
  return { title: cleanTitle, titleRaw: first, rest };
}

function urlFallbackTitle(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/$/, "");
    return (parsed.hostname.replace(/^www\./, "") + (path && path !== "/" ? path : "")).slice(0, 120);
  } catch {
    return url.slice(0, 120);
  }
}

function parseLinkAndText(raw: string): {
  title: string;
  url: string | null;
  detail: string;
  tags: string[];
} {
  const tags = dedupeTags(extractTags(raw));
  const noImages = removeImages(raw);
  let url: string | null = null;
  let working = noImages;

  const mdMatch = MD_LINK_RE.exec(working);
  if (mdMatch) {
    url = mdMatch[2]!.trim();
    const label = mdMatch[1]!.trim();
    const before = working.slice(0, mdMatch.index).trim();
    const after = working.slice(mdMatch.index + mdMatch[0].length).trim();
    const afterClean = after.replace(/^[—–\-:]+\s*/, "").trim();
    if (!before && afterClean) {
      return {
        title: stripInlineTags(label),
        url,
        detail: stripInlineTags(afterClean),
        tags,
      };
    }
    working = [before, label, after].filter(Boolean).join(" ").trim();
  } else {
    const bareMatch = BARE_URL_RE.exec(working);
    if (bareMatch) {
      url = stripTrailingPunctuation(bareMatch[0]);
      working = (working.slice(0, bareMatch.index) + " " + working.slice(bareMatch.index + url.length))
        .replace(/\s+/g, " ")
        .trim();
    }
  }

  const stripped = stripInlineTags(working).replace(/^\*\*(.+?)\*\*(.*)$/, "$1$2").trim();
  const dashSplit = /^(.+?)\s+[—–-]\s+(.+)$/.exec(stripped);
  if (dashSplit) {
    return {
      title: dashSplit[1]!.replace(/^\*\*|\*\*$/g, "").trim(),
      url,
      detail: dashSplit[2]!.trim(),
      tags,
    };
  }
  const colonSplit = /^([^:]{1,80}?):\s+(.+)$/.exec(stripped);
  if (colonSplit && !/^https?$/i.test(colonSplit[1]!.trim())) {
    return {
      title: colonSplit[1]!.replace(/^\*\*|\*\*$/g, "").trim(),
      url,
      detail: colonSplit[2]!.trim(),
      tags,
    };
  }
  const title = stripped || (url ? urlFallbackTitle(url) : "");
  return { title, url, detail: "", tags };
}

function starterOutput(title: string, target: PageTargetType): { kind: NoteKind; body: string } {
  const cleanTitle = title.trim();
  switch (target) {
    case "note":
      return { kind: "note", body: cleanTitle };
    case "list":
      return { kind: "list", body: cleanTitle ? `${cleanTitle}\n\n- [ ] ` : "" };
    case "table":
      return { kind: "note", body: cleanTitle ? `${cleanTitle}\n\n${STARTER_TABLE}` : STARTER_TABLE };
    case "panels":
      return { kind: "panels", body: createStarterPanelsBody(cleanTitle || "Linki") };
    case "feed":
      return { kind: "feed", body: createEmptyFeedBody(cleanTitle || "Feed") };
    case "gallery":
      return { kind: "gallery", body: createEmptyGalleryBody(cleanTitle || "Galeria") };
  }
}

function detectStarterTitle(fromType: PageTargetType, cleanBody: string): { isStarter: boolean; title: string } {
  if (!cleanBody.trim()) return { isStarter: true, title: "" };

  if (fromType === "feed") {
    const data = parseFeedPage(cleanBody);
    if (data.items.length === 0) {
      return { isStarter: true, title: data.title === "Feed" ? "" : data.title };
    }
    return { isStarter: false, title: data.title };
  }

  if (fromType === "panels") {
    const data = parsePanelsPage(cleanBody);
    const hasOnlyDefaultColumns =
      data.columns.length === DEFAULT_LINK_COLUMNS.length &&
      data.columns.every(
        (col, i) =>
          col.name === DEFAULT_LINK_COLUMNS[i]!.name && col.color === DEFAULT_LINK_COLUMNS[i]!.color,
      );
    if (data.cards.length === 0 && (data.columns.length === 0 || hasOnlyDefaultColumns)) {
      const isDefaultTitle = data.title === "Linki" || data.title === "Panele";
      return { isStarter: true, title: isDefaultTitle ? "" : data.title };
    }
    return { isStarter: false, title: data.title };
  }

  if (fromType === "gallery") {
    const data = parseGalleryPage(cleanBody);
    if (data.items.length === 0) {
      return { isStarter: true, title: data.title === "Galeria" ? "" : data.title };
    }
    return { isStarter: false, title: data.title };
  }

  if (fromType === "table") {
    const table = extractFirstTable(cleanBody);
    if (table && isStarterTableData(table)) {
      const beforeLines = table.before.split("\n").filter((l) => l.trim());
      if (beforeLines.length <= 1) {
        const title = beforeLines[0] ? beforeLines[0].replace(/^#\s+/, "").trim() : "";
        return { isStarter: true, title };
      }
    }
    return { isStarter: false, title: "" };
  }

  if (fromType === "list") {
    const { title, rest } = splitMarkdownTitle(cleanBody);
    const checkText = title ? rest : cleanBody;
    const realLines = checkText
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !/^[-*+]\s+(?:\[[ xX]\]\s*)?$/.test(l));
    if (realLines.length === 0) {
      return { isStarter: true, title };
    }
    return { isStarter: false, title };
  }

  // note
  const { title, rest } = splitMarkdownTitle(cleanBody);
  if (!rest && title) {
    return { isStarter: true, title };
  }
  return { isStarter: false, title };
}

function splitRowCellsForNote(line: string): [string, string] {
  const trimmed = line.trim();
  const mdLinkOnly = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/api\/files\/[^)\s]+)\)$/.exec(trimmed);
  if (mdLinkOnly) {
    return [mdLinkOnly[1]!.trim(), mdLinkOnly[2]!.trim()];
  }
  const dashSplit = /^(.+?)\s+[—–-]\s+(.+)$/.exec(trimmed);
  if (dashSplit) {
    return [dashSplit[1]!.trim(), dashSplit[2]!.trim()];
  }
  const colonSplit = /^([^:]{1,80}?):\s+(.+)$/.exec(trimmed);
  if (colonSplit && !/^https?$/i.test(colonSplit[1]!.trim())) {
    return [colonSplit[1]!.trim(), colonSplit[2]!.trim()];
  }
  const mdLinkWithRest = /^(\[[^\]]+\]\((?:https?:\/\/[^)\s]+|\/api\/files\/[^)\s]+)\))\s+(.+)$/.exec(trimmed);
  if (mdLinkWithRest) {
    return [mdLinkWithRest[1]!.trim(), mdLinkWithRest[2]!.trim()];
  }
  return [trimmed, ""];
}

function convertNoteToList(cleanBody: string): string {
  const { titleRaw, rest } = splitMarkdownTitle(cleanBody);
  const content = titleRaw ? rest : cleanBody;
  const out: string[] = [];
  let inFence = false;

  for (const line of content.split("\n")) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) {
      out.push("");
      continue;
    }
    if (
      TASK_RE.test(line) ||
      HEADING_RE.test(line) ||
      trimmed.startsWith("|") ||
      trimmed.startsWith(">") ||
      /^!\[/.test(trimmed) ||
      /^([-*_]\s*){3,}$/.test(trimmed)
    ) {
      out.push(line);
      continue;
    }
    const bullet = BULLET_RE.exec(line);
    if (bullet) {
      out.push(`${bullet[1]}- [ ] ${bullet[2]}`);
      continue;
    }
    const ordered = ORDERED_RE.exec(line);
    if (ordered) {
      out.push(`${ordered[1]}- [ ] ${ordered[2]}`);
      continue;
    }
    out.push(`- [ ] ${trimmed}`);
  }

  const body = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return [titleRaw, body].filter(Boolean).join("\n\n");
}

function convertNoteOrListToTable(fromKind: NoteKind, cleanBody: string): string {
  const existing = extractFirstTable(cleanBody);
  if (existing) {
    const { titleRaw, rest: beforeRest } = splitMarkdownTitle(existing.before);
    const below = [titleRaw ? beforeRest : existing.before, existing.after].filter((s) => s.trim()).join("\n\n");
    return [titleRaw, existing.rawTable, below].filter(Boolean).join("\n\n");
  }

  const { titleRaw, rest } = splitMarkdownTitle(cleanBody);
  const content = titleRaw ? rest : cleanBody;
  const belowBlocks: string[] = [];
  const rows: string[][] = [];
  const isList = fromKind === "list";

  const lines = content.split("\n");
  let inFence = false;
  let fenceLines: string[] = [];
  let currentSection = "";

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      if (!inFence) {
        inFence = true;
        fenceLines = [line];
      } else {
        fenceLines.push(line);
        belowBlocks.push(fenceLines.join("\n"));
        fenceLines = [];
        inFence = false;
      }
      continue;
    }
    if (inFence) {
      fenceLines.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || /^([-*_]\s*){3,}$/.test(trimmed)) continue;

    const images = extractImages(trimmed);
    for (const img of images) belowBlocks.push(img.raw);
    const withoutImgs = removeImages(trimmed);
    if (!withoutImgs) continue;

    const heading = HEADING_RE.exec(withoutImgs);
    if (heading) {
      currentSection = heading[2]!.trim();
      continue;
    }

    if (isList) {
      const task = TASK_RE.exec(withoutImgs);
      if (task) {
        const done = task[2] !== " ";
        const text = (task[3] ?? "").trim();
        if (text) {
          const label = currentSection ? `${currentSection}: ${text}` : text;
          rows.push([label, done ? "☑" : "☐"]);
        }
        continue;
      }
      const bullet = BULLET_RE.exec(withoutImgs);
      const ordered = ORDERED_RE.exec(withoutImgs);
      const text = (bullet?.[2] ?? ordered?.[2] ?? withoutImgs).trim();
      if (text) {
        const label = currentSection ? `${currentSection}: ${text}` : text;
        rows.push([label, "☐"]);
      }
      continue;
    }

    const task = TASK_RE.exec(withoutImgs);
    const bullet = BULLET_RE.exec(withoutImgs);
    const ordered = ORDERED_RE.exec(withoutImgs);
    const stripped = (task?.[3] ?? bullet?.[2] ?? ordered?.[2] ?? withoutImgs.replace(/^>\s?/, "")).trim();
    if (!stripped) continue;
    const [col1, col2] = splitRowCellsForNote(stripped);
    if (currentSection && !col2) {
      rows.push([currentSection, col1]);
    } else if (currentSection) {
      rows.push([`${currentSection} — ${col1}`, col2]);
    } else {
      rows.push([col1, col2]);
    }
  }

  if (fenceLines.length > 0) belowBlocks.push(fenceLines.join("\n"));

  const headers = isList ? ["Zadanie", "Status"] : ["Pozycja", "Szczegóły"];
  const table = buildTable(headers, rows);
  return [titleRaw, table, ...belowBlocks].filter(Boolean).join("\n\n");
}

function detectStatusColumn(headers: string[], rows: string[][]): number {
  const byHeader = headers.findIndex((h) => STATUS_HEADER_RE.test(h.trim()));
  if (byHeader >= 0) return byHeader;
  if (headers.length < 2 || rows.length === 0) return -1;
  const lastCol = headers.length - 1;
  const nonEmpty = rows.map((r) => (r[lastCol] ?? "").trim()).filter(Boolean);
  if (nonEmpty.length > 0 && nonEmpty.every((v) => STATUS_DONE_RE.test(v) || STATUS_TODO_RE.test(v))) {
    return lastCol;
  }
  return -1;
}

function formatBoldFirst(text: string): string {
  const trimmed = text.trim();
  if (/^\*\*.*\*\*$/.test(trimmed) || /^\[[^\]]+\]\([^)]+\)$/.test(trimmed)) return trimmed;
  return `**${trimmed}**`;
}

function convertTableToNote(cleanBody: string): string {
  const table = extractFirstTable(cleanBody);
  if (!table) return cleanBody;
  const dataRows = table.rows.filter((r) => r.some((c) => c.trim() !== ""));
  const bullets: string[] = [];

  for (const row of dataRows) {
    const cells = row.map((c) => c.trim()).filter(Boolean);
    if (cells.length === 0) continue;
    if (cells.length === 1) {
      bullets.push(`- ${cells[0]}`);
    } else if (cells.length === 2) {
      bullets.push(`- ${formatBoldFirst(cells[0]!)} — ${cells[1]}`);
    } else {
      bullets.push(`- ${formatBoldFirst(cells[0]!)} — ${cells.slice(1).join(" · ")}`);
    }
  }

  if (bullets.length === 0 && table.headers.some((h) => h.trim())) {
    bullets.push(`- ${table.headers.map((h) => h.trim()).filter(Boolean).join(" · ")}`);
  }

  return [table.before, bullets.join("\n"), table.after].filter(Boolean).join("\n\n");
}

function convertTableToList(cleanBody: string): string {
  const table = extractFirstTable(cleanBody);
  if (!table) return convertNoteToList(cleanBody);
  const dataRows = table.rows.filter((r) => r.some((c) => c.trim() !== ""));
  const statusIdx = detectStatusColumn(table.headers, dataRows);
  const items: string[] = [];

  for (const row of dataRows) {
    let done = false;
    const cells: string[] = [];
    for (let i = 0; i < row.length; i++) {
      const val = row[i]!.trim();
      if (!val) continue;
      if (i === statusIdx) {
        done = STATUS_DONE_RE.test(val);
        continue;
      }
      cells.push(val);
    }
    if (cells.length === 0) continue;
    const text = cells.length === 1 ? cells[0]! : `${cells[0]} — ${cells.slice(1).join(" · ")}`;
    items.push(`- [${done ? "x" : " "}] ${text}`);
  }

  return [table.before, items.join("\n"), table.after].filter(Boolean).join("\n\n");
}

interface ParsedSection {
  heading: string;
  body: string;
}

function splitByH2Sections(content: string): ParsedSection[] | null {
  const lines = content.split("\n");
  let inFence = false;
  let hasH2 = false;
  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && /^##\s+/.test(line.trim())) {
      hasH2 = true;
      break;
    }
  }
  if (!hasH2) return null;

  const sections: ParsedSection[] = [];
  let currentHeading = "";
  let currentLines: string[] = [];
  inFence = false;

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      currentLines.push(line);
      continue;
    }
    if (!inFence && /^##\s+/.test(line.trim())) {
      if (currentHeading || currentLines.some((l) => l.trim())) {
        sections.push({ heading: currentHeading, body: currentLines.join("\n").trim() });
      }
      currentHeading = line.trim().replace(/^##\s+/, "").trim();
      currentLines = [];
      continue;
    }
    currentLines.push(line);
  }
  if (currentHeading || currentLines.some((l) => l.trim())) {
    sections.push({ heading: currentHeading, body: currentLines.join("\n").trim() });
  }
  return sections;
}

interface ParsedListItem {
  text: string;
  done: boolean;
  depth: number;
  headings: string[];
  following: string[];
}

// Keep blocks in reading order. Headings introduce the next task, while images,
// code and continuation paragraphs stay with the task that precedes them.
function extractListItems(content: string) {
  const items: ParsedListItem[] = [];
  const intro: string[] = [];
  let headings: string[] = [];
  let fence = "";
  let onlyList = true;
  const indents: number[] = [];
  for (const line of content.split("\n")) {
    const marker = FENCE_RE.exec(line)?.[1];
    if (marker) fence = !fence ? marker : marker === fence ? "" : fence;
    if (!marker && !fence) {
      if (HEADING_RE.test(line)) {
        headings.push(line.trim());
        indents.length = 0;
        continue;
      }
      const task = TASK_RE.exec(line);
      const match = task ?? BULLET_RE.exec(line) ?? ORDERED_RE.exec(line);
      if (match) {
        const text = (task ? task[3] ?? "" : match[2]!).trim();
        if (!text) continue;
        const indent = match[1]!.replace(/\t/g, "  ").length;
        while (indents.length && indents.at(-1)! >= indent) indents.pop();
        items.push({ text, done: !!task && task[2] !== " ", depth: indents.length, headings, following: [] });
        indents.push(indent);
        headings = [];
        continue;
      }
    }
    if (line.trim() && !/^\s*!\[/.test(line)) onlyList = false;
    const dest = headings.length ? headings : items.at(-1)?.following ?? intro;
    dest.push(line);
  }
  if (headings.length) (items.at(-1)?.following ?? intro).push(headings.join("\n"));
  return { items, onlyList, intro: intro.join("\n").trim() };
}

// Feed titles are plain text. Rich task text belongs in the Markdown summary,
// with only a short, readable preview in the title.
function taskPreview(text: string, limit: number): string {
  const plain = plainLines(text, 1)[0] || extractImages(text)[0]?.alt || "Załącznik";
  const label = singleLine(plain
    .replace(LINK_RE, (_, target, alias) => alias || target)
    .replace(TASK_URL_RE, raw => {
      const url = stripTrailingPunctuation(raw);
      return urlFallbackTitle(url) + raw.slice(url.length);
    }));
  return label.length <= limit ? label : label.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…";
}

function listFeedEntry(item: ParsedListItem, now: number): FeedPageEntry {
  const { text, depth, headings, following } = item;
  const tags = dedupeTags(extractTags([text, ...headings, ...following].join("\n")));
  const prefix = "↳ ".repeat(Math.min(depth, 10));
  const limit = MAX_FEED_TITLE - prefix.length;
  // Move only trailing tags that fit in the feed fields. Inline hashtags,
  // fragments, excess tags and punctuation must stay in the sentence.
  const line = text.replace(/(?:\s+#[\p{L}\p{N}_-]+)+$/u, suffix =>
    suffix.trim().split(/\s+/).every(t => tags.includes(t.slice(1).toLowerCase())) ? "" : suffix,
  );
  const url = removeImages(line).match(TASK_URL_RE)?.[0];
  const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)(?: — (.+))?$/.exec(line);
  let title = taskPreview(line, limit);
  const indent = "  ".repeat(depth + 1);
  const continuation = following.map(l => l.startsWith(indent) ? l.slice(indent.length) : l).join("\n").trim();
  let detail = title === line && !(headings.length && continuation) ? "" : line;
  if (link && !headings.length && taskPreview(link[1]!, limit) === link[1]) {
    title = link[1];
    detail = link[3] ?? "";
  }
  return makeFeedEntry({
    title: prefix + title,
    url: link?.[2] ?? (url ? stripTrailingPunctuation(url) : null),
    summary: [headings.join("\n").trim(), detail, continuation].filter(Boolean).join("\n\n"),
    tags,
    read: item.done,
    createdAt: now,
  });
}

function splitIntoBlocks(content: string): string[] {
  const blocks: string[] = [];
  const lines = content.split("\n");
  let inFence = false;
  let buf: string[] = [];

  const flush = () => {
    const joined = buf.join("\n").trim();
    if (joined) blocks.push(joined);
    buf = [];
  };

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      if (!inFence) {
        flush();
        inFence = true;
        buf.push(line);
      } else {
        buf.push(line);
        flush();
        inFence = false;
      }
      continue;
    }
    if (inFence) {
      buf.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    if (TASK_RE.test(line) || BULLET_RE.test(line) || ORDERED_RE.test(line)) {
      flush();
      blocks.push(trimmed);
      continue;
    }
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(trimmed)) {
      flush();
      blocks.push(trimmed);
      continue;
    }
    buf.push(line);
  }
  flush();
  return blocks;
}

function makeFeedEntry(opts: {
  title: string;
  url?: string | null;
  summary?: string;
  tags?: string[];
  read?: boolean;
  createdAt?: number;
}): FeedPageEntry {
  const now = opts.createdAt ?? Date.now();
  const { title, detail } = fitTitle(opts.title, opts.summary ?? "", MAX_FEED_TITLE);
  return {
    id: crypto.randomUUID(),
    title,
    url: opts.url?.trim() || null,
    summary: detail,
    tags: dedupeTags(opts.tags ?? []),
    read: opts.read === true,
    readAt: opts.read === true ? now : null,
    source: "owner",
    promotedNoteId: null,
    promotedCardId: null,
    createdAt: now,
    updatedAt: now,
  };
}

function tableRowToStructured(headers: string[], row: string[], statusIdx: number) {
  let done = false;
  const values: string[] = [];
  const allText = row.join(" ");
  const images = extractImages(allText);
  const tags = dedupeTags(extractTags(allText));
  let url: string | null = null;

  for (let i = 0; i < row.length; i++) {
    const val = row[i]!.trim();
    if (!val) continue;
    if (i === statusIdx) {
      done = STATUS_DONE_RE.test(val);
      continue;
    }
    if (!url) {
      const md = MD_LINK_RE.exec(val);
      if (md) url = md[2]!.trim();
      else {
        const bare = BARE_URL_RE.exec(val);
        if (bare) url = stripTrailingPunctuation(bare[0]);
      }
    }
    values.push(val);
  }

  const firstRaw = values[0] ?? "";
  const firstParsed = parseLinkAndText(firstRaw);
  const title = firstParsed.title || (url ? urlFallbackTitle(url) : images[0]?.alt || "Pozycja");
  const restParts = values.slice(1).map((v) => {
    const clean = removeImages(v);
    if (url && clean === url) return "";
    return stripInlineTags(clean);
  }).filter(Boolean);
  if (firstParsed.detail) restParts.unshift(firstParsed.detail);
  const detail = restParts.join(" · ");

  return { title, url: firstParsed.url ?? url, detail, tags, done, images, headers };
}

function convertMarkdownToFeed(fromType: "note" | "list" | "table", cleanBody: string): string {
  const now = Date.now();

  if (fromType === "table") {
    const table = extractFirstTable(cleanBody);
    if (!table) return createEmptyFeedBody("Feed");
    const pageTitle = table.before ? table.before.split("\n")[0]!.replace(/^#\s+/, "").trim() : "Feed";
    const dataRows = table.rows.filter((r) => r.some((c) => c.trim() !== ""));
    const statusIdx = detectStatusColumn(table.headers, dataRows);
    const items: FeedPageEntry[] = [];

    for (const row of dataRows) {
      const parsed = tableRowToStructured(table.headers, row, statusIdx);
      const imageLines = parsed.images.map((img) => img.raw).join("\n");
      const summary = [parsed.detail, imageLines].filter(Boolean).join("\n\n");
      items.push(
        makeFeedEntry({
          title: parsed.title,
          url: parsed.url,
          summary,
          tags: parsed.tags,
          read: parsed.done,
          createdAt: now,
        }),
      );
    }

    if (table.after.trim()) {
      const afterTitle = noteTitle(table.after) || "Notatki";
      const parsedAfter = parseLinkAndText(table.after);
      items.push(
        makeFeedEntry({
          title: afterTitle,
          url: parsedAfter.url,
          summary: table.after,
          tags: parsedAfter.tags,
          createdAt: now,
        }),
      );
    }

    return serializeFeedPage({ title: pageTitle || "Feed", items });
  }

  const { title, rest } = splitMarkdownTitle(cleanBody);
  const content = title ? rest : cleanBody;
  const pageTitle = title || "Feed";
  const sections = splitByH2Sections(content);
  const list = extractListItems(content);
  if (list.items.length && (fromType === "list" || (!sections && list.items.length >= 2 && list.onlyList))) {
    const items = list.items.map(item => listFeedEntry(item, now));
    if (list.intro) {
      items.unshift(makeFeedEntry({
        title: taskPreview(list.intro, MAX_FEED_TITLE),
        summary: list.intro,
        tags: extractTags(list.intro),
        createdAt: now,
      }));
    }
    return serializeFeedPage({ title: pageTitle, items });
  }

  if (sections && sections.length > 0) {
    const items: FeedPageEntry[] = sections.map((sec) => {
      const parsed = parseLinkAndText(sec.body);
      const heading = sec.heading || parsed.title || noteTitle(sec.body) || "Wpis";
      return makeFeedEntry({
        title: heading,
        url: parsed.url,
        summary: sec.body,
        tags: dedupeTags([...extractTags(sec.heading), ...extractTags(sec.body)]),
        createdAt: now,
      });
    });
    return serializeFeedPage({ title: pageTitle, items });
  }

  // Prose note -> single FeedPageEntry preserving full Markdown (images & formatting)
  const parsed = parseLinkAndText(content);
  const entryTitle = title || parsed.title || noteTitle(cleanBody) || "Wpis";
  const entry = makeFeedEntry({
    title: entryTitle,
    url: parsed.url,
    summary: content || cleanBody,
    tags: dedupeTags(extractTags(cleanBody)),
    createdAt: now,
  });
  return serializeFeedPage({ title: pageTitle, items: [entry] });
}

function makePanelCard(opts: {
  columnId: string;
  title: string;
  url?: string | null;
  description?: string;
  subcategory?: string;
  tags?: string[];
  createdAt?: number;
}): PanelsPageCard {
  const { title, detail } = fitTitle(opts.title, opts.description ?? "", MAX_CARD_TITLE);
  return {
    id: crypto.randomUUID(),
    columnId: opts.columnId,
    title,
    url: opts.url?.trim() || null,
    description: detail,
    subcategory: (opts.subcategory ?? "").trim().slice(0, MAX_SUBCATEGORY),
    tags: dedupeTags(opts.tags ?? []),
    sourceFeedNoteId: null,
    sourceFeedItemId: null,
    createdAt: opts.createdAt ?? Date.now(),
  };
}

function blockToPanelCard(block: string, columnId: string, now: number): PanelsPageCard {
  const cleanedLine = block
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, "")
    .replace(/^\s*[-*+]\s+/, "")
    .replace(/^\s*\d+[.)]\s+/, "")
    .trim();
  const images = extractImages(cleanedLine);
  const parsed = parseLinkAndText(cleanedLine);
  const imageMarkdown = images.map((img) => img.raw).join("\n");

  if (images.length > 0 && !parsed.url && !parsed.detail && !removeImages(cleanedLine)) {
    return makePanelCard({
      columnId,
      title: images[0]!.alt || "Obraz",
      url: images[0]!.src,
      description: imageMarkdown,
      tags: parsed.tags,
      createdAt: now,
    });
  }

  const descParts = [parsed.detail, imageMarkdown].filter(Boolean);
  return makePanelCard({
    columnId,
    title: parsed.title || images[0]?.alt || noteTitle(cleanedLine) || "Karta",
    url: parsed.url,
    description: descParts.join("\n\n"),
    tags: parsed.tags,
    createdAt: now,
  });
}

function ensureR2RefsInPanelCards(cleanBody: string, cards: PanelsPageCard[], fallbackColumnId: string, now: number) {
  const sourceRefs = extractFileRefs(cleanBody);
  if (sourceRefs.length === 0) return;
  const serialized = JSON.stringify(cards);
  const missing = sourceRefs.filter((ref) => !serialized.includes(ref));
  if (missing.length === 0) return;
  const refsMarkdown = missing.map((ref) => `![załącznik](${ref})`).join("\n");
  if (cards.length > 0) {
    const last = cards[cards.length - 1]!;
    last.description = [last.description, refsMarkdown].filter(Boolean).join("\n\n");
  } else {
    cards.push(
      makePanelCard({
        columnId: fallbackColumnId,
        title: "Załączniki",
        url: missing[0]!,
        description: refsMarkdown,
        createdAt: now,
      }),
    );
  }
}

function convertMarkdownToPanels(fromType: "note" | "list" | "table", cleanBody: string): string {
  const now = Date.now();

  if (fromType === "table") {
    const table = extractFirstTable(cleanBody);
    if (!table) return createStarterPanelsBody("Linki");
    const pageTitle = table.before ? table.before.split("\n")[0]!.replace(/^#\s+/, "").trim() : "Linki";
    const dataRows = table.rows.filter((r) => r.some((c) => c.trim() !== ""));
    const statusIdx = detectStatusColumn(table.headers, dataRows);
    const cards: PanelsPageCard[] = [];

    for (const row of dataRows) {
      const parsed = tableRowToStructured(table.headers, row, statusIdx);
      const imageLines = parsed.images.map((img) => img.raw).join("\n");
      cards.push(
        makePanelCard({
          columnId: "",
          title: parsed.title,
          url: parsed.url ?? parsed.images[0]?.src ?? null,
          description: [parsed.detail, imageLines].filter(Boolean).join("\n\n"),
          tags: parsed.tags,
          createdAt: now,
        }),
      );
    }

    if (table.after.trim()) {
      for (const block of splitIntoBlocks(table.after)) {
        cards.push(blockToPanelCard(block, "", now));
      }
    }

    ensureR2RefsInPanelCards(cleanBody, cards, "", now);
    return serializePanelsPage({
      title: pageTitle || "Linki",
      layout: "grid",
      cardStyle: "rect",
      columns: [],
      cards,
    });
  }

  const { title, rest } = splitMarkdownTitle(cleanBody);
  const content = title ? rest : cleanBody;
  const pageTitle = title || "Linki";
  const sections = splitByH2Sections(content);

  if (sections && sections.length > 0) {
    const columns: PanelsPageColumn[] = [];
    const cards: PanelsPageCard[] = [];

    sections.forEach((sec, idx) => {
      const colId = crypto.randomUUID();
      const color: PanelColor = PANEL_COLORS[idx % PANEL_COLORS.length]!;
      const colName = (sec.heading || "Ogólne").slice(0, MAX_COLUMN_NAME);
      columns.push({ id: colId, name: colName, color });
      for (const block of splitIntoBlocks(sec.body)) {
        cards.push(blockToPanelCard(block, colId, now));
      }
    });

    ensureR2RefsInPanelCards(cleanBody, cards, columns[0]?.id ?? "", now);
    return serializePanelsPage({
      title: pageTitle,
      layout: "board",
      cardStyle: "rect",
      columns,
      cards,
    });
  }

  const cards: PanelsPageCard[] = [];
  for (const block of splitIntoBlocks(content)) {
    cards.push(blockToPanelCard(block, "", now));
  }
  ensureR2RefsInPanelCards(cleanBody, cards, "", now);
  return serializePanelsPage({
    title: pageTitle,
    layout: "grid",
    cardStyle: "rect",
    columns: [],
    cards,
  });
}

function makeGalleryItem(opts: {
  title: string;
  url?: string | null;
  image?: string | null;
  note?: string;
  tag?: string;
  createdAt?: number;
}): GalleryPageItem {
  const tag = (opts.tag ?? "").trim().replace(/^#+/, "").toLowerCase();
  const { title, detail } = fitTitle(opts.title, opts.note ?? "", 160);
  return {
    id: crypto.randomUUID(),
    title,
    url: opts.url?.trim() || null,
    image: opts.image?.trim() || null,
    note: detail,
    tag: tag === "prywatne" ? "" : tag,
    createdAt: opts.createdAt ?? Date.now(),
  };
}

function convertMarkdownToGallery(fromType: "note" | "list" | "table", cleanBody: string): string {
  const now = Date.now();

  if (fromType === "table") {
    const table = extractFirstTable(cleanBody);
    if (!table) return createEmptyGalleryBody("Galeria");
    const pageTitle = table.before ? table.before.split("\n")[0]!.replace(/^#\s+/, "").trim() : "Galeria";
    const dataRows = table.rows.filter((r) => r.some((c) => c.trim() !== ""));
    const statusIdx = detectStatusColumn(table.headers, dataRows);
    const items: GalleryPageItem[] = [];

    for (const row of dataRows) {
      const parsed = tableRowToStructured(table.headers, row, statusIdx);
      items.push(
        makeGalleryItem({
          title: parsed.title,
          url: parsed.url,
          image: parsed.images[0]?.src ?? null,
          note: parsed.detail,
          tag: parsed.tags[0] ?? "",
          createdAt: now,
        }),
      );
      for (const extraImg of parsed.images.slice(1)) {
        items.push(
          makeGalleryItem({
            title: extraImg.alt || parsed.title,
            image: extraImg.src,
            tag: parsed.tags[0] ?? "",
            createdAt: now,
          }),
        );
      }
    }

    if (table.after.trim()) {
      for (const block of splitIntoBlocks(table.after)) {
        appendGalleryItemsFromBlock(block, "", items, now);
      }
    }

    return serializeGalleryPage({ title: pageTitle || "Galeria", items });
  }

  const { title, rest } = splitMarkdownTitle(cleanBody);
  const content = title ? rest : cleanBody;
  const pageTitle = title || "Galeria";
  const items: GalleryPageItem[] = [];
  let currentTag = "";

  for (const block of splitIntoBlocks(content)) {
    const heading = HEADING_RE.exec(block);
    if (heading && !block.includes("\n")) {
      currentTag = heading[2]!.trim().toLowerCase();
      continue;
    }
    appendGalleryItemsFromBlock(block, currentTag, items, now);
  }

  return serializeGalleryPage({ title: pageTitle, items });
}

function appendGalleryItemsFromBlock(block: string, fallbackTag: string, items: GalleryPageItem[], now: number) {
  const cleaned = block
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, "")
    .replace(/^\s*[-*+]\s+/, "")
    .replace(/^\s*\d+[.)]\s+/, "")
    .trim();
  const images = extractImages(cleaned);
  const parsed = parseLinkAndText(cleaned);
  const tag = parsed.tags[0] ?? fallbackTag;

  if (images.length > 0) {
    const first = images[0]!;
    const textWithoutImg = removeImages(cleaned);
    items.push(
      makeGalleryItem({
        title: (textWithoutImg ? parsed.title : first.alt) || first.alt || "Obraz",
        url: parsed.url,
        image: first.src,
        note: parsed.detail,
        tag,
        createdAt: now,
      }),
    );
    for (const extra of images.slice(1)) {
      items.push(
        makeGalleryItem({
          title: extra.alt || "Obraz",
          image: extra.src,
          tag,
          createdAt: now,
        }),
      );
    }
    return;
  }

  items.push(
    makeGalleryItem({
      title: parsed.title || noteTitle(cleaned) || "Pozycja",
      url: parsed.url,
      image: null,
      note: parsed.detail,
      tag,
      createdAt: now,
    }),
  );
}

function formatTagsMarkdown(tags: string[]): string {
  const clean = dedupeTags(tags);
  return clean.length > 0 ? clean.map((t) => `#${t}`).join(" ") : "";
}

function formatTitleLink(title: string, url: string | null): string {
  if (url && /^https?:\/\//i.test(url)) return `[${title}](${url})`;
  return title;
}

function feedToList(title: string, items: FeedPageEntry[]): string {
  const lines = [title, ""];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    let summary = item.summary;
    // Only rejoin consecutive overflow parts that still match the original
    // split and have the same editable fields, including the read state.
    while (i + 1 < items.length) {
      const prev = items[i]!;
      const next = items[i + 1]!;
      if (prev.summary.length + next.summary.length <= MAX_FEED_SUMMARY ||
          prev.title !== next.title || prev.url !== next.url || prev.read !== next.read ||
          prev.createdAt !== next.createdAt || prev.updatedAt !== next.updatedAt ||
          JSON.stringify(prev.tags) !== JSON.stringify(next.tags) ||
          splitDetail(prev.summary + next.summary, MAX_FEED_SUMMARY)[0] !== prev.summary) break;
      summary += next.summary;
      i++;
    }

    const prefix = /^(?:↳ )+/.exec(item.title)?.[0] ?? "";
    const indent = " ".repeat(prefix.length);
    const label = item.title.slice(prefix.length);
    const presentTags = extractTags(label + "\n" + summary);
    const tags = formatTagsMarkdown(item.tags.filter(t => !presentTags.includes(t.toLowerCase())));
    const url = item.url && !summary.includes(item.url) && !label.includes(item.url) ? item.url : null;
    const parts = summary.trim() ? summary.trim().split("\n") : [];
    const matchesTitle = (line: string) => !!line && taskPreview(line, MAX_FEED_TITLE - prefix.length) === label;
    if (parts[0] && HEADING_RE.test(parts[0])) {
      // The first task of a section may also carry its introductory paragraphs.
      const start = parts.findIndex(line => !HEADING_RE.test(line) && matchesTitle(line));
      const context = parts.splice(0, start < 0 ? parts.length : start).join("\n").trim();
      if (lines.at(-1)) lines.push("");
      lines.push(context, "");
    }
    const first = parts[0] ?? "";
    // Older conversions grouped a whole checklist under one section title.
    if (TASK_RE.test(first)) {
      if (lines.at(-1)) lines.push("");
      lines.push(`## ${formatTitleLink(label, url)}${tags ? " " + tags : ""}`, "", ...parts, "");
      continue;
    }

    let task = formatTitleLink(label, url);
    if (matchesTitle(first)) {
      task = formatTitleLink(parts.shift()!, url);
    } else if (first && !/^(?:!\[|```|~~~|>|[-*+]\s|\d+[.)]\s)/.test(first)) {
      task += " — " + parts.shift();
    }
    lines.push(`${indent}- [${item.read ? "x" : " "}] ${task}${tags ? " " + tags : ""}`);
    if (parts[0]) lines.push("");
    for (const part of parts) lines.push(part ? indent + "  " + part : "");
  }
  return lines.join("\n").trimEnd();
}

function convertFeedToMarkdown(cleanBody: string, target: "note" | "list" | "table"): string {
  const data = parseFeedPage(cleanBody);
  if (target === "note") {
    const parts: string[] = [data.title];
    for (const item of data.items) {
      const lines: string[] = [`## ${item.title}`];
      const meta = [
        item.url ? `[${item.url}](${item.url})` : "",
        formatTagsMarkdown(item.tags),
      ].filter(Boolean).join(" · ");
      if (meta) lines.push(meta);
      if (item.summary.trim()) lines.push(item.summary.trim());
      parts.push(lines.join("\n\n"));
    }
    return parts.join("\n\n");
  }

  if (target === "list") return feedToList(data.title, data.items);

  // table
  const belowImages: string[] = [];
  const rows: string[][] = [];
  for (const item of data.items) {
    const imgs = extractImages(item.summary);
    for (const img of imgs) belowImages.push(img.raw);
    const summaryText = singleLine(removeImages(item.summary));
    const tagsStr = formatTagsMarkdown(item.tags);
    const desc = [summaryText, tagsStr].filter(Boolean).join(" ");
    rows.push([formatTitleLink(item.title, item.url), desc, item.read ? "☑" : "☐"]);
  }
  const table = buildTable(["Tytuł", "Opis", "Status"], rows);
  return [data.title, table, ...belowImages].filter(Boolean).join("\n\n");
}

function cardImageMarkdown(card: PanelsPageCard): { images: string[]; cleanDesc: string } {
  const images = extractImages(card.description).map((i) => i.raw);
  if (card.url && card.url.startsWith("/api/files/") && !images.some((raw) => raw.includes(card.url!))) {
    images.unshift(`![${card.title}](${card.url})`);
  }
  return { images, cleanDesc: removeImages(card.description) };
}

function convertPanelsToMarkdown(cleanBody: string, target: "note" | "list" | "table"): string {
  const data = parsePanelsPage(cleanBody);
  const colMap = new Map(data.columns.map((c) => [c.id, c.name]));

  if (target === "note" || target === "list") {
    const prefix = target === "list" ? "- [ ] " : "- ";
    const sections: string[] = [data.title];
    const belowImages: string[] = [];

    const renderCards = (cards: PanelsPageCard[]): string[] => {
      const lines: string[] = [];
      for (const card of cards) {
        const { images, cleanDesc } = cardImageMarkdown(card);
        const label = formatTitleLink(card.title, card.url);
        const tagsStr = formatTagsMarkdown([...(card.subcategory ? [card.subcategory] : []), ...card.tags]);
        const extra = [singleLine(cleanDesc), tagsStr].filter(Boolean).join(" ");
        lines.push(`${prefix}${label}${extra ? ` — ${extra}` : ""}`);
        if (target === "note") {
          for (const img of images) lines.push("", img);
        } else {
          belowImages.push(...images);
        }
      }
      return lines;
    };

    if (data.columns.length > 0) {
      const known = new Set(data.columns.map((c) => c.id));
      for (const col of data.columns) {
        const colCards = data.cards.filter((c) => c.columnId === col.id);
        const lines = [`## ${col.name}`, ...renderCards(colCards)];
        sections.push(lines.join("\n"));
      }
      const orphans = data.cards.filter((c) => !known.has(c.columnId));
      if (orphans.length > 0) {
        sections.push(["## Inne", ...renderCards(orphans)].join("\n"));
      }
    } else {
      const lines = renderCards(data.cards);
      if (lines.length > 0) sections.push(lines.join("\n"));
    }

    return [...sections, ...belowImages].filter(Boolean).join("\n\n");
  }

  // table
  const hasCols = data.columns.length > 0;
  const rows: string[][] = [];
  const belowImages: string[] = [];

  for (const card of data.cards) {
    const { images, cleanDesc } = cardImageMarkdown(card);
    belowImages.push(...images);
    const label = formatTitleLink(card.title, card.url);
    const tagsStr = formatTagsMarkdown([...(card.subcategory ? [card.subcategory] : []), ...card.tags]);
    const desc = [singleLine(cleanDesc), tagsStr].filter(Boolean).join(" ");
    if (hasCols) {
      rows.push([colMap.get(card.columnId) ?? "", label, desc]);
    } else {
      rows.push([label, desc]);
    }
  }

  if (rows.length === 0 && hasCols) {
    for (const col of data.columns) rows.push([col.name, "", ""]);
  }

  const headers = hasCols ? ["Kolumna", "Tytuł", "Opis"] : ["Tytuł", "Opis"];
  const table = buildTable(headers, rows);
  return [data.title, table, ...belowImages].filter(Boolean).join("\n\n");
}

function convertGalleryToMarkdown(cleanBody: string, target: "note" | "list" | "table"): string {
  const data = parseGalleryPage(cleanBody);

  if (target === "note") {
    const parts: string[] = [data.title];
    for (const item of data.items) {
      const lines: string[] = [`## ${item.title}`];
      if (item.image) lines.push(`![${item.title}](${item.image})`);
      if (item.url) lines.push(`[${item.url}](${item.url})`);
      if (item.note.trim()) lines.push(item.note.trim());
      const tagStr = formatTagsMarkdown(item.tag ? [item.tag] : []);
      if (tagStr) lines.push(tagStr);
      parts.push(lines.join("\n\n"));
    }
    return parts.join("\n\n");
  }

  if (target === "list") {
    const taskLines: string[] = [];
    const imageLines: string[] = [];
    for (const item of data.items) {
      const label = formatTitleLink(item.title, item.url);
      const tagStr = formatTagsMarkdown(item.tag ? [item.tag] : []);
      const extra = [singleLine(item.note), tagStr].filter(Boolean).join(" ");
      taskLines.push(`- [ ] ${label}${extra ? ` — ${extra}` : ""}`);
      if (item.image) imageLines.push(`![${item.title}](${item.image})`);
    }
    return [data.title, taskLines.join("\n"), ...imageLines].filter(Boolean).join("\n\n");
  }

  // table
  const rows: string[][] = [];
  const imageLines: string[] = [];
  for (const item of data.items) {
    const label = formatTitleLink(item.title, item.url);
    rows.push([label, singleLine(item.note), item.tag]);
    if (item.image) imageLines.push(`![${item.title}](${item.image})`);
  }
  const table = buildTable(["Tytuł", "Opis", "Tag"], rows);
  return [data.title, table, ...imageLines].filter(Boolean).join("\n\n");
}

function convertFeedToPanels(cleanBody: string): string {
  const data = parseFeedPage(cleanBody);
  const tagOrder: string[] = [];
  for (const item of data.items) {
    const primary = item.tags[0]?.trim().toLowerCase();
    if (primary && !tagOrder.includes(primary)) tagOrder.push(primary);
  }

  const useBoard = tagOrder.length > 0;
  const columns: PanelsPageColumn[] = [];
  const colByTag = new Map<string, string>();

  if (useBoard) {
    tagOrder.forEach((tag, idx) => {
      const id = crypto.randomUUID();
      colByTag.set(tag, id);
      columns.push({
        id,
        name: tag.slice(0, MAX_COLUMN_NAME),
        color: PANEL_COLORS[idx % PANEL_COLORS.length]!,
      });
    });
    if (data.items.some((item) => !item.tags[0])) {
      const id = crypto.randomUUID();
      colByTag.set("", id);
      columns.push({ id, name: "inne", color: "slate" });
    }
  }

  const cards: PanelsPageCard[] = data.items.map((item) => {
    const primary = item.tags[0]?.trim().toLowerCase() ?? "";
    const columnId = useBoard ? (colByTag.get(primary) ?? columns[0]!.id) : "";
    return makePanelCard({
      columnId,
      title: item.title,
      url: item.url,
      description: item.summary,
      subcategory: item.tags[1] ?? "",
      tags: item.tags,
      createdAt: item.createdAt,
    });
  });

  ensureR2RefsInPanelCards(cleanBody, cards, columns[0]?.id ?? "", Date.now());
  return serializePanelsPage({
    title: data.title === "Feed" ? "Linki" : data.title,
    layout: useBoard ? "board" : "grid",
    cardStyle: "rect",
    columns,
    cards,
  });
}

function convertFeedToGallery(cleanBody: string): string {
  const data = parseFeedPage(cleanBody);
  const items: GalleryPageItem[] = data.items.map((item) => {
    const imgs = extractImages(item.summary);
    const firstImg = imgs[0];
    const remainingNote = firstImg
      ? item.summary.replace(firstImg.raw, "").replace(/\n{3,}/g, "\n\n").trim()
      : item.summary.trim();
    return makeGalleryItem({
      title: item.title,
      url: item.url,
      image: firstImg?.src ?? null,
      note: remainingNote,
      tag: item.tags[0] ?? "",
      createdAt: item.createdAt,
    });
  });
  return serializeGalleryPage({
    title: data.title === "Feed" ? "Galeria" : data.title,
    items,
  });
}

function convertPanelsToFeed(cleanBody: string): string {
  const data = parsePanelsPage(cleanBody);
  const colMap = new Map(data.columns.map((c) => [c.id, c.name]));
  const items: FeedPageEntry[] = data.cards.map((card) => {
    const colName = colMap.get(card.columnId) ?? "";
    const imageInDesc =
      card.url && card.url.startsWith("/api/files/") && !card.description.includes(card.url)
        ? `![${card.title}](${card.url})`
        : "";
    const summary = [imageInDesc, card.description].filter(Boolean).join("\n\n");
    return makeFeedEntry({
      title: card.title,
      url: card.url && !card.url.startsWith("/api/files/") ? card.url : null,
      summary,
      tags: dedupeTags([colName, card.subcategory, ...card.tags]),
      read: false,
      createdAt: card.createdAt,
    });
  });

  if (items.length === 0 && data.columns.length > 0) {
    for (const col of data.columns) {
      items.push(makeFeedEntry({ title: col.name, tags: [col.name] }));
    }
  }

  return serializeFeedPage({
    title: data.title === "Linki" || data.title === "Panele" ? "Feed" : data.title,
    items,
  });
}

function convertPanelsToGallery(cleanBody: string): string {
  const data = parsePanelsPage(cleanBody);
  const colMap = new Map(data.columns.map((c) => [c.id, c.name]));
  const items: GalleryPageItem[] = data.cards.map((card) => {
    const imgs = extractImages(card.description);
    let image: string | null = null;
    let url = card.url;
    let note = card.description.trim();

    if (imgs.length > 0) {
      image = imgs[0]!.src;
      note = card.description.replace(imgs[0]!.raw, "").replace(/\n{3,}/g, "\n\n").trim();
    } else if (card.url && card.url.startsWith("/api/files/")) {
      image = card.url;
      url = null;
    }

    const colName = colMap.get(card.columnId) ?? "";
    const tag = colName || card.subcategory || card.tags[0] || "";
    return makeGalleryItem({
      title: card.title,
      url,
      image,
      note,
      tag,
      createdAt: card.createdAt,
    });
  });

  return serializeGalleryPage({
    title: data.title === "Linki" || data.title === "Panele" ? "Galeria" : data.title,
    items,
  });
}

function convertGalleryToFeed(cleanBody: string): string {
  const data = parseGalleryPage(cleanBody);
  const items: FeedPageEntry[] = data.items.map((item) => {
    const imgLine = item.image ? `![${item.title}](${item.image})` : "";
    const summary = [imgLine, item.note.trim()].filter(Boolean).join("\n\n");
    return makeFeedEntry({
      title: item.title,
      url: item.url,
      summary,
      tags: item.tag ? [item.tag] : [],
      read: false,
      createdAt: item.createdAt,
    });
  });
  return serializeFeedPage({
    title: data.title === "Galeria" ? "Feed" : data.title,
    items,
  });
}

function convertGalleryToPanels(cleanBody: string): string {
  const data = parseGalleryPage(cleanBody);
  const tagOrder: string[] = [];
  for (const item of data.items) {
    const tag = item.tag.trim().toLowerCase();
    if (tag && !tagOrder.includes(tag)) tagOrder.push(tag);
  }

  const useBoard = tagOrder.length > 0;
  const columns: PanelsPageColumn[] = [];
  const colByTag = new Map<string, string>();

  if (useBoard) {
    tagOrder.forEach((tag, idx) => {
      const id = crypto.randomUUID();
      colByTag.set(tag, id);
      columns.push({
        id,
        name: tag.slice(0, MAX_COLUMN_NAME),
        color: PANEL_COLORS[idx % PANEL_COLORS.length]!,
      });
    });
    if (data.items.some((item) => !item.tag.trim())) {
      const id = crypto.randomUUID();
      colByTag.set("", id);
      columns.push({ id, name: "inne", color: "slate" });
    }
  }

  const cards: PanelsPageCard[] = data.items.map((item) => {
    const tag = item.tag.trim().toLowerCase();
    const columnId = useBoard ? (colByTag.get(tag) ?? columns[0]!.id) : "";
    const imgLine = item.image ? `![${item.title}](${item.image})` : "";
    const description = [imgLine, item.note.trim()].filter(Boolean).join("\n\n");
    return makePanelCard({
      columnId,
      title: item.title,
      url: item.url,
      description,
      tags: tag ? [tag] : [],
      createdAt: item.createdAt,
    });
  });

  ensureR2RefsInPanelCards(cleanBody, cards, columns[0]?.id ?? "", Date.now());
  return serializePanelsPage({
    title: data.title === "Galeria" ? "Linki" : data.title,
    layout: useBoard ? "board" : "grid",
    cardStyle: "rect",
    columns,
    cards,
  });
}

export function convertPageContent(
  fromKind: NoteKind,
  rawBody: string,
  target: PageTargetType,
): { kind: NoteKind; body: string } {
  const cleanBody = pageContent(rawBody.replace(/\r\n?/g, "\n"));
  const fromType = currentPageType({ kind: fromKind, body: cleanBody });

  if (fromType === target) {
    return {
      kind: fromKind === "inspiration" ? "note" : fromKind,
      body: cleanBody,
    };
  }

  const starter = detectStarterTitle(fromType, cleanBody);
  if (starter.isStarter) {
    return starterOutput(starter.title, target);
  }

  // Markdown -> Markdown
  if (fromType === "note" && target === "list") {
    return { kind: "list", body: convertNoteToList(cleanBody) };
  }
  if (fromType === "list" && target === "note") {
    return { kind: "note", body: cleanBody };
  }
  if ((fromType === "note" || fromType === "list") && target === "table") {
    return { kind: "note", body: convertNoteOrListToTable(fromKind, cleanBody) };
  }
  if (fromType === "table" && target === "note") {
    return { kind: "note", body: convertTableToNote(cleanBody) };
  }
  if (fromType === "table" && target === "list") {
    return { kind: "list", body: convertTableToList(cleanBody) };
  }

  // Markdown -> Structured
  if (fromType === "note" || fromType === "list" || fromType === "table") {
    if (target === "feed") return { kind: "feed", body: convertMarkdownToFeed(fromType, cleanBody) };
    if (target === "panels") return { kind: "panels", body: convertMarkdownToPanels(fromType, cleanBody) };
    if (target === "gallery") return { kind: "gallery", body: convertMarkdownToGallery(fromType, cleanBody) };
  }

  // Structured -> Markdown
  if (target === "note" || target === "list" || target === "table") {
    const outKind: NoteKind = target === "list" ? "list" : "note";
    if (fromType === "feed") return { kind: outKind, body: convertFeedToMarkdown(cleanBody, target) };
    if (fromType === "panels") return { kind: outKind, body: convertPanelsToMarkdown(cleanBody, target) };
    if (fromType === "gallery") return { kind: outKind, body: convertGalleryToMarkdown(cleanBody, target) };
  }

  // Structured -> Structured
  if (fromType === "feed" && target === "panels") return { kind: "panels", body: convertFeedToPanels(cleanBody) };
  if (fromType === "feed" && target === "gallery") return { kind: "gallery", body: convertFeedToGallery(cleanBody) };
  if (fromType === "panels" && target === "feed") return { kind: "feed", body: convertPanelsToFeed(cleanBody) };
  if (fromType === "panels" && target === "gallery") return { kind: "gallery", body: convertPanelsToGallery(cleanBody) };
  if (fromType === "gallery" && target === "feed") return { kind: "feed", body: convertGalleryToFeed(cleanBody) };
  if (fromType === "gallery" && target === "panels") return { kind: "panels", body: convertGalleryToPanels(cleanBody) };

  return { kind: target === "table" ? "note" : target, body: cleanBody };
}
