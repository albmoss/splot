const DRAFT_KEY = "notatki.draft";

export interface Draft {
  id: string;
  body: string;
}

export function readDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

export function writeDraft(id: string, body: string) {
  localStorage.setItem(DRAFT_KEY, JSON.stringify({ id, body } satisfies Draft));
}

export function hasDraft(id: string): boolean {
  return readDraft()?.id === id;
}

export function clearDraft(draft: Draft) {
  const latest = readDraft();
  if (latest && latest.id === draft.id && latest.body === draft.body) localStorage.removeItem(DRAFT_KEY);
}

export function dropDraft() {
  localStorage.removeItem(DRAFT_KEY);
}
