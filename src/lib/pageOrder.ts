import type { NoteRecord } from "../../shared/types.ts";

export type OrderMode = "date" | "type" | "manual";
export interface PageOrder {
  mode: OrderMode;
  ids: string[];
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
  const positions = new Map(order.mode === "manual" ? order.ids.map((id, i) => [id, i]) : []);
  const kinds = new Map(order.mode === "type" ? notes.map((n) => [n.id, types.indexOf(pageType(n))]) : []);
  return [...notes].sort((a, b) => {
    const pinned = Number(b.pinned) - Number(a.pinned);
    const byCreation = b.createdAt - a.createdAt || a.id.localeCompare(b.id);
    const byDate = a.pinned && b.pinned ? byCreation : b.editedAt - a.editedAt;
    if (order.mode === "type") return kinds.get(a.id)! - kinds.get(b.id)! || pinned || byDate;
    if (order.mode === "manual") {
      return pinned || (positions.get(a.id) ?? -1) - (positions.get(b.id) ?? -1) || byCreation;
    }
    return pinned || byDate;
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
