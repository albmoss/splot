import { useRef, useState, type ReactNode } from "react";
import type { ApiTokenInfo, AppSettings, FileUsage } from "../../shared/types.ts";
import type { TokenSettings } from "../lib/api.ts";
import { IS_DEMO } from "../lib/demo.ts";
import { fileSize, plural } from "../lib/format.ts";
import { setMoveChecked, useMoveChecked, setSlideshow, useSlideshow, setNoteAppearance, useNoteAppearance } from "../lib/prefs.ts";
import { checkPwaUpdate } from "../lib/pwa.ts";
import { sync } from "../lib/sync.ts";
import {
  BackIcon, CheckCircleIcon, ChecklistIcon, ChevronIcon, CloseIcon, ComposeIcon, FolderIcon,
  GridViewIcon, KeyIcon, LockIcon, PlusIcon, SearchIcon, SettingsIcon, SyncIcon, TextIcon,
} from "./icons.tsx";

interface DashboardProps {
  status: string;
  statusText: string;
  usage: FileUsage | null;
  storage: ReactNode;
  update: ReactNode;
  diagnostics: ReactNode;
  appearance: ReactNode;
  secret: ReactNode;
  error: string | null;
  tokens: ApiTokenInfo[] | null;
  folders: { id: string | null; name: string }[];
  settings: AppSettings | null;
  saveRedaction: (enabled: boolean) => void;
  create: (name: string, value: TokenSettings) => Promise<boolean>;
  saveToken: (id: string, value: TokenSettings) => Promise<boolean>;
  onRevoke: (token: ApiTokenInfo) => void;
  onDebug: () => void;
  onClose: () => void;
  onLogout: () => void;
  onIdeas: () => void;
  clear: () => void;
}

function Toggle({ children, checked, change }: {
  children: ReactNode; checked: boolean; change: (value: boolean) => void;
}) {
  return <label className="dash-row">
    {children}
    <input type="checkbox" {...{ switch: "" }} checked={checked} onChange={e => change(e.target.checked)} />
  </label>;
}

function TokenEditor({ token, actions, back, done }: {
  token?: ApiTokenInfo; actions: DashboardProps; back: () => void; done: () => void;
}) {
  const [name, setName] = useState(token?.name ?? "");
  const [write, setWrite] = useState(!!token && token.scope !== "read");
  const [approval, setApproval] = useState(token?.approval ?? "none");
  const [folders, setFolders] = useState(token?.folders ?? null);
  const [board, setBoard] = useState(token?.board ?? false);
  const [feed, setFeed] = useState(token?.feed ?? false);
  const [panels, setPanels] = useState(token?.panels ?? false);
  const [ideas, setIdeas] = useState(token?.ideas ?? false);
  const [busy, setBusy] = useState(false);
  const selected = actions.folders.filter(f => folders?.includes(f.id));
  const extras = [feed, panels, ideas].filter(Boolean).length;
  const submit = async () => {
    const full = write && approval === "none" && !folders && board && feed && panels && ideas;
    const value: TokenSettings = {
      scope: full ? "full" : write ? "read_write" : "read",
      folders, board, feed, panels, ideas, approval: write ? approval : "none",
    };
    setBusy(true);
    const ok = token ? await actions.saveToken(token.id, value) : await actions.create(name, value);
    setBusy(false);
    if (ok) done();
  };
  return <form className="dash-stack settings-token-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
    <label className="dash-row dash-name">
      <KeyIcon />
      <input aria-label="Nazwa agenta" placeholder="Nazwa agenta" value={name} readOnly={!!token}
        maxLength={60} onChange={e => setName(e.target.value)} autoFocus={!token} />
    </label>
    <h3>Co agent może czytać</h3>
    <div className="dash-box">
      <details>
        <summary className="dash-row"><FolderIcon />Foldery
          <small>{!folders ? "Wszystkie" : selected.map(f => f.name).join(", ") || "Brak"}</small><ChevronIcon />
        </summary>
        <Toggle checked={!folders} change={on => setFolders(on ? null : [])}>Wszystkie, także nowe</Toggle>
        {actions.folders.map(f =>
          <Toggle key={f.id ?? "default"} checked={!folders || folders.includes(f.id)} change={on => {
            const ids = folders ?? actions.folders.map(item => item.id);
            setFolders(on ? [...ids, f.id] : ids.filter(id => id !== f.id));
          }}>{f.name}</Toggle>)}
      </details>
      <Toggle checked={board} change={setBoard}><GridViewIcon />Inspiracje</Toggle>
      <details>
        <summary className="dash-row"><SettingsIcon />Dodatkowe API<small>{extras || "Brak"}</small><ChevronIcon /></summary>
        <p>Te uprawnienia działają niezależnie od wyboru folderów.</p>
        <Toggle checked={feed} change={setFeed}>Feed</Toggle>
        <Toggle checked={panels} change={setPanels}>Panele</Toggle>
        <Toggle checked={ideas} change={setIdeas}>Skrzynka sugestii od agenta</Toggle>
      </details>
    </div>
    <h3>Co agent może zmieniać</h3>
    <div className="dash-box">
      <Toggle checked={write} change={setWrite}><ComposeIcon />Tworzenie, edycja i usuwanie stron</Toggle>
      {write && <Toggle checked={approval !== "none"} change={on => setApproval(on ? "edits" : "none")}>
        <CheckCircleIcon />Pytaj przed zmianą notatki
      </Toggle>}
      {write && approval !== "none" && <Toggle checked={approval === "all"} change={on => setApproval(on ? "all" : "edits")}>
        <span className="dash-indent">Pytaj też o nowe notatki</span>
      </Toggle>}
    </div>
    {write && !folders && <p className="dash-warning">Agent może też tworzyć, zmieniać i usuwać foldery bez pytania.</p>}
    <p><LockIcon />Prywatne strony są zawsze ukryte.</p>
    {actions.error && <p role="alert">{actions.error}</p>}
    <footer className="dash-actions">
      {token ? <button type="button" className="danger" onClick={() => actions.onRevoke(token)}>Unieważnij</button>
        : <button type="button" onClick={back}>Anuluj</button>}
      <button type="submit" className="dash-primary" disabled={busy || !name.trim()}>{token ? "Zapisz" : "Utwórz token"}</button>
    </footer>
  </form>;
}

const pages = { home: "Ustawienia", sync: "Synchronizacja", general: "Ogólne", agents: "Agenci AI", look: "Wygląd", token: "Nowy token" };
type Page = keyof typeof pages;
const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ł", "l");

export function SettingsDashboard(props: DashboardProps) {
  const [page, setPage] = useState<Page>("home");
  const [tokenId, setTokenId] = useState<string>();
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { usage, tokens, status, statusText, settings } = props;
  const token = tokens?.find(t => t.id === tokenId);
  const current = page === "token" && tokenId && !token ? "agents" : page;
  const go = (next: Page, id?: string) => {
    props.clear();
    setTokenId(id);
    setPage(next);
    setQuery("");
  };
  const back = () => go(current === "token" ? "agents" : "home");
  const move = useMoveChecked();
  const slideshow = useSlideshow();
  const appearance = useNoteAppearance();
  const logout = IS_DEMO ? "Resetuj demo" : "Wyloguj";
  const terms = normalize(query.trim()).split(/\s+/);
  const match = (key: string) => terms.every(t => normalize(key).includes(t));
  const general = <>
    {(current === "general" || match("listy zadania przenoś ukończone zadania na dół sortuj odhaczone")) &&
      <Toggle checked={move} change={setMoveChecked}><ChecklistIcon /><span>Listy<small>Przenoś ukończone zadania na dół</small></span></Toggle>}
    {(current === "general" || match("inspiracje automatycznie przełączaj zdjęcia na kartach pokaz zdjęć")) &&
      <Toggle checked={slideshow} change={setSlideshow}><GridViewIcon /><span>Inspiracje<small>Automatycznie przełączaj zdjęcia na kartach</small></span></Toggle>}
  </>;
  const redaction = settings && <Toggle checked={settings.redactSecrets} change={props.saveRedaction}><LockIcon />Ukrywaj hasła i klucze</Toggle>;
  const agentRows = tokens?.filter(t => current === "agents" || match(t.name)).map(t =>
    <button className="dash-row" key={t.id} onClick={() => go("token", t.id)}>
      <b className="dash-avatar">{t.name[0]?.toUpperCase()}</b>
      <span>{t.name}<small>{t.scope === "read" ? "Tylko odczyt" : t.scope === "full" ? "Pełny dostęp" :
        t.approval === "none" ? "Może edytować" : t.approval === "all" ? "Wszystkie zmiany notatek do akceptacji" : "Edycje do akceptacji"}</small></span>
      <ChevronIcon />
    </button>);
  const shortcuts = (field: "size" | "spacing") => {
    const sizes = field === "size";
    const label = sizes ? "Rozmiar" : "Interlinia";
    const options = sizes ? { small: "Mały", default: "Domyślny", large: "Duży", "extra-large": "Bardzo duży" }
      : { compact: "Zwarta", default: "Domyślna", relaxed: "Luźna" };
    return <div className="dash-scale" role="group" aria-label={label}>{label}
      <div>{Object.entries(options).map(([v, text], i) =>
        <button key={v} title={text} aria-label={text} aria-pressed={appearance[field] === v}
          onClick={() => setNoteAppearance({ ...appearance, [field]: v })}>
          {sizes ? <span style={{ fontSize: 12 + i * 2 }}>A</span> :
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" aria-hidden="true">
              {[6 - i, 10, 14 + i].map(y => <path key={y} d={`M3 ${y}h14`} />)}
            </svg>}
        </button>)}</div>
    </div>;
  };
  const syncRow = <div className="dash-box dash-split">
    <button className="dash-row" aria-label="Synchronizacja i miejsce" onClick={() => go("sync")}>
      <span className="dash-cloud" data-status={status}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 19a5 5 0 0 1-1-9.9A7 7 0 0 1 18.5 8a5.5 5.5 0 0 1 0 11H6Z" />
          {status === "idle" && <path d="m9 13 2 2 4-4" />}
        </svg>
      </span>
      <span className="dash-meter"><span>{statusText}{usage && <small>{fileSize(usage.bytes)} z {fileSize(usage.limitBytes)}</small>}</span>
        {usage && <progress aria-label="Wykorzystane miejsce" value={usage.bytes} max={usage.limitBytes} />}
      </span>
    </button>
    <button className="dash-circle" aria-label="Sprawdź teraz" title="Sprawdź teraz" disabled={status === "syncing"}
      onClick={() => { sync.schedule(0); void checkPwaUpdate(); }}><SyncIcon className={status === "syncing" ? "spin" : ""} /></button>
  </div>;
  return <div className="dashboard" onKeyDown={e => {
    if (e.key === "/" && current === "home" && e.target !== input.current) { e.preventDefault(); input.current?.focus(); }
    if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); }
  }}>
    <header className="modal-header">
      {current !== "home" && <button className="dash-circle" aria-label="Wstecz" onClick={back}><BackIcon /></button>}
      <h2 onClick={props.onDebug}>{token && current === "token" ? "Edytuj token" : pages[current]}</h2>
      {current === "home" && <label className="dash-search">
        <SearchIcon /><input ref={input} type="search" aria-label="Szukaj w ustawieniach" placeholder="Szukaj" value={query} onChange={e => setQuery(e.target.value)} />
        {!query && <kbd>/</kbd>}
      </label>}
      <button className="dash-circle" aria-label="Zamknij" onClick={props.onClose}><CloseIcon /></button>
    </header>
    <div className="dash-stack dash-content" key={current}>
      {current === "home" && !query.trim() && <>
        {syncRow}
        {props.update}
        <div className="dash-box dash-type">
          <button onClick={() => go("look")} aria-label="Wygląd i podgląd tekstu">
            <span className="appearance-preview" data-note-font={appearance.font} data-note-size={appearance.size}>Aa</span>
            Wygląd <ChevronIcon />
          </button>
          <div>{shortcuts("size")}{shortcuts("spacing")}</div>
        </div>
        <button className="dash-box dash-row" onClick={() => go("general")}>
          <SettingsIcon />Ogólne<small>Listy i Inspiracje</small><ChevronIcon />
        </button>
        <div className="dash-box dash-split">
          <button className="dash-row" onClick={() => go("agents")}><KeyIcon />Agenci AI
            <small>{tokens && plural(tokens.length, "token", "tokeny", "tokenów")}</small><ChevronIcon />
          </button>
          <button className="dash-circle dash-add" title="Nowy token" aria-label="Nowy token" onClick={() => go("token")}><PlusIcon /></button>
        </div>
        {props.diagnostics}
        <button className="dash-logout" onClick={props.onLogout}>{logout}</button>
      </>}
      {current === "home" && !!query.trim() && <>
        <div className="dash-box dash-results">
          {match("synchronizacja miejsce zdjęcia pliki aktualizacja") && syncRow}
          {match("wygląd czcionka krój pisma font tekst podgląd") && <button className="dash-row" onClick={() => go("look")}><TextIcon />Wygląd<ChevronIcon /></button>}
          {match("wielkość rozmiar tekstu czcionki") && shortcuts("size")}
          {match("interlinia odstępy tekstu") && shortcuts("spacing")}
          {match("ogólne") && <button className="dash-row" onClick={() => go("general")}><SettingsIcon />Ogólne<ChevronIcon /></button>}
          {general}
          {match("agenci ai api tokeny dostęp uprawnienia") && <button className="dash-row" onClick={() => go("agents")}><KeyIcon />Agenci AI<ChevronIcon /></button>}
          {match("nowy token agenta") && <button className="dash-row" onClick={() => go("token")}><PlusIcon />Nowy token</button>}
          {match("pomysły sugestie od agentów") && <button className="dash-row" onClick={props.onIdeas}>Sugestie od agentów<ChevronIcon /></button>}
          {match("ukrywaj hasła i klucze prywatność") && redaction}
          {agentRows}
          {match(logout) && <button className="dash-row" onClick={props.onLogout}>{logout}</button>}
        </div>
        <p className="dash-no-results">Brak wyników</p>
      </>}
      {current === "sync" && <>{syncRow}{props.update}{props.storage}</>}
      {current === "look" && <>{props.appearance}
        <button className="dash-reset" onClick={() => setNoteAppearance({ font: "default", size: "default", spacing: "default" })}>Przywróć domyślne</button></>}
      {current === "general" && <div className="dash-box">{general}</div>}
      {current === "agents" && <>
        {props.secret}
        {props.error && <p role="alert">{props.error}</p>}
        <div className="dash-actions">Tokeny<button className="dash-primary" onClick={() => go("token")}><PlusIcon />Nowy token</button></div>
        {tokens?.length === 0 && <p>Brak aktywnych tokenów</p>}
        <div className="dash-box">{agentRows}</div>
        <div className="dash-box">{redaction}</div>
        <p>Prywatne strony są zawsze ukryte przed agentami.</p>
      </>}
      {current === "token" && <TokenEditor token={token} actions={props} back={back} done={() => setPage("agents")} />}
    </div>
  </div>;
}
