import { useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ContextMenu, menuOnContext, placeMenu, type MenuState } from "./ContextMenu.tsx";
import {
  BoardIcon,
  CheckIcon,
  ChevronIcon,
  FolderIcon,
  FolderPlusIcon,
  IdeaIcon,
  InboxIcon,
  RenameIcon,
  SettingsIcon,
  SyncIcon,
  TrashFillIcon,
  TrashIcon,
} from "./icons.tsx";
import { sameScope, type Scope } from "./scope.ts";

export interface FolderItem {
  id: string;
  name: string;
  count: number;
}

export type DropTarget = { kind: "board" } | { kind: "folder"; id: string | null };

interface FolderListProps {
  wide: boolean;
  sidebar: boolean;
  scope: Scope | null;
  folders: FolderItem[];
  allCount: number;
  defaultCount: number;
  trashCount: number;
  boardCount: number;
  ideasCount: number;
  proposals: number;
  tags: string[];
  onOpen: (scope: Scope) => void;
  onSettings: () => void;
  onCreate: () => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
  onDropFiles?: (target: DropTarget, files: File[]) => void;
  onResetDemo?: () => void;
}

interface RowProps {
  icon: ReactNode;
  name: string;
  count?: number;
  current: boolean;
  tone?: "trash" | "review";
  editable?: boolean;
  swipe?: boolean;
  dropTarget?: boolean;
  onDragOver?: (event: DragEvent<HTMLElement>) => void;
  onDragLeave?: (event: DragEvent<HTMLElement>) => void;
  onDrop?: (event: DragEvent<HTMLElement>) => void;
  onClick: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  onMenu?: (x: number, y: number) => void;
}

function FolderRow({
  icon,
  name,
  count,
  current,
  tone,
  editable,
  swipe,
  dropTarget,
  onDragOver,
  onDragLeave,
  onDrop,
  onClick,
  onRename,
  onDelete,
  onMenu,
}: RowProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const touchedAt = useRef(0);
  const open = useRef(false);
  const mouse = useRef<{ pointer: number; x: number; y: number; start: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const isOpen = () => (scroller.current?.scrollLeft ?? 0) > 4;
  const rest = (behavior: ScrollBehavior) => {
    open.current = false;
    scroller.current?.scrollTo({ left: 0, behavior });
  };

  useEffect(() => {
    if (!swipe) return;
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
  }, [swipe]);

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
    row.scrollLeft = Math.max(0, m.start - dx);
  };

  const mouseUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const m = mouse.current;
    const row = event.currentTarget;
    mouse.current = null;
    if (!m?.moved || m.pointer !== event.pointerId) return;
    suppressClick.current = true;
    const target = row.scrollLeft > 28 ? row.scrollWidth - row.clientWidth : 0;
    delete row.dataset.dragging;
    markTouched();
    open.current = target > 0;
    row.scrollTo({ left: target, behavior: "smooth" });
  };

  const inlineEdit = !swipe && Boolean(onDelete);
  const rowButton = (
    <button
      type="button"
      className="folder-row"
      aria-current={current ? "true" : undefined}
      data-drop-target={dropTarget || undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onClick={() => (swipe && isOpen() ? rest("smooth") : onClick())}
    >
      <span className="folder-icon">{icon}</span>
      <span className="folder-name">{name}</span>
      {!inlineEdit && count !== undefined && <span className="folder-count">{count}</span>}
      {!inlineEdit && <ChevronIcon className="folder-chevron" />}
    </button>
  );

  if (swipe && onRename && onDelete) {
    return (
      <li className="folder-item" data-tone={tone} data-editable="" onContextMenu={onMenu && menuOnContext(onMenu)}>
        <div
          className="swipe swipe-trail-only"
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
          <div className="swipe-content">{rowButton}</div>
          <div className="swipe-panel trail">
            <button
              type="button"
              tabIndex={-1}
              className="swipe-action move"
              aria-label={`Zmień nazwę ${name}`}
              title="Zmień nazwę"
              onClick={() => {
                rest("instant");
                onRename();
              }}
            >
              <RenameIcon />
            </button>
            <button
              type="button"
              tabIndex={-1}
              className="swipe-action danger"
              aria-label={`Usuń ${name}`}
              title="Usuń"
              onClick={() => {
                rest("instant");
                onDelete();
              }}
            >
              <TrashFillIcon />
            </button>
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className="folder-item" data-tone={tone} data-editable={editable || undefined} onContextMenu={onMenu && menuOnContext(onMenu)}>
      {rowButton}
      {onRename && onDelete && (
        <button type="button" className="folder-rename" aria-label={`Zmień nazwę ${name}`} onClick={onRename}>
          <RenameIcon />
        </button>
      )}
      {onDelete && (
        <button type="button" className="folder-delete" aria-label={`Usuń ${name}`} onClick={onDelete}>
          <TrashIcon />
        </button>
      )}
    </li>
  );
}

export function FolderList(props: FolderListProps) {
  const { folders, scope, wide, sidebar, onDropFiles } = props;
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const is = (target: Scope) => scope !== null && sameScope(scope, target);
  const isEditing = editing && !wide;

  const dropProps = (key: string, target: DropTarget) =>
    onDropFiles
      ? {
          dropTarget: dropTarget === key,
          onDragOver: (event: DragEvent<HTMLElement>) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            if (dropTarget !== key) setDropTarget(key);
          },
          onDragLeave: (event: DragEvent<HTMLElement>) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setDropTarget((cur) => (cur === key ? null : cur));
          },
          onDrop: (event: DragEvent<HTMLElement>) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            setDropTarget(null);
            const files = [...(event.dataTransfer.files ?? [])];
            if (files.length) onDropFiles(target, files);
          },
        }
      : {};

  useEffect(() => {
    if (!folders.length || wide) setEditing(false);
  }, [folders.length, wide]);
  const trashRow = (
    <FolderRow
      icon={<TrashIcon />}
      name="Ostatnio usunięte"
      count={props.trashCount}
      tone="trash"
      current={is({ kind: "trash" })}
      onClick={() => props.onOpen({ kind: "trash" })}
    />
  );
  return (
    <>
    <div className="list-pane folder-pane" data-editing={isEditing || undefined}>
      <header className="list-header">
        <div className="list-toolbar">
          <h1 className="large-title">Foldery</h1>
          <div className="toolbar-actions">
            {!wide && folders.length > 0 &&
              (isEditing ? (
                <button type="button" className="icon-button glass done-button narrow-only" aria-label="Gotowe" title="Gotowe" onClick={() => setEditing(false)}>
                  <CheckIcon />
                </button>
              ) : (
                <button type="button" className="text-button glass narrow-only" onClick={() => setEditing(true)}>
                  Edytuj
                </button>
              ))}
            <button type="button" className="icon-button glass" aria-label="Nowy folder" title="Nowy folder" onClick={props.onCreate}>
              <FolderPlusIcon />
            </button>
            {!sidebar && (
              <button type="button" className="icon-button glass" aria-label="Ustawienia" title="Ustawienia" onClick={props.onSettings}>
                <SettingsIcon />
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="folder-groups">
        {(props.proposals > 0 || is({ kind: "proposals" })) && (
          <section className="group">
            <ul className="card folder-card">
              <FolderRow
                icon={<InboxIcon />}
                name="Do akceptacji"
                count={props.proposals || undefined}
                tone="review"
                current={is({ kind: "proposals" })}
                onClick={() => props.onOpen({ kind: "proposals" })}
              />
            </ul>
          </section>
        )}
        <section className="group">
          <ul className="card folder-card">
            {folders.length > 0 && (
              <FolderRow
                icon={<FolderIcon />}
                name="Wszystkie"
                count={props.allCount}
                current={is({ kind: "all" })}
                onClick={() => props.onOpen({ kind: "all" })}
              />
            )}
            <FolderRow
              icon={<FolderIcon />}
              name="Notatki"
              count={props.defaultCount}
              current={is({ kind: "folder", id: null }) || (folders.length === 0 && is({ kind: "all" }))}
              {...dropProps("folder:default", { kind: "folder", id: null })}
              onClick={() => props.onOpen(folders.length ? { kind: "folder", id: null } : { kind: "all" })}
            />
            {folders.map((folder) => (
              <FolderRow
                key={folder.id}
                icon={<FolderIcon />}
                name={folder.name}
                count={folder.count}
                current={is({ kind: "folder", id: folder.id })}
                editable
                swipe={!wide && !isEditing}
                {...dropProps(`folder:${folder.id}`, { kind: "folder", id: folder.id })}
                onClick={() => (isEditing ? props.onRename(folder.id) : props.onOpen({ kind: "folder", id: folder.id }))}
                onRename={() => props.onRename(folder.id)}
                onDelete={isEditing || !wide ? () => props.onDelete(folder.id) : undefined}
                onMenu={(x, y) =>
                  setMenu(
                    placeMenu(x, y, [
                      { label: "Zmień nazwę", icon: <RenameIcon />, danger: false, run: () => props.onRename(folder.id) },
                      { label: "Usuń", icon: <TrashIcon />, danger: true, run: () => props.onDelete(folder.id) },
                    ]),
                  )
                }
              />
            ))}
            {!sidebar && trashRow}
          </ul>
        </section>

        <section className="group spaces-group">
          <button
            type="button"
            className="board-shortcut"
            aria-label={`Inspiracje, tablica: ${props.boardCount}`}
            aria-current={is({ kind: "board" }) || undefined}
            data-drop-target={dropTarget === "board" || undefined}
            onDragOver={dropProps("board", { kind: "board" }).onDragOver}
            onDragLeave={dropProps("board", { kind: "board" }).onDragLeave}
            onDrop={dropProps("board", { kind: "board" }).onDrop}
            onClick={() => props.onOpen({ kind: "board" })}
          >
            <BoardIcon />
            <span>Inspiracje</span>
            <span className="board-shortcut-count">{props.boardCount}</span>
          </button>
          <button
            type="button"
            className="ideas-shortcut"
            aria-label={props.ideasCount > 0 ? `Pomysły, nowe: ${props.ideasCount}` : "Pomysły"}
            aria-current={is({ kind: "ideas" }) || undefined}
            onClick={() => props.onOpen({ kind: "ideas" })}
          >
            <IdeaIcon />
            <span>Pomysły</span>
            {props.ideasCount > 0 && <span className="ideas-shortcut-count">{props.ideasCount}</span>}
          </button>
        </section>

        {props.tags.length > 0 && (
          <section className="group">
            <h2 className="group-label">Tagi</h2>
            <div className="tag-grid">
              {props.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="chip"
                  aria-pressed={is({ kind: "tag", tag })}
                  onClick={() => props.onOpen({ kind: "tag", tag })}
                >
                  #{tag}
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      {sidebar && (
        <footer className="folder-tools">
          <ul className="card folder-card">
            {trashRow}
            <FolderRow icon={<SettingsIcon />} name="Ustawienia" tone="trash" current={false} onClick={props.onSettings} />
            {props.onResetDemo && <FolderRow icon={<SyncIcon />} name="Resetuj demo" tone="trash" current={false} onClick={props.onResetDemo} />}
          </ul>
        </footer>
      )}
    </div>
    <ContextMenu menu={menu} />
    </>
  );
}
