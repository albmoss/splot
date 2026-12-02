import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { EditorState } from "@tiptap/pm/state";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { noteTitle, shareText } from "../../shared/text.ts";
import { db, mergeNote, type LocalNote } from "../lib/db.ts";
import { hasDraft, writeDraft } from "../lib/draft.ts";
import { fullDate } from "../lib/format.ts";
import { flushDraft } from "../lib/notes.ts";
import { sync } from "../lib/sync.ts";
import { addFiles, canReadImageClipboard, clipboardFiles, FileTooLargeError, noteFiles, readClipboardImages } from "../lib/files.ts";
import { useNoteAppearance } from "../lib/prefs.ts";
import { editorExtensions, IMAGE_OPEN_EVENT, LINK_TAP_EVENT, markdownSignature, setEditorKind, TAG_TAP_EVENT, TASK_TOGGLE } from "./editor.ts";
import {
  AttachIcon,
  BackIcon,
  CheckIcon,
  ChecklistIcon,
  CloseIcon,
  ComposeIcon,
  CopyIcon,
  FolderIcon,
  HistoryIcon,
  MoreIcon,
  PasteIcon,
  PinIcon,
  PlusIcon,
  RestoreIcon,
  ShareIcon,
  StickyIcon,
  TrashIcon,
  UnpinIcon,
} from "./icons.tsx";
import { EmptyCreate } from "./EmptyCreate.tsx";
import { FormatBar } from "./FormatBar.tsx";
import { ImageViewer } from "./ImageViewer.tsx";
import { ConfirmDialog } from "./Modal.tsx";
import { TableControls } from "./TableControls.tsx";

const SAVE_DELAY = 350;
const SINK_DELAY = 650;

function moveCheckedDown(editor: Editor) {
  const { state } = editor;
  const lists: { pos: number; node: PMNode }[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === "taskList") lists.push({ pos, node });
  });
  let tr = state.tr;
  for (const { pos, node } of lists.reverse()) {
    const items: PMNode[] = [];
    node.forEach((child) => items.push(child));
    const sorted = [...items.filter((i) => !i.attrs.checked), ...items.filter((i) => i.attrs.checked)];
    if (sorted.every((item, index) => item === items[index])) continue;
    tr = tr.replaceWith(pos, pos + node.nodeSize, node.type.create(node.attrs, Fragment.from(sorted)));
  }
  if (tr.docChanged) editor.view.dispatch(tr);
}

const canShare = typeof navigator.share === "function";
const canPinToDesktop = /Windows/.test(navigator.userAgent) && !window.chrome?.webview;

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
  onBack: () => void;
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
  sticky?: { drag: () => void; close: () => void; sharing: (active: boolean) => void };
}

export function NotePane({
  noteId,
  initial,
  trash,
  backLabel,
  onBack,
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
  sticky,
}: NotePaneProps) {
  const live = useLiveQuery(() => (noteId ? db.notes.get(noteId) : undefined), [noteId]);
  const note = live?.id === noteId ? live : initial?.id === noteId ? initial : undefined;
  const appearance = useNoteAppearance();
  const loadedId = useRef<string | null>(null);
  const lastBody = useRef("");
  const timer = useRef<number | undefined>(undefined);
  const sinkTimer = useRef<number | undefined>(undefined);
  const kind = useRef(note?.kind ?? "note");
  const scroller = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const shareFiles = useRef<File[]>([]);
  const [focused, setFocused] = useState(false);
  const [lossy, setLossy] = useState<string | null>(null);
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

  const extensions = useMemo(() => editorExtensions("Nowa notatka"), []);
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
      writeDraft(id, body);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DELAY);
      if (transaction.getMeta(TASK_TOGGLE) && kind.current === "list") {
        clearTimeout(sinkTimer.current);
        sinkTimer.current = window.setTimeout(() => {
          if (loadedId.current === id && !ed.isDestroyed) moveCheckedDown(ed);
        }, SINK_DELAY);
      }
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
      if (noteId === null) editor.commands.clearContent(false);
      return;
    }
    if (loadedId.current !== note.id) {
      loadedId.current = note.id;
      lastBody.current = note.body;
      kind.current = note.kind;
      clearTimeout(sinkTimer.current);
      setEditorKind(editor, note.kind);
      loadDocument(editor, note.body);
      setLossy(markdownSignature(editor.getMarkdown()) === markdownSignature(note.body) ? null : note.id);
      editor.commands.setTextSelection(0);
      if (scroller.current) scroller.current.scrollTop = 0;
      if (!note.body && !trash) editor.commands.focus("end", { scrollIntoView: false });
      return;
    }
    if (note.incoming) {
      const markdown = editor.markdown;
      const normalize = (text: string) => (markdown ? markdown.serialize(markdown.parse(text)) : text);
      const local = editor.getMarkdown();
      const next = mergeNote(note, note.incoming, local, normalize);
      if (next.body !== local) replaceKeepingCaret(editor, next.body, scroller.current);
      lastBody.current = next.body;
      writeDraft(note.id, next.body);
      void db.notes.put(next).then(() => {
        flush();
        sync.schedule();
      });
      return;
    }
    if (note.body !== lastBody.current && !hasDraft(note.id)) {
      lastBody.current = note.body;
      if (editor.getMarkdown() === note.body) return;
      replaceKeepingCaret(editor, note.body, scroller.current);
    }
  }, [editor, note, noteId, trash]);

  useEffect(() => {
    document.title = note ? noteTitle(note.body) || "Nowa notatka" : "Splot";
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
        {onCreate ? <EmptyCreate onCreate={onCreate} label={createLabel ?? "Nowa notatka"} /> : <div className="note-empty">Wybierz notatkę</div>}
        {dragging && onDropNew && (
          <div className="drop-overlay" aria-hidden="true">
            <AttachIcon />
            <span>Nowa notatka</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="note-pane"
      data-focused={focused || undefined}
      data-sticky={sticky ? "" : undefined}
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
      {sticky ? (
        <header
          className="sticky-bar"
          onPointerDown={(event) => event.target === event.currentTarget && sticky.drag()}
          onPointerEnter={() => {
            if (!editor || !canShare) return;
            void noteFiles(editor.getMarkdown()).then((files) => {
              shareFiles.current = files;
            });
          }}
        >
          <button
            type="button"
            className="sticky-button"
            aria-label="Kopiuj"
            title="Kopiuj"
            onClick={() => editor && void copyNote(editor).then(() => setToast((n) => n + 1))}
          >
            <CopyIcon />
          </button>
          {canShare && (
            <button
              type="button"
              className="sticky-button"
              aria-label="Udostępnij"
              title="Udostępnij"
              onClick={() => {
                if (!editor) return;
                sticky.sharing(true);
                void shareNote(editor.getMarkdown(), shareFiles.current).finally(() => sticky.sharing(false));
              }}
            >
              <ShareIcon />
            </button>
          )}
          <button type="button" className="sticky-button" aria-label="Zamknij karteczkę" title="Zamknij" onClick={sticky.close}>
            <CloseIcon />
          </button>
        </header>
      ) : (
      <header className="note-toolbar">
        <button type="button" className="nav-back glass narrow-only" aria-label={backLabel} onClick={onBack}>
          <BackIcon />
          <span>{backLabel}</span>
        </button>
        {!trash && <FormatBar editor={editor} disabled={locked} variant="toolbar" onAttach={attach} />}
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
              {focused && (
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
              <button type="button" className="icon-button glass more-button" aria-label="Więcej" popoverTarget="note-menu">
                <MoreIcon />
              </button>
              <div
                className="menu"
                id="note-menu"
                popover="auto"
                ref={menu}
                role="menu"
                onToggle={(event) => {
                  if (event.newState !== "open" || !editor || !canShare) return;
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
                  {canShare && (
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
                  )}
                </div>
                {canReadImageClipboard && !locked && (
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
                {note?.kind !== "inspiration" && (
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
                )}
                {note?.kind !== "list" && /^[ \t]*[-*+][ \t]+\[[xX]\]/m.test(note?.body ?? "") && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      if (editor) moveCheckedDown(editor);
                    }}
                  >
                    <ChecklistIcon />
                    <span>Odhaczone na dół</span>
                  </button>
                )}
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
                {canPinToDesktop && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      flush();
                      location.href = `notatki-desk://open?note=${noteId}`;
                    }}
                  >
                    <StickyIcon />
                    <span>Karteczka na pulpicie</span>
                  </button>
                )}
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
            </>
          )}
          <button type="button" className="icon-button wide-only" aria-label="Zamknij notatkę" title="Zamknij (Esc)" onClick={onBack}>
            <CloseIcon />
          </button>
        </div>
      </header>
      )}
      <div className="note-scroll" ref={setScroller}>
        {note && !sticky && <p className="note-date">{fullDate(note.editedAt)}</p>}
        {sticky && note?.deletedAt && <p className="note-empty">Ta notatka jest w koszu.</p>}
        {!trash && locked && (
          <div className="note-notice" role="status">
            <span>Część tej notatki może zniknąć przy edycji.</span>
            <button type="button" className="text-button" onClick={() => setUnlocked(noteId)}>
              Edytuj mimo to
            </button>
          </div>
        )}
        <EditorContent editor={editor} className="note-content" />
        {!trash && !sticky && backlinks && backlinks.length > 0 && (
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
      {!trash && !sticky && <FormatBar editor={editor} disabled={locked} variant="dock" onAttach={attach} />}
      {!trash && !sticky && onCompose && (
        <button
          type="button"
          className="icon-button glass dock-compose narrow-only"
          aria-label={createLabel ?? "Nowa notatka"}
          onClick={onCompose}
        >
          {createLabel ? <PlusIcon /> : <ComposeIcon />}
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
