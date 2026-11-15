import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

export interface SwipeAction {
  label: string;
  icon: ReactNode;
  tone: "pin" | "danger" | "accent";
  run: () => void;
}

interface NoteRowProps {
  title: string;
  date: string;
  detail: string;
  selected: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
  leading: SwipeAction;
  trailing: SwipeAction;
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

export function NoteRow({ title, date, detail, selected, onOpen, onMenu, leading, trailing }: NoteRowProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const lead = useRef<HTMLDivElement>(null);
  const touchedAt = useRef(0);
  const open = useRef(false);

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

  const run = (action: SwipeAction) => {
    rest("instant");
    action.run();
  };

  return (
    <li
      className="row-item"
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
    >
      <div
        className="swipe"
        ref={scroller}
        onPointerDown={markTouched}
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
            <span className="row-title">{title}</span>
            <span className="row-meta">
              <span className="row-date">{date}</span>
              {detail && <span className="row-detail">{detail}</span>}
            </span>
          </button>
        </div>
        <div className="swipe-panel trail">
          <ActionButton action={trailing} onRun={() => run(trailing)} />
        </div>
      </div>
    </li>
  );
}
