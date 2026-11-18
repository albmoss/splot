import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  onClosed?: () => void;
  label: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

function isSheet(dialog: HTMLDialogElement) {
  return dialog.closest('[data-layout="narrow"]') !== null && !dialog.classList.contains("modal-confirm");
}

interface Drag {
  pointer: number;
  y: number;
  dy: number;
  t: number;
  v: number;
}

export function Modal({ open, onClose, onClosed, label, className, style, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const touch = useRef({ x: 0, y: 0 });
  const drag = useRef<Drag | null>(null);
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);

  if (open && !rendered) setRendered(true);

  const endDrag = (event: PointerEvent<HTMLDialogElement>) => {
    const d = drag.current;
    const dialog = ref.current;
    const body = dialog?.firstElementChild as HTMLElement | null;
    if (!d || d.pointer !== event.pointerId || !dialog || !body) return;
    drag.current = null;
    const dismiss = event.type === "pointerup" && (d.dy > Math.min(140, body.offsetHeight * 0.25) || (d.v > 0.5 && d.dy > 12));
    if (dismiss) dialog.removeAttribute("data-open");
    body.style.transition = "";
    body.style.transform = "";
    if (dismiss) onClose();
  };

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      setShown(false);
      if (!dialog.open) {
        if (isSheet(dialog)) dialog.setAttribute("autofocus", "");
        else dialog.removeAttribute("autofocus");
        dialog.showModal();
        dialog.scrollTop = 0;
        if (window.scrollY) window.scrollTo(0, 0);
      }
      let id2 = 0;
      const id1 = requestAnimationFrame(() => {
        id2 = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(id1);
        cancelAnimationFrame(id2);
      };
    }
    setShown(false);
    if (!dialog.open) {
      setRendered(false);
      return;
    }
    const finish = () => {
      if (dialog.open) dialog.close();
      setRendered(false);
    };
    const maxDuration = Math.max(
      ...getComputedStyle(dialog)
        .transitionDuration.split(",")
        .map((s) => (parseFloat(s) || 0) * (s.trim().endsWith("ms") ? 1 : 1000)),
    );
    if (maxDuration <= 0) {
      finish();
      return;
    }
    const timer = setTimeout(finish, maxDuration + 60);
    return () => clearTimeout(timer);
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`modal ${className ?? ""}`}
      style={style}
      data-open={shown ? "true" : undefined}
      aria-label={label}
      tabIndex={-1}
      onPointerDown={(event) => {
        const dialog = ref.current;
        const body = dialog?.firstElementChild as HTMLElement | null;
        const target = event.target as Element;
        if (!open || !dialog || !body || !isSheet(dialog) || event.button !== 0) return;
        const header = target.closest(".modal-header");
        if (!header || target.closest("button, a, input")) return;
        header.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, y: event.clientY, dy: 0, t: event.timeStamp, v: 0 };
        body.style.transition = "none";
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        const body = ref.current?.firstElementChild as HTMLElement | null;
        if (!d || d.pointer !== event.pointerId || !body) return;
        const raw = event.clientY - d.y;
        const dy = raw >= 0 ? raw : -Math.sqrt(-raw) * 2;
        const dt = Math.max(1, event.timeStamp - d.t);
        d.v = (dy - d.dy) / dt;
        d.dy = dy;
        d.t = event.timeStamp;
        body.style.transform = `translateY(${dy}px)`;
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onCancel={(event) => {
        if (event.target !== ref.current) return;
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (event.target !== ref.current) return;
        if (open) onClose();
        else onClosed?.();
      }}
      onTransitionEnd={(event) => {
        const dialog = ref.current;
        if (open || !dialog?.open || event.pseudoElement) return;
        const body = dialog.firstElementChild;
        const sheet = isSheet(dialog);
        if (sheet ? event.target === body && event.propertyName === "transform" : event.target === dialog) {
          dialog.close();
          setRendered(false);
        }
      }}
      onClick={(event) => event.target === ref.current && onClose()}
      onTouchStart={(event) => {
        touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      }}
      onTouchEnd={(event) => {
        const field = event.target;
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || field === document.activeElement) return;
        const end = event.changedTouches[0];
        if (Math.hypot(end.clientX - touch.current.x, end.clientY - touch.current.y) > 8) return;
        event.preventDefault();
        field.focus({ preventScroll: true });
      }}
      onFocus={(event) => {
        const field = event.target;
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
        const group = field.closest<HTMLElement>("form, .settings-card") ?? field;
        requestAnimationFrame(() => group.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      }}
    >
      {rendered && <div className="modal-body">{children}</div>}
    </dialog>
  );
}

interface ConfirmProps {
  open: boolean;
  title: string;
  message: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({ open, title, message, action, onConfirm, onClose }: ConfirmProps) {
  return (
    <Modal open={open} onClose={onClose} label={title} className="modal-confirm">
      <h2 className="confirm-title">{title}</h2>
      <p className="confirm-message">{message}</p>
      <div className="confirm-actions">
        <button type="button" className="text-button" onClick={onClose} autoFocus>
          {action ? "Anuluj" : "OK"}
        </button>
        {action && (
          <button
            type="button"
            className="text-button danger"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {action}
          </button>
        )}
      </div>
    </Modal>
  );
}
