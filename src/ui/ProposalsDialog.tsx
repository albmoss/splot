import { useEffect, useState } from "react";
import type { Proposal } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { lineDiff } from "../lib/diff.ts";
import { fullDate } from "../lib/format.ts";
import { sync, usePendingProposals } from "../lib/sync.ts";
import { CloseIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";

const ACTIONS: Record<Proposal["action"], string> = {
  create: "Nowa notatka",
  update: "Zmiana",
  delete: "Usunięcie",
};

function Diff({ proposal }: { proposal: Proposal }) {
  if (proposal.action === "delete") return null;
  const lines = lineDiff(proposal.before, proposal.after ?? "");
  return (
    <div className="diff">
      {lines.map((line, index) =>
        line.kind === "gap" ? (
          <div key={index} className="diff-gap" aria-hidden="true">
            ⋯
          </div>
        ) : (
          <div key={index} className={`diff-line diff-${line.kind}`}>
            {line.text || " "}
          </div>
        ),
      )}
    </div>
  );
}

export function ProposalsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pending = usePendingProposals();
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .proposals()
      .then(({ proposals: list }) => alive && setProposals(list))
      .catch(() => alive && setError("Dostępne tylko online"));
    return () => {
      alive = false;
    };
  }, [open, pending]);

  const decide = async (ids: string[], accept: boolean) => {
    setBusy(ids.length > 1 ? "all" : ids[0]);
    setError(null);
    let failed = false;
    for (const id of ids) {
      try {
        await api.decide(id, accept);
      } catch {
        failed = true;
      }
      setProposals((list) => list?.filter((p) => p.id !== id) ?? null);
    }
    setBusy(null);
    if (failed) setError("Nie wszystkie zmiany dało się zastosować.");
    sync.schedule(0);
  };

  useEffect(() => {
    if (open && proposals?.length === 0 && !error) onClose();
  }, [open, proposals, error, onClose]);

  return (
    <Modal open={open} onClose={onClose} label="Do akceptacji" className="modal-proposals">
      <header className="modal-header">
        <h2>Do akceptacji</h2>
        <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      {error && <p className="settings-error">{error}</p>}
      <ul className="proposal-list">
        {proposals?.map((p) => (
          <li key={p.id} className="proposal">
            <div className="proposal-meta">
              {p.tokenName} · {ACTIONS[p.action]} · {fullDate(p.createdAt)}
            </div>
            <div className="proposal-title">{p.title || "Bez tytułu"}</div>
            <Diff proposal={p} />
            <div className="proposal-actions">
              <button type="button" className="text-button danger" disabled={busy !== null} onClick={() => void decide([p.id], false)}>
                Odrzuć
              </button>
              <button type="button" className="text-button strong" disabled={busy !== null} onClick={() => void decide([p.id], true)}>
                Akceptuj
              </button>
            </div>
          </li>
        ))}
      </ul>
      {proposals && proposals.length > 1 && (
        <div className="settings-card proposal-all">
          <button
            type="button"
            className="settings-action"
            disabled={busy !== null}
            onClick={() => void decide(proposals.map((p) => p.id), true)}
          >
            Akceptuj wszystkie
          </button>
        </div>
      )}
    </Modal>
  );
}
