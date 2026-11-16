import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { matchesQuery } from "../../shared/text.ts";
import { api } from "../lib/api.ts";
import { db, type LocalNote } from "../lib/db.ts";
import { dropDraft } from "../lib/draft.ts";
import { plural } from "../lib/format.ts";
import { createNote, discardIfEmpty, flushDraft, moveToTrash, restoreFromTrash, setPinned } from "../lib/notes.ts";
import { sync, useSyncStatus } from "../lib/sync.ts";
import { HistoryDialog } from "./HistoryDialog.tsx";
import { Login } from "./Login.tsx";
import { ConfirmDialog } from "./Modal.tsx";
import { nextListCommit, transitionActive, viewTransition } from "./motion.ts";
import { NoteList, type ListMode } from "./NoteList.tsx";
import { NotePane } from "./NotePane.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { Sticky } from "./Sticky.tsx";

const SIGNED_IN_KEY = "notatki.signedIn";
const WIDE_QUERY = "(min-width: 760px)";

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}

type Auth = "checking" | "in" | "out";

export function App() {
  const [auth, setAuth] = useState<Auth>(() => (localStorage.getItem(SIGNED_IN_KEY) ? "in" : "checking"));
  const status = useSyncStatus();

  useEffect(() => {
    if (auth !== "checking") return;
    api
      .session()
      .then(() => setAuth("in"))
      .catch(() => setAuth("out"));
  }, [auth]);

  useEffect(() => {
    if (auth === "in") {
      localStorage.setItem(SIGNED_IN_KEY, "1");
      void flushDraft();
      sync.start();
    }
  }, [auth]);

  useEffect(() => {
    if (status === "signed-out") {
      localStorage.removeItem(SIGNED_IN_KEY);
      sync.stop();
      setAuth("out");
    }
  }, [status]);

  if (auth === "checking") return null;
  if (auth === "out") return <Login onSignedIn={() => setAuth("in")} />;
  const sticky = new URLSearchParams(location.search).get("sticky");
  if (sticky) return <Sticky param={sticky} />;
  return <Workspace />;
}

function sortNotes(notes: LocalNote[], mode: ListMode): LocalNote[] {
  return [...notes].sort((a, b) =>
    mode === "trash"
      ? (b.deletedAt ?? 0) - (a.deletedAt ?? 0)
      : Number(b.pinned) - Number(a.pinned) || b.editedAt - a.editedAt,
  );
}

interface Confirm {
  title: string;
  message: string;
  action: string;
  run: () => void;
}

function Workspace() {
  const wide = useMediaQuery(WIDE_QUERY);
  const status = useSyncStatus();
  const all = useLiveQuery(() => db.notes.toArray(), [], [] as LocalNote[]);
  const [mode, setMode] = useState<ListMode>("notes");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const stack = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listView = useRef<HTMLElement>(null);
  const noteView = useRef<HTMLElement>(null);
  const settledOnNote = useRef(false);
  const justCreated = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const active = useMemo(() => all.filter((n) => (mode === "trash" ? n.deletedAt !== null : n.deletedAt === null)), [all, mode]);
  const tags = useMemo(() => {
    const set = new Set<string>();
    for (const note of all) if (!note.deletedAt) for (const t of note.tags) set.add(t);
    return [...set].sort((a, b) => a.localeCompare(b, "pl"));
  }, [all]);
  const visible = useMemo(() => {
    let list = active;
    if (mode === "notes" && tag) list = list.filter((n) => n.tags.includes(tag));
    if (query.trim()) list = list.filter((n) => matchesQuery(n.body, query));
    return sortNotes(list, mode);
  }, [active, mode, tag, query]);
  const trashCount = useMemo(() => all.filter((n) => n.deletedAt !== null).length, [all]);
  const pendingCount = useMemo(() => all.filter((n) => n.dirty).length, [all]);

  useEffect(() => {
    if (tag && !tags.includes(tag)) setTag(null);
  }, [tag, tags]);

  const finishClose = useCallback(() => {
    const id = selectedRef.current;
    settledOnNote.current = false;
    setSelectedId(null);
    if (id) void discardIfEmpty(id);
    if (history.state?.note) history.back();
  }, []);

  const select = useCallback(
    (id: string | null) => {
      const previous = selectedRef.current;
      if (previous && previous !== id) void discardIfEmpty(previous);
      setSelectedId(id);
      if (id && !wide && !history.state?.note) history.pushState({ note: id }, "");
    },
    [wide],
  );

  const goBack = useCallback(
    (after?: () => Promise<unknown>) => {
      const root = stack.current;
      if (wide || !root) {
        finishClose();
        void after?.();
        return;
      }
      void viewTransition("pop", async () => {
        root.scrollTo({ left: 0, behavior: "instant" });
        flushSync(finishClose);
        if (after) {
          const committed = nextListCommit();
          await after();
          await committed;
        }
      });
    },
    [wide, finishClose],
  );

  const open = useCallback(
    (id: string) => {
      if (wide) select(id);
      else void viewTransition("push", () => flushSync(() => select(id)));
    },
    [wide, select],
  );

  useLayoutEffect(() => {
    if (!wide && selectedId && stack.current) {
      stack.current.scrollTo({ left: stack.current.scrollWidth, behavior: transitionActive() ? "instant" : "smooth" });
    }
  }, [wide, selectedId]);

  useEffect(() => {
    if (wide) {
      settledOnNote.current = false;
      return;
    }
    const root = stack.current;
    const list = listView.current;
    const note = noteView.current;
    if (!root || !list) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio < 0.98) continue;
          if (entry.target === note) settledOnNote.current = true;
          if (entry.target === list && settledOnNote.current && selectedRef.current) finishClose();
        }
      },
      { root, threshold: [0.98] },
    );
    observer.observe(list);
    if (note) observer.observe(note);
    return () => observer.disconnect();
  }, [wide, selectedId, finishClose]);

  useEffect(() => {
    if (wide) {
      if (history.state?.note) history.back();
    } else if (selectedRef.current && !history.state?.note) {
      history.pushState({ note: selectedRef.current }, "");
    }
  }, [wide]);

  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      if (!event.state?.note && selectedRef.current && stack.current && !matchMedia(WIDE_QUERY).matches) goBackRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!wide || !selectedId) return;
    if (visible.some((n) => n.id === selectedId)) return;
    if (selectedId === justCreated.current && !all.some((n) => n.id === selectedId)) return;
    setSelectedId(null);
  }, [wide, visible, selectedId, all]);

  useEffect(() => {
    if (wide || mode !== "notes" || !selectedId) return;
    if (all.find((n) => n.id === selectedId)?.deletedAt) goBack();
  }, [wide, mode, selectedId, all, goBack]);

  const listChange = (change: () => Promise<unknown>) =>
    viewTransition("list", async () => {
      const committed = nextListCommit();
      await change();
      await committed;
    });

  const compose = async () => {
    if (mode !== "notes") setMode("notes");
    setQuery("");
    setTag(null);
    const id = await createNote();
    justCreated.current = id;
    open(id);
  };
  const composeRef = useRef(compose);
  composeRef.current = compose;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const selectRefFn = useRef(select);
  selectRefFn.current = select;

  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"][media*="light"]');
    meta?.setAttribute("content", !wide && selectedId ? "#ffffff" : "#f2f2f7");
  }, [wide, selectedId]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.has("new")) {
      history.replaceState(history.state, "", location.pathname);
      void composeRef.current();
    }
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable='true']");
      if ((mod && event.key.toLowerCase() === "k") || (event.key === "/" && !typing)) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (mod && event.altKey && event.code === "KeyN") {
        event.preventDefault();
        void composeRef.current();
      } else if (event.key === "Escape" && event.target === searchRef.current && searchRef.current?.value) {
        setQuery("");
      } else if (
        event.key === "Escape" &&
        selectedRef.current &&
        matchMedia(WIDE_QUERY).matches &&
        !document.querySelector("dialog[open], :popover-open")
      ) {
        if (typing) (event.target as HTMLElement).blur();
        else goBackRef.current();
      } else if (
        (event.key === "ArrowDown" || event.key === "ArrowUp") &&
        !mod &&
        (!typing || event.target === searchRef.current) &&
        matchMedia(WIDE_QUERY).matches
      ) {
        const list = visibleRef.current;
        if (!list.length) return;
        event.preventDefault();
        const index = list.findIndex((n) => n.id === selectedRef.current);
        const next = Math.min(Math.max(index + (event.key === "ArrowDown" ? 1 : -1), 0), list.length - 1);
        selectRefFn.current(list[next].id);
        requestAnimationFrame(() => document.querySelector('.row[aria-current="true"]')?.scrollIntoView({ block: "nearest" }));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const trashNote = (id: string) => {
    if (id === selectedRef.current && !wide) {
      goBack(() => moveToTrash(id));
      return;
    }
    if (id === selectedRef.current) setSelectedId(null);
    void listChange(() => moveToTrash(id));
  };

  const restore = (id: string) => {
    if (id === selectedRef.current && !wide) {
      goBack(() => restoreFromTrash(id));
      return;
    }
    if (id === selectedRef.current) setSelectedId(null);
    void listChange(() => restoreFromTrash(id));
  };

  const togglePin = (id: string, pinned: boolean) => void listChange(() => setPinned(id, pinned));

  const purge = (id: string) =>
    setConfirm({
      title: "Usunąć na zawsze?",
      message: "Tej notatki i jej historii nie da się odzyskać.",
      action: "Usuń",
      run: () => {
        if (id === selectedRef.current) wide ? setSelectedId(null) : goBack();
        api.purge(id).then(
          () => listChange(() => sync.run()),
          () => alertOffline("Dostępne tylko online"),
        );
      },
    });

  const emptyTrash = () =>
    setConfirm({
      title: "Opróżnić kosz?",
      message: "Wszystkie notatki z kosza znikną na zawsze.",
      action: "Opróżnij",
      run: () => {
        setSelectedId(null);
        api.emptyTrash().then(
          () => listChange(() => sync.run()),
          () => alertOffline("Dostępne tylko online"),
        );
      },
    });

  const alertOffline = (message: string) =>
    setConfirm({ title: "Nie udało się", message, action: "", run: () => undefined });

  const notesScroll = useRef(0);
  const changeMode = (next: ListMode) => {
    if (selectedRef.current) void discardIfEmpty(selectedRef.current);
    const pane = listView.current?.querySelector<HTMLElement>(".list-pane");
    if (pane && next === "trash") notesScroll.current = pane.scrollTop;
    void viewTransition(next === "trash" ? "mode-in" : "mode-out", () => {
      flushSync(() => {
        setSelectedId(null);
        setQuery("");
        setMode(next);
      });
      pane?.scrollTo({ top: next === "trash" ? 0 : notesScroll.current, behavior: "instant" });
    });
  };

  const changeTag = (next: string | null) => void viewTransition("list", () => flushSync(() => setTag(next)));

  const logout = () => {
    const synced = flushDraft()
      .then(() => sync.run())
      .then(() => db.notes.where("dirty").equals(1).count());
    const leave = async () => {
      sync.stop();
      await api.logout().catch(() => undefined);
      localStorage.removeItem(SIGNED_IN_KEY);
      dropDraft();
      await db.delete();
      location.reload();
    };
    setConfirm({
      title: "Wylogować?",
      message: "Notatki znikną z tego urządzenia",
      action: "Wyloguj",
      run: async () => {
        const unsent = await synced.catch(() => 1);
        if (!unsent) return leave();
        setConfirm({
          title: "Zmiany nie dotarły",
          message: plural(unsent, "zmiana przepadnie", "zmiany przepadną", "zmian przepadnie"),
          action: "Wyloguj",
          run: leave,
        });
      },
    });
  };

  const showNote = wide || selectedId !== null;

  return (
    <div className="app" data-layout={wide ? "wide" : "narrow"}>
      <div className="status-strip" aria-hidden="true" />
      <div className="stack" ref={stack}>
        <section className="stack-view list-view" ref={listView} inert={!wide && selectedId !== null ? true : undefined}>
          <NoteList
            searchRef={searchRef}
            mode={mode}
            notes={visible}
            tags={tags}
            selectedId={selectedId}
            query={query}
            tag={tag}
            trashCount={trashCount}
            pendingCount={pendingCount}
            status={status}
            onQuery={setQuery}
            onTag={changeTag}
            onOpen={open}
            onCompose={compose}
            onMode={changeMode}
            onSettings={() => setSettingsOpen(true)}
            onTogglePin={(note) => togglePin(note.id, !note.pinned)}
            onTrash={trashNote}
            onRestore={restore}
            onPurge={purge}
            onEmptyTrash={emptyTrash}
          />
          <div className="stack-dim" aria-hidden="true" />
        </section>
        {showNote && (
          <section className="stack-view note-view" ref={noteView}>
            <NotePane
              noteId={selectedId}
              initial={all.find((n) => n.id === selectedId)}
              trash={mode === "trash"}
              backLabel={mode === "trash" ? "Usunięte" : "Notatki"}
              onBack={() => goBack()}
              onTogglePin={togglePin}
              onTrash={trashNote}
              onRestore={restore}
              onPurge={purge}
              onHistory={setHistoryFor}
              onCreate={mode === "notes" ? () => void compose() : undefined}
              onCompose={mode === "notes" ? () => void compose() : undefined}
              onTag={(next) => {
                const unchanged = next === tag && !query;
                setQuery("");
                if (wide) changeTag(next);
                else if (unchanged) goBack();
                else goBack(async () => setTag(next));
              }}
            />
          </section>
        )}
      </div>
      <HistoryDialog noteId={historyFor} onClose={() => setHistoryFor(null)} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} onLogout={logout} />
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        action={confirm?.action ?? ""}
        onConfirm={() => confirm?.run()}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}
