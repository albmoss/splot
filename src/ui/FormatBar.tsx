import { useEditorState, type Editor } from "@tiptap/react";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  AttachIcon,
  BulletListIcon,
  ChecklistIcon,
  CloseIcon,
  IndentIcon,
  NumberedListIcon,
  OutdentIcon,
  QuoteIcon,
  TableIcon,
} from "./icons.tsx";

type BlockStyle = "title" | "heading" | "subheading" | "body" | "mono";
type Panel = "format" | "table" | null;

const STYLES: { id: BlockStyle; label: string }[] = [
  { id: "title", label: "Tytuł" },
  { id: "heading", label: "Nagłówek" },
  { id: "subheading", label: "Podtytuł" },
  { id: "body", label: "Treść" },
  { id: "mono", label: "Kod" },
];

const keepFocus = (event: MouseEvent) => event.preventDefault();

function readState(editor: Editor | null) {
  if (!editor) return null;
  const item = editor.isActive("taskList") ? "taskItem" : "listItem";
  return {
    style: (editor.isActive("heading", { level: 1 })
      ? "title"
      : editor.isActive("heading", { level: 2 })
        ? "heading"
        : editor.isActive("heading", { level: 3 })
          ? "subheading"
          : editor.isActive("codeBlock")
            ? "mono"
            : "body") as BlockStyle,
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    bullet: editor.isActive("bulletList"),
    ordered: editor.isActive("orderedList"),
    task: editor.isActive("taskList"),
    quote: editor.isActive("blockquote"),
    table: editor.isActive("table"),
    canIndent: editor.can().sinkListItem(item),
    canOutdent: editor.can().liftListItem(item),
  };
}

function Toggle({ label, active, disabled, onPress, children, className }: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={className ?? "format-toggle"}
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={onPress}
    >
      {children}
    </button>
  );
}

export function FormatBar({ editor, disabled, variant, onAttach }: {
  editor: Editor | null;
  disabled: boolean;
  variant: "toolbar" | "dock";
  onAttach: (files: File[]) => void;
}) {
  const state = useEditorState({ editor, selector: ({ editor: ed }) => readState(ed) });
  const [panel, setPanel] = useState<Panel>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const anchors = useRef<Record<"format" | "table", HTMLButtonElement | null>>({ format: null, table: null });
  const inTable = state?.table ?? false;

  useLayoutEffect(() => {
    const el = panelRef.current;
    const anchor = panel && anchors.current[panel];
    if (!el || !anchor) return;
    if (!el.matches(":popover-open")) el.showPopover();
    const a = anchor.getBoundingClientRect();
    const width = el.offsetWidth;
    const ideal = variant === "dock" ? a.left + a.width / 2 - width / 2 : a.left - 4;
    const left = Math.max(8, Math.min(ideal, innerWidth - width - 8));
    el.style.insetInlineStart = `${left}px`;
    el.style.insetBlockStart = variant === "dock" ? `${Math.max(8, a.top - el.offsetHeight - 10)}px` : `${a.bottom + 8}px`;
  }, [panel, variant]);

  const toggle = (next: Exclude<Panel, null>) => {
    if (panel === next) {
      panelRef.current?.hidePopover();
      return;
    }
    setPanel(next);
  };

  const run = (command: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => {
    if (!editor) return;
    command(editor.chain().focus()).run();
  };

  const setStyle = (style: BlockStyle) =>
    run((chain) => {
      if (style === "title") return chain.setHeading({ level: 1 });
      if (style === "heading") return chain.setHeading({ level: 2 });
      if (style === "subheading") return chain.setHeading({ level: 3 });
      if (style === "mono") return chain.setCodeBlock();
      return chain.setParagraph();
    });

  const item = state?.task ? "taskItem" : "listItem";

  const tableAction = (command: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => {
    run(command);
    panelRef.current?.hidePopover();
  };

  return (
    <div className={`format-bar format-${variant} ${variant === "toolbar" ? "wide-only" : "narrow-only"}`} role="toolbar" aria-label="Formatowanie">
      <button
        type="button"
        ref={(el) => {
          anchors.current.format = el;
        }}
        className="icon-button format-aa"
        aria-label="Format tekstu"
        title="Format tekstu"
        aria-expanded={panel === "format"}
        disabled={disabled}
        onMouseDown={keepFocus}
        onClick={() => toggle("format")}
      >
        <span aria-hidden="true">Aa</span>
      </button>
      <Toggle
        className="icon-button"
        label="Lista do odhaczania"
        active={state?.task}
        disabled={disabled || inTable}
        onPress={() => run((chain) => chain.toggleTaskList())}
      >
        <ChecklistIcon />
      </Toggle>
      <button
        type="button"
        ref={(el) => {
          anchors.current.table = el;
        }}
        className="icon-button"
        aria-label={state?.table ? "Edytuj tabelę" : "Wstaw tabelę"}
        title={state?.table ? "Edytuj tabelę" : "Wstaw tabelę"}
        aria-pressed={state?.table}
        disabled={disabled}
        onMouseDown={keepFocus}
        onClick={() =>
          state?.table ? toggle("table") : run((chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))
        }
      >
        <TableIcon />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="Dołącz zdjęcie lub plik"
        title="Dołącz zdjęcie lub plik"
        disabled={disabled}
        onMouseDown={keepFocus}
        onClick={() => fileInput.current?.click()}
      >
        <AttachIcon />
      </button>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) onAttach(files);
        }}
      />

      <div
        ref={panelRef}
        className={panel === "table" ? "menu format-menu" : "format-panel"}
        popover="auto"
        role={panel === "table" ? "menu" : "dialog"}
        aria-label={panel === "table" ? "Tabela" : "Format"}
        onToggle={(event) => {
          if (event.newState === "closed") setPanel(null);
        }}
        onMouseDown={keepFocus}
      >
        {panel === "format" && state && (
          <>
            <header className="format-head">
              <span>Format</span>
              <button
                type="button"
                className="format-close"
                aria-label="Zamknij"
                onMouseDown={keepFocus}
                onClick={() => panelRef.current?.hidePopover()}
              >
                <CloseIcon />
              </button>
            </header>
            <div className="format-styles" role="radiogroup" aria-label="Styl akapitu">
              {STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  role="radio"
                  aria-checked={state.style === style.id}
                  disabled={inTable}
                  className={`format-style style-${style.id}`}
                  onMouseDown={keepFocus}
                  onClick={() => setStyle(style.id)}
                >
                  {style.label}
                </button>
              ))}
            </div>
            <div className="format-row">
              <div className="format-group">
                <Toggle label="Pogrubienie" active={state.bold} onPress={() => run((c) => c.toggleBold())}>
                  <b>B</b>
                </Toggle>
                <Toggle label="Kursywa" active={state.italic} onPress={() => run((c) => c.toggleItalic())}>
                  <i>I</i>
                </Toggle>
                <Toggle label="Podkreślenie" active={state.underline} onPress={() => run((c) => c.toggleUnderline())}>
                  <u>U</u>
                </Toggle>
                <Toggle label="Przekreślenie" active={state.strike} onPress={() => run((c) => c.toggleStrike())}>
                  <s>S</s>
                </Toggle>
              </div>
            </div>
            <div className="format-row">
              <div className="format-group">
                <Toggle label="Lista punktowana" disabled={inTable} active={state.bullet} onPress={() => run((c) => c.toggleBulletList())}>
                  <BulletListIcon />
                </Toggle>
                <Toggle label="Lista numerowana" disabled={inTable} active={state.ordered} onPress={() => run((c) => c.toggleOrderedList())}>
                  <NumberedListIcon />
                </Toggle>
                <Toggle label="Cytat" disabled={inTable} active={state.quote} onPress={() => run((c) => c.toggleBlockquote())}>
                  <QuoteIcon />
                </Toggle>
              </div>
              <div className="format-group">
                <Toggle label="Zmniejsz wcięcie" disabled={!state.canOutdent} onPress={() => run((c) => c.liftListItem(item))}>
                  <OutdentIcon />
                </Toggle>
                <Toggle label="Zwiększ wcięcie" disabled={!state.canIndent} onPress={() => run((c) => c.sinkListItem(item))}>
                  <IndentIcon />
                </Toggle>
              </div>
            </div>
          </>
        )}
        {panel === "table" && (
          <>
            <button type="button" role="menuitem" onMouseDown={keepFocus} onClick={() => tableAction((c) => c.addRowAfter())}>
              <span>Dodaj wiersz</span>
            </button>
            <button type="button" role="menuitem" onMouseDown={keepFocus} onClick={() => tableAction((c) => c.addColumnAfter())}>
              <span>Dodaj kolumnę</span>
            </button>
            <button type="button" role="menuitem" onMouseDown={keepFocus} onClick={() => tableAction((c) => c.deleteRow())}>
              <span>Usuń wiersz</span>
            </button>
            <button type="button" role="menuitem" onMouseDown={keepFocus} onClick={() => tableAction((c) => c.deleteColumn())}>
              <span>Usuń kolumnę</span>
            </button>
            <button type="button" role="menuitem" className="danger" onMouseDown={keepFocus} onClick={() => tableAction((c) => c.deleteTable())}>
              <span>Usuń tabelę</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
