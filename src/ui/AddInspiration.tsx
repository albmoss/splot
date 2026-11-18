import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.ts";
import { inspirationBody } from "../../shared/board.ts";
import { normalizeLink } from "../lib/board.ts";
import { addFiles, FileTooLargeError } from "../lib/files.ts";
import { createNote } from "../lib/notes.ts";
import { CloseIcon, LinkIcon, PhotoIcon, TextIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";

type Step = "pick" | "link" | "photos";

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string, edit: boolean) => void;
}

function Thumbs({ files }: { files: File[] }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const next = files.map((file) => URL.createObjectURL(file));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  return (
    <div className="add-thumbs">
      {urls.map((url) => (
        <img key={url} src={url} alt="" />
      ))}
    </div>
  );
}

export function AddInspiration({ open, onClose, onCreated }: Props) {
  const [step, setStep] = useState<Step>("pick");
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const textAfterClose = useRef(false);
  const url = normalizeLink(link);

  useEffect(() => {
    if (!open) return;
    setStep("pick");
    setLink("");
    setNote("");
    setPreview(false);
    setFiles([]);
    setBusy(false);
    setError(null);
  }, [open]);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      let body: string;
      if (step === "photos") {
        const items = await addFiles(files);
        body = inspirationBody({
          images: items.map((item) => `![${item.name.replace(/[[\]]/g, "")}](${item.src})`),
          url: null,
          preview: null,
          note,
        });
      } else {
        if (!url) return;
        const page = preview ? await api.preview(url).catch(() => null) : null;
        body = inspirationBody({ images: [], url, preview: page, note });
      }
      onCreated(await createNote(body, null, "inspiration"), false);
      onClose();
    } catch (cause) {
      setError(cause instanceof FileTooLargeError ? `${cause.fileName} ma ponad 50 MB` : "Nie udało się dodać");
    } finally {
      setBusy(false);
    }
  };

  const ready = step === "photos" ? files.length > 0 : url !== null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      onClosed={() => {
        if (!textAfterClose.current) return;
        textAfterClose.current = false;
        void createNote("", null, "inspiration").then((id) => onCreated(id, true));
      }}
      label="Dodaj inspirację"
      className="modal-move modal-add"
    >
      <header className="modal-header">
        <h2>{step === "link" ? "Link" : step === "photos" ? "Zdjęcia" : "Inspiracja"}</h2>
        <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!picked.length) return;
          setFiles(picked);
          setStep("photos");
        }}
      />
      {step === "pick" ? (
        <ul className="card folder-card">
          <li className="folder-item">
            <button type="button" className="folder-row" onClick={() => picker.current?.click()}>
              <span className="folder-icon">
                <PhotoIcon />
              </span>
              <span className="folder-name">Zdjęcia</span>
            </button>
          </li>
          <li className="folder-item">
            <button type="button" className="folder-row" onClick={() => setStep("link")}>
              <span className="folder-icon">
                <LinkIcon />
              </span>
              <span className="folder-name">Link</span>
            </button>
          </li>
          <li className="folder-item">
            <button
              type="button"
              className="folder-row"
              onClick={() => {
                textAfterClose.current = true;
                onClose();
              }}
            >
              <span className="folder-icon">
                <TextIcon />
              </span>
              <span className="folder-name">Tekst</span>
            </button>
          </li>
        </ul>
      ) : (
        <form
          className="add-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {step === "photos" && <Thumbs files={files} />}
          <div className="settings-card">
            {step === "link" && (
              <input
                className="settings-input"
                type="url"
                inputMode="url"
                placeholder="https://"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                autoFocus
                aria-label="Link"
              />
            )}
            <textarea
              className="settings-input add-note"
              placeholder="Co się podoba?"
              value={note}
              rows={3}
              onChange={(e) => setNote(e.target.value)}
              aria-label="Co się podoba?"
            />
            {step === "link" && (
              <label className="settings-row add-switch">
                <span>Podgląd</span>
                <input type="checkbox" {...{ switch: "" }} checked={preview} onChange={(e) => setPreview(e.target.checked)} />
              </label>
            )}
          </div>
          {error && <p className="settings-error">{error}</p>}
          <div className="settings-card add-submit">
            <button type="submit" className="settings-action" disabled={!ready || busy}>
              {busy ? "Dodawanie…" : "Dodaj"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
