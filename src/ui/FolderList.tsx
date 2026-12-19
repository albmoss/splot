import { useEffect, useState, type DragEvent, type ReactNode } from "react";
import { ContextMenu, placeMenu, type MenuState } from "./ContextMenu.tsx";
import { FolderTreemap, type TreemapFolder } from "./FolderTreemap.tsx";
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
  TagIcon,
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
  onFold?: () => void;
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
  dropTarget?: boolean;
  onDragOver?: (event: DragEvent<HTMLElement>) => void;
  onDragLeave?: (event: DragEvent<HTMLElement>) => void;
  onDrop?: (event: DragEvent<HTMLElement>) => void;
  onClick: () => void;
}

function FolderRow({
  icon,
  name,
  count,
  current,
  tone,
  dropTarget,
  onDragOver,
  onDragLeave,
  onDrop,
  onClick,
}: RowProps) {
  return (
    <li className="folder-item" data-tone={tone}>
      <button
        type="button"
        className="folder-row"
        title={name}
        aria-current={current ? "true" : undefined}
        data-drop-target={dropTarget || undefined}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onClick={onClick}
      >
        <span className="folder-icon">{icon}</span>
        <span className="folder-name">{name}</span>
        {count !== undefined && <span className="folder-count">{count}</span>}
        <ChevronIcon className="folder-chevron" />
      </button>
    </li>
  );
}

export function FolderList(props: FolderListProps) {
  const { folders, scope, wide, sidebar, onDropFiles } = props;
  const [editing, setEditing] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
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

  const treemapFolders: TreemapFolder[] = [
    {
      id: null,
      name: "Notatki",
      count: props.defaultCount,
      current: is({ kind: "folder", id: null }) || (folders.length === 0 && is({ kind: "all" })),
      editable: false,
      ...dropProps("folder:default", { kind: "folder", id: null }),
      onClick: () => props.onOpen(folders.length ? { kind: "folder", id: null } : { kind: "all" }),
    },
    ...folders.map((folder) => ({
      id: folder.id,
      name: folder.name,
      count: folder.count,
      current: is({ kind: "folder", id: folder.id }),
      editable: true,
      ...dropProps(`folder:${folder.id}`, { kind: "folder", id: folder.id }),
      onClick: () => (isEditing ? props.onRename(folder.id) : props.onOpen({ kind: "folder", id: folder.id })),
      onRename: () => props.onRename(folder.id),
      onDelete: () => props.onDelete(folder.id),
      onMenu: (x: number, y: number) =>
        setMenu(
          placeMenu(x, y, [
            { label: "Zmień nazwę", icon: <RenameIcon />, danger: false, run: () => props.onRename(folder.id) },
            { label: "Usuń", icon: <TrashIcon />, danger: true, run: () => props.onDelete(folder.id) },
          ]),
        ),
    })),
  ];

  const trashRow = (
    <FolderRow
      icon={<TrashIcon />}
      name="Kosz"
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
              {props.onFold && (
                <button type="button" className="icon-button folder-fold" aria-label="Zwiń foldery" aria-expanded="true" title="Zwiń foldery" onClick={props.onFold}>
                  <ChevronIcon />
                </button>
              )}
              {!wide &&
                folders.length > 0 &&
                (isEditing ? (
                  <button
                    type="button"
                    className="icon-button glass done-button narrow-only"
                    aria-label="Gotowe"
                    title="Gotowe"
                    onClick={() => setEditing(false)}
                  >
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

          <section className="group treemap-group">
            {folders.length > 0 && (
              <button
                type="button"
                className="all-folders-pill"
                aria-current={is({ kind: "all" }) ? "true" : undefined}
                onClick={() => props.onOpen({ kind: "all" })}
              >
                <FolderIcon />
                <span className="all-folders-label">Wszystkie</span>
                <span className="all-folders-count">{props.allCount}</span>
              </button>
            )}
            <FolderTreemap folders={treemapFolders} editing={isEditing} sidebar={sidebar} />
          </section>

          {!sidebar && (
            <section className="group">
              <ul className="card folder-card">{trashRow}</ul>
            </section>
          )}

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
              <span className="space-icon space-icon-board">
                <BoardIcon />
              </span>
              <span className="space-label">Inspiracje</span>
              <span className="board-shortcut-count">{props.boardCount}</span>
            </button>
            <button
              type="button"
              className="ideas-shortcut"
              aria-label={props.ideasCount > 0 ? `Pomysły, nowe: ${props.ideasCount}` : "Pomysły"}
              aria-current={is({ kind: "ideas" }) || undefined}
              onClick={() => props.onOpen({ kind: "ideas" })}
            >
              <span className="space-icon space-icon-ideas">
                <IdeaIcon />
              </span>
              <span className="space-label">Pomysły</span>
              {props.ideasCount > 0 && <span className="ideas-shortcut-count">{props.ideasCount}</span>}
            </button>
          </section>

          {props.tags.length > 0 && (
            <section className="group">
              <button
                type="button"
                className="tag-toggle"
                aria-expanded={tagsOpen}
                aria-controls="folder-tags"
                onClick={() => setTagsOpen((open) => !open)}
              >
                <TagIcon />
                Tagi
                <span>{props.tags.length}</span>
                <ChevronIcon />
              </button>
              <div className="tag-grid" id="folder-tags" hidden={!tagsOpen}>
                {props.tags.map((tag) => (
                  <button
                    key={tag}
                    title={`#${tag}`}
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
              <li className="folder-item">
                <button type="button" className="icon-button" aria-label="Ustawienia" title="Ustawienia" onClick={props.onSettings}>
                  <SettingsIcon />
                </button>
              </li>
              {props.onResetDemo && <FolderRow icon={<SyncIcon />} name="Resetuj demo" tone="trash" current={false} onClick={props.onResetDemo} />}
            </ul>
          </footer>
        )}
      </div>
      <ContextMenu menu={menu} />
    </>
  );
}
