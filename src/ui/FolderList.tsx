import { useEffect, useState, type ReactNode } from "react";
import { ContextMenu, menuOnContext, placeMenu, type MenuState } from "./ContextMenu.tsx";
import { BoardIcon, CheckIcon, ChevronIcon, FolderIcon, FolderPlusIcon, InboxIcon, RenameIcon, SettingsIcon, TrashIcon } from "./icons.tsx";
import { sameScope, type Scope } from "./scope.ts";

export interface FolderItem {
  id: string;
  name: string;
  count: number;
}

interface FolderListProps {
  wide: boolean;
  sidebar: boolean;
  scope: Scope | null;
  folders: FolderItem[];
  allCount: number;
  defaultCount: number;
  trashCount: number;
  boardCount: number;
  proposals: number;
  tags: string[];
  onProposals: () => void;
  onOpen: (scope: Scope) => void;
  onSettings: () => void;
  onCreate: () => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
}

interface RowProps {
  icon: ReactNode;
  name: string;
  count: number;
  current: boolean;
  tone?: "board" | "trash" | "review";
  onClick: () => void;
  onDelete?: () => void;
  onMenu?: (x: number, y: number) => void;
}

function FolderRow({ icon, name, count, current, tone, onClick, onDelete, onMenu }: RowProps) {
  return (
    <li className="folder-item" data-tone={tone} onContextMenu={onMenu && menuOnContext(onMenu)}>
      <button type="button" className="folder-row" aria-current={current ? "true" : undefined} onClick={onClick}>
        <span className="folder-icon">{icon}</span>
        <span className="folder-name">{name}</span>
        {!onDelete && <span className="folder-count">{count}</span>}
        {!onDelete && <ChevronIcon className="folder-chevron" />}
      </button>
      {onDelete && (
        <button type="button" className="folder-delete" aria-label={`Usuń ${name}`} onClick={onDelete}>
          <TrashIcon />
        </button>
      )}
    </li>
  );
}

export function FolderList(props: FolderListProps) {
  const { folders, scope, wide } = props;
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const is = (target: Scope) => scope !== null && sameScope(scope, target);
  const isEditing = editing && !wide;

  useEffect(() => {
    if (!folders.length || wide) setEditing(false);
  }, [folders.length, wide]);
  return (
    <>
    <div className="list-pane folder-pane">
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
            <button type="button" className="icon-button glass" aria-label="Ustawienia" title="Ustawienia" onClick={props.onSettings}>
              <SettingsIcon />
            </button>
          </div>
        </div>
      </header>

      {props.proposals > 0 && (
        <section className="group">
          <ul className="card folder-card">
            <FolderRow icon={<InboxIcon />} name="Do akceptacji" count={props.proposals} tone="review" current={false} onClick={props.onProposals} />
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
            onClick={() => props.onOpen(folders.length ? { kind: "folder", id: null } : { kind: "all" })}
          />
          {folders.map((folder) => (
            <FolderRow
              key={folder.id}
              icon={<FolderIcon />}
              name={folder.name}
              count={folder.count}
              current={is({ kind: "folder", id: folder.id })}
              onClick={() => (isEditing ? props.onRename(folder.id) : props.onOpen({ kind: "folder", id: folder.id }))}
              onDelete={isEditing ? () => props.onDelete(folder.id) : undefined}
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
          <FolderRow
            icon={<TrashIcon />}
            name="Ostatnio usunięte"
            count={props.trashCount}
            tone="trash"
            current={is({ kind: "trash" })}
            onClick={() => props.onOpen({ kind: "trash" })}
          />
        </ul>
      </section>

      <section className="group">
        <ul className="card folder-card">
          <FolderRow
            icon={<BoardIcon />}
            name="Inspiracje"
            count={props.boardCount}
            tone="board"
            current={is({ kind: "board" })}
            onClick={() => props.onOpen({ kind: "board" })}
          />
        </ul>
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
    <ContextMenu menu={menu} />
    </>
  );
}
