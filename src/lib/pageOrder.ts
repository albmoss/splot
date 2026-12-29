import type { NoteRecord } from "../../shared/types.ts";

export type OrderMode = "date" | "type" | "manual";
export interface PageOrder {
  mode: OrderMode;
  ids: string[];
  pins?: string[];
}

export const defaultOrder: PageOrder = { mode: "date", ids: [] };
export const orderLabels = { date: "Data edycji", type: "Typ strony", manual: "Ręcznie" };
const groups = { note: "Notatki", list: "Listy", table: "Tabele", panels: "Panele", feed: "Feedy", gallery: "Galerie", inspiration: "Inspiracje" };
const types = Object.keys(groups);

export function pageType(note: Pick<NoteRecord, "kind" | "body">) {
  if (note.kind !== "note") return note.kind;
  const start = note.body.trimStart().split(/\r?\n/, 5).filter((line) => line.trim());
  const header = start[0]?.startsWith("|") ? 0 : 1;
  return start[header]?.startsWith("|") && /^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(start[header + 1] ?? "") ? "table" : "note";
}

export function typeLabel(note: NoteRecord) {
  return groups[pageType(note)];
}

export function orderPages<T extends NoteRecord>(notes: T[], order: PageOrder): T[] {
  const positions = new Map(order.ids.map((id, i) => [id, i]));
  const pins = order.pins ? new Map(order.pins.map((id, i) => [id, i])) : positions;
  const kinds = new Map(order.mode === "type" ? notes.map((n) => [n.id, types.indexOf(pageType(n))]) : []);
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.pinned || order.mode === "manual") {
      const ranks = a.pinned ? pins : positions;
      return (ranks.get(a.id) ?? -1) - (ranks.get(b.id) ?? -1) || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
    }
    const kind = order.mode === "type" ? kinds.get(a.id)! - kinds.get(b.id)! : 0;
    return kind || b.editedAt - a.editedAt;
  });
}

export function movePage(notes: NoteRecord[], from: string, to: string, after: boolean): string[] | null {
  const source = notes.find((n) => n.id === from);
  const target = notes.find((n) => n.id === to);
  if (!source || !target || source === target || source.pinned !== target.pinned) return null;
  const ids = notes.map((n) => n.id).filter((id) => id !== from);
  ids.splice(ids.indexOf(to) + Number(after), 0, from);
  return ids;
}
