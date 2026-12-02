import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type Ref, type RefObject } from "react";
import { tileOf } from "../lib/board.ts";
import type { LocalNote } from "../lib/db.ts";
import { useFileUrl } from "../lib/files.ts";
import { useSlideshow } from "../lib/prefs.ts";
import { ContextMenu, menuOnContext, placeMenu, type MenuState } from "./ContextMenu.tsx";
import { AttachIcon, BackIcon, LinkIcon, PhotoIcon, PinIcon, PlusIcon, SearchIcon, TrashIcon, UnpinIcon } from "./icons.tsx";
import { listCommitted, vtName } from "./motion.ts";

const SLIDE_MS = 4000;
const motionPreference = matchMedia("(prefers-reduced-motion: no-preference)");

function subscribeToMotion(listener: () => void) {
  motionPreference.addEventListener("change", listener);
  return () => motionPreference.removeEventListener("change", listener);
}

const motionAllowed = () => motionPreference.matches;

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
  onAdd: (anchor: DOMRect) => void;
  onDropFiles?: (files: File[]) => void;
  onTogglePin: (note: LocalNote) => void;
  onTrash: (id: string) => void;
}

interface TileProps {
  note: LocalNote;
  selected: boolean;
  slideshow: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
}

function TileImage({ src, index, active }: { src: string; index: number; active: boolean }) {
  const url = useFileUrl(src);
  if (!url) return index === 0 ? <span className="tile-placeholder" /> : null;
  return (
    <img
      src={url}
      alt=""
      className={index === 0 ? "tile-lead" : "tile-slide"}
      data-slide-index={index}
      data-active={active || undefined}
      loading="lazy"
      decoding="async"
      draggable={false}
    />
  );
}

function useSlide(id: string, count: number, media: RefObject<HTMLElement | null>, enabled: boolean): number {
  const [index, setIndex] = useState(0);
  const rotate = enabled && count > 1;

  useEffect(() => {
    setIndex(0);
    const element = media.current;
    if (!rotate || !element) return;
    const offset = parseInt(id.slice(0, 6), 16) % SLIDE_MS || 0;
    let visible = false;
    let timer = 0;
    let current = 0;
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (!visible || document.hidden) return;
      timer = window.setTimeout(() => {
        let first = -1;
        let next = -1;
        for (const image of element.querySelectorAll<HTMLImageElement>("img[data-slide-index]")) {
          if (!image.complete || !image.naturalWidth) continue;
          const candidate = Number(image.dataset.slideIndex);
          if (first < 0) first = candidate;
          if (candidate > current) {
            next = candidate;
            break;
          }
        }
        if (next < 0) next = first;
        if (next >= 0 && next !== current) {
          current = next;
          setIndex(next);
        }
        schedule(SLIDE_MS);
      }, delay);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule(SLIDE_MS + offset);
    });
    const onVisibility = () => schedule(SLIDE_MS);
    observer.observe(element);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [id, rotate, count, media]);

  return rotate ? index % count : -1;
}

function TileView({ note, selected, slideshow, onOpen, onMenu }: TileProps) {
  const tile = useMemo(() => tileOf(note.body), [note.body]);
  const media = useRef<HTMLSpanElement>(null);
  const slide = useSlide(note.id, tile.images.length, media, slideshow);
  const empty = !tile.images.length && !tile.files.length && !tile.host && !tile.lines.length;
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
          <span className="tile-media" ref={media} data-slide={slide}>
            {(slide < 0 ? tile.images.slice(0, 1) : tile.images).map((src, i) => (
              <TileImage key={`${i}:${src}`} src={src} index={i} active={i === slide} />
            ))}
            {slide >= 0 ? (
              <span className="tile-dots" aria-hidden="true">
                {tile.images.map((src, i) => (
                  <span key={`${i}:${src}`} data-active={i === slide || undefined} />
                ))}
              </span>
            ) : (
              tile.images.length > 1 && <span className="tile-count">{tile.images.length}</span>
            )}
          </span>
        )}
        {tile.host && (
          <span className="tile-link">
            <LinkIcon />
            <span>{tile.host}</span>
          </span>
        )}
        {tile.files.length > 0 && (
          <span className="tile-files">
            {tile.files.slice(0, 2).map((file, i) => (
              <span key={`${i}:${file.src}`} className="tile-file">
                <AttachIcon />
                <span>{file.name}</span>
              </span>
            ))}
            {tile.files.length > 2 && <span className="tile-file-more">+{tile.files.length - 2}</span>}
          </span>
        )}
        {tile.lines.length > 0 && <span className="tile-text">{tile.lines.slice(0, note.pinned ? 8 : 4).join("\n")}</span>}
        {empty && <span className="tile-text tile-empty">Nowa inspiracja</span>}
        {note.pinned && (
          <span className="tile-pin" aria-label="Przypięte">
            <PinIcon />
          </span>
        )}
      </button>
    </li>
  );
}

export function Board(props: BoardProps) {
  const { notes, selectedId, query, onDropFiles } = props;
  const [context, setContext] = useState<MenuState | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const slideshowEnabled = useSlideshow();
  const allowMotion = useSyncExternalStore(subscribeToMotion, motionAllowed);
  const slideshow = slideshowEnabled && allowMotion;
  const searching = query.trim().length > 0;
  const pinned = notes.filter((n) => n.pinned);
  const rest = notes.filter((n) => !n.pinned);

  useLayoutEffect(listCommitted, [notes]);

  const hasFiles = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes("Files");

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
        slideshow={slideshow}
        onOpen={() => props.onOpen(note.id)}
        onMenu={(x, y) => openMenu(note, x, y)}
      />
    ));

  return (
    <>
      <div
        className="list-pane board-pane"
        data-dragging={dragging || undefined}
        onDragEnter={(event) => {
          if (!onDropFiles || !hasFiles(event)) return;
          event.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => {
          if (!onDropFiles || !hasFiles(event)) return;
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
          if (!onDropFiles || !hasFiles(event)) return;
          event.preventDefault();
          event.stopPropagation();
          const files = [...(event.dataTransfer.files ?? [])];
          if (files.length) onDropFiles(files);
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
            <div className="toolbar-actions board-actions">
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
              <button
                type="button"
                className="board-add wide-only"
                onClick={(event) => props.onAdd(event.currentTarget.getBoundingClientRect())}
              >
                <PlusIcon />
                <span>Dodaj</span>
              </button>
            </div>
          </div>
        </header>

        {notes.length === 0 && (
          <p className="list-empty vt" style={vtName("empty", "board")}>
            {searching ? "Brak wyników" : "Brak inspiracji"}
          </p>
        )}

        {pinned.length > 0 && (
          <>
            <h2 className="group-label board-label vt" style={vtName("label", "pinned")}>
              Przypięte
            </h2>
            <ul className="board-pinned">{tiles(pinned)}</ul>
          </>
        )}
        {rest.length > 0 && <ul className="board-grid">{tiles(rest)}</ul>}
        {dragging && (
          <div className="drop-overlay" aria-hidden="true">
            <PhotoIcon />
            <span>Upuść do Inspiracji</span>
          </div>
        )}
      </div>

      <ContextMenu menu={context} />
    </>
  );
}
