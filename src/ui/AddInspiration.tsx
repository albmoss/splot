import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { inspirationBody } from "../../shared/board.ts";
import { api } from "../lib/api.ts";
import { normalizeLink } from "../lib/board.ts";
import { addFiles, attachmentMarkdown, canReadImageClipboard, clipboardFiles, FileTooLargeError, readClipboardImages } from "../lib/files.ts";
import { createNote } from "../lib/notes.ts";
import { AttachIcon, ChevronIcon, CloseIcon, LinkIcon, PasteIcon, PhotoIcon, TextIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";

type Step = "pick" | "link" | "photos";

interface Props {
  open: boolean;
  anchor: DOMRect | null;
  onClose: () => void;
  onCreated: (id: string, edit: boolean) => void;
}

function Thumbs({ files }: { files: File[] }) {
  const [items, setItems] = useState<{ url: string | null; name: string }[]>([]);
  useEffect(() => {
    const urls: string[] = [];
    const next = files.map((file) => {
      if (!file.type.startsWith("image/")) return { url: null, name: file.name };
      const url = URL.createObjectURL(file);
      urls.push(url);
      return { url, name: file.name };
    });
    setItems(next);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  return (
    <div className="add-thumbs">
      {items.map((item, index) =>
        item.url ? (
          <img key={`${index}:${item.url}`} src={item.url} alt="" />
        ) : (
          <span key={`${index}:${item.name}`} className="add-file-chip">
            <AttachIcon />
            <span>{item.name}</span>
          </span>
        ),
      )}
    </div>
  );
}

export function AddInspiration({ open, anchor, onClose, onCreated }: Props) {
  const [step, setStep] = useState<Step>("pick");
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const clipboardRead = useRef<Promise<File[]> | null>(null);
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
    setDragging(false);
  }, [open]);

  const takePhotos = (picked: File[]) => {
    if (!picked.length) return;
    setError(null);
    setFiles(picked);
    setStep("photos");
  };

  useEffect(() => {
    if (!open || step !== "pick") return;
    const onPaste = (event: ClipboardEvent) => {
      const pasted = clipboardFiles(event.clipboardData);
      const text = event.clipboardData?.getData("text").trim() ?? "";
      if (pasted.length) {
        event.preventDefault();
        takePhotos(pasted);
      } else if (normalizeLink(text)) {
        event.preventDefault();
        setLink(text);
        setStep("link");
      }
    };
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("paste", onPaste);
      clipboardRead.current = null;
    };
  }, [open, step]);

  const pastePhoto = async () => {
    if (clipboardRead.current) return;
    setError(null);
    const request = readClipboardImages();
    clipboardRead.current = request;
    try {
      const pasted = await request;
      if (clipboardRead.current !== request) return;
      if (pasted.length) takePhotos(pasted);
      else setError("Brak zdjęcia w schowku");
    } catch {
      if (clipboardRead.current === request) setError("Schowek niedostępny");
    } finally {
      if (clipboardRead.current === request) clipboardRead.current = null;
    }
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      let body: string;
      if (step === "photos") {
        const items = await addFiles(files);
        body = inspirationBody({
          images: items.map(attachmentMarkdown),
          url: null,
          preview: null,
          note,
        });
      } else {
        if (!url) return;
        const page = preview ? await api.preview(url).catch(() => null) : null;
        if (preview && !page?.title && !page?.description && !page?.image) {
          setPreview(false);
          setError("Brak podglądu dla tej strony");
          return;
        }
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

  const dragFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  const ready = step === "photos" ? files.length > 0 : url !== null;
  const style = anchor
    ? ({ "--add-top": `${Math.round(anchor.bottom + 8)}px`, "--add-right": `${Math.round(innerWidth - anchor.right)}px` } as CSSProperties)
    : undefined;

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
      style={style}
    >
      <header className="modal-header">
        <h2>{step === "link" ? "Link" : step === "photos" ? "Zdjęcia i pliki" : "Nowa inspiracja"}</h2>
        <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = "";
          takePhotos(picked);
        }}
      />
      {step === "pick" ? (
        <div className="add-pick">
          <button
            type="button"
            className="add-drop"
            data-dragging={dragging || undefined}
            onClick={() => picker.current?.click()}
            onDragOver={(event) => {
              if (!dragFiles(event)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              if (!dragFiles(event)) return;
              event.preventDefault();
              setDragging(false);
              takePhotos([...(event.dataTransfer.files ?? [])]);
            }}
          >
            <span className="add-drop-icon">
              <PhotoIcon />
            </span>
            <span className="add-drop-title wide-only">Upuść zdjęcia lub pliki</span>
            <span className="add-drop-title narrow-only">Zdjęcia</span>
            <span className="add-drop-pick wide-only">Wybierz z dysku</span>
          </button>
          {canReadImageClipboard && (
            <button type="button" className="add-row" onClick={() => void pastePhoto()}>
              <PasteIcon />
              <span>Wklej zdjęcie</span>
            </button>
          )}
          {error && <p className="settings-error" role="status">{error}</p>}
          <form
            className="add-row add-link"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (url) setStep("link");
            }}
          >
            <LinkIcon />
            <input
              type="url"
              inputMode="url"
              enterKeyHint="next"
              placeholder="https://…"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label="Link"
            />
            {url && (
              <button type="submit" className="add-next" aria-label="Dalej">
                <ChevronIcon />
              </button>
            )}
          </form>
          <button
            type="button"
            className="add-row"
            onClick={() => {
              textAfterClose.current = true;
              onClose();
            }}
          >
            <TextIcon />
            <span>Napisz tekst</span>
          </button>
        </div>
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
                autoFocus={url === null}
                aria-label="Link"
              />
            )}
            <textarea
              className="settings-input add-note"
              placeholder="Co się podoba?"
              value={note}
              rows={3}
              onChange={(e) => setNote(e.target.value)}
              autoFocus={step === "link" && url !== null}
              aria-label="Co się podoba?"
            />
            {step === "link" && (
              <label className="settings-row settings-switch">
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
