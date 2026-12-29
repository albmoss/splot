import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { EditorState } from "@tiptap/pm/state";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  convertPageContent,
  currentPageType,
  PAGE_TYPE_LABELS,
  PAGE_TYPE_ORDER,
  type PageTargetType,
} from "../../shared/pageConvert.ts";
import { isStructuredKind } from "../../shared/pages.ts";
import { extractTags, MAX_BODY, pageContent, privateBody, noteTitle, shareText, taskProgress } from "../../shared/text.ts";
import type { NoteKind } from "../../shared/types.ts";
import { db, mergeNote, type LocalNote } from "../lib/db.ts";
import { hasDraft, writeDraft } from "../lib/draft.ts";
import { fullDate } from "../lib/format.ts";
import { change, flushDraft, stepPageHistory } from "../lib/notes.ts";
import { matchesPage, originalView } from "../lib/pageHistory.ts";
import { sync } from "../lib/sync.ts";
import { addFiles, canReadImageClipboard, clipboardFiles, FileTooLargeError, noteFiles, readClipboardImages } from "../lib/files.ts";
import { setMoveChecked, useMoveChecked, useNoteAppearance } from "../lib/prefs.ts";
import { editorExtensions, IMAGE_OPEN_EVENT, LINK_TAP_EVENT, markdownSignature, moveCheckedDown, setEditorKind, TAG_TAP_EVENT } from "./editor.ts";
import { FeedPage } from "./FeedPage.tsx";
import { GalleryPage } from "./GalleryPage.tsx";
import {
  AttachIcon,
  BackIcon,
  CheckIcon,
  ChecklistIcon,
  ChevronIcon,
  CloseIcon,
  CopyIcon,
  FeedIcon,
  FolderIcon,
  GalleryIcon,
  HistoryIcon,
  LockIcon,
  MaximizeIcon,
  MinimizeIcon,
  MoreIcon,
  NoteIcon,
  OrderIcon,
  PanelsIcon,
  PasteIcon,
  PinIcon,
  PlusIcon,
  RedoIcon,
  RestoreIcon,
  ShareIcon,
  TableIcon,
  TrashIcon,
  UndoIcon,
  UnpinIcon,
} from "./icons.tsx";
import { EmptyCreate } from "./EmptyCreate.tsx";
import { FormatBar } from "./FormatBar.tsx";
import { ImageViewer } from "./ImageViewer.tsx";
import { ConfirmDialog } from "./Modal.tsx";
import { PanelsPage } from "./PanelsPage.tsx";
import { TableControls } from "./TableControls.tsx";

const SAVE_DELAY = 350;

function typeIcon(type: PageTargetType) {
  switch (type) {
    case "note":
      return <NoteIcon />;
    case "list":
      return <ChecklistIcon />;
    case "table":
      return <TableIcon />;
    case "panels":
      return <PanelsIcon />;
    case "feed":
      return <FeedIcon />;
    case "gallery":
      return <GalleryIcon />;
  }
}

function isStarterBody(body: string): boolean {
  const nonEmpty = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/&nbsp;|&#160;/g, "").trim())
    .filter(Boolean);
  if (nonEmpty.length === 0) return true;
  if (nonEmpty.length > 1) return false;
  return !/^(?:\||!\[|[-*+]\s+\[[ xX]\]|>\s|```)/.test(nonEmpty[0]!);
}

const canShare = typeof navigator.share === "function";

function shareNote(markdown: string, files: File[]) {
  const data: ShareData = { title: noteTitle(markdown), text: shareText(markdown) };
  if (files.length > 0 && navigator.canShare?.({ files })) data.files = files;
  return navigator.share(data).catch(() => {});
}

function clipboardHtml(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const item of doc.querySelectorAll<HTMLElement>("li[data-checked]")) {
    item.querySelector(":scope > label")?.remove();
    (item.querySelector("p") ?? item).prepend(item.dataset.checked === "true" ? "☑ " : "☐ ");
  }
  for (const list of doc.querySelectorAll<HTMLElement>('ul[data-type="taskList"]')) list.style.listStyle = "none";
  for (const img of doc.querySelectorAll("img")) img.remove();
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a[href^="/api/files/"]')) link.replaceWith(link.textContent ?? "");
  return doc.body.innerHTML;
}

async function copyNote(editor: Editor) {
  const text = shareText(editor.getMarkdown());
  if (typeof ClipboardItem === "function" && navigator.clipboard.write) {
    try {
      const html = clipboardHtml(editor.getHTML());
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
      return;
    } catch {}
  }
  await navigator.clipboard.writeText(text);
}

function loadDocument(editor: Editor, body: string) {
  editor.commands.setContent(body, { contentType: "markdown", emitUpdate: false });
  const { schema, doc, plugins } = editor.state;
  editor.view.updateState(EditorState.create({ schema, doc, plugins }));
}

function replaceKeepingCaret(editor: Editor, markdown: string, scroller: HTMLElement | null) {
  const { $from } = editor.state.selection;
  const anchorText = $from.parent.textContent;
  const offset = $from.parentOffset;
  const blockStarts: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    blockStarts.push(pos + 1);
    return false;
  });
  const anchorIndex = blockStarts.indexOf($from.start());
  const scrollTop = scroller?.scrollTop ?? 0;
  editor.chain().setMeta("addToHistory", false).setContent(markdown, { contentType: "markdown", emitUpdate: false }).run();
  let target: number | null = null;
  let distance = Infinity;
  let index = 0;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.textContent === anchorText && Math.abs(index - anchorIndex) < distance) {
      distance = Math.abs(index - anchorIndex);
      target = pos + 1 + Math.min(offset, node.content.size);
    }
    index++;
    return false;
  });
  const max = editor.state.doc.content.size;
  editor.commands.setTextSelection(target ?? Math.min($from.pos, max));
  if (scroller) scroller.scrollTop = scrollTop;
}

interface NotePaneProps {
  noteId: string | null;
  initial?: LocalNote;
  trash: boolean;
  backLabel: string;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onToast?: (text: string) => void;
  onBack: () => void;
  onPrivacy: (id: string, enabled: boolean) => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  onMove: (id: string) => void;
  onTrash: (id: string) => void;
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
  onHistory: (id: string) => void;
  onTag: (tag: string) => void;
  onLink?: (title: string, folderId: string | null) => void;
  onOpenNote?: (id: string) => void;
  backlinks?: { id: string; title: string }[];
  onCreate?: () => void;
  onCompose?: () => void;
  onDropNew?: (files: File[]) => void;
  createLabel?: string | null;
}

export function NotePane({
  noteId,
  initial,
  trash,
  backLabel,
  expanded,
  onToggleExpand,
  onToast,
  onBack,
  onPrivacy,
  onTogglePin,
  onTrash,
  onMove,
  onRestore,
  onPurge,
  onHistory,
  onTag,
  onLink,
  onOpenNote,
  backlinks,
  onCreate,
  onCompose,
  onDropNew,
  createLabel,
}: NotePaneProps) {
  const live = useLiveQuery(() => (noteId ? db.notes.get(noteId) : undefined), [noteId]);
  const note = live?.id === noteId ? live : initial?.id === noteId ? initial : undefined;
  const isPrivate = note?.tags.includes("prywatne") ?? false;
  const structured = Boolean(note && isStructuredKind(note.kind));
  const appearance = useNoteAppearance();
  const moveChecked = useMoveChecked();
  const loadedId = useRef<string | null>(null);
  const lastBody = useRef("");
  const timer = useRef<number | undefined>(undefined);
  const kind = useRef(note?.kind ?? "note");
  const scroller = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const typeMenu = useRef<HTMLDivElement>(null);
  const typeTriggerRect = useRef<DOMRect | null>(null);
  const flushTitleRef = useRef<(() => void) | null>(null);
  const pendingStructured = useRef<Promise<void> | null>(null);
  const shareFiles = useRef<File[]>([]);
  const [focused, setFocused] = useState(false);
  const [liveBody, setLiveBody] = useState("");
  const [liveKind, setLiveKind] = useState<NoteKind>(note?.kind ?? "note");
  const [convertedListId, setConvertedListId] = useState<string | null>(null);
  const [lossy, setLossy] = useState<string | null>(null);
  const tasks = useMemo(() => taskProgress(structured ? "" : liveBody), [structured, liveBody]);
  const [unlocked, setUnlocked] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ src: string; alt: string } | null>(null);
  const [toast, setToast] = useState(0);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const attachRef = useRef<(files: File[], at?: number) => void>(() => {});
  const setScroller = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    setScrollEl(el);
  }, []);

  const flush = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    void flushDraft();
  };

  const extensions = useMemo(() => editorExtensions("Nowa strona"), []);
  const editor = useEditor({
    extensions,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: "note-editor",
        "aria-label": "Treść notatki",
        autocapitalize: "sentences",
        spellcheck: "true",
      },
      handlePaste: (_view, event) => {
        const files = clipboardFiles(event.clipboardData);
        if (!files.length) return false;
        event.preventDefault();
        attachRef.current(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (moved || !files.length) return false;
        event.preventDefault();
        attachRef.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      const id = loadedId.current;
      if (!id || !transaction.docChanged) return;
      const body = ed.getMarkdown();
      lastBody.current = body;
      setLiveBody(body);
      writeDraft(id, body);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DELAY);
    },
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      flush();
    },
  });

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const locked = trash || (lossy !== null && lossy === noteId && unlocked !== noteId);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!locked, false);
  }, [editor, locked]);

  const onTagRef = useRef(onTag);
  onTagRef.current = onTag;
  const onLinkRef = useRef(onLink);
  onLinkRef.current = onLink;
  const folderRef = useRef<string | null>(null);
  folderRef.current = note?.folderId ?? null;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    const onTagTap = (event: Event) => onTagRef.current((event as CustomEvent<string>).detail);
    const onLinkTap = (event: Event) => {
      flush();
      onLinkRef.current?.((event as CustomEvent<string>).detail, folderRef.current);
    };
    const onImage = (event: Event) => setViewer((event as CustomEvent<{ src: string; alt: string }>).detail);
    dom.addEventListener(TAG_TAP_EVENT, onTagTap);
    dom.addEventListener(LINK_TAP_EVENT, onLinkTap);
    dom.addEventListener(IMAGE_OPEN_EVENT, onImage);
    return () => {
      dom.removeEventListener(TAG_TAP_EVENT, onTagTap);
      dom.removeEventListener(LINK_TAP_EVENT, onLinkTap);
      dom.removeEventListener(IMAGE_OPEN_EVENT, onImage);
    };
  }, [editor]);

  attachRef.current = async (files, at) => {
    const id = loadedId.current;
    if (!id || !editor || editor.isDestroyed || !editor.isEditable) return;
    try {
      const items = await addFiles(files);
      if (loadedId.current !== id || editor.isDestroyed || !editor.isEditable) return;
      const content = items.map((item) =>
        item.image
          ? { type: "paragraph", content: [{ type: "image", attrs: { src: item.src, alt: item.name } }] }
          : { type: "paragraph", content: [{ type: "text", text: item.name, marks: [{ type: "link", attrs: { href: item.src } }] }] },
      );
      const chain = editor.chain().focus();
      (at === undefined ? chain.insertContent(content) : chain.insertContentAt(at, content)).run();
      sync.schedule();
    } catch (error) {
      if (loadedId.current !== id || editor.isDestroyed) return;
      setAttachError(error instanceof FileTooLargeError ? `${error.fileName} ma ponad 50 MB.` : "Nie udało się dodać pliku.");
    }
  };
  const attach = (files: File[]) => attachRef.current(files);

  const pastePhoto = async () => {
    const id = loadedId.current;
    if (!id || !editor?.isEditable) return;
    try {
      const files = await readClipboardImages();
      if (loadedId.current !== id || editor.isDestroyed || !editor.isEditable) return;
      if (files.length) attach(files);
      else setAttachError("Brak zdjęcia w schowku");
    } catch {
      if (loadedId.current === id && !editor.isDestroyed) setAttachError("Schowek niedostępny");
    }
  };

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (loadedId.current && loadedId.current !== noteId) {
      flush();
      loadedId.current = null;
    }
    if (!note) {
      if (noteId === null) {
        editor.commands.clearContent(false);
        setLiveBody("");
      }
      return;
    }
    if (isStructuredKind(note.kind)) {
      if (loadedId.current) {
        flush();
        loadedId.current = null;
      }
      setLossy(null);
      return;
    }
    const content = pageContent(note.body);
    if (loadedId.current !== note.id) {
      loadedId.current = note.id;
      lastBody.current = content;
      setLiveBody(content);
      kind.current = note.kind;
      setEditorKind(editor, note.kind);
      loadDocument(editor, content);
      setLossy(markdownSignature(editor.getMarkdown()) === markdownSignature(content) ? null : note.id);
      editor.commands.setTextSelection(0);
      if (scroller.current) scroller.current.scrollTop = 0;
      if (!content && !trash) editor.commands.focus("end", { scrollIntoView: false });
      return;
    }
    if (kind.current !== note.kind) {
      kind.current = note.kind;
      setEditorKind(editor, note.kind);
      editor.view.dispatch(editor.state.tr);
    }
    if (note.incoming) {
      const markdown = editor.markdown;
      const normalize = (text: string) => (markdown ? markdown.serialize(markdown.parse(text)) : text);
      const local = content === note.body ? editor.getMarkdown() : privateBody(editor.getMarkdown());
      const next = mergeNote(note, note.incoming, local, normalize);
      if (next.body !== local) replaceKeepingCaret(editor, pageContent(next.body), scroller.current);
      lastBody.current = pageContent(next.body);
      setLiveBody(pageContent(next.body));
      writeDraft(note.id, next.body);
      void db.notes.put(next).then(() => {
        flush();
        sync.schedule();
      });
      return;
    }
    if (content !== lastBody.current && !hasDraft(note.id)) {
      lastBody.current = content;
      setLiveBody(content);
      if (editor.getMarkdown() === content) return;
      replaceKeepingCaret(editor, content, scroller.current);
    }
  }, [editor, note, noteId, trash]);

  useEffect(() => {
    document.title = note ? noteTitle(note.body) || "Nowa strona" : "Splot";
    return () => {
      document.title = "Splot";
    };
  }, [note]);

  const closeMenu = () => menu.current?.hidePopover();

  useEffect(() => {
    dragDepth.current = 0;
    setDragging(false);
  }, [noteId, trash]);

  const hasFiles = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes("Files");

  const handleStructuredBody = useCallback(
    (nextBody: string) => {
      if (!noteId || trash) return;
      if ((isPrivate ? privateBody(nextBody) : nextBody).length > MAX_BODY) {
        onToast?.("Brak miejsca na stronie");
        return;
      }
      const p = change(noteId, (current) =>
        current.body === nextBody
          ? null
          : { body: nextBody, tags: extractTags(nextBody), editedAt: Date.now() },
      );
      pendingStructured.current = p;
      void p.finally(() => {
        if (pendingStructured.current === p) pendingStructured.current = null;
      });
    },
    [noteId, trash, onToast, isPrivate],
  );

  useEffect(() => {
    if (note) setLiveKind(note.kind);
  }, [note?.id, note?.kind]);

  useEffect(() => setConvertedListId(null), [noteId]);

  const activeType: PageTargetType = note
    ? currentPageType({ kind: structured ? note.kind : liveKind, body: structured ? note.body : liveBody })
    : "note";
  const canSwitchType = Boolean(!trash && note && note.kind !== "inspiration" && !locked);

  const history = useLiveQuery(() => noteId ? db.pageHistory.get(noteId) : undefined, [noteId]);
  const currentHistory = note && history?.id === note.id && matchesPage(history, note) ? history : null;
  const drafting = Boolean(noteId && hasDraft(noteId));
  const canUndo = drafting || Boolean(currentHistory && currentHistory.cursor > 0);
  const canRedo = !drafting && Boolean(currentHistory && currentHistory.cursor + 1 < currentHistory.frames.length);
  const historyBusy = useRef(false);

  const flushPage = useCallback(async () => {
    if (structured) {
      flushTitleRef.current?.();
      await pendingStructured.current;
    } else {
      clearTimeout(timer.current);
      timer.current = undefined;
      await flushDraft();
    }
  }, [structured]);

  const stepHistory = useCallback(async (direction: -1 | 1) => {
    if (!noteId || trash || historyBusy.current) return;
    historyBusy.current = true;
    try {
      await flushPage();
      await stepPageHistory(noteId, direction);
    } catch {
      onToast?.("Nie udało się przywrócić strony");
    } finally {
      historyBusy.current = false;
    }
  }, [noteId, trash, flushPage, onToast]);

  useEffect(() => {
    if (!noteId || trash) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      if (document.querySelector("dialog[open], :popover-open")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]:not(.ProseMirror)")) return;
      event.preventDefault();
      event.stopPropagation();
      void stepHistory(key === "y" || event.shiftKey ? 1 : -1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [noteId, trash, stepHistory]);

  const convertPage = useCallback(
    async (target: PageTargetType, announce = true) => {
      if (!noteId || !note || trash || note.kind === "inspiration" || locked) return;
      await flushPage();

      const fresh = await db.notes.get(noteId);
      if (!fresh || fresh.deletedAt || fresh.kind !== note.kind || currentPageType(fresh) === target) return;
      const converted = originalView(await db.pageHistory.get(noteId), fresh, target)
        ?? convertPageContent(fresh.kind, fresh.body, target);
      // An inline privacy tag can move inside a JSON fence, where tag extraction ignores it.
      const body = fresh.tags.includes("prywatne") ? privateBody(converted.body) : converted.body;
      if (body.length > MAX_BODY) {
        onToast?.("Brak miejsca na stronie");
        return;
      }

      // Completed tasks would disappear under the feed's default unread filter.
      setConvertedListId(fresh.kind === "list" && target === "feed" ? noteId : null);
      let stale = false;
      await change(noteId, current => {
        stale = !!current.deletedAt || current.kind !== fresh.kind || current.body !== fresh.body || hasDraft(noteId);
        return stale ? null : {
          kind: converted.kind,
          body,
          tags: extractTags(body),
          editedAt: Date.now(),
        };
      }, "convert");
      if (stale) {
        onToast?.("Treść strony się zmieniła. Spróbuj ponownie.");
        return;
      }
      if (!isStructuredKind(converted.kind) && !isStructuredKind(fresh.kind) && loadedId.current === noteId) {
        kind.current = converted.kind;
        lastBody.current = converted.body;
        setLiveKind(converted.kind);
        setLiveBody(converted.body);
        if (editor && !editor.isDestroyed) {
          setEditorKind(editor, converted.kind);
          loadDocument(editor, converted.body);
          setLossy(markdownSignature(editor.getMarkdown()) === markdownSignature(converted.body) ? null : noteId);
          editor.commands.focus("end", { scrollIntoView: false });
        }
      }

      if (announce) onToast?.(`Zmieniono na: ${PAGE_TYPE_LABELS[target]}`);
    },
    [noteId, note, trash, locked, editor, onToast, flushPage],
  );

  const isStarterState = Boolean(!trash && note && note.kind === "note" && isStarterBody(liveBody));

  if (!noteId) {
    return (
      <div
        className="note-pane"
        data-dragging={dragging || undefined}
        onDragEnter={(event) => {
          if (!onDropNew || !hasFiles(event)) return;
          event.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => {
          if (!onDropNew || !hasFiles(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={() => {
          if (dragDepth.current <= 0) return;
          dragDepth.current -= 1;
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(event) => {
          dragDepth.current = 0;
          setDragging(false);
          if (!onDropNew || !hasFiles(event)) return;
          event.preventDefault();
          event.stopPropagation();
          const files = [...(event.dataTransfer.files ?? [])];
          if (files.length) onDropNew(files);
        }}
      >
        {onCreate ? <EmptyCreate onCreate={onCreate} label={createLabel ?? "Nowa strona"} /> : <div className="note-empty">Wybierz stronę</div>}
        {dragging && onDropNew && (
          <div className="drop-overlay" aria-hidden="true">
            <AttachIcon />
            <span>Nowa strona</span>
          </div>
        )}
      </div>
    );
  }

  const backButton = (
    <button type="button" className="nav-back glass narrow-only" aria-label={backLabel} onClick={onBack}>
      <BackIcon />
      <span>{backLabel}</span>
    </button>
  );

  const shareAction = !structured && canShare && (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        closeMenu();
        if (editor) shareNote(editor.getMarkdown(), shareFiles.current);
      }}
    >
      <ShareIcon />
      <span>Udostępnij</span>
    </button>
  );
  const moveAction = note?.kind !== "inspiration" && (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        closeMenu();
        flush();
        onMove(noteId);
      }}
    >
      <FolderIcon />
      <span>Przenieś</span>
    </button>
  );
  const privacyAction = (
    <button type="button" role="menuitemcheckbox" aria-checked={isPrivate}
      onClick={() => {
        onPrivacy(noteId, !isPrivate);
      }}>
      <LockIcon />
      <span>Prywatne</span>
      <span className="menu-switch" aria-hidden="true" />
    </button>
  );
  const historyAction = (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        closeMenu();
        flush();
        onHistory(noteId);
      }}
    >
      <HistoryIcon />
      <span>Historia zmian</span>
    </button>
  );

  const positionTypeMenu = (box: DOMRect) => {
    const el = typeMenu.current;
    if (!el) return;
    const width = el.offsetWidth || 210;
    const height = el.offsetHeight || 280;
    el.style.insetBlockStart = `${Math.max(8, Math.min(box.bottom + 6, innerHeight - height - 8))}px`;
    el.style.insetInlineStart = `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`;
    el.style.insetInlineEnd = "auto";
  };

  const typeSwitcher = canSwitchType ? (
    <button
      type="button"
      className="page-type-trigger"
      popoverTarget="page-type-menu"
      aria-label="Zmień typ strony"
      title="Zmień typ strony"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        typeTriggerRect.current = box;
        positionTypeMenu(box);
      }}
    >
      {typeIcon(activeType)}
      <span>{PAGE_TYPE_LABELS[activeType]}</span>
      <ChevronIcon />
    </button>
  ) : null;

  const toolbarEnd = (
    <div className="toolbar-actions">
      {trash ? (
        <>
          <button type="button" className="text-button glass restore-note" aria-label="Przywróć notatkę" onClick={() => onRestore(noteId)}>
            <RestoreIcon />
            Przywróć
          </button>
          <button type="button" className="icon-button glass danger" aria-label="Usuń na zawsze" onClick={() => onPurge(noteId)}>
            <TrashIcon />
          </button>
        </>
      ) : (
        <>
          <div className="page-history-controls glass" role="group" aria-label="Historia edycji">
            <button type="button" className="icon-button" disabled={!canUndo} aria-label="Cofnij" title="Cofnij (Ctrl+Z)"
              onMouseDown={event => { if (!structured) event.preventDefault(); }} onClick={() => void stepHistory(-1)}>
              <UndoIcon />
            </button>
            <button type="button" className="icon-button" disabled={!canRedo} aria-label="Ponów" title="Ponów (Ctrl+Shift+Z)"
              onMouseDown={event => { if (!structured) event.preventDefault(); }} onClick={() => void stepHistory(1)}>
              <RedoIcon />
            </button>
          </div>
          {!structured && focused && (
            <button
              type="button"
              className="icon-button glass done-button narrow-only"
              aria-label="Gotowe"
              title="Gotowe"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => editor?.commands.blur()}
            >
              <CheckIcon />
            </button>
          )}
          {onToggleExpand && (
            <button
              type="button"
              className="icon-button wide-only expand-button"
              aria-label={expanded ? "Zwiń widok" : "Rozwiń widok"}
              title={expanded ? "Zwiń widok" : "Rozwiń widok"}
              aria-pressed={expanded || undefined}
              onClick={onToggleExpand}
            >
              {expanded ? <MinimizeIcon /> : <MaximizeIcon />}
            </button>
          )}
          <button type="button" className="icon-button glass more-button" aria-label="Więcej" title="Więcej" popoverTarget="note-menu">
            <MoreIcon />
          </button>
          <div
            className="menu"
            id="note-menu"
            popover="auto"
            ref={menu}
            role="menu"
            onToggle={(event) => {
              if (structured || event.newState !== "open" || !editor || !canShare) return;
              shareFiles.current = [];
              void noteFiles(editor.getMarkdown()).then((files) => {
                shareFiles.current = files;
              });
            }}
          >
            <div className="menu-tiles">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  if (note) onTogglePin(note.id, !note.pinned);
                }}
              >
                {note?.pinned ? <UnpinIcon /> : <PinIcon />}
                <span>{note?.pinned ? "Odepnij" : "Przypnij"}</span>
              </button>
              {!structured && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    if (editor) void copyNote(editor).then(() => setToast((n) => n + 1));
                  }}
                >
                  <CopyIcon />
                  <span>Kopiuj</span>
                </button>
              )}
              {moveAction}
            </div>
            {shareAction}
            {!structured && canReadImageClipboard && !locked && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  void pastePhoto();
                }}
              >
                <PasteIcon />
                <span>Wklej zdjęcie</span>
              </button>
            )}
            {historyAction}
            {canSwitchType && (
              <>
                <hr />
                <div className="menu-section-title">Typ strony</div>
                <div className="menu-type-grid" role="group" aria-label="Typ strony">
                  {PAGE_TYPE_ORDER.map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="menuitemradio"
                      aria-checked={activeType === t}
                      data-active={activeType === t || undefined}
                      onClick={() => {
                        closeMenu();
                        void convertPage(t);
                      }}
                    >
                      {typeIcon(t)}
                      <span>{PAGE_TYPE_LABELS[t]}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            <hr />
            {privacyAction}
            {!structured && !locked && (note?.kind === "list" || tasks.total > 0) && (
              <>
                <div className="menu-section-title">Ukończone zadania</div>
                {editor && tasks.done > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      const moved = moveCheckedDown(editor);
                      onToast?.(moved ? "Przeniesiono ukończone zadania na dół" : "Ukończone zadania są już na dole");
                    }}
                  >
                    <OrderIcon />
                    <span>Przenieś teraz na dół</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={moveChecked}
                  onClick={() => {
                    setMoveChecked(!moveChecked);
                    if (!moveChecked && editor && editor.isEditable) moveCheckedDown(editor);
                  }}
                >
                  <ChecklistIcon />
                  <span className="task-sort-label">
                    Automatycznie na dół
                    <small>Na wszystkich listach</small>
                  </span>
                  <span className="menu-switch" aria-hidden="true" />
                </button>
              </>
            )}
            <hr />
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={() => {
                closeMenu();
                flush();
                onTrash(noteId);
              }}
            >
              <TrashIcon />
              <span>Usuń</span>
            </button>
          </div>
          {canSwitchType && (
            <div
              ref={typeMenu}
              id="page-type-menu"
              className="menu page-type-menu"
              popover="auto"
              role="menu"
              aria-label="Typ strony"
              onToggle={(event) => {
                if (event.newState === "open" && typeTriggerRect.current) {
                  positionTypeMenu(typeTriggerRect.current);
                }
              }}
            >
              {PAGE_TYPE_ORDER.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="menuitemradio"
                  aria-checked={activeType === t}
                  data-active={activeType === t || undefined}
                  onClick={() => {
                    typeMenu.current?.hidePopover();
                    void convertPage(t);
                  }}
                >
                  {typeIcon(t)}
                  <span>{PAGE_TYPE_LABELS[t]}</span>
                  {activeType === t && <CheckIcon className="order-check" />}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <button type="button" className="icon-button wide-only" aria-label="Zamknij stronę" title="Zamknij (Esc)" onClick={onBack}>
        <CloseIcon />
      </button>
    </div>
  );

  if (structured && note) {
    return (
      <div className="note-pane" data-structured={note.kind}>
        {note.kind === "feed" && (
          <FeedPage
            key={note.id}
            showAllInitially={convertedListId === note.id}
            note={note}
            readOnly={trash}
            backButton={backButton}
            toolbarEnd={toolbarEnd}
            typeSwitcher={typeSwitcher}
            flushTitleRef={flushTitleRef}
            onChangeBody={handleStructuredBody}
            onOpenNote={onOpenNote}
            onToast={onToast}
          />
        )}
        {note.kind === "panels" && (
          <PanelsPage
            key={note.id}
            note={note}
            readOnly={trash}
            backButton={backButton}
            toolbarEnd={toolbarEnd}
            typeSwitcher={typeSwitcher}
            flushTitleRef={flushTitleRef}
            onChangeBody={handleStructuredBody}
            onToast={onToast}
          />
        )}
        {note.kind === "gallery" && (
          <GalleryPage
            key={note.id}
            note={note}
            readOnly={trash}
            backButton={backButton}
            toolbarEnd={toolbarEnd}
            typeSwitcher={typeSwitcher}
            flushTitleRef={flushTitleRef}
            onChangeBody={handleStructuredBody}
            onToast={onToast}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className="note-pane"
      data-focused={focused || undefined}
      data-dragging={dragging && !locked ? "" : undefined}
      data-note-font={appearance.font}
      data-note-size={appearance.size}
      data-note-spacing={appearance.spacing}
      onDragEnter={(event) => {
        if (locked || !hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (locked || !hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        if (dragDepth.current <= 0) return;
        dragDepth.current -= 1;
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        dragDepth.current = 0;
        setDragging(false);
        if (locked || event.defaultPrevented || !hasFiles(event)) return;
        event.preventDefault();
        const files = [...(event.dataTransfer.files ?? [])];
        if (files.length) attach(files);
      }}
    >
      <header className="note-toolbar">
        {backButton}
        {!trash && <FormatBar editor={editor} disabled={locked} variant="toolbar" onAttach={attach} />}
        {toolbarEnd}
      </header>
      <div className="note-scroll" ref={setScroller}>
        {note && (
          <div className="note-meta-row">
            {typeSwitcher}
            <p className="note-date">{fullDate(note.editedAt)}</p>
          </div>
        )}
        {!trash && locked && (
          <div className="note-notice" role="status">
            <span>Część tej notatki może zniknąć przy edycji.</span>
            <button type="button" className="text-button" onClick={() => setUnlocked(noteId)}>
              Edytuj mimo to
            </button>
          </div>
        )}
        <EditorContent editor={editor} className="note-content" />
        {isStarterState && (
          <div className="page-starter" role="group" aria-label="Typ strony">
            <button type="button" className="page-starter-pill" onClick={() => void convertPage("list", false)}>
              <ChecklistIcon />
              <span>Lista</span>
            </button>
            <button type="button" className="page-starter-pill" onClick={() => void convertPage("table", false)}>
              <TableIcon />
              <span>Tabela</span>
            </button>
            <button type="button" className="page-starter-pill" onClick={() => void convertPage("panels", false)}>
              <PanelsIcon />
              <span>Panele</span>
            </button>
            <button type="button" className="page-starter-pill" onClick={() => void convertPage("feed", false)}>
              <FeedIcon />
              <span>Feed</span>
            </button>
            <button type="button" className="page-starter-pill" onClick={() => void convertPage("gallery", false)}>
              <GalleryIcon />
              <span>Galeria</span>
            </button>
          </div>
        )}
        {!trash && backlinks && backlinks.length > 0 && (
          <nav className="backlinks" aria-label="Wspomniane w">
            <h2 className="backlinks-label">Wspomniane w</h2>
            <ul>
              {backlinks.map((link) => (
                <li key={link.id}>
                  <button type="button" className="backlink" onClick={() => onOpenNote?.(link.id)}>
                    {link.title || "Bez tytułu"}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {!trash && <TableControls editor={editor} scroller={scrollEl} />}
      </div>
      {!trash && <FormatBar editor={editor} disabled={locked} variant="dock" onAttach={attach} />}
      {!trash && onCompose && (
        <button
          type="button"
          className="icon-button glass dock-compose narrow-only"
          aria-label={createLabel ?? "Nowa strona"}
          onClick={onCompose}
        >
          <PlusIcon />
        </button>
      )}
      {toast > 0 && (
        <div key={toast} className="toast" role="status" onAnimationEnd={() => setToast(0)}>
          Skopiowano
        </div>
      )}
      <ImageViewer image={viewer} onClose={() => setViewer(null)} />
      <ConfirmDialog
        open={attachError !== null}
        title="Nie można dodać pliku"
        message={attachError ?? ""}
        action=""
        onConfirm={() => {}}
        onClose={() => setAttachError(null)}
      />
      {dragging && !locked && (
        <div className="drop-overlay" aria-hidden="true">
          <AttachIcon />
          <span>Dodaj do notatki</span>
        </div>
      )}
    </div>
  );
}
