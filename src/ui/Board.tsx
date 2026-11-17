import { useLayoutEffect, useMemo, useState, type CSSProperties, type Ref } from "react";
import { tileOf } from "../lib/board.ts";
import type { LocalNote } from "../lib/db.ts";
import { useFileUrl } from "../lib/files.ts";
import { ContextMenu, menuOnContext, placeMenu, type MenuState } from "./ContextMenu.tsx";
import { BackIcon, LinkIcon, PinIcon, PlusIcon, SearchIcon, TrashIcon, UnpinIcon } from "./icons.tsx";
import { listCommitted } from "./motion.ts";
import { vtName } from "./NoteList.tsx";

interface BoardProps {
  searchRef: Ref<HTMLInputElement>;
  title: string;
  backLabel: string | null;
  notes: LocalNote[];
  selectedId: string | null;
  query: string;
  onQuery: (query: string) => void;
  onBack: () => void;
  onOpen: (id: string) => void;
  onAdd: () => void;
  onTogglePin: (note: LocalNote) => void;
  onTrash: (id: string) => void;
}

interface TileProps {
  note: LocalNote;
  selected: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
}

function TileView({ note, selected, onOpen, onMenu }: TileProps) {
  const tile = useMemo(() => tileOf(note.body), [note.body]);
  const image = useFileUrl(tile.images[0] ?? null);
  const empty = !tile.images.length && !tile.host && !tile.lines.length;
  return (
    <li className="tile-item vt" style={{ "--vt": `n-${note.id}` } as CSSProperties}>
      <button
        type="button"
        className="tile"
        aria-current={selected ? "true" : undefined}
        data-pinned={note.pinned || undefined}
        onClick={onOpen}
        onContextMenu={menuOnContext(onMenu)}
      >
        {tile.images.length > 0 && (
          <span className="tile-media">
            {image ? <img src={image} alt="" loading="lazy" decoding="async" draggable={false} /> : <span className="tile-placeholder" />}
            {tile.images.length > 1 && <span className="tile-count">{tile.images.length}</span>}
          </span>
        )}
        {tile.host && (
          <span className="tile-link">
            <LinkIcon />
            <span>{tile.host}</span>
          </span>
        )}
        {tile.lines.length > 0 && <span className="tile-text">{tile.lines.slice(0, note.pinned ? 8 : 4).join("\n")}</span>}
        {empty && <span className="tile-text tile-empty">Nowa inspiracja</span>}
      </button>
    </li>
  );
}

export function Board(props: BoardProps) {
  const { notes, selectedId, query } = props;
  const [context, setContext] = useState<MenuState | null>(null);
  const searching = query.trim().length > 0;
  const pinned = notes.filter((n) => n.pinned);
  const rest = notes.filter((n) => !n.pinned);

  useLayoutEffect(listCommitted, [notes]);

  const openMenu = (note: LocalNote, x: number, y: number) =>
    setContext(
      placeMenu(x, y, [
        {
          label: note.pinned ? "Odepnij" : "Przypnij",
          icon: note.pinned ? <UnpinIcon /> : <PinIcon />,
          danger: false,
          run: () => props.onTogglePin(note),
        },
        { label: "Usuń", icon: <TrashIcon />, danger: true, run: () => props.onTrash(note.id) },
      ]),
    );

  const tiles = (list: LocalNote[]) =>
    list.map((note) => (
      <TileView
        key={note.id}
        note={note}
        selected={note.id === selectedId}
        onOpen={() => props.onOpen(note.id)}
        onMenu={(x, y) => openMenu(note, x, y)}
      />
    ));

  return (
    <>
      <div className="list-pane board-pane">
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
              <button type="button" className="icon-button wide-only" aria-label="Dodaj inspirację" title="Dodaj" onClick={props.onAdd}>
                <PlusIcon />
              </button>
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
              aria-label="Szukaj w inspiracjach"
            />
          </label>
        </header>

        {notes.length === 0 && (
          <p className="list-empty vt" style={vtName("empty", "board")}>
            {searching ? "Brak wyników" : "Brak inspiracji"}
          </p>
        )}

        {pinned.length > 0 && <ul className="board-pinned">{tiles(pinned)}</ul>}
        {rest.length > 0 && <ul className="board-grid">{tiles(rest)}</ul>}
      </div>

      <ContextMenu menu={context} />
    </>
  );
}
