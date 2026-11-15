import type { Editor } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { PlusIcon } from "./icons.tsx";

type Chain = ReturnType<Editor["chain"]>;

interface Layout {
  table: { top: number; left: number; width: number; height: number };
  cell: { left: number; width: number };
  row: { top: number; height: number };
  maxLeft: number;
}

interface MenuState {
  kind: "row" | "column";
  x: number;
  y: number;
}

const keepFocus = (event: MouseEvent) => event.preventDefault();

function measure(editor: Editor, scroller: HTMLElement): Layout | null {
  if (!editor.isEditable || !editor.isActive("table")) return null;
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  const element = node instanceof HTMLElement ? node : node.parentElement;
  const cell = element?.closest<HTMLElement>("td, th");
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
    table: { top: t.top + top, left: t.left + left, width: t.width, height: t.height },
    cell: { left: c.left + left, width: c.width },
    row: { top: r.top + top, height: r.height },
    maxLeft: scroller.clientWidth - 32,
  };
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

  if (!editor || !layout) return null;

  const run = (command: (chain: Chain) => Chain) => {
    command(editor.chain().focus()).run();
    menuRef.current?.hidePopover();
  };

  const atEnd = (kind: "row" | "column") => {
    const { node } = editor.view.domAtPos(editor.state.selection.from);
    const element = node instanceof HTMLElement ? node : node.parentElement;
    const table = element?.closest("table");
    const rows = table?.querySelectorAll("tr");
    if (!rows?.length) return;
    const target = kind === "row" ? rows[rows.length - 1].cells[0] : rows[0].cells[rows[0].cells.length - 1];
    const pos = editor.view.posAtDOM(target, 0);
    run((chain) => (kind === "row" ? chain.setTextSelection(pos).addRowAfter() : chain.setTextSelection(pos).addColumnAfter()));
  };

  const open = (kind: MenuState["kind"], event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu(kind === "row" ? { kind, x: rect.right + 6, y: rect.top } : { kind, x: rect.left - 80, y: rect.bottom + 6 });
  };

  const { table, cell, row } = layout;

  return (
    <>
      <button
        type="button"
        className="table-handle table-handle-column"
        aria-label="Kolumna"
        style={{ top: table.top - 22, left: cell.left + cell.width / 2 - 18 }}
        onMouseDown={keepFocus}
        onClick={(event) => open("column", event)}
      >
        <span />
        <span />
        <span />
      </button>
      <button
        type="button"
        className="table-handle table-handle-row"
        aria-label="Wiersz"
        style={{ top: row.top + row.height / 2 - 18, left: Math.max(2, table.left - 22) }}
        onMouseDown={keepFocus}
        onClick={(event) => open("row", event)}
      >
        <span />
        <span />
        <span />
      </button>
      <button
        type="button"
        className="table-add table-add-column"
        aria-label="Dodaj kolumnę na końcu"
        title="Dodaj kolumnę"
        style={{ top: table.top + table.height / 2 - 14, left: Math.min(table.left + table.width + 6, layout.maxLeft) }}
        onMouseDown={keepFocus}
        onClick={() => atEnd("column")}
      >
        <PlusIcon />
      </button>
      <button
        type="button"
        className="table-add table-add-row"
        aria-label="Dodaj wiersz na końcu"
        title="Dodaj wiersz"
        style={{ top: table.top + table.height + 6, left: table.left + table.width / 2 - 14 }}
        onMouseDown={keepFocus}
        onClick={() => atEnd("row")}
      >
        <PlusIcon />
      </button>
      <div
        ref={menuRef}
        className="menu table-menu"
        popover="auto"
        role="menu"
        onToggle={(event) => event.newState === "closed" && setMenu(null)}
        onMouseDown={keepFocus}
      >
        {menu?.kind === "row" && (
          <>
            <button type="button" role="menuitem" onClick={() => run((c) => c.addRowBefore())}>
              <span>Wstaw wiersz powyżej</span>
            </button>
            <button type="button" role="menuitem" onClick={() => run((c) => c.addRowAfter())}>
              <span>Wstaw wiersz poniżej</span>
            </button>
            <button type="button" role="menuitem" className="danger" onClick={() => run((c) => c.deleteRow())}>
              <span>Usuń wiersz</span>
            </button>
          </>
        )}
        {menu?.kind === "column" && (
          <>
            <button type="button" role="menuitem" onClick={() => run((c) => c.addColumnBefore())}>
              <span>Wstaw kolumnę z lewej</span>
            </button>
            <button type="button" role="menuitem" onClick={() => run((c) => c.addColumnAfter())}>
              <span>Wstaw kolumnę z prawej</span>
            </button>
            <button type="button" role="menuitem" className="danger" onClick={() => run((c) => c.deleteColumn())}>
              <span>Usuń kolumnę</span>
            </button>
          </>
        )}
        {menu && (
          <button type="button" role="menuitem" className="danger" onClick={() => run((c) => c.deleteTable())}>
            <span>Usuń tabelę</span>
          </button>
        )}
      </div>
    </>
  );
}
