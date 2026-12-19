import { DEFAULT_LINK_COLUMNS, parseFeedPage, parseGalleryPage, parsePanelsPage } from "../../shared/pages.ts";
import { noteSnippet, noteTitle, plainLines, taskProgress } from "../../shared/text.ts";
import type { NoteRecord } from "../../shared/types.ts";
import { pageType } from "./pageOrder.ts";

export const STARTER_TABLE = [
  "| Kolumna 1 | Kolumna 2 | Kolumna 3 |",
  "| --- | --- | --- |",
  "|  |  |  |",
  "|  |  |  |",
].join("\n");

export interface PagePreview {
  type: ReturnType<typeof pageType>;
  title: string;
  detail: string;
  empty: boolean;
  image?: string | null;
  progress?: number;
  groups?: number[];
  headlines?: string[];
  cells?: string[];
}

export function pagePreview(note: Pick<NoteRecord, "kind" | "body">): PagePreview {
  const { body } = note;
  const type = pageType(note);
  if (type === "feed") {
    const { title, items } = parseFeedPage(body);
    const unread = items.filter((item) => !item.read);
    const headlines = (unread.length ? unread : items).slice(0, 2).map((item) => item.title);
    return { type, title, detail: headlines[0] ?? "", headlines, empty: !items.length && title === "Feed" };
  }
  if (type === "panels") {
    const { title, cards, columns, layout, cardStyle } = parsePanelsPage(body);
    const defaults = layout === "board" && cardStyle === "rect" && columns.length === DEFAULT_LINK_COLUMNS.length &&
      columns.every((col, i) => col.name === DEFAULT_LINK_COLUMNS[i].name && col.color === DEFAULT_LINK_COLUMNS[i].color);
    const detail = cards.length ? cards.slice(0, 3).map((card) => card.title).join(" · ")
      : defaults ? "" : columns.map((col) => col.name).join(" · ");
    const counts = new Map(columns.map((col) => [col.id, 0]));
    for (const card of cards) counts.set(card.columnId, (counts.get(card.columnId) ?? 0) + 1);
    const groups = layout === "board" ? [...counts.values()].slice(0, 4) : undefined;
    return { type, title, detail, groups, empty: !cards.length && (!columns.length || defaults) && title === "Linki" };
  }
  if (type === "gallery") {
    const { title, items } = parseGalleryPage(body);
    return {
      type, title, detail: items.slice(0, 3).map((item) => item.title).join(" · "),
      empty: !items.length && title === "Galeria", image: items.find((item) => item.image)?.image ?? null,
    };
  }
  if (type === "table") {
    const empty = body.trim().replace(/\r/g, "") === STARTER_TABLE;
    const cells = body.match(/^\|(.+)\|\s*$/m)?.[1].split("|").slice(0, 3).map((v) => noteTitle(v.trim()));
    const title = body.trimStart().startsWith("|") ? "Tabela" : noteTitle(body);
    return { type, title, cells, detail: empty ? "" : plainLines(body, 3).at(-1) ?? "", empty };
  }
  const title = noteTitle(body);
  if (type === "list") {
    const { done, total } = taskProgress(body);
    const next = body.match(/^\s*[-*+]\s+\[ \][ \t]+(.+)$/m)?.[1];
    const task = next && noteTitle(next);
    const detail = [total && `${done} z ${total}`, task !== title && task].filter(Boolean).join(" · ");
    return { type, title: title || "Nowa lista", detail, progress: total ? done / total : 0, empty: false };
  }
  return { type, title: title || "Nowa strona", detail: noteSnippet(body), empty: !body.trim() };
}

export function pageJournal<T extends NoteRecord>(
  notes: T[], previews: Map<string, PagePreview>, expanded: boolean, selectedId: string | null,
) {
  const pinned: T[] = [];
  const empty: T[] = [];
  const pages: T[] = [];
  for (const note of notes) {
    if (note.pinned) pinned.push(note);
    else if (previews.get(note.id)?.empty && (expanded || note.id !== selectedId)) empty.push(note);
    else pages.push(note);
  }
  const drafts = expanded ? empty : [];
  return { pinned, emptyCount: empty.length, drafts, pages, listed: [...pinned, ...drafts, ...pages] };
}
