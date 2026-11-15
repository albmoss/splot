import { useEffect, useState, type FormEvent } from "react";
import type { ApiTokenInfo, TokenScope } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { fullDate } from "../lib/format.ts";
import { sync, useSyncStatus } from "../lib/sync.ts";
import { CloseIcon, CopyIcon } from "./icons.tsx";
import { ConfirmDialog, Modal } from "./Modal.tsx";

const STATUS_TEXT = {
  idle: "Zsynchronizowano",
  syncing: "Synchronizacja",
  offline: "Offline. Zmiany wyślą się po powrocie sieci.",
  error: "Błąd synchronizacji. Ponowię za chwilę.",
  "signed-out": "Wylogowano",
};

export function SettingsDialog({ open, onClose, onLogout }: { open: boolean; onClose: () => void; onLogout: () => void }) {
  const status = useSyncStatus();
  const [tokens, setTokens] = useState<ApiTokenInfo[] | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<TokenScope>("read_write");
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiTokenInfo | null>(null);

  useEffect(() => {
    if (!open) return;
    setSecret(null);
    setError(null);
    api
      .tokens()
      .then(({ tokens: list }) => setTokens(list))
      .catch(() => setError("Tokeny agentów można zarządzać tylko online."));
  }, [open]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const res = await api.createToken(name.trim(), scope);
      setTokens((list) => [res.token, ...(list ?? [])]);
      setSecret(res.secret);
      setCopied(false);
      setName("");
    } catch {
      setError("Nie udało się utworzyć tokenu.");
    }
  };

  const revoke = async (id: string) => {
    try {
      await api.revokeToken(id);
      setTokens((list) => list?.filter((t) => t.id !== id) ?? null);
    } catch {
      setError("Nie udało się unieważnić tokenu.");
    }
  };

  const copy = async () => {
    if (!secret) return;
    await navigator.clipboard.writeText(secret);
    setCopied(true);
  };

  return (
    <Modal open={open} onClose={onClose} label="Ustawienia" className="modal-settings">
      <header className="modal-header">
        <h2>Ustawienia</h2>
        <button type="button" className="icon-button" aria-label="Zamknij" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      <section className="settings-section">
        <h3>Synchronizacja</h3>
        <div className="settings-row">
          <span>{STATUS_TEXT[status]}</span>
          <button type="button" className="text-button" onClick={() => sync.schedule(0)}>
            Synchronizuj
          </button>
        </div>
      </section>

      <section className="settings-section">
        <h3>Dostęp dla agentów AI</h3>
        <p className="settings-hint">
          Token pozwala agentowi czytać i zmieniać notatki przez API. Agent nie może usuwać trwale, a każda jego zmiana
          zostaje w historii.
        </p>
        {error && <p className="settings-error">{error}</p>}
        {secret && (
          <div className="secret">
            <p>Skopiuj token teraz. Nie pokażę go ponownie.</p>
            <div className="secret-row">
              <code>{secret}</code>
              <button type="button" className="icon-button" aria-label="Kopiuj token" onClick={copy}>
                <CopyIcon />
              </button>
            </div>
            {copied && <p className="secret-copied">Skopiowano</p>}
            <pre className="secret-example">{`curl -H "Authorization: Bearer ${secret}" \\\n  ${location.origin}/api/v1/notes`}</pre>
          </div>
        )}
        <form className="token-form" onSubmit={create}>
          <input
            type="text"
            placeholder="Nazwa agenta, np. jose"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            aria-label="Nazwa agenta"
          />
          <select value={scope} onChange={(e) => setScope(e.target.value as TokenScope)} aria-label="Uprawnienia">
            <option value="read_write">Odczyt i zapis</option>
            <option value="read">Tylko odczyt</option>
          </select>
          <button type="submit" className="filled-button" disabled={!name.trim()}>
            Utwórz
          </button>
        </form>
        {tokens && tokens.length > 0 && (
          <ul className="token-list">
            {tokens.map((t) => (
              <li key={t.id}>
                <span className="token-name">{t.name}</span>
                <span className="token-meta">
                  {t.scope === "read" ? "Tylko odczyt" : "Odczyt i zapis"}
                  {" · "}
                  {t.lastUsedAt ? `użyty ${fullDate(t.lastUsedAt)}` : "jeszcze nieużyty"}
                </span>
                <button type="button" className="text-button danger" onClick={() => setRevoking(t)}>
                  Unieważnij
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="settings-section">
        <button type="button" className="text-button danger" onClick={onLogout}>
          Wyloguj i usuń dane z tego urządzenia
        </button>
      </section>
      <ConfirmDialog
        open={revoking !== null}
        title="Unieważnić token?"
        message={`Agent ${revoking?.name ?? ""} straci dostęp. Tego nie da się cofnąć.`}
        action="Unieważnij"
        onConfirm={() => revoking && void revoke(revoking.id)}
        onClose={() => setRevoking(null)}
      />
    </Modal>
  );
}
