import { useLayoutEffect, useRef, useState, type DragEvent, type Ref } from "react";
import { isStructuredKind, pageSummaryText, parseGalleryPage } from "../../shared/pages.ts";
import { matchingLine, noteSnippet, noteTitle, taskProgress } from "../../shared/text.ts";
import type { LocalNote } from "../lib/db.ts";
import type { pageJournal, PagePreview } from "../lib/pagePreview.ts";
import { movePage, orderLabels, typeLabel, type OrderMode, type PageOrder } from "../lib/pageOrder.ts";
import { firstImage } from "../lib/files.ts";
import { groupLabel, journalDate, plural, rowDate, trashDaysLeft } from "../lib/format.ts";
import { ContextMenu, placeMenu, type MenuState } from "./ContextMenu.tsx";
import {
  AttachIcon,
  LockIcon,
  BackIcon,
  CheckIcon,
  ChecklistIcon,
  ChevronIcon,
  FeedIcon,
  FolderFillIcon,
  FolderIcon,
  GalleryIcon,
  OrderIcon,
  HistoryIcon,
  GridViewIcon,
  GripIcon,
  PanelsIcon,
  PinIcon,
  PlusIcon,
  RestoreIcon,
  SearchIcon,
  TrashFillIcon,
  TrashIcon,
  UnpinIcon,
} from "./icons.tsx";
import { listCommitted, vtName } from "./motion.ts";
import { usePageDrag } from "./usePageDrag.ts";
import { NoteRow } from "./NoteRow.tsx";
import type { Scope } from "./scope.ts";

type ListMode = "notes" | "trash";

interface NoteListProps {
  previews: Map<string, PagePreview> | null;
  journal: ReturnType<typeof pageJournal<LocalNote>> | null;
  emptyOpen: boolean;
  onToggleEmpty: () => void;
  order: PageOrder;
  onOrder?: (next: PageOrder) => void;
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
  onPrivacy: (id: string, enabled: boolean) => void;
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
  section?: "pins" | "empty" | "day";
}

const pageLabels = {
  panels: "Panel", gallery: "Galeria", feed: "Feed", list: "Lista",
  table: "Tabela", note: "Notatka", inspiration: "Inspiracja",
};

function pairedTiles(groups: Group[], previews: Map<string, PagePreview> | null) {
  const pairs = new Set<string>();
  if (!previews) return pairs;
  for (const group of groups) {
    let pending: string | null = null;
    for (const note of group.notes) {
      const type = previews.get(note.id)?.type;
      if (group.section !== "pins" && (type === "note" || type === "feed" || type === "table")) {
        pending = null;
      } else if (pending) {
        pairs.add(pending);
        pairs.add(note.id);
        pending = null;
      } else pending = note.id;
    }
  }
  return pairs;
}

function journalGroups(journal: NonNullable<NoteListProps["journal"]>): Group[] {
  const groups: Group[] = [];
  if (journal.pinned.length) groups.push({ section: "pins", label: "Przypięte", notes: journal.pinned });
  if (journal.emptyCount) groups.push({ section: "empty", label: "Puste strony", notes: journal.drafts });
  for (const note of journal.pages) {
    const label = journalDate(note.editedAt);
    const last = groups.at(-1);
    if (last?.label === label) last.notes.push(note);
    else groups.push({ section: "day", label, notes: [note] });
  }
  return groups;
}

function groupNotes(notes: LocalNote[], mode: ListMode, searching: boolean, order: OrderMode): Group[] {
  if (mode === "trash" || searching) return [{ label: searching ? "Wyniki" : "", notes }];
  const groups: Group[] = [];
  const pinned = notes.filter((n) => n.pinned);
  if (pinned.length) groups.push({ section: "pins", label: "Przypięte", notes: pinned });
  for (const note of notes) {
    if (note.pinned) continue;
    const label = order === "type" ? typeLabel(note) : order === "manual" ? "Własna kolejność" : groupLabel(note.editedAt);
    const last = groups.at(-1);
    if (last && last.label === label) last.notes.push(note);
    else groups.push({ label, notes: [note] });
  }
  return groups;
}

function defaultTitle(kind: LocalNote["kind"]): string {
  if (kind === "list") return "Nowa lista";
  if (kind === "feed") return "Feed";
  if (kind === "panels") return "Panele";
  if (kind === "gallery") return "Galeria";
  return "Nowa strona";
}

function rowTimestamp(note: LocalNote, group: Group, mode: ListMode) {
  if (group.section === "pins" || (group.section === "day" && group.label !== "Dzisiaj")) return "";
  if (mode === "trash" && note.deletedAt) {
    return `Zostało ${plural(trashDaysLeft(note.deletedAt), "dzień", "dni", "dni")}`;
  }
  return rowDate(note.editedAt);
}

function rowBadge(note: LocalNote, searching: boolean) {
  if (note.kind === "feed") {
    return (
      <span className="row-kind-badge" aria-hidden="true">
        <FeedIcon />
      </span>
    );
  }
  if (note.kind === "panels") {
    return (
      <span className="row-kind-badge" aria-hidden="true">
        <PanelsIcon />
      </span>
    );
  }
  if (note.kind === "gallery") {
    return (
      <span className="row-kind-badge" aria-hidden="true">
        <GalleryIcon />
      </span>
    );
  }
  if (searching || note.kind !== "list") return null;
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

function rowDetail(note: LocalNote, searching: boolean, query: string): string {
  if (isStructuredKind(note.kind)) return pageSummaryText(note.kind, note.body);
  if (searching) return matchingLine(note.body, query);
  if (note.kind === "list") return "";
  return noteSnippet(note.body);
}

function rowThumb(note: LocalNote): string | null {
  if (note.kind === "gallery") return parseGalleryPage(note.body).items.find((item) => item.image)?.image ?? null;
  if (isStructuredKind(note.kind)) return null;
  return firstImage(note.body);
}

export function NoteList(props: NoteListProps) {
  const { scope, notes, selectedId, query, onDropFiles } = props;
  const mode: ListMode = scope.kind === "trash" ? "trash" : "notes";
  const searching = query.trim().length > 0;
  const { order, onOrder } = props;
  const { journal } = props;
  const groups = journal ? journalGroups(journal) : groupNotes(notes, mode, searching, order.mode);
  const paired = pairedTiles(groups, props.previews);
  const orderMenu = useRef<HTMLDivElement>(null);
  const reorder = (from: string, to: string, after: boolean) => {
    const pinned = notes.filter((note) => note.pinned);
    const pins = pinned.map((note) => note.id);
    const isPin = pins.includes(from);
    const ids = movePage(isPin ? pinned : notes, from, to, after);
    if (!ids || ids.every((id, i) => id === (isPin ? pinned : notes)[i].id)) return;
    onOrder?.(isPin ? { ...order, pins: ids } : { mode: "manual", ids, pins });
  };
  const list = usePageDrag(onOrder ? reorder : undefined);
  const menuKey = useRef(0);
  const [context, setContext] = useState<{ noteId: string; x: number; y: number; key: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const canDrop = mode === "notes" && Boolean(onDropFiles);
  const hasFiles = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes("Files");

  useLayoutEffect(listCommitted, [notes]);

  const openMenu = (note: LocalNote, x: number, y: number) =>
    setContext({ noteId: note.id, x, y, key: ++menuKey.current });

  const contextNote = context ? notes.find((n) => n.id === context.noteId) ?? null : null;
  const contextMenu: MenuState | null =
    context && contextNote
      ? {
          ...placeMenu(
            context.x,
            context.y,
            mode === "trash"
              ? [
                  { label: "Przywróć", icon: <RestoreIcon />, danger: false, run: () => props.onRestore(contextNote.id) },
                  { label: "Usuń na zawsze", icon: <TrashIcon />, danger: true, run: () => props.onPurge(contextNote.id) },
                ]
              : [
                  {
                    label: contextNote.pinned ? "Odepnij" : "Przypnij",
                    icon: contextNote.pinned ? <UnpinIcon /> : <PinIcon />,
                    danger: false,
                    run: () => props.onTogglePin(contextNote),
                  },
                  {
                    label: "Prywatne",
                    icon: <LockIcon />,
                    checked: contextNote.tags.includes("prywatne"),
                    danger: false,
                    run: () => props.onPrivacy(contextNote.id, !contextNote.tags.includes("prywatne")),
                  },
                  { label: "Przenieś", icon: <FolderIcon />, danger: false, run: () => props.onMove(contextNote.id) },
                  { label: "Usuń", icon: <TrashIcon />, danger: true, run: () => props.onTrash(contextNote.id) },
                ],
          ),
          key: context.key,
        }
      : null;

  return (
    <>
      <div
        ref={list}
        className={props.previews ? "list-pane page-journal" : "list-pane"}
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
            <h1 className="large-title" title={props.title}>{props.title}</h1>
            <div className="toolbar-actions">
              {onOrder && (
                <>
                  <button
                    type="button"
                    className="icon-button order-button"
                    aria-label="Kolejność stron"
                    title={`Kolejność stron: ${orderLabels[order.mode]}`}
                    popoverTarget="page-order"
                    onClick={(event) => {
                      const box = event.currentTarget.getBoundingClientRect();
                      if (orderMenu.current) {
                        orderMenu.current.style.top = `${box.bottom + 5}px`;
                        orderMenu.current.style.right = `${innerWidth - box.right}px`;
                      }
                    }}
                  >
                    {order.mode === "manual" ? <GripIcon /> : order.mode === "type" ? <GridViewIcon /> : <OrderIcon />}
                  </button>
                  <div ref={orderMenu} id="page-order" className="menu order-menu" popover="auto" role="group" aria-label="Kolejność stron">
                    {(["date", "type", "manual"] as const).map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        aria-pressed={choice === order.mode}
                        onClick={() => {
                          orderMenu.current?.hidePopover();
                          const ids = choice === "manual" && !order.ids.length ? notes.map((n) => n.id) : order.ids;
                          onOrder({ ...order, mode: choice, ids });
                        }}
                      >
                        <span className="order-symbol">
                          {choice === "date" ? <HistoryIcon /> : choice === "type" ? <GridViewIcon /> : <GripIcon />}
                        </span>
                        <CheckIcon className="order-check" />
                        <span>{orderLabels[choice]}
                          <small>{choice === "date" ? "Ostatnio edytowane na górze" : choice === "type" ? "Osobno notatki, listy, tabele…" : "Przytrzymaj i przeciągnij stronę"}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {mode === "notes" && (
                <button type="button" className="icon-button wide-only compose-page" aria-label="Nowa strona" title="Nowa strona" onClick={props.onCompose}>
                  <PlusIcon />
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
            {searching ? "Brak wyników" : mode === "trash" ? "Kosz jest pusty" : "Brak stron"}
          </p>
        )}

        {groups.map(
          (group) =>
            (group.notes.length > 0 || group.section === "empty") && (
              <section className="group" data-section={group.section} key={group.label || "all"}>
                {group.section === "empty" ? (
                  <button type="button" className="empty-pages" aria-expanded={props.emptyOpen} onClick={props.onToggleEmpty}>
                    <ChevronIcon />
                    {group.label}
                    <span>{journal?.emptyCount}</span>
                  </button>
                ) : group.label && (
                  <h2 className="group-label vt" style={vtName("label", group.label)}>
                    {group.section === "pins" && <PinIcon />}
                    {group.label}
                  </h2>
                )}
                <ul className="card vt" style={vtName("card", group.label)}>
                  {group.notes.map((note, index) => {
                    const preview = props.previews?.get(note.id);
                    const shortcut = group.section === "pins";
                    const badge = preview ? null : rowBadge(note, searching);
                    return (
                      <NoteRow
                        key={note.id}
                        id={note.id}
                        reorder={!shortcut && order.mode === "manual" && group.notes.length > 1 ? {
                          first: index === 0,
                          last: index === group.notes.length - 1,
                          step: (delta) => {
                            const target = group.notes[index + delta];
                            if (target) reorder(note.id, target.id, delta > 0);
                          },
                        } : undefined}
                        title={preview?.title ?? (noteTitle(note.body) || defaultTitle(note.kind))}
                        pageLabel={preview && pageLabels[preview.type]}
                        preview={preview}
                        paired={paired.has(note.id)}
                        date={rowTimestamp(note, group, mode)}
                        badge={note.tags.includes("prywatne")
                          ? <LockIcon className="row-pin" aria-label="Prywatne" aria-hidden={false} />
                          : badge}
                        detail={shortcut ? "" : searching && !isStructuredKind(note.kind)
                          ? matchingLine(note.body, query)
                          : preview?.detail ?? rowDetail(note, searching, query)}
                        thumb={shortcut ? null : preview?.type === "gallery" ? preview.image ?? null : rowThumb(note)}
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
                    );
                  })}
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
            <span>Nowa strona</span>
          </div>
        )}
      </div>

      <ContextMenu menu={contextMenu} onClose={() => setContext(null)} />
    </>
  );
}

interface ListFooterProps {
  count: string | null;
  sync: string | null;
  query: string;
  onQuery: (query: string) => void;
  onCompose: (() => void) | null;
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
      {props.onCompose && (
        <button
          type="button"
          className={`icon-button narrow-only ${props.addLabel ? "board-add-fab" : "glass"}`}
          aria-label={props.addLabel ?? "Nowa strona"}
          title={props.addLabel ?? "Nowa strona"}
          onClick={props.onCompose}
        >
          <PlusIcon />
        </button>
      )}
    </footer>
  );
}
