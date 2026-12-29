import { pageType } from "../../shared/pages.ts";
import { pageContent } from "../../shared/text.ts";
import type { NoteRecord } from "../../shared/types.ts";

type Page = Pick<NoteRecord, "kind" | "body">;
type Frame = Page & { conversion: boolean };
export interface PageHistory {
  id: string;
  frames: Frame[];
  cursor: number;
}

// Keep these snapshots local. Only the current page is synced or exposed to the API.
const MAX_FRAMES = 32;
const MAX_CHARS = 4_000_000;

export function matchesPage(history: PageHistory | undefined, note: Page): history is PageHistory {
  const frame = history?.frames[history.cursor];
  return frame?.kind === note.kind && frame.body === pageContent(note.body);
}

export function recordEdit(
  history: PageHistory | undefined,
  before: Page & { id: string },
  after: Page,
  conversion: boolean,
): PageHistory {
  const frames = matchesPage(history, before)
    ? history.frames.slice(0, history.cursor + 1)
    : [{ kind: before.kind, body: pageContent(before.body), conversion: false }];
  frames.push({ kind: after.kind, body: pageContent(after.body), conversion });
  let size = frames.reduce((sum, frame) => sum + frame.body.length, 0);
  while (frames.length > MAX_FRAMES || (size > MAX_CHARS && frames.length > 2)) {
    size -= frames.shift()!.body.length;
  }
  return { id: before.id, frames, cursor: frames.length - 1 };
}

// A chain of view changes is reversible. An actual edit ends that chain so
// returning to a previous type never silently discards changes made in between.
export function originalView(history: PageHistory | undefined, note: Page, target: ReturnType<typeof pageType>): Page | null {
  if (!matchesPage(history, note)) return null;
  for (let i = history.cursor; i > 0 && history.frames[i]!.conversion; i--) {
    const frame = history.frames[i - 1]!;
    if (pageType(frame) === target) return { kind: frame.kind, body: frame.body };
  }
  return null;
}
