import { useLayoutEffect, useRef, useState, type DragEvent, type Ref } from "react";
import { matchingLine, noteSnippet, noteTitle, taskProgress } from "../../shared/text.ts";
import type { LocalNote } from "../lib/db.ts";
import { firstImage } from "../lib/files.ts";
import { groupLabel, plural, rowDate, trashDaysLeft } from "../lib/format.ts";
import { ContextMenu, placeMenu, type MenuState } from "./ContextMenu.tsx";
import {
  AttachIcon,
  BackIcon,
  ChecklistIcon,
  ComposeIcon,
  ListPlusIcon,
  FolderFillIcon,
  FolderIcon,
  PinIcon,
  PlusIcon,
  RestoreIcon,
  SearchIcon,
  TrashFillIcon,
  TrashIcon,
  UnpinIcon,
} from "./icons.tsx";
import { listCommitted, vtName } from "./motion.ts";
import { NoteRow } from "./NoteRow.tsx";
import type { Scope } from "./scope.ts";
type ListMode = "notes" | "trash";

interface NoteListProps {
  searchRef: Ref<HTMLInputElement>;
  scope: Scope;
  title: string;
  backLabel: string | null;
  notes: LocalNote[];
  selectedId: string | null;
  query: string;
  onQuery: (query: string) => void;
  onBack: () => void;
  onOpen: (id: string) => void;
  onCompose: () => void;
  onComposeList: () => void;
  onTogglePin: (note: LocalNote) => void;
  onTrash: (id: string) => void;
  onMove: (id: string) => void;
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
  onEmptyTrash: () => void;
  onDropFiles?: (files: File[]) => void;
}

interface Group {
  label: string;
  notes: LocalNote[];
}

function groupNotes(notes: LocalNote[], mode: ListMode, searching: boolean): Group[] {
  if (mode === "trash" || searching) return [{ label: searching ? "Wyniki" : "", notes }];
  const groups: Group[] = [];
  const pinned = notes.filter((n) => n.pinned);
  if (pinned.length) groups.push({ label: "Przypięte", notes: pinned });
  for (const note of notes) {
    if (note.pinned) continue;
    const label = groupLabel(note.editedAt);
    const last = groups.at(-1);
    if (last && last.label === label && !last.notes[0].pinned) last.notes.push(note);
    else groups.push({ label, notes: [note] });
  }
  return groups;
}

function listBadge(note: LocalNote) {
  if (note.kind !== "list") return null;
  const { done, total } = taskProgress(note.body);
  if (total === 0) {
    return (
      <span className="row-progress">
        <ChecklistIcon />
      </span>
    );
  }
  return (
    <span className="row-progress" data-done={done === total || undefined} aria-label={`${done} z ${total}`}>
      <span className="row-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${done / total})` }} />
      </span>
      {done}/{total}
    </span>
  );
}

export function NoteList(props: NoteListProps) {
  const { scope, notes, selectedId, query, onDropFiles } = props;
  const mode: ListMode = scope.kind === "trash" ? "trash" : "notes";
  const searching = query.trim().length > 0;
  const groups = groupNotes(notes, mode, searching);
  const [context, setContext] = useState<MenuState | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const canDrop = mode === "notes" && Boolean(onDropFiles);
  const hasFiles = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes("Files");

  useLayoutEffect(listCommitted, [notes]);

  const openMenu = (note: LocalNote, x: number, y: number) =>
    setContext(
      placeMenu(
        x,
        y,
        mode === "trash"
          ? [
              { label: "Przywróć", icon: <RestoreIcon />, danger: false, run: () => props.onRestore(note.id) },
              { label: "Usuń na zawsze", icon: <TrashIcon />, danger: true, run: () => props.onPurge(note.id) },
            ]
          : [
              {
                label: note.pinned ? "Odepnij" : "Przypnij",
                icon: note.pinned ? <UnpinIcon /> : <PinIcon />,
                danger: false,
                run: () => props.onTogglePin(note),
              },
              { label: "Przenieś", icon: <FolderIcon />, danger: false, run: () => props.onMove(note.id) },
              { label: "Usuń", icon: <TrashIcon />, danger: true, run: () => props.onTrash(note.id) },
            ],
      ),
    );

  return (
    <>
    <div
      className="list-pane"
      data-dragging={dragging || undefined}
      onDragEnter={(event) => {
        if (!canDrop || !hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!canDrop || !hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        if (dragDepth.current <= 0) return;
        dragDepth.current -= 1;
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        dragDepth.current = 0;
        setDragging(false);
        if (!canDrop || !hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        const files = [...(event.dataTransfer.files ?? [])];
        if (files.length) onDropFiles?.(files);
      }}
    >
      <header className="list-header">
        <div className="list-toolbar">
          {props.backLabel !== null && (
            <button type="button" className="nav-back glass" aria-label={props.backLabel} onClick={props.onBack}>
              <BackIcon />
              <span>{props.backLabel}</span>
            </button>
          )}
          <h1 className="large-title">{props.title}</h1>
          <div className="toolbar-actions">
            {mode === "notes" && (
              <>
                <button type="button" className="icon-button wide-only" aria-label="Nowa lista" title="Nowa lista" onClick={props.onComposeList}>
                  <ListPlusIcon />
                </button>
                <button type="button" className="icon-button wide-only" aria-label="Nowa notatka" title="Nowa notatka" onClick={props.onCompose}>
                  <ComposeIcon />
                </button>
              </>
            )}
          </div>
        </div>
        <label className="search wide-only">
          <SearchIcon />
          <input
            ref={props.searchRef}
            type="search"
            placeholder="Szukaj"
            value={query}
            onChange={(e) => props.onQuery(e.target.value)}
            enterKeyHint="search"
            autoComplete="off"
            aria-label="Szukaj w notatkach"
          />
        </label>
      </header>

      {notes.length === 0 && (
        <p className="list-empty vt" style={vtName("empty", mode)}>
          {searching ? "Brak wyników" : mode === "trash" ? "Kosz jest pusty" : "Brak notatek"}
        </p>
      )}

      {groups.map(
        (group) =>
          group.notes.length > 0 && (
            <section className="group" key={group.label || "all"}>
              {group.label && <h2 className="group-label vt" style={vtName("label", group.label)}>{group.label}</h2>}
              <ul className="card vt" style={vtName("card", group.label)}>
                {group.notes.map((note) => (
                  <NoteRow
                    key={note.id}
                    id={note.id}
                    title={noteTitle(note.body) || (note.kind === "list" ? "Nowa lista" : "Nowa notatka")}
                    date={mode === "trash" && note.deletedAt ? `Zostało ${plural(trashDaysLeft(note.deletedAt), "dzień", "dni", "dni")}` : rowDate(note.editedAt)}
                    badge={searching ? null : listBadge(note)}
                    detail={searching ? matchingLine(note.body, query) : note.kind === "list" ? "" : noteSnippet(note.body)}
                    thumb={firstImage(note.body)}
                    disclosure={mode === "trash"}
                    selected={note.id === selectedId}
                    onOpen={() => props.onOpen(note.id)}
                    onMenu={(x, y) => openMenu(note, x, y)}
                    leading={
                      mode === "trash"
                        ? { label: "Przywróć", icon: <RestoreIcon strokeWidth={2.2} />, tone: "accent", run: () => props.onRestore(note.id) }
                        : {
                            label: note.pinned ? "Odepnij" : "Przypnij",
                            icon: note.pinned ? <UnpinIcon strokeWidth={2.2} /> : <PinIcon fill="currentColor" strokeWidth={2} />,
                            tone: "pin",
                            run: () => props.onTogglePin(note),
                          }
                    }
                    trailing={
                      mode === "trash"
                        ? [{ label: "Usuń na zawsze", icon: <TrashFillIcon />, tone: "danger", run: () => props.onPurge(note.id) }]
                        : [
                            { label: "Przenieś", icon: <FolderFillIcon />, tone: "move", run: () => props.onMove(note.id) },
                            { label: "Usuń", icon: <TrashFillIcon />, tone: "danger", run: () => props.onTrash(note.id) },
                          ]
                    }
                  />
                ))}
              </ul>
            </section>
          ),
      )}

      {mode === "trash" && notes.length > 0 && (
        <button type="button" className="text-button danger empty-trash vt" style={vtName("button", "empty")} onClick={props.onEmptyTrash}>
          Opróżnij kosz
        </button>
      )}
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <AttachIcon />
          <span>Nowa notatka</span>
        </div>
      )}
    </div>

    <ContextMenu menu={context} />
    </>
  );
}

interface ListFooterProps {
  count: string | null;
  sync: string | null;
  query: string;
  onQuery: (query: string) => void;
  onCompose: (() => void) | null;
  onComposeList: (() => void) | null;
  addLabel: string | null;
}

export function ListFooter(props: ListFooterProps) {
  return (
    <footer className="list-footer">
      {props.sync && (
        <span className="footer-sync-pill glass narrow-only" role="status">
          {props.sync}
        </span>
      )}
      <span className="footer-status wide-only">
        {props.count && <span>{props.count}</span>}
        {props.sync && <span className="sync-note">{props.sync}</span>}
      </span>
      <label className="search glass narrow-only">
        <SearchIcon />
        <input
          type="search"
          placeholder="Szukaj"
          value={props.query}
          onChange={(e) => props.onQuery(e.target.value)}
          enterKeyHint="search"
          autoComplete="off"
          aria-label="Szukaj w notatkach"
        />
      </label>
      {props.onComposeList && (
        <button type="button" className="icon-button glass narrow-only" aria-label="Nowa lista" onClick={props.onComposeList}>
          <ListPlusIcon />
        </button>
      )}
      {props.onCompose && (
        <button
          type="button"
          className={`icon-button narrow-only ${props.addLabel ? "board-add-fab" : "glass"}`}
          aria-label={props.addLabel ?? "Nowa notatka"}
          onClick={props.onCompose}
        >
          {props.addLabel ? <PlusIcon /> : <ComposeIcon />}
        </button>
      )}
    </footer>
  );
}
