import { CellSelection } from "@tiptap/pm/tables";
import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

type Chain = ReturnType<Editor["chain"]>;
type Kind = "row" | "column";

interface Layout {
  table: { top: number; left: number; width: number };
  cell: { left: number; width: number };
  row: { top: number; height: number };
}

interface MenuState {
  kind: Kind;
  x: number;
  y: number;
  caret: number;
  layout: Layout;
}

const keepFocus = (event: MouseEvent) => event.preventDefault();

function activeCell(editor: Editor): HTMLElement | null {
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  const element = node instanceof HTMLElement ? node : node.parentElement;
  return element?.closest<HTMLElement>("td, th") ?? null;
}

function measure(editor: Editor, scroller: HTMLElement): Layout | null {
  if (!editor.isEditable || !editor.isActive("table")) return null;
  const cell = activeCell(editor);
  const row = cell?.closest("tr");
  const table = cell?.closest("table");
  if (!cell || !row || !table) return null;
  const base = scroller.getBoundingClientRect();
  const top = scroller.scrollTop - base.top;
  const left = scroller.scrollLeft - base.left;
  const t = table.getBoundingClientRect();
  const c = cell.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  return {
    table: { top: t.top + top, left: t.left + left, width: t.width },
    cell: { left: c.left + left, width: c.width },
    row: { top: r.top + top, height: r.height },
  };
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

function restoreCaret(editor: Editor, caret: number) {
  if (!(editor.state.selection instanceof CellSelection)) return;
  const pos = Math.min(caret, editor.state.doc.content.size);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos))));
}

export function TableControls({ editor, scroller }: { editor: Editor | null; scroller: HTMLElement | null }) {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editor || !scroller) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setLayout(measure(editor, scroller)));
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
    el.style.insetInlineStart = `${Math.max(8, Math.min(menu.x, innerWidth - el.offsetWidth - 8))}px`;
    el.style.insetBlockStart = `${Math.max(8, Math.min(menu.y, innerHeight - el.offsetHeight - 8))}px`;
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

  if (!editor || !layout) return null;

  const run = (command: (chain: Chain) => Chain) => {
    command(editor.chain().focus()).run();
    const selection = editor.state.selection;
    if (selection instanceof CellSelection) {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(selection.$anchorCell)));
    }
    menuRef.current?.hidePopover();
    setMenu(null);
  };

  const open = (kind: Kind, event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const caret = editor.state.selection.from;
    selectLine(editor, kind);
    setMenu(kind === "row" ? { kind, caret, layout, x: rect.right + 4, y: rect.top } : { kind, caret, layout, x: rect.left, y: rect.bottom + 4 });
  };

  const closed = () => {
    if (menu) restoreCaret(editor, menu.caret);
    setMenu(null);
  };

  const { table, cell, row } = menu?.layout ?? layout;
  const rowLabel = menu?.kind === "row";

  return (
    <>
      {menu?.kind !== "row" && (
        <button
          type="button"
          className="table-handle table-handle-column"
          aria-label="Opcje kolumny"
          aria-expanded={menu?.kind === "column"}
          style={{ top: table.top - 18, left: cell.left + cell.width / 2 - 22 }}
          onMouseDown={keepFocus}
          onClick={(event) => open("column", event)}
        >
          <span />
          <span />
          <span />
        </button>
      )}
      {menu?.kind !== "column" && (
        <button
          type="button"
          className="table-handle table-handle-row"
          aria-label="Opcje wiersza"
          aria-expanded={menu?.kind === "row"}
          style={{ top: row.top + row.height / 2 - 22, left: Math.max(0, table.left - 18) }}
          onMouseDown={keepFocus}
          onClick={(event) => open("row", event)}
        >
          <span />
          <span />
          <span />
        </button>
      )}
      <div
        ref={menuRef}
        className="menu table-menu"
        popover="auto"
        role="menu"
        aria-label={rowLabel ? "Wiersz" : "Kolumna"}
        onToggle={(event) => event.newState === "closed" && closed()}
        onMouseDown={keepFocus}
      >
        {menu && (
          <>
            <button
              type="button"
              role="menuitem"
              onClick={() => run((c) => (rowLabel ? c.addRowBefore() : c.addColumnBefore()))}
            >
              <span>{rowLabel ? "Dodaj wiersz powyżej" : "Dodaj kolumnę z lewej"}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => run((c) => (rowLabel ? c.addRowAfter() : c.addColumnAfter()))}
            >
              <span>{rowLabel ? "Dodaj wiersz poniżej" : "Dodaj kolumnę z prawej"}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={() => run((c) => (rowLabel ? c.deleteRow() : c.deleteColumn()))}
            >
              <span>{rowLabel ? "Usuń wiersz" : "Usuń kolumnę"}</span>
            </button>
            <hr className="menu-separator" />
            <button type="button" role="menuitem" className="danger" onClick={() => run((c) => c.deleteTable())}>
              <span>Usuń całą tabelę</span>
            </button>
          </>
        )}
      </div>
    </>
  );
}
