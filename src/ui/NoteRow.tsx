import { useEffect, useLayoutEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useFileUrl } from "../lib/files.ts";
import type { PagePreview } from "../lib/pagePreview.ts";
import { menuOnContext } from "./ContextMenu.tsx";
import { ChevronIcon, GripIcon } from "./icons.tsx";

export interface SwipeAction {
  label: string;
  icon: ReactNode;
  tone: "pin" | "danger" | "accent" | "move";
  run: () => void;
}

interface NoteRowProps {
  reorder?: {
    pinned: boolean;
    first: boolean;
    last: boolean;
    move: (from: string, after: boolean) => void;
    step: (delta: number) => void;
  };
  id: string;
  title: string;
  date: string;
  detail: string;
  badge: ReactNode;
  pageLabel?: string;
  preview?: PagePreview;
  paired?: boolean;
  selected: boolean;
  thumb: string | null;
  disclosure: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
  leading: SwipeAction;
  trailing: SwipeAction[];
}

function ActionButton({ action, onRun }: { action: SwipeAction; onRun: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`swipe-action ${action.tone}`}
      aria-label={action.label}
      title={action.label}
      onClick={onRun}
    >
      {action.icon}
    </button>
  );
}

function Thumb({ src }: { src: string }) {
  const url = useFileUrl(src);
  return url ? <img className="row-thumb" src={url} alt="" loading="lazy" decoding="async" draggable={false} /> : <span className="row-thumb" />;
}

function TilePreview({ preview }: { preview: PagePreview }) {
  if (preview.type === "list") return (
    <span className="tile-progress" aria-hidden="true"><span style={{ width: `${(preview.progress ?? 0) * 100}%` }} /></span>
  );
  if (preview.type === "panels") return preview.groups?.length ? (
    <span className="tile-columns" aria-hidden="true">
      {preview.groups.map((n, i) => <span key={i} style={{ height: 6 + Math.min(n, 3) * 7 }} />)}
    </span>
  ) : <span className="tile-squares" aria-hidden="true" />;
  if (preview.type === "table") return (
    <span className="tile-cells">{preview.cells?.map((cell, i) => <span key={i}>{cell}</span>)}</span>
  );
  if (preview.type === "feed") return (
    <span className="tile-headlines">{preview.headlines?.map((line, i) => <span key={i}>{line}</span>)}</span>
  );
  return null;
}

export function NoteRow({ id, title, date, detail, badge, pageLabel, preview, paired, selected, thumb, disclosure, onOpen, onMenu, leading, trailing, reorder }: NoteRowProps) {
  const dragType = reorder?.pinned ? "application/x-splot-pinned" : "application/x-splot-page";
  const scroller = useRef<HTMLDivElement>(null);
  const lead = useRef<HTMLDivElement>(null);
  const touchedAt = useRef(0);
  const open = useRef(false);
  const mouse = useRef<{ pointer: number; x: number; y: number; start: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const restOffset = () => lead.current?.offsetWidth ?? 0;
  const isOpen = () => Math.abs((scroller.current?.scrollLeft ?? 0) - restOffset()) > 4;
  const rest = (behavior: ScrollBehavior) => {
    open.current = false;
    scroller.current?.scrollTo({ left: restOffset(), behavior });
  };

  useLayoutEffect(() => {
    if (!open.current && isOpen()) rest("instant");
  });

  useEffect(() => {
    const row = scroller.current;
    const list = row?.closest(".list-pane");
    if (!row || !list) return;
    const closeIfOpen = () => {
      if (open.current && isOpen()) rest("smooth");
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!row.contains(event.target as Node)) closeIfOpen();
    };
    list.addEventListener("scroll", closeIfOpen, { passive: true });
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    return () => {
      list.removeEventListener("scroll", closeIfOpen);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  const markTouched = () => {
    touchedAt.current = Date.now();
  };

  const mouseDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    markTouched();
    suppressClick.current = false;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    mouse.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: event.currentTarget.scrollLeft, moved: false };
  };

  const mouseMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const m = mouse.current;
    const row = event.currentTarget;
    if (!m || m.pointer !== event.pointerId) return;
    const dx = event.clientX - m.x;
    if (!m.moved) {
      const dy = Math.abs(event.clientY - m.y);
      if (dy > 6 && dy > Math.abs(dx)) {
        mouse.current = null;
        return;
      }
      if (Math.abs(dx) < 6) return;
      m.moved = true;
      row.setPointerCapture(event.pointerId);
      row.dataset.dragging = "";
    }
    markTouched();
    row.scrollLeft = m.start - dx;
  };

  const mouseUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const m = mouse.current;
    const row = event.currentTarget;
    mouse.current = null;
    if (!m?.moved || m.pointer !== event.pointerId) return;
    suppressClick.current = true;
    const restAt = restOffset();
    const pos = row.scrollLeft;
    const target = pos < restAt - 28 ? 0 : pos > restAt + 28 ? row.scrollWidth - row.clientWidth : restAt;
    delete row.dataset.dragging;
    markTouched();
    open.current = target !== restAt;
    row.scrollTo({ left: target, behavior: "smooth" });
  };

  const run = (action: SwipeAction) => {
    if (action.tone !== "danger") rest("instant");
    action.run();
  };

  return (
    <li
      className="row-item vt"
      data-paired={paired || undefined}
      style={{ "--vt": `n-${id}` } as CSSProperties}
      onContextMenu={menuOnContext(onMenu)}
      onDragOver={(event) => {
        if (!reorder || !event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const rect = event.currentTarget.getBoundingClientRect();
        event.currentTarget.dataset.insert = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) delete event.currentTarget.dataset.insert;
      }}
      onDrop={(event) => {
        if (!reorder || !event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        const row = event.currentTarget;
        reorder.move(event.dataTransfer.getData(dragType), row.dataset.insert === "after");
        delete row.dataset.insert;
      }}
    >
      <div
        className="swipe"
        ref={scroller}
        onPointerDown={mouseDown}
        onPointerMove={mouseMove}
        onPointerUp={mouseUp}
        onPointerCancel={mouseUp}
        onClickCapture={(event) => {
          if (!suppressClick.current) return;
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
        onTouchStart={markTouched}
        onWheel={markTouched}
        onScroll={() => {
          if (Date.now() - touchedAt.current < 2000) open.current = isOpen();
        }}
      >
        <div className="swipe-panel lead" ref={lead}>
          <ActionButton action={leading} onRun={() => run(leading)} />
        </div>
        <div className="swipe-content">
          {reorder && (
            <>
              <div className="page-steps narrow-only">
                <button type="button" disabled={reorder.first} aria-label={`Wyżej: ${title}`} onClick={() => reorder.step(-1)}><ChevronIcon /></button>
                <button type="button" disabled={reorder.last} aria-label={`Niżej: ${title}`} onClick={() => reorder.step(1)}><ChevronIcon /></button>
              </div>
              <button
                type="button"
                className="page-grip wide-only"
                draggable
                aria-label={`Przesuń: ${title}`}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                title="Przeciągnij lub użyj Alt + ↑ / ↓"
                onPointerDown={(event) => event.stopPropagation()}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData(dragType, id);
                  event.dataTransfer.setDragImage(event.currentTarget.parentElement!, 18, 24);
                }}
                onKeyDown={(event) => {
                  if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
                  event.preventDefault();
                  const button = event.currentTarget;
                  reorder.step(event.key === "ArrowUp" ? -1 : 1);
                  requestAnimationFrame(() => button.focus());
                }}
              >
                <GripIcon />
              </button>
            </>
          )}
          <button
            type="button"
            className="row"
            title={pageLabel ? `${title} (${pageLabel})` : undefined}
            aria-description={pageLabel}
            aria-current={selected ? "true" : undefined}
            onClick={() => (isOpen() ? rest("smooth") : onOpen())}
          >
            {pageLabel && (date || badge) && (
              <span className="page-tile-head">
                {badge}
                {date && <span className="row-date">{date}</span>}
              </span>
            )}
            <span className="row-text">
              <span className="row-title">{title}</span>
              {((!pageLabel && (date || badge)) || (detail && preview?.type !== "feed")) && <span className="row-meta">
                {!pageLabel && date && <span className="row-date">{date}</span>}
                {!pageLabel && badge}
                {detail && <span className="row-detail">{detail}</span>}
              </span>}
            </span>
            {preview && <TilePreview preview={preview} />}
            {thumb && <Thumb src={thumb} />}
            {disclosure && <ChevronIcon className="row-disclosure narrow-only" />}
          </button>
        </div>
        <div className="swipe-panel trail">
          {trailing.map((action) => (
            <ActionButton key={action.label} action={action} onRun={() => run(action)} />
          ))}
        </div>
      </div>
    </li>
  );
}
