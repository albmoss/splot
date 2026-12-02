import type { Scope } from "./scope.ts";

export type Nav = { screen: "folders" } | { screen: "list"; scope: Scope; note?: string };

function parseScope(value: unknown): Scope | null {
  if (!value || typeof value !== "object" || !("kind" in value)) return null;
  switch (value.kind) {
    case "all":
      return { kind: "all" };
    case "trash":
      return { kind: "trash" };
    case "board":
      return { kind: "board" };
    case "proposals":
      return { kind: "proposals" };
    case "ideas":
      return { kind: "ideas" };
    case "folder":
      return "id" in value && (typeof value.id === "string" || value.id === null) ? { kind: "folder", id: value.id } : null;
    case "tag":
      return "tag" in value && typeof value.tag === "string" ? { kind: "tag", tag: value.tag } : null;
    default:
      return null;
  }
}

export function parseNav(state: unknown): Nav | null {
  if (!state || typeof state !== "object" || !("nav" in state)) return null;
  const nav = state.nav;
  if (!nav || typeof nav !== "object" || !("screen" in nav)) return null;
  if (nav.screen === "folders") return { screen: "folders" };
  if (nav.screen !== "list" || !("scope" in nav)) return null;
  const scope = parseScope(nav.scope);
  if (!scope) return null;
  const note = "note" in nav && typeof nav.note === "string" ? nav.note : undefined;
  return note ? { screen: "list", scope, note } : { screen: "list", scope };
}

export function currentNav(): Nav | null {
  return parseNav(history.state);
}

export function pushNav(nav: Nav) {
  history.pushState({ nav }, "");
}

export function replaceNav(nav: Nav) {
  history.replaceState({ nav }, "");
}
