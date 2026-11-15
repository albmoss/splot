import { useEffect, useRef } from "react";
import { useFileUrl } from "../lib/files.ts";
import { CloseIcon } from "./icons.tsx";

export function ImageViewer({ image, onClose }: { image: { src: string; alt: string } | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const url = useFileUrl(image?.src ?? null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (image && !dialog.open) dialog.showModal();
    if (!image && dialog.open) dialog.close();
  }, [image]);

  return (
    <dialog ref={ref} className="viewer" aria-label={image?.alt || "Zdjęcie"} onClose={onClose} onClick={onClose}>
      {image && url && (
        <>
          <img src={url} alt={image.alt} />
          <div className="viewer-bar" onClick={(event) => event.stopPropagation()}>
            <span className="viewer-name">{image.alt}</span>
            <a className="text-button viewer-open" href={url} target="_blank" rel="noopener noreferrer" download={image.alt || true}>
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
