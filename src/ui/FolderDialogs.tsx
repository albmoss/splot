import { useEffect, useState } from "react";
import { CheckIcon, CloseIcon, FolderIcon, FolderPlusIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";

interface NameProps {
  open: boolean;
  title: string;
  initial: string;
  onSave: (name: string) => void;
  onClose: () => void;
}

export function FolderNameDialog({ open, title, initial, onSave, onClose }: NameProps) {
  const [name, setName] = useState(initial);
  const trimmed = name.trim();

  useEffect(() => {
    if (open) setName(initial);
  }, [open, initial]);

  return (
    <Modal open={open} onClose={onClose} label={title} className="modal-confirm modal-prompt">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!trimmed) return;
          onSave(trimmed.slice(0, 80));
          onClose();
        }}
      >
        <h2 className="confirm-title">{title}</h2>
        <input
          className="prompt-input"
          type="text"
          placeholder="Nazwa"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          enterKeyHint="done"
          autoComplete="off"
          autoFocus
          aria-label="Nazwa folderu"
        />
        <div className="confirm-actions">
          <button type="button" className="text-button" onClick={onClose}>
            Anuluj
          </button>
          <button type="submit" className="text-button strong" disabled={!trimmed}>
            Zapisz
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface MoveProps {
  open: boolean;
  folders: { id: string; name: string }[];
  current: string | null;
  onMove: (folderId: string | null) => void;
  onCreate: () => void;
  onClose: () => void;
}

export function MoveDialog({ open, folders, current, onMove, onCreate, onClose }: MoveProps) {
  const targets = [{ id: null as string | null, name: "Notatki" }, ...folders];
  return (
    <Modal open={open} onClose={onClose} label="Przenieś do" className="modal-move move-picker">
      <header className="modal-header">
        <h2>Przenieś do</h2>
        <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <ul className="card folder-card">
        <li className="folder-item">
          <button type="button" className="folder-row folder-new" onClick={onCreate}>
            <span className="folder-icon">
              <FolderPlusIcon />
            </span>
            <span className="folder-name">Nowy folder</span>
          </button>
        </li>
        {targets.map((folder) => (
          <li className="folder-item" key={folder.id ?? "default"}>
            <button
              type="button"
              className="folder-row"
              aria-current={folder.id === current ? "true" : undefined}
              onClick={() => {
                if (folder.id !== current) onMove(folder.id);
                onClose();
              }}
            >
              <span className="folder-icon">
                <FolderIcon />
              </span>
              <span className="folder-name">{folder.name}</span>
              {folder.id === current && <CheckIcon className="folder-check" />}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
