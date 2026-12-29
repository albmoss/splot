import { useMediaQuery, WIDE_QUERY } from "./useMediaQuery.ts";
import { ItemActions } from "./ItemActions.tsx";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MutableRefObject, type ReactNode } from "react";
import { parseGalleryPage, serializeGalleryPage, type GalleryPageData, type GalleryPageItem } from "../../shared/pages.ts";
import { matchesQuery } from "../../shared/text.ts";
import type { LocalNote } from "../lib/db.ts";
import { addFiles, clipboardFiles, FileTooLargeError, isImage, useFileUrl } from "../lib/files.ts";
import { normalizeLink } from "../lib/board.ts";
import { sync } from "../lib/sync.ts";
import { CloseIcon, ExternalLinkIcon, PhotoIcon, PlusIcon, SearchIcon, TrashIcon } from "./icons.tsx";
import { ImageViewer } from "./ImageViewer.tsx";
import { Modal } from "./Modal.tsx";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function placeholderFor(item: GalleryPageItem): { letters: string; tone: number } {
  const base = item.url ? hostOf(item.url).split(".")[0] ?? item.title : item.title;
  const clean = base.replace(/[^a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, "").slice(0, 2).toUpperCase() || "G";
  let hash = 0;
  const seed = item.url || item.title || item.id;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return { letters: clean, tone: hash % 6 };
}

function GalleryImage({ src, alt, onOpen }: { src: string; alt: string; onOpen: () => void }) {
  const resolved = useFileUrl(src);
  if (!resolved) return <div className="gallery-cover-skeleton" />;
  return (
    <button type="button" className="gallery-cover-btn" onClick={onOpen} aria-label={`Powiększ: ${alt}`}>
      <img className="gallery-cover-img" src={resolved} alt={alt} loading="lazy" decoding="async" draggable={false} />
    </button>
  );
}

function PreviewThumb({ src, file }: { src: string | null; file?: File }) {
  const resolved = useFileUrl(src);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const image = file ? preview : resolved;
  return image ? <img className="gallery-upload-preview" src={image} alt="" /> : null;
}

interface GalleryPageProps {
  note: LocalNote;
  readOnly: boolean;
  backButton: ReactNode;
  toolbarEnd: ReactNode;
  typeSwitcher?: ReactNode;
  flushTitleRef?: MutableRefObject<(() => void) | null>;
  onChangeBody: (nextBody: string) => void;
  onToast?: (text: string) => void;
}

interface ItemDialogState {
  file?: File;
  id: string | null;
  title: string;
  url: string;
  image: string | null;
  tag: string;
  note: string;
}

export function GalleryPage({ note, readOnly, backButton, toolbarEnd, typeSwitcher, flushTitleRef, onChangeBody, onToast }: GalleryPageProps) {
  const wide = useMediaQuery(WIDE_QUERY);
  const data = useMemo(() => parseGalleryPage(note.body), [note.body]);
  const [title, setTitle] = useState(data.title);
  const titleRef = useRef(title);
  titleRef.current = title;
  const titleFocused = useRef(false);
  const titleTimer = useRef<number | undefined>(undefined);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<ItemDialogState | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ src: string; alt: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTagFilter(null);
    setQuery("");
    setSearchOpen(false);
  }, [note.id]);

  useEffect(() => {
    if (!titleFocused.current) setTitle(data.title);
  }, [data.title, note.id]);

  useEffect(() => () => clearTimeout(titleTimer.current), []);

  const persist = useCallback(
    (next: GalleryPageData) => {
      if (readOnly) return;
      onChangeBody(serializeGalleryPage(next));
    },
    [onChangeBody, readOnly],
  );

  const commitTitle = useCallback(
    (raw: string) => {
      clearTimeout(titleTimer.current);
      const clean = raw.trim() || "Galeria";
      if (clean !== data.title) persist({ ...data, title: clean });
    },
    [data, persist],
  );

  useEffect(() => {
    if (!flushTitleRef) return;
    flushTitleRef.current = () => {
      clearTimeout(titleTimer.current);
      titleTimer.current = undefined;
      const clean = titleRef.current.trim() || "Galeria";
      if (clean !== data.title) commitTitle(titleRef.current);
    };
    return () => {
      flushTitleRef.current = null;
    };
  }, [flushTitleRef, commitTitle, data.title]);

  const onTitleChange = (value: string) => {
    setTitle(value);
    clearTimeout(titleTimer.current);
    titleTimer.current = window.setTimeout(() => {
      const clean = value.trim() || "Galeria";
      if (clean !== data.title) persist({ ...data, title: clean });
    }, 350);
  };

  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of data.items) {
      const tag = item.tag.trim();
      if (!tag) continue;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pl"));
  }, [data.items]);

  useEffect(() => {
    if (tagFilter && !tags.some(([t]) => t === tagFilter)) setTagFilter(null);
  }, [tagFilter, tags]);

  const visible = useMemo(() => {
    let list = tagFilter ? data.items.filter((i) => i.tag.trim() === tagFilter) : data.items;
    if (query.trim()) {
      list = list.filter((i) => matchesQuery([i.title, i.url ?? "", i.note, i.tag].join("\n"), query));
    }
    return [...list].sort((a, b) => b.createdAt - a.createdAt);
  }, [data.items, tagFilter, query]);

  const toggleSearch = () => {
    if (searchOpen) {
      setQuery("");
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  };

  const openCreate = useCallback((file?: File, title = "") => {
    setUploadError(null);
    setDialog({ id: null, title, url: "", image: null, file, tag: tagFilter ?? "", note: "" });
  }, [tagFilter]);

  useEffect(() => {
    if (readOnly || dialog) return;
    const paste = (event: ClipboardEvent) => {
      if (document.querySelector("dialog[open]") || (event.target instanceof Element && event.target.closest("input,textarea,[contenteditable=true]"))) return;
      const file = clipboardFiles(event.clipboardData).find((item) => isImage(item.type));
      const link = normalizeLink(event.clipboardData?.getData("text") ?? "");
      if (!file && !link) return;
      event.preventDefault();
      openCreate(file, file ? "" : link ?? "");
    };
    document.addEventListener("paste", paste, true);
    return () => document.removeEventListener("paste", paste, true);
  }, [dialog, openCreate, readOnly]);

  const openEdit = (item: GalleryPageItem) => {
    setUploadError(null);
    setDialog({
      id: item.id,
      title: item.title,
      url: item.url ?? "",
      image: item.image,
      tag: item.tag,
      note: item.note,
    });
  };

  const pick = (file?: File) => {
    if (!file || uploading) return;
    if (!isImage(file.type)) {
      if (dialog) setUploadError("Nieobsługiwany format zdjęcia");
      else onToast?.("Nieobsługiwany format zdjęcia");
      return;
    }
    setUploadError(null);
    if (dialog) setDialog({ ...dialog, file });
    else openCreate(file);
  };

  const quickLink = dialog && !dialog.id && !dialog.url.trim() ? normalizeLink(dialog.title) : null;
  const url = quickLink || normalizeLink(dialog?.url ?? "");
  const cleanTitle = (quickLink ? "" : dialog?.title.trim()) || (url && hostOf(url))
    || dialog?.file?.name.replace(/\.[^.]+$/, "").slice(0, 160) || (dialog?.image || dialog?.file ? "Zdjęcie" : "");

  const submitDialog = async (event: FormEvent) => {
    event.preventDefault();
    if (!dialog || readOnly || uploading || !cleanTitle) return;
    if ((dialog.url.trim() || /^https?:\/\//i.test(dialog.title.trim())) && !url) {
      setUploadError("Sprawdź adres linku");
      return;
    }
    let image = dialog.image;
    if (dialog.file) {
      setUploading(true);
      try {
        const [uploaded] = await addFiles([dialog.file]);
        image = uploaded.src;
        sync.schedule();
      } catch (error) {
        setUploadError(error instanceof FileTooLargeError ? `${error.fileName} ma ponad 50 MB` : "Nie udało się dodać zdjęcia");
        return;
      } finally {
        setUploading(false);
      }
    }
    const tag = dialog.tag.trim().replace(/^#+/, "");
    const text = dialog.note.trim();

    if (dialog.id) {
      persist({
        ...data,
        items: data.items.map((item) =>
          item.id === dialog.id ? { ...item, title: cleanTitle, url, image, tag, note: text } : item,
        ),
      });
      onToast?.("Zapisano zmiany");
    } else {
      const created: GalleryPageItem = {
        id: crypto.randomUUID(),
        title: cleanTitle,
        url,
        image,
        note: text,
        tag,
        createdAt: Date.now(),
      };
      persist({ ...data, items: [created, ...data.items] });
      setQuery("");
      setSearchOpen(false);
      if (tagFilter !== tag) setTagFilter(null);
      onToast?.("Dodano element");
    }
    setDialog(null);
  };

  const removeItem = (item: GalleryPageItem) => {
    if (readOnly) return;
    persist({ ...data, items: data.items.filter((x) => x.id !== item.id) });
    onToast?.("Usunięto element");
  };

  return (
    <>
      <header className="note-toolbar page-toolbar">
        {backButton}
        <div className="page-toolbar-left">
          {!readOnly && (
            <button
              type="button"
              className="icon-button page-tool-btn"
              aria-label="Dodaj element"
              title="Dodaj element"
              onClick={() => openCreate()}
            >
              <PlusIcon />
            </button>
          )}
          {searchOpen ? (
            <label className="page-search-inline">
              <SearchIcon />
              <input
                ref={searchInputRef}
                type="search"
                placeholder="Szukaj"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setQuery("");
                    setSearchOpen(false);
                  }
                }}
                aria-label="Szukaj w galerii"
              />
              <button
                type="button"
                className="page-search-clear"
                aria-label="Zamknij wyszukiwanie"
                title="Zamknij"
                onClick={toggleSearch}
              >
                <CloseIcon />
              </button>
            </label>
          ) : (
            <button
              type="button"
              className="icon-button page-tool-btn"
              aria-label="Szukaj"
              title="Szukaj"
              onClick={toggleSearch}
            >
              <SearchIcon />
            </button>
          )}
        </div>
        {toolbarEnd}
      </header>

      <div className="page-scroll page-gallery-scroll" onDrop={(event) => {
        if (readOnly || !event.dataTransfer.files.length) return;
        event.preventDefault();
        pick(event.dataTransfer.files[0]);
      }}>
        <div className="page-gallery-canvas">
          <div className="page-head">
            {typeSwitcher && <div className="page-type-row">{typeSwitcher}</div>}
            <input
              type="text"
              className="page-title-input"
              value={title}
              readOnly={readOnly}
              placeholder="Galeria"
              aria-label="Tytuł strony"
              onFocus={() => {
                titleFocused.current = true;
              }}
              onChange={(e) => onTitleChange(e.target.value)}
              onBlur={() => {
                titleFocused.current = false;
                commitTitle(title);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
            {tags.length > 0 && (
              <div className="page-filter-chips" role="tablist" aria-label="Tagi">
                <button
                  type="button"
                  role="tab"
                  className="chip"
                  aria-pressed={tagFilter === null}
                  onClick={() => setTagFilter(null)}
                >
                  Wszystkie
                </button>
                {tags.map(([tag]) => (
                  <button
                    key={tag}
                    type="button"
                    role="tab"
                    className="chip"
                    aria-pressed={tagFilter === tag}
                    onClick={() => setTagFilter((cur) => (cur === tag ? null : tag))}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}
          </div>

          {visible.length === 0 ? (
            <div className="page-empty-state">
              {query.trim() || readOnly ? <p>{query.trim() ? "Brak wyników" : "Pusta galeria"}</p> : (
                <button type="button" className="gallery-start" onClick={() => openCreate()}>
                  <PhotoIcon /> Dodaj zdjęcie lub link
                </button>
              )}
            </div>
          ) : (
            <div className="gallery-grid">
              {visible.map((item) => {
                const host = item.url ? hostOf(item.url) : null;
                const ph = placeholderFor(item);
                return (
                  <article key={item.id} className="gallery-card">
                    <div className="gallery-cover">
                      {item.image ? (
                        <GalleryImage
                          src={item.image}
                          alt={item.title}
                          onOpen={() => setViewer({ src: item.image!, alt: item.title })}
                        />
                      ) : (
                        <div className="gallery-cover-placeholder" data-tone={ph.tone}>
                          <span className="gallery-cover-mono">{ph.letters}</span>
                          {host && <span className="gallery-cover-domain">{host}</span>}
                        </div>
                      )}
                      <div className="gallery-card-actions">
                        {item.url && (
                          <a
                            className="gallery-icon-btn"
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Otwórz link"
                            title="Otwórz link"
                          >
                            <ExternalLinkIcon />
                          </a>
                        )}
                        {!readOnly && (
                          <ItemActions wide={wide} className="gallery-icon-btn" label="Opcje elementu" onEdit={() => openEdit(item)} onDelete={() => removeItem(item)} />
                        )}
                      </div>
                    </div>

                    <div className="gallery-card-body">
                      {item.url ? (
                        <a className="gallery-card-title" href={item.url} target="_blank" rel="noopener noreferrer">
                          {item.title}
                        </a>
                      ) : (
                        <div className="gallery-card-title">{item.title}</div>
                      )}
                      {host && <div className="gallery-card-host">{host}</div>}
                      {item.note && <p className="gallery-card-note">{item.note}</p>}
                      {item.tag && (
                        <div className="gallery-card-foot">
                          <button
                            type="button"
                            className="panel-subcat-pill"
                            onClick={() => setTagFilter((cur) => (cur === item.tag ? null : item.tag))}
                          >
                            {item.tag}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ImageViewer image={viewer} onClose={() => setViewer(null)} />

      <Modal
        open={dialog !== null}
        onClose={() => !uploading && setDialog(null)}
        label={dialog?.id ? "Edytuj element" : "Dodaj do galerii"}
        className="modal-workspace modal-compact"
      >
        {dialog && (
          <form
            className="ws-modal-form gallery-form"
            onSubmit={submitDialog}
            onDrop={(event) => {
              if (!event.dataTransfer.files.length) return;
              event.preventDefault();
              pick(event.dataTransfer.files[0]);
            }}
            onPaste={(event) => {
              const file = clipboardFiles(event.clipboardData)[0];
              if (!file) return;
              event.preventDefault();
              pick(file);
            }}
          >
            <header className="modal-header">
              <h2>{dialog.id ? "Edytuj element" : "Dodaj do galerii"}</h2>
              <button type="button" className="icon-button glass" aria-label="Zamknij" disabled={uploading} onClick={() => setDialog(null)}>
                <CloseIcon />
              </button>
            </header>
            <fieldset className="ws-modal-fields" disabled={uploading}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                hidden
                onChange={(event) => {
                  pick(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <div className="gallery-upload-row">
                <button type="button" className="gallery-pick" onClick={() => fileInputRef.current?.click()}>
                  {dialog.image || dialog.file ? (
                    <><PreviewThumb src={dialog.image} file={dialog.file} /> Zmień zdjęcie</>
                  ) : (
                    <><PhotoIcon /> Wybierz zdjęcie</>
                  )}
                </button>
                {(dialog.image || dialog.file) && (
                  <button type="button" className="icon-button" aria-label="Usuń zdjęcie" title="Usuń zdjęcie"
                    onClick={() => setDialog({ ...dialog, image: null, file: undefined })}>
                    <TrashIcon />
                  </button>
                )}
              </div>
              <input
                className="ws-input"
                aria-label={dialog.id ? "Tytuł" : "Tytuł lub link"}
                placeholder={dialog.id ? "Tytuł" : "Tytuł lub link"}
                maxLength={dialog.id ? 160 : 2048}
                value={dialog.title}
                onChange={(event) => {
                  setUploadError(null);
                  setDialog({ ...dialog, title: event.target.value });
                }}
                autoFocus
              />
              <details className="gallery-details" onToggle={(event) => {
                if (event.currentTarget.open && quickLink) setDialog({ ...dialog, title: hostOf(quickLink), url: quickLink });
              }}>
                <summary>Szczegóły</summary>
                <input className="ws-input" placeholder="Link" aria-label="Link" value={dialog.url}
                  onChange={(event) => {
                    setUploadError(null);
                    setDialog({ ...dialog, url: event.target.value });
                  }} />
                <input className="ws-input" placeholder="Tag" aria-label="Tag" maxLength={40} value={dialog.tag}
                  onChange={(event) => setDialog({ ...dialog, tag: event.target.value })} />
                <textarea className="ws-textarea" placeholder="Opis" aria-label="Opis" rows={2} maxLength={1000} value={dialog.note}
                  onChange={(event) => setDialog({ ...dialog, note: event.target.value })} />
              </details>
              {uploadError && <p className="settings-error" role="alert">{uploadError}</p>}
            </fieldset>
            <footer className="ws-modal-foot">
              <button type="submit" className="filled-button" disabled={uploading || !cleanTitle}>
                {uploading ? "Dodawanie…" : dialog.id ? "Zapisz" : "Dodaj"}
              </button>
            </footer>
          </form>
        )}
      </Modal>
    </>
  );
}
