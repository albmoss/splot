import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useState } from "react";
import type { NoteVersion } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { db, fromServer } from "../lib/db.ts";
import { fullDate } from "../lib/format.ts";
import { flushDraft } from "../lib/notes.ts";
import { sync } from "../lib/sync.ts";
import { editorExtensions } from "./editor.ts";
import { CloseIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";

const REASONS: Record<NoteVersion["reason"], string> = {
  auto: "Zapisana wersja",
  conflict: "Zastąpiona przy konflikcie",
  restore: "Przed przywróceniem",
  agent: "Przed zmianą agenta",
};

function authorLabel(author: string): string {
  if (author === "user" || author.startsWith("user:")) return "Ty";
  if (author.startsWith("agent:")) return `Agent ${author.slice(6)}`;
  return author;
}

function Preview({ body }: { body: string }) {
  const extensions = useMemo(() => editorExtensions(""), []);
  const editor = useEditor({
    extensions,
    editable: false,
    editorProps: { attributes: { class: "note-editor", "aria-label": "Podgląd wersji" } },
  });
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.commands.setContent(body, { contentType: "markdown", emitUpdate: false });
  }, [editor, body]);
  return <EditorContent editor={editor} className="note-content history-preview" />;
}

export function HistoryDialog({ noteId, onClose }: { noteId: string | null; onClose: () => void }) {
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!noteId) return;
    setVersions(null);
    setSelected(null);
    setError(null);
    let live = true;
    let applied = 0;
    let issued = 0;
    const load = () => {
      const n = ++issued;
      return api.versions(noteId).then(({ versions: list }) => {
        if (!live || n < applied) return;
        applied = n;
        setVersions(list);
        setSelected((id) => (list.some((v) => v.id === id) ? id : (list[0]?.id ?? null)));
      });
    };
    load().catch(() => {});
    flushDraft()
      .then(() => sync.run())
      .then(load)
      .catch(() => {
        if (live && !applied) setError("Dostępne tylko online");
      });
    return () => {
      live = false;
    };
  }, [noteId]);

  const current = versions?.find((v) => v.id === selected) ?? null;

  const restore = async () => {
    if (!noteId || !current) return;
    setBusy(true);
    try {
      await flushDraft();
      if ((await db.notes.get(noteId))?.dirty) await sync.run();
      const { note } = await api.restoreVersion(noteId, current.id);
      await db.transaction("rw", db.notes, async () => {
        const local = await db.notes.get(noteId);
        if (!local || !local.dirty || local.updatedAt <= note.updatedAt) await db.notes.put(fromServer(note));
      });
      onClose();
      sync.schedule(0);
    } catch {
      setError("Nie udało się przywrócić");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={noteId !== null} onClose={onClose} label="Historia zmian" className="modal-history">
      <header className="modal-header">
        <h2>Historia zmian</h2>
        <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      {error && <p className="modal-note">{error}</p>}
      {!error && versions === null && <p className="modal-note">Wczytywanie…</p>}
      {versions?.length === 0 && (
        <p className="modal-note">Brak starszych wersji</p>
      )}
      {versions && versions.length > 0 && (
        <div className="history">
          <ul className="history-list">
            {versions.map((v) => (
              <li key={v.id}>
                <button type="button" aria-current={v.id === selected ? "true" : undefined} onClick={() => setSelected(v.id)}>
                  <span className="history-date">{fullDate(v.savedAt)}</span>
                  <span className="history-meta">
                    {REASONS[v.reason]} · {authorLabel(v.author)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="history-detail">
            {current && <Preview body={current.body} />}
            <div className="history-actions">
              <button type="button" className="filled-button" disabled={!current || busy} onClick={restore}>
                {busy ? "Przywracanie…" : "Przywróć"}
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
