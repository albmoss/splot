import { useEffect, useRef } from "react";
import { useFileUrl } from "../lib/files.ts";
import { CloseIcon } from "./icons.tsx";

function exitDuration(dialog: HTMLElement) {
  return Math.max(
    ...getComputedStyle(dialog)
      .transitionDuration.split(",")
      .map((s) => (parseFloat(s) || 0) * (s.trim().endsWith("ms") ? 1 : 1000)),
  );
}

export function ImageViewer({ image, onClose }: { image: { src: string; alt: string } | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const last = useRef(image);
  if (image) last.current = image;
  const shown = last.current;
  const url = useFileUrl(shown?.src ?? null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (image) {
      if (!dialog.open) dialog.showModal();
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => dialog.setAttribute("data-open", ""));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    if (!dialog.open) return;
    dialog.removeAttribute("data-open");
    const timer = setTimeout(() => dialog.close(), exitDuration(dialog));
    return () => clearTimeout(timer);
  }, [image]);

  return (
    <dialog
      ref={ref}
      className="viewer"
      aria-label={shown?.alt || "Zdjęcie"}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => image && onClose()}
      onClick={onClose}
    >
      {shown && url && (
        <>
          <img src={url} alt={shown.alt} />
          <div className="viewer-bar" onClick={(event) => event.stopPropagation()}>
            <span className="viewer-name">{shown.alt}</span>
            <a className="text-button viewer-open" href={url} target="_blank" rel="noopener noreferrer" download={shown.alt || true}>
              Pobierz
            </a>
            <button type="button" className="viewer-close" aria-label="Zamknij" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
