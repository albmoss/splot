import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { matchingLine, noteSnippet, noteTitle } from "../../shared/text.ts";
import type { LocalNote } from "../lib/db.ts";
import { firstImage } from "../lib/files.ts";
import { groupLabel, plural, rowDate, trashDaysLeft } from "../lib/format.ts";
import type { SyncStatus } from "../lib/sync.ts";
import {
  BackIcon,
  ComposeIcon,
  FolderFillIcon,
  FolderIcon,
  PinIcon,
  RestoreIcon,
  SearchIcon,
  TrashFillIcon,
  TrashIcon,
  UnpinIcon,
} from "./icons.tsx";
import { listCommitted } from "./motion.ts";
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
  onTogglePin: (note: LocalNote) => void;
  onTrash: (id: string) => void;
  onMove: (id: string) => void;
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
  onEmptyTrash: () => void;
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

export function statusText(status: SyncStatus, pending: number): string | null {
  if (status === "offline") return pending ? `Offline · ${plural(pending, "zmiana czeka", "zmiany czekają", "zmian czeka")}` : "Offline";
  if (status === "error") return "Błąd synchronizacji";
  return null;
}

interface ContextMenu {
  x: number;
  y: number;
  items: { label: string; icon: ReactNode; danger: boolean; run: () => void }[];
}

export function vtName(prefix: string, key: string): CSSProperties {
  const ident = [...key].map((c) => c.codePointAt(0)!.toString(36)).join("-");
  return { "--vt": `${prefix}-${ident}` } as CSSProperties;
}

export function NoteList(props: NoteListProps) {
  const { scope, notes, selectedId, query } = props;
  const mode: ListMode = scope.kind === "trash" ? "trash" : "notes";
  const searching = query.trim().length > 0;
  const groups = groupNotes(notes, mode, searching);
  const [context, setContext] = useState<ContextMenu | null>(null);
  const contextRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (context) contextRef.current?.showPopover();
  }, [context]);

  useLayoutEffect(listCommitted, [notes]);

  const openMenu = (note: LocalNote, x: number, y: number) =>
    setContext({
      x: Math.min(x, innerWidth - 236),
      y: Math.min(y, innerHeight - 160),
      items:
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
    });

  return (
    <>
    <div className="list-pane">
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
              <button type="button" className="icon-button wide-only" aria-label="Nowa notatka" onClick={props.onCompose}>
                <ComposeIcon />
              </button>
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
                    title={noteTitle(note.body) || "Nowa notatka"}
                    date={mode === "trash" && note.deletedAt ? `Zostało ${plural(trashDaysLeft(note.deletedAt), "dzień", "dni", "dni")}` : rowDate(note.editedAt)}
                    detail={searching ? matchingLine(note.body, query) : noteSnippet(note.body)}
                    thumb={firstImage(note.body)}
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
    </div>

    <div
      className="menu context-menu"
      popover="auto"
      role="menu"
      ref={contextRef}
      style={context ? { insetBlockStart: context.y, insetInlineStart: context.x } : undefined}
    >
      {context?.items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={item.danger ? "danger" : undefined}
          onClick={() => {
            contextRef.current?.hidePopover();
            item.run();
          }}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
    </>
  );
}

interface ListFooterProps {
  count: string | null;
  sync: string | null;
  query: string;
  onQuery: (query: string) => void;
  onCompose: (() => void) | null;
}

export function ListFooter(props: ListFooterProps) {
  return (
    <footer className="list-footer">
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
      {props.onCompose && (
        <button type="button" className="icon-button glass narrow-only" aria-label="Nowa notatka" onClick={props.onCompose}>
          <ComposeIcon />
        </button>
      )}
    </footer>
  );
}
