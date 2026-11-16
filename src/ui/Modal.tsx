import { useEffect, useRef, useState, type ReactNode } from "react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  label: string;
  className?: string;
  children: ReactNode;
}

export function Modal({ open, onClose, label, className, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);

  if (open && !rendered) setRendered(true);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      setShown(false);
      if (!dialog.open) dialog.showModal();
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
      data-open={shown ? "true" : undefined}
      aria-label={label}
      onCancel={(event) => {
        if (event.target !== ref.current) return;
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (event.target === ref.current && open) onClose();
      }}
      onTransitionEnd={(event) => {
        if (!open && event.target === ref.current && ref.current.open) {
          ref.current.close();
          setRendered(false);
        }
      }}
      onClick={(event) => event.target === ref.current && onClose()}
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
