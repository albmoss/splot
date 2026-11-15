import { CellSelection, moveTableColumn, moveTableRow } from "@tiptap/pm/tables";
import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { CloseIcon, ColumnAfterIcon, ColumnBeforeIcon, RowAboveIcon, RowBelowIcon, TrashIcon } from "./icons.tsx";

type Chain = ReturnType<Editor["chain"]>;
type Kind = "row" | "column";

interface Layout {
  table: { top: number; left: number; width: number; height: number };
  cell: { left: number; width: number };
  row: { top: number; height: number };
}

interface MenuState {
  kind: Kind;
  anchor: DOMRect;
  caret: number;
  layout: Layout;
}

interface Gesture {
  kind: Kind;
  x: number;
  y: number;
  from: number;
  to: number;
  moved: boolean;
  caret: number;
  table: HTMLTableElement;
}

interface DragState {
  kind: Kind;
  pointer: number;
  line: number | null;
  layout: Layout;
}

const keepFocus = (event: MouseEvent) => event.preventDefault();
const DRAG_THRESHOLD = 6;

function activeCell(editor: Editor): HTMLTableCellElement | null {
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  const element = node instanceof HTMLElement ? node : node.parentElement;
  return element?.closest<HTMLTableCellElement>("td, th") ?? null;
}

function origin(scroller: HTMLElement) {
  const base = scroller.getBoundingClientRect();
  return { top: scroller.scrollTop - base.top, left: scroller.scrollLeft - base.left };
}

function measure(editor: Editor, scroller: HTMLElement): Layout | null {
  if (!editor.isEditable || !editor.isActive("table")) return null;
  const cell = activeCell(editor);
  const row = cell?.closest("tr");
  const table = cell?.closest("table");
  if (!cell || !row || !table) return null;
  const { top, left } = origin(scroller);
  const t = table.getBoundingClientRect();
  const c = cell.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  return {
    table: { top: t.top + top, left: t.left + left, width: t.width, height: t.height },
    cell: { left: c.left + left, width: c.width },
    row: { top: r.top + top, height: r.height },
  };
}

function lines(table: HTMLTableElement, kind: Kind): HTMLElement[] {
  return kind === "row" ? [...table.rows] : [...(table.rows[0]?.cells ?? [])];
}

function dropIndex(table: HTMLTableElement, kind: Kind, x: number, y: number): number {
  const items = lines(table, kind);
  for (let i = 0; i < items.length; i++) {
    const r = items[i].getBoundingClientRect();
    if (kind === "row" ? y < r.bottom : x < r.right) return i;
  }
  return items.length - 1;
}

function selectLine(editor: Editor, kind: Kind) {
  const { state, view } = editor;
  const $pos = state.doc.resolve(state.selection.from);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = $pos.node(depth).type.spec.tableRole;
    if (role !== "cell" && role !== "header_cell") continue;
    const $cell = state.doc.resolve($pos.before(depth));
    const selection = kind === "row" ? CellSelection.rowSelection($cell) : CellSelection.colSelection($cell);
    view.dispatch(state.tr.setSelection(selection));
    return;
  }
}

function collapseSelection(editor: Editor) {
  const selection = editor.state.selection;
  if (selection instanceof CellSelection) {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(selection.$headCell)));
  }
}

function restoreCaret(editor: Editor, caret: number) {
  if (!(editor.state.selection instanceof CellSelection)) return;
  const pos = Math.min(caret, editor.state.doc.content.size);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos))));
}

function BarButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="menuitem" className={danger ? "danger" : undefined} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

export function TableControls({ editor, scroller }: { editor: Editor | null; scroller: HTMLElement | null }) {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [confirming, setConfirming] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const tapCaret = useRef<number | null>(null);

  useEffect(() => {
    if (!editor || !scroller) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = measure(editor, scroller);
        setLayout(next);
        if (!next) setConfirming(false);
      });
    };
    editor.on("transaction", update);
    editor.on("focus", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", update);
      editor.off("focus", update);
      window.removeEventListener("resize", update);
    };
  }, [editor, scroller]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !menu) return;
    if (!el.matches(":popover-open")) el.showPopover();
    const { anchor, kind } = menu;
    const x = kind === "row" ? anchor.right + 6 : anchor.left + anchor.width / 2 - el.offsetWidth / 2;
    const y = kind === "row" ? anchor.top + anchor.height / 2 - el.offsetHeight / 2 : anchor.bottom + 6;
    el.style.insetInlineStart = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`;
    el.style.insetBlockStart = `${Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))}px`;
  }, [menu]);

  useEffect(() => {
    if (!editor || !menu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Shift" || event.key === "Control" || event.key === "Alt" || event.key === "Meta") return;
      restoreCaret(editor, menu.caret);
      menuRef.current?.hidePopover();
      setMenu(null);
      if (event.key === "Escape") event.preventDefault();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [editor, menu]);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(timer);
  }, [confirming]);

  if (!editor || !scroller || !layout) return null;

  const run = (command: (chain: Chain) => Chain) => {
    command(editor.chain().focus()).run();
    collapseSelection(editor);
    menuRef.current?.hidePopover();
    setMenu(null);
    setConfirming(false);
  };

  const openMenu = (kind: Kind, anchor: DOMRect, caret: number) => {
    selectLine(editor, kind);
    setConfirming(false);
    setMenu({ kind, anchor, caret, layout });
  };

  const closed = () => {
    if (menu) restoreCaret(editor, menu.caret);
    setMenu(null);
  };

  const pointerDown = (kind: Kind, event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const cell = activeCell(editor);
    const table = cell?.closest("table");
    if (!cell || !table) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const from = kind === "row" ? (cell.parentElement as HTMLTableRowElement).rowIndex : cell.cellIndex;
    gesture.current = { kind, x: event.clientX, y: event.clientY, from, to: from, moved: false, caret: editor.state.selection.from, table };
  };

  const pointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g) return;
    if (!g.moved) {
      if (Math.hypot(event.clientX - g.x, event.clientY - g.y) < DRAG_THRESHOLD) return;
      g.moved = true;
      selectLine(editor, g.kind);
      setConfirming(false);
    }
    g.to = dropIndex(g.table, g.kind, event.clientX, event.clientY);
    const o = origin(scroller);
    let line: number | null = null;
    if (g.to !== g.from) {
      const r = lines(g.table, g.kind)[g.to].getBoundingClientRect();
      line = g.kind === "row" ? (g.to > g.from ? r.bottom : r.top) + o.top : (g.to > g.from ? r.right : r.left) + o.left;
    }
    const pointer = g.kind === "row" ? event.clientY + o.top : event.clientX + o.left;
    setDrag((current) => ({ kind: g.kind, pointer, line, layout: current?.layout ?? layout }));
  };

  const pointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (!g.moved) {
      tapCaret.current = g.caret;
      return;
    }
    setDrag(null);
    if (g.to === g.from) {
      restoreCaret(editor, g.caret);
      return;
    }
    const move = g.kind === "row" ? moveTableRow({ from: g.from, to: g.to }) : moveTableColumn({ from: g.from, to: g.to });
    move(editor.state, editor.view.dispatch);
    collapseSelection(editor);
    editor.commands.focus();
  };

  const pointerCancel = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g?.moved) restoreCaret(editor, g.caret);
    setDrag(null);
  };

  const { table, cell, row } = drag?.layout ?? menu?.layout ?? layout;
  const active = drag?.kind ?? menu?.kind;
  const columnLeft = drag?.kind === "column" ? drag.pointer - 22 : cell.left + cell.width / 2 - 22;
  const rowTop = drag?.kind === "row" ? drag.pointer - 22 : row.top + row.height / 2 - 22;
  const isRow = menu?.kind === "row";

  const handle = (kind: Kind) => (
    <button
      type="button"
      className={`table-handle table-handle-${kind}`}
      aria-label={kind === "row" ? "Opcje wiersza" : "Opcje kolumny"}
      title="Kliknij po opcje, przeciągnij, aby przenieść"
      aria-expanded={active === kind}
      data-dragging={drag?.kind === kind || undefined}
      style={kind === "row" ? { top: rowTop, left: Math.max(0, table.left - 18) } : { top: table.top - 18, left: columnLeft }}
      onMouseDown={keepFocus}
      onPointerDown={(event) => pointerDown(kind, event)}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={pointerCancel}
      onClick={(event) => {
        const caret = tapCaret.current ?? (event.detail === 0 ? editor.state.selection.from : null);
        tapCaret.current = null;
        if (caret !== null) openMenu(kind, event.currentTarget.getBoundingClientRect(), caret);
      }}
    >
      <span />
      <span />
      <span />
    </button>
  );

  return (
    <>
      {active !== "row" && handle("column")}
      {active !== "column" && handle("row")}
      {drag?.line != null && (
        <div
          className="table-drop-line"
          aria-hidden="true"
          style={
            drag.kind === "row"
              ? { top: drag.line - 1.5, left: table.left, width: table.width, height: 3 }
              : { top: table.top, left: drag.line - 1.5, width: 3, height: table.height }
          }
        />
      )}
      {!active && (
        <button
          type="button"
          className={`table-delete${confirming ? " confirming" : ""}`}
          aria-label={confirming ? "Potwierdź usunięcie tabeli" : "Usuń tabelę"}
          title={confirming ? undefined : "Usuń tabelę"}
          style={{ top: table.top - 14, left: table.left + table.width + 14 }}
          onMouseDown={keepFocus}
          onClick={() => (confirming ? run((c) => c.deleteTable()) : setConfirming(true))}
        >
          {confirming ? (
            <>
              <TrashIcon />
              <span>Usuń tabelę</span>
            </>
          ) : (
            <CloseIcon />
          )}
        </button>
      )}
      <div
        ref={menuRef}
        className="menu table-bar"
        popover="auto"
        role="menu"
        aria-label={isRow ? "Wiersz" : "Kolumna"}
        onToggle={(event) => event.newState === "closed" && closed()}
        onMouseDown={keepFocus}
      >
        {menu &&
          (isRow ? (
            <>
              <BarButton label="Dodaj wiersz powyżej" onClick={() => run((c) => c.addRowBefore())}>
                <RowAboveIcon />
              </BarButton>
              <BarButton label="Dodaj wiersz poniżej" onClick={() => run((c) => c.addRowAfter())}>
                <RowBelowIcon />
              </BarButton>
              <BarButton label="Usuń wiersz" danger onClick={() => run((c) => c.deleteRow())}>
                <TrashIcon />
              </BarButton>
            </>
          ) : (
            <>
              <BarButton label="Dodaj kolumnę z lewej" onClick={() => run((c) => c.addColumnBefore())}>
                <ColumnBeforeIcon />
              </BarButton>
              <BarButton label="Dodaj kolumnę z prawej" onClick={() => run((c) => c.addColumnAfter())}>
                <ColumnAfterIcon />
              </BarButton>
              <BarButton label="Usuń kolumnę" danger onClick={() => run((c) => c.deleteColumn())}>
                <TrashIcon />
              </BarButton>
            </>
          ))}
      </div>
    </>
  );
}
