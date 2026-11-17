import { useEffect, useLayoutEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useFileUrl } from "../lib/files.ts";

export interface SwipeAction {
  label: string;
  icon: ReactNode;
  tone: "pin" | "danger" | "accent" | "move";
  run: () => void;
}

interface NoteRowProps {
  id: string;
  title: string;
  date: string;
  detail: string;
  selected: boolean;
  thumb: string | null;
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

export function NoteRow({ id, title, date, detail, selected, thumb, onOpen, onMenu, leading, trailing }: NoteRowProps) {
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
      style={{ "--vt": `n-${id}` } as CSSProperties}
      onContextMenu={(event) => {
        event.preventDefault();
        const { clientX, clientY } = event;
        if (!event.buttons) {
          onMenu(clientX, clientY);
          return;
        }
        const release = () => requestAnimationFrame(() => onMenu(clientX, clientY));
        document.addEventListener("pointerup", release, { once: true, capture: true });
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
          <button
            type="button"
            className="row"
            aria-current={selected ? "true" : undefined}
            onClick={() => (isOpen() ? rest("smooth") : onOpen())}
          >
            <span className="row-text">
              <span className="row-title">{title}</span>
              <span className="row-meta">
                <span className="row-date">{date}</span>
                {detail && <span className="row-detail">{detail}</span>}
              </span>
            </span>
            {thumb && <Thumb src={thumb} />}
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
