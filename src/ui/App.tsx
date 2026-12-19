import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { linkKey, linkTargets } from "../../shared/links.ts";
import { appendBlock, extractTags, matchesQuery, MAX_BODY, noteTitle } from "../../shared/text.ts";
import type { NoteKind } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { normalizeLink } from "../lib/board.ts";
import { db, getMeta, setMeta, type LocalFolder, type LocalNote } from "../lib/db.ts";
import { defaultOrder, orderPages, type PageOrder } from "../lib/pageOrder.ts";
import { pageJournal, pagePreview } from "../lib/pagePreview.ts";
import { ensureDemoSeeded, IS_DEMO, resetDemo } from "../lib/demo.ts";
import { dropDraft } from "../lib/draft.ts";
import { clipboardFiles, FileTooLargeError, filesToMarkdown } from "../lib/files.ts";
import { createFolder, deleteFolder, moveToFolder, renameFolder } from "../lib/folders.ts";
import { plural, statusText } from "../lib/format.ts";
import { change, createNote, discardIfEmpty, flushDraft, moveToTrash, restoreFromTrash, setPinned, setPrivate } from "../lib/notes.ts";
import { sync, usePendingProposals, useSyncStatus } from "../lib/sync.ts";
import { trace, traceState } from "../lib/trace.ts";
import { AddInspiration } from "./AddInspiration.tsx";
import { Board } from "./Board.tsx";
import { FolderNameDialog, MoveDialog } from "./FolderDialogs.tsx";
import { FolderList, type DropTarget, type FolderItem } from "./FolderList.tsx";
import { HistoryDialog } from "./HistoryDialog.tsx";
import { IdeasView } from "./IdeasView.tsx";
import { ChevronIcon, FolderIcon, SettingsIcon } from "./icons.tsx";
import { Login } from "./Login.tsx";
import { ConfirmDialog } from "./Modal.tsx";
import { nextListCommit, transitionActive, viewTransition } from "./motion.ts";
import { ListFooter, NoteList } from "./NoteList.tsx";
import { NotePane } from "./NotePane.tsx";
import { currentNav, parseNav, pushNav, replaceNav, type Nav } from "./nav.ts";
import { ProposalsView } from "./ProposalsView.tsx";
import { ALL, folderOf, inScope, sameScope, scopeTitle, type Scope } from "./scope.ts";
import { SettingsDialog } from "./SettingsDialog.tsx";

const SIGNED_IN_KEY = "notatki.signedIn";
const WIDE_QUERY = "(min-width: 760px)";
const SIDEBAR_QUERY = "(min-width: 1000px)";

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
  const [auth, setAuth] = useState<Auth>(() => (IS_DEMO ? "checking" : localStorage.getItem(SIGNED_IN_KEY) ? "in" : "checking"));
  const status = useSyncStatus();

  useEffect(() => {
    if (auth !== "checking") return;
    if (IS_DEMO) {
      void ensureDemoSeeded().then(() => setAuth("in"));
      return;
    }
    api
      .session()
      .then(() => setAuth("in"))
      .catch(() => setAuth("out"));
  }, [auth]);

  useEffect(() => {
    if (auth === "in") {
      if (!IS_DEMO) localStorage.setItem(SIGNED_IN_KEY, "1");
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
  return <Workspace />;
}

interface Confirm {
  title: string;
  message: string;
  action: string;
  run: () => void;
}

type NameDialog = { kind: "create"; moveNote: string | null } | { kind: "rename"; id: string };

type PendingBack = { kind: "note"; after?: () => Promise<unknown> } | { kind: "folders" } | { kind: "silent" };

function Workspace() {
  const wide = useMediaQuery(WIDE_QUERY);
  const sidebar = useMediaQuery(SIDEBAR_QUERY);
  const status = useSyncStatus();
  const proposals = usePendingProposals();
  const all = useLiveQuery(() => db.notes.toArray(), [], [] as LocalNote[]);
  const folderRows = useLiveQuery(() => db.folders.toArray(), [], [] as LocalFolder[]);
  const [scope, setScope] = useState<Scope>(() => {
    const nav = currentNav();
    return nav?.screen === "list" ? nav.scope : ALL;
  });
  const [screen, setScreen] = useState<"folders" | "list">(() => currentNav()?.screen ?? "folders");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  useEffect(() => {
    if (!selectedId) setFoldersOpen(false);
  }, [selectedId]);
  const [query, setQuery] = useState("");
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [moveFor, setMoveFor] = useState<string | null>(null);
  const [nameDialog, setNameDialog] = useState<NameDialog | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addAnchor, setAddAnchor] = useState<DOMRect | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const showToast = useCallback((text: string) => setToast({ id: Date.now(), text }), []);
  const togglePrivacy = async (id: string, enabled: boolean) => {
    try {
      await setPrivate(id, enabled);
      showToast(enabled ? "Prywatne · bez dostępu API" : "Dostęp według uprawnień");
    } catch (error) {
      showToast(error instanceof Error && error.message === "Inline tag" ? "Usuń #prywatne z treści" : "Nie zapisano ustawienia");
    }
  };

  const stack = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listView = useRef<HTMLElement>(null);
  const noteView = useRef<HTMLElement>(null);
  const settledOnNote = useRef(false);
  const justCreated = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const allRef = useRef(all);
  allRef.current = all;
  const pendingBack = useRef<PendingBack | null>(null);

  const folders = useMemo(
    () => folderRows.filter((f) => f.deletedAt === null).sort((a, b) => a.name.localeCompare(b.name, "pl")),
    [folderRows],
  );
  const liveIds = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  const showFolders = !sidebar && screen === "folders";
  const searching = query.trim().length > 0;
  const listScope = showFolders && searching ? ALL : scope;
  const orderKey = showFolders || searching
    ? null
    : listScope.kind === "folder"
      ? `pageOrder:folder:${listScope.id ?? "default"}`
      : listScope.kind === "all" ? "pageOrder:all" : null;
  const savedOrder = useLiveQuery(async () => {
    if (!orderKey) return null;
    const raw = await getMeta(orderKey, "");
    return { key: orderKey, order: raw ? JSON.parse(raw) as PageOrder : defaultOrder };
  }, [orderKey]);
  const order = savedOrder?.key === orderKey ? savedOrder.order : defaultOrder;
  const trashMode = scope.kind === "trash";
  const boardMode = scope.kind === "board" && !showFolders;
  const proposalsMode = scope.kind === "proposals" && !showFolders;
  const ideasMode = scope.kind === "ideas" && !showFolders;
  const fullPaneMode = boardMode || proposalsMode || ideasMode;

  const tags = useMemo(() => {
    const set = new Set<string>();
    for (const note of all) if (!note.deletedAt && note.kind !== "inspiration") for (const t of note.tags) set.add(t);
    return [...set].sort((a, b) => a.localeCompare(b, "pl"));
  }, [all]);
  const counts = useMemo(() => {
    const byFolder = new Map<string | null, number>();
    let live = 0;
    let trash = 0;
    let board = 0;
    for (const note of all) {
      if (note.deletedAt !== null) {
        trash++;
        continue;
      }
      if (note.kind === "inspiration") {
        board++;
        continue;
      }
      live++;
      const folder = folderOf(note, liveIds);
      byFolder.set(folder, (byFolder.get(folder) ?? 0) + 1);
    }
    return { live, trash, board, byFolder };
  }, [all, liveIds]);
  const folderItems = useMemo<FolderItem[]>(
    () => folders.map((f) => ({ id: f.id, name: f.name, count: counts.byFolder.get(f.id) ?? 0 })),
    [folders, counts],
  );
  const visible = useMemo(() => {
    let list = all.filter((n) => inScope(n, listScope, liveIds));
    if (searching) list = list.filter((n) => matchesQuery(n.body, query));
    if (listScope.kind === "trash") return list.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
    return orderPages(list, order);
  }, [all, listScope, liveIds, searching, query, order]);
  const shortcuts = useMemo(() => {
    const folders = [{ id: null, name: "Notatki", count: counts.byFolder.get(null) ?? 0 }, ...folderItems];
    folders.sort((a, b) => b.count - a.count);
    const top = folders.slice(0, 7);
    const current = scope.kind === "folder" && folders.find((folder) => folder.id === scope.id);
    if (current && !top.includes(current)) top[top.length - 1] = current;
    return top;
  }, [folderItems, counts, scope]);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const tiles = !showFolders && !fullPaneMode && !trashMode;
  const previews = useMemo(() => tiles
    ? new Map(visible.map((note) => [note.id, pagePreview(note)]))
    : null, [visible, tiles]);
  const journal = useMemo(() => previews && !searching && order.mode === "date" ? pageJournal(visible, previews, emptyOpen, selectedId) : null,
    [visible, previews, searching, order.mode, emptyOpen, selectedId]);
  const pendingCount = useMemo(() => all.filter((n) => n.dirty).length, [all]);
  const title = showFolders ? "Foldery" : scopeTitle(scope, folders);

  useEffect(() => {
    if (scope.kind === "folder" && scope.id && !liveIds.has(scope.id)) setScope(ALL);
    if (scope.kind === "tag" && !tags.includes(scope.tag)) setScope(ALL);
  }, [scope, liveIds, tags]);

  const closeNote = useCallback(() => {
    const id = selectedRef.current;
    trace("closeNote", { note: id?.slice(0, 8) ?? null });
    settledOnNote.current = false;
    setSelectedId(null);
    setExpanded(false);
    if (id) void discardIfEmpty(id);
  }, []);

  const finishClose = useCallback(() => {
    closeNote();
    const nav = currentNav();
    if (nav?.screen === "list" && nav.note) {
      pendingBack.current = { kind: "silent" };
      history.back();
    }
  }, [closeNote]);

  const select = useCallback(
    (id: string | null) => {
      const previous = selectedRef.current;
      if (previous && previous !== id) void discardIfEmpty(previous);
      setSelectedId(id);
      if (!id || wide) return;
      const nav: Nav = { screen: "list", scope: scopeRef.current, note: id };
      const current = currentNav();
      if (current?.screen === "list" && current.note) replaceNav(nav);
      else pushNav(nav);
    },
    [wide],
  );

  const animateClose = useCallback(
    (after?: () => Promise<unknown>) => {
      const root = stack.current;
      if (!root) {
        closeNote();
        void after?.();
        return;
      }
      void viewTransition("pop", async () => {
        root.scrollTo({ left: 0, behavior: "instant" });
        flushSync(closeNote);
        if (after) {
          const committed = nextListCommit();
          await after();
          await committed;
        }
      });
    },
    [closeNote],
  );

  const goBack = useCallback(
    (after?: () => Promise<unknown>) => {
      trace("goBack", { wide });
      if (wide) {
        closeNote();
        void after?.();
        return;
      }
      const nav = currentNav();
      if (nav?.screen === "list" && nav.note) {
        pendingBack.current = { kind: "note", after };
        history.back();
        return;
      }
      animateClose(after);
    },
    [wide, closeNote, animateClose],
  );

  const open = useCallback(
    (id: string) => {
      trace("open", { note: id.slice(0, 8), wide });
      if (wide) select(id);
      else void viewTransition("push", () => flushSync(() => select(id)));
    },
    [wide, select],
  );

  const reveal = useCallback(
    (id: string, home: Scope) => {
      if (wide && !visible.some((n) => n.id === id)) {
        flushSync(() => {
          setQuery("");
          setScope(home);
          setScreen("list");
        });
        if (!sidebar) replaceNav({ screen: "list", scope: home });
      }
      open(id);
    },
    [open, wide, visible, sidebar],
  );

  const homeOf = useCallback(
    (note: LocalNote): Scope => (note.kind === "inspiration" ? { kind: "board" } : { kind: "folder", id: folderOf(note, liveIds) }),
    [liveIds],
  );

  const openLink = useCallback(
    async (title: string, folderId: string | null) => {
      const key = linkKey(title);
      const target = all
        .filter((n) => n.deletedAt === null && linkKey(noteTitle(n.body)) === key)
        .reduce<LocalNote | undefined>((best, n) => (!best || n.editedAt > best.editedAt ? n : best), undefined);
      if (target) return reveal(target.id, homeOf(target));
      const id = await createNote(title.trim(), folderId);
      justCreated.current = id;
      reveal(id, { kind: "folder", id: folderId });
    },
    [all, reveal, homeOf],
  );

  const openBacklink = useCallback(
    (id: string) => {
      const note = all.find((n) => n.id === id);
      if (note) reveal(id, homeOf(note));
    },
    [all, reveal, homeOf],
  );

  const backlinks = useMemo(() => {
    const current = all.find((n) => n.id === selectedId);
    const key = current ? linkKey(noteTitle(current.body)) : "";
    if (!key) return [];
    return all
      .filter((n) => n.id !== selectedId && n.deletedAt === null && n.body.includes("[") && linkTargets(n.body).includes(key))
      .map((n) => ({ id: n.id, title: noteTitle(n.body) }));
  }, [all, selectedId]);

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
          trace("io", { view: entry.target === note ? "note" : "list", ratio: Math.round(entry.intersectionRatio * 100) / 100, settled: settledOnNote.current });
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
    const nav = currentNav();
    if (wide) {
      if (nav?.screen === "list" && nav.note) {
        pendingBack.current = { kind: "silent" };
        history.back();
      }
    } else if (selectedRef.current && !(nav?.screen === "list" && nav.note)) {
      pushNav({ screen: "list", scope: scopeRef.current, note: selectedRef.current });
    }
  }, [wide]);

  useEffect(() => {
    const nav = currentNav();
    if (!nav) replaceNav(screenRef.current === "list" ? { screen: "list", scope: scopeRef.current } : { screen: "folders" });
    else if (nav.screen === "list" && nav.note) replaceNav({ screen: "list", scope: nav.scope });
  }, []);

  const animateCloseRef = useRef(animateClose);
  animateCloseRef.current = animateClose;
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const nav = parseNav(event.state) ?? { screen: "folders" };
      const pending = pendingBack.current;
      pendingBack.current = null;
      trace("nav", { to: nav.screen, note: nav.screen === "list" ? (nav.note?.slice(0, 8) ?? null) : null, pending: pending?.kind ?? null });
      if (pending?.kind === "silent") return;
      const narrow = !matchMedia(WIDE_QUERY).matches;
      const target = nav.screen === "list" ? (nav.note ?? null) : null;
      if (narrow && selectedRef.current && target !== selectedRef.current) {
        if (pending?.kind === "note") animateCloseRef.current(pending.after);
        else {
          stack.current?.scrollTo({ left: 0, behavior: "instant" });
          flushSync(closeNote);
        }
      }
      if (nav.screen === "folders") {
        if (screenRef.current === "folders") return;
        const apply = () =>
          flushSync(() => {
            setQuery("");
            setScreen("folders");
          });
        if (pending?.kind === "folders") void viewTransition("mode-out", apply);
        else apply();
        return;
      }
      if (screenRef.current !== "list" || !sameScope(scopeRef.current, nav.scope)) {
        flushSync(() => {
          setQuery("");
          setScope(nav.scope);
          setScreen("list");
        });
        listView.current?.querySelector<HTMLElement>(".list-pane")?.scrollTo({ top: 0, behavior: "instant" });
      }
      if (!narrow || !target || target === selectedRef.current) return;
      if (allRef.current.some((n) => n.id === target)) flushSync(() => setSelectedId(target));
      else replaceNav({ screen: "list", scope: nav.scope });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [closeNote]);

  useEffect(() => {
    if (!wide || !selectedId) return;
    if (visible.some((n) => n.id === selectedId)) return;
    if (selectedId === justCreated.current && !all.some((n) => n.id === selectedId)) return;
    setSelectedId(null);
  }, [wide, visible, selectedId, all]);

  useEffect(() => {
    if (wide || trashMode || !selectedId) return;
    if (all.find((n) => n.id === selectedId)?.deletedAt) goBack();
  }, [wide, trashMode, selectedId, all, goBack]);

  const listChange = (change: () => Promise<unknown>) =>
    viewTransition("list", async () => {
      const committed = nextListCommit();
      await change();
      await committed;
    });

  const resetListScroll = () => listView.current?.querySelector<HTMLElement>(".list-pane")?.scrollTo({ top: 0, behavior: "instant" });

  const openScope = (next: Scope) => {
    if (selectedRef.current) void discardIfEmpty(selectedRef.current);
    const fromFolders = screenRef.current === "folders";
    const apply = () => {
      flushSync(() => {
        setSelectedId(null);
        setEmptyOpen(false);
        setExpanded(false);
        setQuery("");
        setScope(next);
        setScreen("list");
      });
      resetListScroll();
    };
    if (sidebar) {
      void viewTransition("list", apply);
      return;
    }
    if (fromFolders) pushNav({ screen: "list", scope: next });
    else replaceNav({ screen: "list", scope: next });
    void viewTransition("mode-in", apply);
  };

  const backToFolders = () => {
    if (selectedRef.current) void discardIfEmpty(selectedRef.current);
    if (currentNav()?.screen === "list") {
      pendingBack.current = { kind: "folders" };
      history.back();
      return;
    }
    replaceNav({ screen: "folders" });
    void viewTransition("mode-out", () => {
      flushSync(() => {
        setSelectedId(null);
        setQuery("");
        setScreen("folders");
      });
    });
  };

  useEffect(() => {
    traceState({ screen: showFolders ? "folders" : "list", note: selectedId?.slice(0, 8) ?? null, scope: scope.kind, wide, sidebar });
  }, [showFolders, selectedId, scope.kind, wide, sidebar]);

  const compose = async (kind: NoteKind = "note") => {
    if (boardMode && kind !== "list") {
      setAddAnchor(null);
      setAddOpen(true);
      return;
    }
    const folderId = scope.kind === "folder" && !showFolders ? scope.id : null;
    if (trashMode || showFolders || boardMode || proposalsMode || ideasMode) {
      const next: Scope = folderId === null && folders.length ? { kind: "folder", id: null } : ALL;
      if (!sidebar) {
        if (showFolders) pushNav({ screen: "list", scope: next });
        else replaceNav({ screen: "list", scope: next });
      }
      scopeRef.current = next;
      setScope(next);
      setScreen("list");
    }
    setQuery("");
    const id = await createNote("", folderId, kind);
    justCreated.current = id;
    open(id);
    if (journal) resetListScroll();
  };
  const composeRef = useRef(compose);
  composeRef.current = compose;
  const visibleRef = useRef(visible);
  visibleRef.current = journal?.listed ?? visible;
  const selectRefFn = useRef(select);
  selectRefFn.current = select;

  const dropToBoard = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      try {
        const { markdown } = await filesToMarkdown(files);
        await createNote(markdown, null, "inspiration");
        showToast("Dodano do Inspiracji");
      } catch (error) {
        setDropError(error instanceof FileTooLargeError ? `${error.fileName} ma ponad 50 MB` : "Nie udało się dodać pliku");
      }
    },
    [showToast],
  );

  const dropToFolder = useCallback(
    async (folderId: string | null, files: File[], openAfter: boolean, extraTag?: string) => {
      if (!files.length) return;
      try {
        const { markdown } = await filesToMarkdown(files);
        const body = extraTag ? `${markdown}\n\n#${extraTag}` : markdown;
        const id = await createNote(body, folderId, "note");
        if (openAfter) {
          justCreated.current = id;
          open(id);
        }
        showToast(openAfter ? "Utworzono notatkę" : "Dodano do folderu");
      } catch (error) {
        setDropError(error instanceof FileTooLargeError ? `${error.fileName} ma ponad 50 MB` : "Nie udało się dodać pliku");
      }
    },
    [open, showToast],
  );

  const appendFilesToOpenNote = useCallback(
    async (noteId: string, files: File[]) => {
      if (!files.length) return;
      try {
        await flushDraft();
        const { markdown } = await filesToMarkdown(files);
        await change(noteId, (note) => {
          const nextBody = appendBlock(note.body, markdown);
          if (nextBody.length > MAX_BODY) return null;
          return { body: nextBody, tags: extractTags(nextBody), editedAt: Date.now() };
        });
        showToast("Dodano do notatki");
      } catch (error) {
        setDropError(error instanceof FileTooLargeError ? `${error.fileName} ma ponad 50 MB` : "Nie udało się dodać pliku");
      }
    },
    [showToast],
  );

  const handleSidebarDrop = useCallback(
    (target: DropTarget, files: File[]) => {
      if (target.kind === "board") void dropToBoard(files);
      else void dropToFolder(target.id, files, false);
    },
    [dropToBoard, dropToFolder],
  );

  const handleNoteListDrop = useCallback(
    (files: File[]) => {
      const folderId = scopeRef.current.kind === "folder" ? scopeRef.current.id : null;
      const tag = scopeRef.current.kind === "tag" ? scopeRef.current.tag : undefined;
      void dropToFolder(folderId, files, wide, tag);
    },
    [dropToFolder, wide],
  );

  const pasteHandlerRef = useRef<(event: ClipboardEvent) => void>(() => {});
  pasteHandlerRef.current = (event) => {
    if (event.defaultPrevented) return;
    if (document.querySelector("dialog[open]")) return;
    if (event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable='true']")) return;
    const inFolders = !sidebar && screenRef.current === "folders";
    if (inFolders) return;
    const activeScope = scopeRef.current;
    const files = clipboardFiles(event.clipboardData);
    if (files.length > 0) {
      if (allRef.current.some((n) => n.id === selectedRef.current && n.kind === "gallery")) return;
      if (activeScope.kind === "board") {
        event.preventDefault();
        if (selectedRef.current) void appendFilesToOpenNote(selectedRef.current, files);
        else void dropToBoard(files);
      } else if (
        activeScope.kind !== "trash" &&
        activeScope.kind !== "proposals" &&
        activeScope.kind !== "ideas"
      ) {
        event.preventDefault();
        if (selectedRef.current) {
          void appendFilesToOpenNote(selectedRef.current, files);
        } else {
          const folderId = activeScope.kind === "folder" ? activeScope.id : null;
          const tag = activeScope.kind === "tag" ? activeScope.tag : undefined;
          void dropToFolder(folderId, files, true, tag);
        }
      }
      return;
    }
    if (activeScope.kind === "board" && !selectedRef.current) {
      const text = event.clipboardData?.getData("text").trim() ?? "";
      const url = normalizeLink(text);
      if (!url) return;
      event.preventDefault();
      void createNote(`<${url}>`, null, "inspiration").then(() => showToast("Dodano link"));
    }
  };

  useEffect(() => {
    const preventFileDrag = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const onPaste = (event: ClipboardEvent) => pasteHandlerRef.current(event);
    window.addEventListener("dragover", preventFileDrag);
    window.addEventListener("drop", preventFileDrag);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragover", preventFileDrag);
      window.removeEventListener("drop", preventFileDrag);
      document.removeEventListener("paste", onPaste);
    };
  }, []);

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
      } else if (mod && event.altKey && (event.code === "KeyN" || event.code === "KeyL")) {
        event.preventDefault();
        void composeRef.current(event.code === "KeyL" ? "list" : "note");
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
        !event.altKey && !document.querySelector("dialog[open], :popover-open") &&
        !mod &&
        (!typing || event.target === searchRef.current) &&
        matchMedia(WIDE_QUERY).matches &&
        scopeRef.current.kind !== "proposals" &&
        scopeRef.current.kind !== "ideas"
      ) {
        const list = visibleRef.current;
        if (!list.length) return;
        event.preventDefault();
        const index = list.findIndex((n) => n.id === selectedRef.current);
        const next = Math.min(Math.max(index + (event.key === "ArrowDown" ? 1 : -1), 0), list.length - 1);
        selectRefFn.current(list[next].id);
        requestAnimationFrame(() => document.querySelector('.list-view [aria-current="true"]')?.scrollIntoView({ block: "nearest" }));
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

  const move = (id: string, folderId: string | null) => {
    const follow = wide && id === selectedRef.current && scope.kind === "folder";
    void listChange(async () => {
      await moveToFolder(id, folderId);
      if (follow) flushSync(() => setScope({ kind: "folder", id: folderId }));
    });
  };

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

  const removeFolder = (id: string) => {
    const folder = folders.find((f) => f.id === id);
    const count = counts.byFolder.get(id) ?? 0;
    setConfirm({
      title: `Usunąć „${folder?.name ?? ""}”?`,
      message: count ? `${plural(count, "notatka trafi", "notatki trafią", "notatek trafi")} do Ostatnio usuniętych` : "Folder jest pusty",
      action: "Usuń",
      run: () => {
        const selected = selectedRef.current ? all.find((n) => n.id === selectedRef.current) : undefined;
        if (selected && selected.folderId === id) setSelectedId(null);
        void deleteFolder(id);
      },
    });
  };

  const saveName = async (name: string) => {
    const dialog = nameDialog;
    if (!dialog) return;
    if (dialog.kind === "rename") {
      await renameFolder(dialog.id, name);
      return;
    }
    const id = await createFolder(name);
    if (dialog.moveNote) move(dialog.moveNote, id);
  };

  const alertOffline = (message: string) =>
    setConfirm({ title: "Nie udało się", message, action: "", run: () => undefined });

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

  const showNote = selectedId !== null || (wide && !fullPaneMode);
  const isExpanded = wide && expanded && selectedId !== null && !fullPaneMode;
  const canFold = sidebar && selectedId !== null && !fullPaneMode && !trashMode;
  const folded = canFold && !foldersOpen;
  const moving = moveFor ? all.find((n) => n.id === moveFor) : undefined;
  const renaming = nameDialog?.kind === "rename" ? folders.find((f) => f.id === nameDialog.id) : undefined;
  const folderList = (inSidebar: boolean) => (
    <FolderList
      onFold={canFold && inSidebar ? () => setFoldersOpen(false) : undefined}
      wide={wide}
      sidebar={inSidebar}
      scope={inSidebar ? scope : null}
      folders={folderItems}
      allCount={counts.live}
      defaultCount={counts.byFolder.get(null) ?? 0}
      trashCount={counts.trash}
      boardCount={counts.board}
      proposals={proposals}
      tags={tags}
      onOpen={openScope}
      onSettings={() => setSettingsOpen(true)}
      onCreate={() => setNameDialog({ kind: "create", moveNote: null })}
      onRename={(id) => setNameDialog({ kind: "rename", id })}
      onDelete={removeFolder}
      onDropFiles={inSidebar ? handleSidebarDrop : undefined}
      onResetDemo={IS_DEMO ? () => void resetDemo() : undefined}
    />
  );

  return (
    <div
      className="app"
      data-layout={wide ? "wide" : "narrow"}
      data-sidebar={sidebar ? "" : undefined}
      data-board={wide && boardMode ? (selectedId === null ? "grid" : "split") : undefined}
      data-view={wide && (proposalsMode || ideasMode) ? "full" : undefined}
      data-expanded={isExpanded ? "" : undefined}
      data-folded={folded ? "" : undefined}
    >
      <div className="status-strip" aria-hidden="true" />
      <div className="stack" ref={stack}>
        {sidebar && (
          <aside className="stack-view folder-view">
            {folded && (
              <div className="folder-rail">
                <button type="button" className="folder-reveal" aria-expanded="false" title="Rozwiń foldery" onClick={() => setFoldersOpen(true)}>
                  <FolderIcon />
                  Foldery
                  <ChevronIcon />
                </button>
                <nav className="folder-shortcuts" aria-label="Skróty folderów">
                  {shortcuts.map(({ id, name, count }) => (
                    <button type="button" className="folder-quick" key={id ?? "default"} aria-label={name} title={name}
                      style={{ flexGrow: Math.sqrt(count + 1) }}
                      aria-current={scope.kind === "folder" && scope.id === id ? "true" : undefined}
                      onClick={() => openScope({ kind: "folder", id })}>
                      <span className="treemap-count">{count}</span>
                      <span className="treemap-name">{name}</span>
                    </button>
                  ))}
                </nav>
                <button type="button" className="icon-button" aria-label="Ustawienia" title="Ustawienia" onClick={() => setSettingsOpen(true)}>
                  <SettingsIcon />
                </button>
              </div>
            )}
            {folderList(true)}
          </aside>
        )}
        <section className="stack-view list-view" ref={listView} inert={!wide && selectedId !== null ? true : undefined}>
          {showFolders && !searching ? (
            folderList(false)
          ) : listScope.kind === "proposals" ? (
            <ProposalsView
              backLabel={sidebar ? null : "Foldery"}
              onBack={backToFolders}
              onToast={showToast}
            />
          ) : listScope.kind === "ideas" ? (
            <IdeasView
              searchRef={searchRef}
              backLabel={sidebar ? null : "Foldery"}
              query={query}
              onQuery={setQuery}
              onBack={backToFolders}
              onOpenInspiration={(noteId) => {
                const existing = all.find((n) => n.id === noteId && n.deletedAt === null);
                if (existing) reveal(noteId, { kind: "board" });
                else openScope({ kind: "board" });
              }}
              onToast={showToast}
            />
          ) : listScope.kind === "board" ? (
            <Board
              searchRef={searchRef}
              title={title}
              backLabel={sidebar ? null : "Foldery"}
              notes={visible}
              selectedId={selectedId}
              query={query}
              onQuery={setQuery}
              onBack={backToFolders}
              onOpen={open}
              onAdd={(anchor) => {
                setAddAnchor(anchor);
                setAddOpen(true);
              }}
              onDropFiles={(files) => void dropToBoard(files)}
              onTogglePin={(note) => togglePin(note.id, !note.pinned)}
              onTrash={trashNote}
            />
          ) : (
            <NoteList
              onPrivacy={togglePrivacy}
              previews={previews}
              journal={journal}
              emptyOpen={emptyOpen}
              onToggleEmpty={() => setEmptyOpen((open) => !open)}
              order={order}
              onOrder={orderKey && savedOrder?.key === orderKey ? (next) => {
                void setMeta(orderKey, JSON.stringify(next)).catch(() => showToast("Nie udało się zapisać kolejności"));
              } : undefined}
              searchRef={searchRef}
              scope={listScope}
              title={title}
              backLabel={sidebar || showFolders ? null : "Foldery"}
              notes={visible}
              selectedId={selectedId}
              query={query}
              onQuery={setQuery}
              onBack={backToFolders}
              onOpen={open}
              onCompose={() => void compose()}
              onTogglePin={(note) => togglePin(note.id, !note.pinned)}
              onTrash={trashNote}
              onMove={setMoveFor}
              onRestore={restore}
              onPurge={purge}
              onEmptyTrash={emptyTrash}
              onDropFiles={handleNoteListDrop}
            />
          )}
          <ListFooter
            count={showFolders || fullPaneMode ? null : !trashMode
              ? plural(visible.length, "strona", "strony", "stron")
              : plural(visible.length, "notatka", "notatki", "notatek")}
            sync={statusText(status, pendingCount)}
            query={query}
            onQuery={setQuery}
            onCompose={(trashMode || proposalsMode || ideasMode) && !showFolders ? null : () => void compose()}
            addLabel={boardMode ? "Dodaj inspirację" : null}
          />
          <div className="stack-dim" aria-hidden="true" />
        </section>
        {showNote && (
          <section className="stack-view note-view" ref={noteView}>
            <NotePane
              onPrivacy={togglePrivacy}
              noteId={selectedId}
              initial={all.find((n) => n.id === selectedId)}
              trash={trashMode}
              backLabel={title}
              expanded={isExpanded}
              onToggleExpand={() => setExpanded((value) => !value)}
              onToast={showToast}
              onBack={() => goBack()}
              onTogglePin={togglePin}
              onTrash={trashNote}
              onMove={setMoveFor}
              onRestore={restore}
              onPurge={purge}
              onHistory={setHistoryFor}
              createLabel={boardMode ? "Dodaj inspirację" : null}
              onCreate={trashMode || (searching && visible.length > 0) ? undefined : () => void compose()}
              onCompose={trashMode ? undefined : () => void compose()}
              onDropNew={trashMode ? undefined : handleNoteListDrop}
              onTag={(tag) => {
                const next: Scope = { kind: "tag", tag };
                const unchanged = sameScope(next, scope) && !query && !showFolders;
                setQuery("");
                if (wide) {
                  if (!unchanged) openScope(next);
                } else if (unchanged) goBack();
                else
                  goBack(async () => {
                    setScope(next);
                    setScreen("list");
                    replaceNav({ screen: "list", scope: next });
                  });
              }}
              onLink={(title, folderId) => void openLink(title, folderId)}
              onOpenNote={openBacklink}
              backlinks={backlinks}
            />
          </section>
        )}
      </div>
      <HistoryDialog noteId={historyFor} onClose={() => setHistoryFor(null)} />
      <AddInspiration
        open={addOpen}
        anchor={addAnchor}
        onClose={() => setAddOpen(false)}
        onCreated={(id, edit) => {
          if (!edit) return;
          justCreated.current = id;
          open(id);
        }}
      />
      <SettingsDialog
        open={settingsOpen}
        wide={wide}
        onClose={() => setSettingsOpen(false)}
        onIdeas={() => {
          setSettingsOpen(false);
          openScope({ kind: "ideas" });
        }}
        onLogout={IS_DEMO ? () => void resetDemo() : logout}
      />
      <MoveDialog
        open={moveFor !== null}
        folders={folders}
        current={moving ? folderOf(moving, liveIds) : null}
        onMove={(folderId) => moveFor && move(moveFor, folderId)}
        onCreate={() => {
          const id = moveFor;
          setMoveFor(null);
          setNameDialog({ kind: "create", moveNote: id });
        }}
        onClose={() => setMoveFor(null)}
      />
      <FolderNameDialog
        open={nameDialog !== null}
        title={nameDialog?.kind === "rename" ? "Zmień nazwę" : "Nowy folder"}
        initial={renaming?.name ?? ""}
        onSave={(name) => void saveName(name)}
        onClose={() => setNameDialog(null)}
      />
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        action={confirm?.action ?? ""}
        onConfirm={() => confirm?.run()}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={dropError !== null}
        title="Nie można dodać pliku"
        message={dropError ?? ""}
        action=""
        onConfirm={() => {}}
        onClose={() => setDropError(null)}
      />
      {toast && (
        <div key={toast.id} className="toast app-toast" role="status" onAnimationEnd={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
