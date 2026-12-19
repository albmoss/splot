import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useState, type FormEvent } from "react";
import type { ApiTokenInfo, ApprovalMode, AppSettings, FileUsage, TokenScope } from "../../shared/types.ts";
import { api, type TokenSettings } from "../lib/api.ts";
import { db } from "../lib/db.ts";
import { IS_DEMO } from "../lib/demo.ts";
import { fileSize, fullDate, plural } from "../lib/format.ts";
import { applyPwaUpdate, checkPwaUpdate, usePwaUpdate } from "../lib/pwa.ts";
import { sync, useSyncStatus } from "../lib/sync.ts";
import { setMoveChecked, useMoveChecked, setNoteAppearance, setSlideshow, useNoteAppearance, useSlideshow, type NoteAppearance } from "../lib/prefs.ts";
import { setTraceEnabled, traceEnabled } from "../lib/trace.ts";
import { ChevronIcon, CloseIcon, CopyIcon, KeyIcon, PlusIcon, SettingsIcon, SyncIcon, TextIcon } from "./icons.tsx";
import { ConfirmDialog, Modal } from "./Modal.tsx";

const STATUS_TEXT = {
  idle: IS_DEMO ? "Tryb demo" : "Zsynchronizowano",
  syncing: "Synchronizacja…",
  offline: "Offline",
  error: "Brak połączenia",
  "signed-out": "Wylogowano",
};

const SCOPES: { value: TokenScope; label: string }[] = [
  { value: "read", label: "Odczyt" },
  { value: "read_write", label: "Zapis" },
  { value: "full", label: "Pełny dostęp" },
];

const APPROVALS: { value: ApprovalMode; label: string }[] = [
  { value: "none", label: "Od razu" },
  { value: "edits", label: "Pytaj przy edycji" },
  { value: "all", label: "Zawsze pytaj" },
];

const NEW_TOKEN: TokenSettings = {
  scope: "read_write",
  folders: null,
  board: true,
  ideas: false,
  feed: true,
  panels: true,
  approval: "none",
};

type FolderOption = { id: string | null; name: string };

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="segmented"
      role="radiogroup"
      aria-label={label}
      data-count={options.length}
      data-index={options.findIndex((o) => o.value === value)}
    >
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={value === option.value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function AccessFields({
  value,
  folders,
  onChange,
}: {
  value: TokenSettings;
  folders: FolderOption[];
  onChange: (next: TokenSettings) => void;
}) {
  const selected = value.folders;
  const toggle = (id: string | null, on: boolean) => {
    const current = selected ?? folders.map((f) => f.id);
    onChange({ ...value, folders: on ? [...current, id] : current.filter((f) => f !== id) });
  };
  const changeScope = (scope: TokenScope) => {
    if (scope === "full") {
      onChange({ scope: "full", folders: null, board: true, ideas: true, feed: true, panels: true, approval: "none" });
      return;
    }
    onChange({ ...value, scope });
  };
  return (
    <>
      <div className="settings-row access-approval">
        <span>Uprawnienia</span>
        <Segmented label="Uprawnienia" options={SCOPES} value={value.scope} onChange={changeScope} />
      </div>
      {value.scope === "full" ? (
        <div className="settings-row settings-full-summary">
          <span>Wszystkie foldery i funkcje · zapis od razu</span>
        </div>
      ) : (
        <>
          <label className="settings-row settings-switch">
            <span>Wszystkie foldery</span>
            <input
              type="checkbox"
              {...{ switch: "" }}
              checked={selected === null}
              onChange={(e) => onChange({ ...value, folders: e.target.checked ? null : folders.map((f) => f.id) })}
            />
          </label>
          {selected !== null &&
            folders.map((folder) => (
              <label key={folder.id ?? "default"} className="settings-row settings-switch access-folder">
                <span>{folder.name}</span>
                <input type="checkbox" checked={selected.includes(folder.id)} onChange={(e) => toggle(folder.id, e.target.checked)} />
              </label>
            ))}
          <label className="settings-row settings-switch">
            <span>Inspiracje</span>
            <input type="checkbox" {...{ switch: "" }} checked={value.board} onChange={(e) => onChange({ ...value, board: e.target.checked })} />
          </label>
          <label className="settings-row settings-switch">
            <span>Pomysły</span>
            <input type="checkbox" {...{ switch: "" }} checked={value.ideas} onChange={(e) => onChange({ ...value, ideas: e.target.checked })} />
          </label>
          <label className="settings-row settings-switch">
            <span>Feed</span>
            <input type="checkbox" {...{ switch: "" }} checked={value.feed} onChange={(e) => onChange({ ...value, feed: e.target.checked })} />
          </label>
          <label className="settings-row settings-switch">
            <span>Panele</span>
            <input type="checkbox" {...{ switch: "" }} checked={value.panels} onChange={(e) => onChange({ ...value, panels: e.target.checked })} />
          </label>
          {value.scope === "read_write" && (
            <label className="settings-row settings-picker">
              <span>Zapis notatek</span>
              <span className="settings-select-field">
                <span className="narrow-only" aria-hidden="true">{APPROVALS.find((option) => option.value === value.approval)?.label}</span>
                <select
                  className="settings-select"
                  aria-label="Zapis notatek"
                  value={value.approval}
                  onChange={(e) => onChange({ ...value, approval: e.target.value as ApprovalMode })}
                >
                  {APPROVALS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
                <ChevronIcon />
              </span>
            </label>
          )}
        </>
      )}
    </>
  );
}

function tokenSummary(t: ApiTokenInfo, folders: FolderOption[]): string {
  if (t.scope === "full") {
    return ["Pełny dostęp", t.lastUsedAt ? `użyty ${fullDate(t.lastUsedAt)}` : "nieużyty"].join(" · ");
  }
  const parts = [t.scope === "read" ? "Odczyt" : "Zapis"];
  if (t.folders !== null) {
    const names = folders.filter((f) => t.folders?.includes(f.id)).map((f) => f.name);
    parts.push(names.length === 0 ? "bez folderów" : names.length === 1 ? names[0] : plural(names.length, "folder", "foldery", "folderów"));
  }
  if (!t.board) parts.push("bez inspiracji");
  if (!t.feed) parts.push("bez feedu");
  if (!t.panels) parts.push("bez paneli");
  if (t.scope === "read_write" && t.approval !== "none") parts.push(t.approval === "all" ? "wszystko do akceptacji" : "edycje do akceptacji");
  parts.push(t.lastUsedAt ? `użyty ${fullDate(t.lastUsedAt)}` : "nieużyty");
  return parts.join(" · ");
}

const TABS = [
  { id: "general", label: "Ogólne", Icon: SettingsIcon },
  { id: "appearance", label: "Wygląd", Icon: TextIcon },
  { id: "agents", label: "Agenci AI", Icon: KeyIcon },
] as const;

type Tab = (typeof TABS)[number]["id"];

const APPEARANCE_FIELDS = {
  font: {
    label: "Krój pisma",
    options: { default: "Domyślny", system: "Systemowy", verdana: "Verdana", georgia: "Georgia" },
  },
  size: {
    label: "Rozmiar tekstu",
    options: { small: "Mały", default: "Domyślny", large: "Duży", "extra-large": "Bardzo duży" },
  },
  spacing: {
    label: "Interlinia",
    options: { compact: "Zwarta", default: "Domyślna", relaxed: "Luźna" },
  },
} satisfies { [K in keyof NoteAppearance]: { label: string; options: Record<NoteAppearance[K], string> } };

function AppearanceSettings({ wide }: { wide: boolean }) {
  const appearance = useNoteAppearance();
  const slideshow = useSlideshow();
  const slideshowRow = (
    <label className="settings-row settings-switch">
      <span>{wide ? "Automatyczny pokaz zdjęć" : "Przewijaj zdjęcia w inspiracjach"}</span>
      <input type="checkbox" {...{ switch: "" }} checked={slideshow} onChange={(e) => setSlideshow(e.target.checked)} />
    </label>
  );

  return (
    <>
      <section className="settings-section">
        <h3>{wide ? "Tekst notatki" : "Wygląd"}</h3>
        <div className="settings-card">
          {(["font", "size", "spacing"] as const).map((field) => {
            const { label, options } = APPEARANCE_FIELDS[field];
            const choices = Object.entries(options);
            return (
              <label key={field} className="settings-row settings-picker">
                <span>{label}</span>
                <span className="settings-select-field">
                  {!wide && <span aria-hidden="true">{choices.find(([value]) => value === appearance[field])?.[1]}</span>}
                  <select
                    className="settings-select"
                    name={field}
                    value={appearance[field]}
                    onChange={(e) => setNoteAppearance({ ...appearance, [field]: e.target.value })}
                  >
                    {choices.map(([value, text]) => (
                      <option key={value} value={value}>{text}</option>
                    ))}
                  </select>
                  <ChevronIcon />
                </span>
              </label>
            );
          })}
          {!wide && slideshowRow}
        </div>
      </section>
      {wide && (
        <>
          <section className="settings-section">
            <h3>Podgląd</h3>
            <div
              className="appearance-preview"
              data-note-font={appearance.font}
              data-note-size={appearance.size}
              data-note-spacing={appearance.spacing}
            >
              <p>Małe przyjemności</p>
              <p>Rano kawa i spacer. Wieczorem książka, a później kilka zdań od ręki.</p>
            </div>
          </section>
          <section className="settings-section">
            <h3>Inspiracje</h3>
            <div className="settings-card">{slideshowRow}</div>
          </section>
        </>
      )}
    </>
  );
}

export function SettingsDialog({ open, wide, onClose, onLogout, onIdeas }: { onIdeas: () => void; open: boolean; wide: boolean; onClose: () => void; onLogout: () => void }) {
  const status = useSyncStatus();
  const update = usePwaUpdate();
  const [tab, setTab] = useState<Tab>("general");
  const tabId = useId();
  const [creating, setCreating] = useState(false);
  const [tokens, setTokens] = useState<ApiTokenInfo[] | null>(null);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<TokenSettings>(NEW_TOKEN);
  const [editing, setEditing] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiTokenInfo | null>(null);
  const [usage, setUsage] = useState<FileUsage | null>(null);
  const [tracing, setTracing] = useState(traceEnabled);
  const [debugTaps, setDebugTaps] = useState(0);
  const folderRows = useLiveQuery(() => db.folders.toArray(), [], []);
  const folders: FolderOption[] = [
    { id: null, name: "Notatki" },
    ...folderRows.filter((f) => f.deletedAt === null).sort((a, b) => a.createdAt - b.createdAt).map((f) => ({ id: f.id, name: f.name })),
  ];

  const load = () => {
    api
      .tokens()
      .then(({ tokens: list }) => setTokens(list))
      .catch(() => setError("Dostępne tylko online"));
    api
      .settings()
      .then(setSettings)
      .catch(() => setSettings(null));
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
    setEditing(null);
    setCreating(false);
    setError(null);
    load();
    void checkPwaUpdate();
  }, [open]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const res = await api.createToken(name.trim(), draft);
      setTokens((list) => [res.token, ...(list ?? [])]);
      setSecret(res.secret);
      setCopied(false);
      setName("");
      setDraft(NEW_TOKEN);
      setCreating(false);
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

  const saveToken = async (id: string, next: TokenSettings) => {
    setTokens((list) => list?.map((t) => (t.id === id ? { ...t, ...next } : t)) ?? null);
    try {
      const res = await api.updateToken(id, next);
      setTokens((list) => list?.map((t) => (t.id === id ? res.token : t)) ?? null);
    } catch {
      setError("Nie udało się zapisać zmian.");
    }
  };

  const saveRedaction = async (redactSecrets: boolean) => {
    setSettings({ redactSecrets });
    try {
      setSettings(await api.saveSettings({ redactSecrets }));
    } catch {
      setSettings({ redactSecrets: !redactSecrets });
      setError("Nie udało się zapisać zmian.");
    }
  };

  const copy = async () => {
    if (!secret) return;
    await navigator.clipboard.writeText(secret);
    setCopied(true);
  };

  const moveChecked = useMoveChecked();
  const showGeneral = !wide || tab === "general";
  const showAppearance = wide && tab === "appearance";
  const showAgents = !wide || tab === "agents";
  const showForm = !wide || creating;
  const tabIndex = TABS.findIndex(({ id }) => id === tab);
  const heading = wide ? TABS[tabIndex]!.label : "Ustawienia";

  return (
    <Modal open={open} onClose={onClose} label="Ustawienia" className="modal-settings">
      <div className="settings-shell">
        {wide && (
          <aside className="settings-nav">
            <div className="settings-nav-title" onClick={() => setDebugTaps((n) => n + 1)}>
              Ustawienia
            </div>
            <div
              className="settings-tabs"
              role="tablist"
              aria-orientation="vertical"
              aria-label="Sekcje ustawień"
              onKeyDown={(event) => {
                const last = TABS.length - 1;
                let next: number;
                switch (event.key) {
                  case "ArrowDown": next = tabIndex === last ? 0 : tabIndex + 1; break;
                  case "ArrowUp": next = tabIndex === 0 ? last : tabIndex - 1; break;
                  case "Home": next = 0; break;
                  case "End": next = last; break;
                  default: return;
                }
                event.preventDefault();
                const id = TABS[next]!.id;
                setTab(id);
                document.getElementById(`${tabId}-${id}`)?.focus();
              }}
            >
              {TABS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  id={`${tabId}-${id}`}
                  type="button"
                  role="tab"
                  className="settings-tab"
                  aria-selected={tab === id}
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                >
                  <span className="settings-tab-icon"><Icon /></span>
                  <span>{label}</span>
                  {id === "agents" && !!tokens?.length && <span className="settings-tab-count">{tokens.length}</span>}
                </button>
              ))}
            </div>
            <div className="settings-nav-foot">
              <div className="settings-nav-status">
                <span className={`sync-dot sync-${status}`} aria-hidden="true" />
                <span className="settings-status">{STATUS_TEXT[status]}</span>
              </div>
              {usage && (
                <div className="settings-nav-usage">
                  {fileSize(usage.bytes)} z {fileSize(usage.limitBytes)} · {plural(usage.files, "plik", "pliki", "plików")}
                </div>
              )}
              {update.ready && (
                <button
                  type="button"
                  className="settings-nav-update"
                  disabled={update.applying}
                  onClick={() => void applyPwaUpdate()}
                >
                  {update.applying ? "Aktualizowanie…" : "Aktualizuj aplikację"}
                </button>
              )}
              <button type="button" className="settings-nav-logout" onClick={onLogout}>
                {IS_DEMO ? "Resetuj demo" : "Wyloguj"}
              </button>
            </div>
          </aside>
        )}

        <div className="settings-main">
          <header
            className="modal-header"
            onClick={(event) => {
              if (!(event.target as Element).closest("button")) setDebugTaps((n) => n + 1);
            }}
          >
            <h2>{heading}</h2>
            <button type="button" className={wide ? "icon-button glass" : "settings-done"} aria-label={wide ? "Zamknij" : undefined} onClick={onClose}>
              {wide ? <CloseIcon /> : "Gotowe"}
            </button>
          </header>

          <div
            key={wide ? tab : "narrow"}
            className="settings-content"
            role={wide ? "tabpanel" : undefined}
            aria-labelledby={wide ? `${tabId}-${tab}` : undefined}
          >
            {showGeneral && (
              <>
                <section className="settings-section">
                  <h3>Synchronizacja</h3>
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
                  <h3>Listy</h3>
                  <div className="settings-card">
                    <label className="settings-row settings-switch">
                      <span>Przenoś ukończone na dół</span>
                      <input type="checkbox" {...{ switch: "" }} checked={moveChecked} onChange={(e) => setMoveChecked(e.target.checked)} />
                    </label>
                  </div>
                </section>

                {!wide && <AppearanceSettings wide={false} />}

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
              </>
            )}

            {showAppearance && <AppearanceSettings wide={wide} />}

            {showAgents && (
              <section className="settings-section">
                {!wide && <h3>Agenci AI</h3>}
                {error && <p className="settings-error">{error}</p>}
                {settings && (
                  <>
                    {wide && <h3>Prywatność</h3>}
                    <div className="settings-card">
                      <label className="settings-row settings-switch">
                        <span>Ukrywaj hasła i klucze</span>
                        <input
                          type="checkbox"
                          {...{ switch: "" }}
                          checked={settings.redactSecrets}
                          onChange={(e) => void saveRedaction(e.target.checked)}
                        />
                      </label>
                    </div>
                    <p className="settings-hint settings-hint-gap">#prywatne zawsze ukryte</p>
                  </>
                )}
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

                {wide && (
                  <div className="settings-section-head">
                    <h3>Tokeny</h3>
                    <button
                      type="button"
                      className="settings-new-token"
                      aria-expanded={creating}
                      onClick={() => {
                        setCreating((v) => !v);
                        setError(null);
                      }}
                    >
                      {creating ? (
                        "Anuluj"
                      ) : (
                        <>
                          <PlusIcon />
                          <span>Nowy token</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {!wide && <h4>Nowy token</h4>}
                {showForm && (
                  <form className="settings-card settings-token-form" onSubmit={create}>
                    <div className="token-name-field">
                      <input
                        className="settings-input"
                        type="text"
                        placeholder="Nazwa agenta"
                        value={name}
                        maxLength={60}
                        onChange={(e) => setName(e.target.value)}
                        autoFocus={wide && creating}
                        aria-label="Nazwa agenta"
                      />
                    </div>
                    <AccessFields value={draft} folders={folders} onChange={setDraft} />
                    <div className="token-submit-row">
                      <button type="submit" className={wide ? "filled-button settings-submit" : "settings-action settings-submit"} disabled={!name.trim()}>
                        Utwórz token
                      </button>
                    </div>
                  </form>
                )}

                {tokens && tokens.length > 0 ? (
                  <>
                    {!wide && <h4>Aktywne tokeny</h4>}
                    <ul className="settings-card token-list">
                      {tokens.map((t) => (
                        <li key={t.id} className={editing === t.id ? "token-open" : undefined}>
                          <button
                            type="button"
                            className="token-head"
                            aria-expanded={editing === t.id}
                            onClick={() => setEditing((id) => (id === t.id ? null : t.id))}
                          >
                            <span className="token-head-text">
                              <span className="token-name">{t.name}</span>
                              <span className="token-meta">{tokenSummary(t, folders)}</span>
                            </span>
                            <ChevronIcon className="token-chevron" />
                          </button>
                          <button type="button" className="text-button danger" onClick={() => setRevoking(t)}>
                            Unieważnij
                          </button>
                          {editing === t.id && (
                            <div className="token-access">
                              <AccessFields value={t} folders={folders} onChange={(next) => void saveToken(t.id, next)} />
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  wide && !creating && tokens !== null && <p className="settings-empty">Brak aktywnych tokenów</p>
                )}
                <div className="settings-card">
                  <button type="button" className="settings-action" onClick={onIdeas}>Otwórz pomysły</button>
                </div>
              </section>
            )}

            {(tracing || debugTaps >= 5) && (
              <section className="settings-section">
                <h3>Diagnostyka</h3>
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

            {!wide && (
              <section className="settings-section">
                <div className="settings-card">
                  <button type="button" className="settings-action danger" onClick={onLogout}>
                    {IS_DEMO ? "Resetuj demo" : "Wyloguj"}
                  </button>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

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
