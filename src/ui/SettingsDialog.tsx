import { useEffect, useState, type FormEvent } from "react";
import type { ApiTokenInfo, FileUsage, TokenScope } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { fileSize, fullDate, plural } from "../lib/format.ts";
import { applyPwaUpdate, checkPwaUpdate, usePwaUpdate } from "../lib/pwa.ts";
import { sync, useSyncStatus } from "../lib/sync.ts";
import { setSlideshow, useSlideshow } from "../lib/prefs.ts";
import { setTraceEnabled, traceEnabled } from "../lib/trace.ts";
import { CloseIcon, CopyIcon, SyncIcon } from "./icons.tsx";
import { ConfirmDialog, Modal } from "./Modal.tsx";

const STATUS_TEXT = {
  idle: "Zsynchronizowano",
  syncing: "Synchronizacja…",
  offline: "Offline",
  error: "Brak połączenia",
  "signed-out": "Wylogowano",
};

const SCOPES: { value: TokenScope; label: string }[] = [
  { value: "read_write", label: "Odczyt i zapis" },
  { value: "read", label: "Tylko odczyt" },
];

export function SettingsDialog({ open, onClose, onLogout }: { open: boolean; onClose: () => void; onLogout: () => void }) {
  const status = useSyncStatus();
  const update = usePwaUpdate();
  const [tokens, setTokens] = useState<ApiTokenInfo[] | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<TokenScope>("read_write");
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiTokenInfo | null>(null);
  const [usage, setUsage] = useState<FileUsage | null>(null);
  const [tracing, setTracing] = useState(traceEnabled);
  const [debugTaps, setDebugTaps] = useState(0);
  const slideshow = useSlideshow();

  const load = () => {
    api
      .tokens()
      .then(({ tokens: list }) => setTokens(list))
      .catch(() => setError("Dostępne tylko online"));
    api
      .usage()
      .then(setUsage)
      .catch(() => setUsage(null));
  };

  useEffect(() => {
    if (navigator.onLine) load();
  }, []);

  useEffect(() => {
    if (!open) return;
    setSecret(null);
    setError(null);
    load();
    void checkPwaUpdate();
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
      <header
        className="modal-header"
        onClick={(event) => {
          if (!(event.target as Element).closest("button")) setDebugTaps((n) => n + 1);
        }}
      >
        <h2>Ustawienia</h2>
        <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      <section className="settings-section">
        <div className="settings-card">
          <div className="settings-row">
            <span className={`sync-dot sync-${status}`} aria-hidden="true" />
            <span className="settings-status">{STATUS_TEXT[status]}</span>
            <button
              type="button"
              className="icon-button"
              aria-label="Sprawdź teraz"
              title="Sprawdź teraz"
              disabled={status === "syncing"}
              onClick={() => {
                sync.schedule(0);
                void checkPwaUpdate();
              }}
            >
              <SyncIcon className={status === "syncing" ? "spin" : undefined} />
            </button>
          </div>
          {update.ready && (
            <button
              type="button"
              className="settings-action"
              disabled={update.applying}
              onClick={() => void applyPwaUpdate()}
            >
              {update.applying ? "Aktualizowanie…" : "Aktualizuj aplikację"}
            </button>
          )}
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-card">
          <label className="settings-row settings-switch">
            <span>Przewijaj zdjęcia w inspiracjach</span>
            <input type="checkbox" {...{ switch: "" }} checked={slideshow} onChange={(e) => setSlideshow(e.target.checked)} />
          </label>
        </div>
      </section>

      {usage && (
        <section className="settings-section">
          <h3>Zdjęcia i pliki</h3>
          <div className="settings-card">
            <div className="settings-row usage-row">
              <span>{plural(usage.files, "plik", "pliki", "plików")}</span>
              <span className="settings-value">
                {fileSize(usage.bytes)} z {fileSize(usage.limitBytes)}
              </span>
            </div>
            <div className="usage-bar" aria-hidden="true">
              <span
                style={{
                  transform: `scaleX(${usage.bytes > 0 ? Math.max(0.015, Math.min(1, usage.bytes / usage.limitBytes)) : 0})`,
                }}
              />
            </div>
          </div>
          <p className="settings-hint">
            {usage.bytes >= usage.limitBytes ||
            usage.month.writes >= usage.month.writeLimit ||
            usage.month.reads >= usage.month.readLimit
              ? "Limit osiągnięty"
              : `Do ${fileSize(usage.maxFileBytes)} na plik`}
          </p>
        </section>
      )}

      <section className="settings-section">
        <h3>Agenci AI</h3>
        {error && <p className="settings-error">{error}</p>}
        {secret && (
          <div className="secret">
            <p>Widoczny tylko teraz</p>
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
        <form className="settings-card" onSubmit={create}>
          <input
            className="settings-input"
            type="text"
            placeholder="Nazwa agenta"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            aria-label="Nazwa agenta"
          />
          <div className="settings-row settings-row-picker">
            <div className="segmented" role="radiogroup" aria-label="Uprawnienia" data-index={scope === "read" ? 1 : 0}>
              {SCOPES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={scope === option.value}
                  onClick={() => setScope(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <button type="submit" className="settings-action" disabled={!name.trim()}>
            Utwórz token
          </button>
        </form>
        {tokens && tokens.length > 0 && (
          <ul className="settings-card token-list">
            {tokens.map((t) => (
              <li key={t.id}>
                <span className="token-name">{t.name}</span>
                <span className="token-meta">
                  {t.scope === "read" ? "Tylko odczyt" : "Odczyt i zapis"}
                  {" · "}
                  {t.lastUsedAt ? `użyty ${fullDate(t.lastUsedAt)}` : "nieużyty"}
                </span>
                <button type="button" className="text-button danger" onClick={() => setRevoking(t)}>
                  Unieważnij
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {(tracing || debugTaps >= 5) && (
        <section className="settings-section">
          <div className="settings-card">
            <button
              type="button"
              className="settings-action"
              onClick={() => {
                setTraceEnabled(!tracing);
                setTracing(!tracing);
              }}
            >
              {tracing ? "Zatrzymaj zapis gestów" : "Zapisuj gesty"}
            </button>
          </div>
        </section>
      )}

      <section className="settings-section">
        <div className="settings-card">
          <button type="button" className="settings-action danger" onClick={onLogout}>
            Wyloguj
          </button>
        </div>
      </section>
      <ConfirmDialog
        open={revoking !== null}
        title="Unieważnić token?"
        message={`${revoking?.name ?? ""} straci dostęp`}
        action="Unieważnij"
        onConfirm={() => revoking && void revoke(revoking.id)}
        onClose={() => setRevoking(null)}
      />
    </Modal>
  );
}
