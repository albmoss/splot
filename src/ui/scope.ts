import type { LocalFolder, LocalNote } from "../lib/db.ts";

export type Scope =
  | { kind: "all" }
  | { kind: "folder"; id: string | null }
  | { kind: "tag"; tag: string }
  | { kind: "trash" }
  | { kind: "board" }
  | { kind: "proposals" }
  | { kind: "ideas" };

export const ALL: Scope = { kind: "all" };

export function sameScope(a: Scope, b: Scope): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "folder" && b.kind === "folder") return a.id === b.id;
  if (a.kind === "tag" && b.kind === "tag") return a.tag === b.tag;
  return true;
}

export function folderOf(note: LocalNote, live: ReadonlySet<string>): string | null {
  return note.folderId && live.has(note.folderId) ? note.folderId : null;
}

export function inScope(note: LocalNote, scope: Scope, live: ReadonlySet<string>): boolean {
  if (scope.kind === "proposals" || scope.kind === "ideas") return false;
  if (scope.kind === "trash") return note.deletedAt !== null;
  if (note.deletedAt !== null) return false;
  if (scope.kind === "board") return note.kind === "inspiration";
  if (note.kind === "inspiration") return false;
  if (scope.kind === "folder") return folderOf(note, live) === scope.id;
  if (scope.kind === "tag") return note.tags.includes(scope.tag);
  return true;
}

export function scopeTitle(scope: Scope, folders: LocalFolder[]): string {
  if (scope.kind === "trash") return "Ostatnio usunięte";
  if (scope.kind === "board") return "Inspiracje";
  if (scope.kind === "proposals") return "Do akceptacji";
  if (scope.kind === "ideas") return "Pomysły";
  if (scope.kind === "tag") return `#${scope.tag}`;
  if (scope.kind === "folder" && scope.id) return folders.find((f) => f.id === scope.id)?.name ?? "Notatki";
  if (scope.kind === "all" && folders.length > 0) return "Wszystkie";
  return "Notatki";
}
