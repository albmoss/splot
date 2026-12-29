import { useMediaQuery, WIDE_QUERY } from "./useMediaQuery.ts";
import { ItemActions } from "./ItemActions.tsx";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MutableRefObject, type ReactNode } from "react";
import {
  createStarterPanelsBody,
  parseFeedPage,
  parsePanelsPage,
  plainMarkdownExcerpt,
  serializeFeedPage,
  serializePanelsPage,
  type FeedPageData,
  type FeedPageEntry,
  type PanelsPageCard,
} from "../../shared/pages.ts";
import { extractTags, matchesQuery, privateBody } from "../../shared/text.ts";
import { MAX_FEED_SUMMARY, MAX_FEED_TAG_LEN, MAX_FEED_TAGS, MAX_FEED_TITLE } from "../../shared/types.ts";
import { db, type LocalNote } from "../lib/db.ts";
import { fullDate, rowDate } from "../lib/format.ts";
import { change, createNote } from "../lib/notes.ts";
import {
  ArrowLeftIcon,
  BookmarkPlusIcon,
  CheckCircleIcon,
  CheckIcon,
  CloseIcon,
  EditIcon,
  ExternalLinkIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from "./icons.tsx";
import { MarkdownView } from "./MarkdownView.tsx";
import { Modal } from "./Modal.tsx";

type ReadTab = "unread" | "read" | "all";

const READ_TABS: { id: ReadTab; label: string }[] = [
  { id: "unread", label: "Nieprzeczytane" },
  { id: "read", label: "Przeczytane" },
  { id: "all", label: "Wszystkie" },
];

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function normalizeUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function parseTagsInput(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const clean = part.trim().replace(/^#+/, "").toLowerCase().slice(0, MAX_FEED_TAG_LEN);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_FEED_TAGS) break;
  }
  return out;
}

interface FeedPageProps {
  note: LocalNote;
  showAllInitially: boolean;
  readOnly: boolean;
  backButton: ReactNode;
  toolbarEnd: ReactNode;
  typeSwitcher?: ReactNode;
  flushTitleRef?: MutableRefObject<(() => void) | null>;
  onChangeBody: (nextBody: string) => void;
  onOpenNote?: (id: string) => void;
  onToast?: (text: string) => void;
}

interface EntryDialogState {
  id: string | null;
  title: string;
  url: string;
  tags: string;
  summary: string;
  read: boolean;
}

export function FeedPage({ note, showAllInitially, readOnly, backButton, toolbarEnd, typeSwitcher, flushTitleRef, onChangeBody, onOpenNote, onToast }: FeedPageProps) {
  const wide = useMediaQuery(WIDE_QUERY);
  const data = useMemo(() => parseFeedPage(note.body), [note.body]);
  const [title, setTitle] = useState(data.title);
  const titleRef = useRef(title);
  titleRef.current = title;
  const titleFocused = useRef(false);
  const titleTimer = useRef<number | undefined>(undefined);
  const [tab, setTab] = useState<ReadTab>(showAllInitially ? "all" : "unread");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [sessionToggled, setSessionToggled] = useState<Set<string>>(() => new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [readingId, setReadingId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<EntryDialogState | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReadingId(null);
    setTagFilter(null);
    setSessionToggled(new Set());
    setQuery("");
    setSearchOpen(false);
  }, [note.id]);

  useEffect(() => {
    if (!titleFocused.current) setTitle(data.title);
  }, [data.title, note.id]);

  useEffect(() => () => clearTimeout(titleTimer.current), []);

  const persist = useCallback(
    (next: FeedPageData) => {
      if (readOnly) return;
      onChangeBody(serializeFeedPage(next));
    },
    [onChangeBody, readOnly],
  );

  const commitTitle = useCallback(
    (raw: string) => {
      clearTimeout(titleTimer.current);
      const clean = raw.trim() || "Feed";
      if (clean !== data.title) persist({ ...data, title: clean });
    },
    [data, persist],
  );

  useEffect(() => {
    if (!flushTitleRef) return;
    flushTitleRef.current = () => {
      clearTimeout(titleTimer.current);
      titleTimer.current = undefined;
      const clean = titleRef.current.trim() || "Feed";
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
      const clean = value.trim() || "Feed";
      if (clean !== data.title) persist({ ...data, title: clean });
    }, 350);
  };

  const counts = useMemo(() => {
    let unread = 0;
    let read = 0;
    for (const item of data.items) {
      if (item.read) read++;
      else unread++;
    }
    return { unread, read, all: data.items.length };
  }, [data.items]);

  const byTab = useMemo(() => {
    if (tab === "unread") return data.items.filter((i) => !i.read || sessionToggled.has(i.id));
    if (tab === "read") return data.items.filter((i) => i.read || sessionToggled.has(i.id));
    return data.items;
  }, [data.items, tab, sessionToggled]);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of byTab) {
      for (const tag of item.tags) map.set(tag, (map.get(tag) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pl"));
  }, [byTab]);

  useEffect(() => {
    if (tagFilter && !allTags.some(([t]) => t === tagFilter)) setTagFilter(null);
  }, [tagFilter, allTags]);

  const visible = useMemo(() => {
    let list = tagFilter ? byTab.filter((i) => i.tags.includes(tagFilter)) : byTab;
    if (query.trim()) {
      list = list.filter((i) => matchesQuery([i.title, i.summary, i.url ?? "", i.tags.join(" ")].join("\n"), query));
    }
    return [...list].sort((a, b) => b.createdAt - a.createdAt);
  }, [byTab, tagFilter, query]);

  const readingEntry = useMemo(
    () => (readingId ? data.items.find((i) => i.id === readingId) ?? null : null),
    [data.items, readingId],
  );

  const toggleSearch = () => {
    if (searchOpen) {
      setQuery("");
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  };

  const switchTab = (next: ReadTab) => {
    setTab(next);
    setSessionToggled(new Set());
    setReadingId(null);
    scrollerRef.current?.scrollTo({ top: 0, behavior: "instant" });
  };

  const toggleRead = (entry: FeedPageEntry) => {
    if (readOnly) return;
    const nextRead = !entry.read;
    if (tab === "unread" || tab === "read") {
      setSessionToggled((prev) => new Set(prev).add(entry.id));
    }
    const now = Date.now();
    persist({
      ...data,
      items: data.items.map((item) =>
        item.id === entry.id ? { ...item, read: nextRead, readAt: nextRead ? now : null, updatedAt: now } : item,
      ),
    });
  };

  const removeEntry = (entry: FeedPageEntry) => {
    if (readOnly) return;
    if (readingId === entry.id) setReadingId(null);
    persist({ ...data, items: data.items.filter((item) => item.id !== entry.id) });
    onToast?.("Usunięto wpis");
  };

  const promoteEntry = async (entry: FeedPageEntry) => {
    if (entry.promotedNoteId) {
      const existingTarget = await db.notes.get(entry.promotedNoteId);
      if (existingTarget && existingTarget.deletedAt === null) {
        onOpenNote?.(entry.promotedNoteId);
        return;
      }
    }
    if (readOnly) return;
    setPromotingId(entry.id);
    try {
      const allNotes = await db.notes.toArray();
      const panelsNotes = allNotes
        .filter((n) => n.deletedAt === null && n.kind === "panels" && n.tags.includes("prywatne") === note.tags.includes("prywatne"))
        .sort((a, b) => {
          const sameFolderA = a.folderId === note.folderId ? 1 : 0;
          const sameFolderB = b.folderId === note.folderId ? 1 : 0;
          if (sameFolderA !== sameFolderB) return sameFolderB - sameFolderA;
          const linkiA = parsePanelsPage(a.body).title.trim().toLowerCase() === "linki" ? 1 : 0;
          const linkiB = parsePanelsPage(b.body).title.trim().toLowerCase() === "linki" ? 1 : 0;
          if (linkiA !== linkiB) return linkiB - linkiA;
          return b.editedAt - a.editedAt;
        });

      let targetId = panelsNotes[0]?.id ?? null;
      let targetBody = panelsNotes[0]?.body ?? "";
      if (!targetId) {
        targetBody = createStarterPanelsBody("Linki");
        if (note.tags.includes("prywatne")) targetBody = privateBody(targetBody);
        targetId = await createNote(targetBody, note.folderId, "panels");
      }

      const panelData = parsePanelsPage(targetBody);
      const columns = panelData.columns;
      const lowerTags = entry.tags.map((t) => t.trim().toLowerCase());
      const matchedCol =
        columns.find((col) => lowerTags.includes(col.name.trim().toLowerCase())) ??
        columns.find((col) => {
          const colLower = col.name.trim().toLowerCase();
          return lowerTags.some((t) => colLower.includes(t) || t.includes(colLower));
        }) ??
        columns[0] ?? { id: "", name: "" };

      const matchedColLower = matchedCol.name.trim().toLowerCase();
      const subcat = entry.tags.find((t) => t.trim().toLowerCase() !== matchedColLower) ?? "";
      const newCard: PanelsPageCard = {
        id: crypto.randomUUID(),
        columnId: matchedCol.id,
        title: entry.title,
        url: entry.url,
        description: plainMarkdownExcerpt(entry.summary, 180),
        subcategory: subcat,
        tags: entry.tags,
        sourceFeedNoteId: note.id,
        sourceFeedItemId: entry.id,
        createdAt: Date.now(),
      };

      const nextPanelBody = serializePanelsPage({
        ...panelData,
        columns,
        cards: [newCard, ...panelData.cards],
      });

      await change(targetId, () => ({
        body: nextPanelBody,
        tags: extractTags(nextPanelBody),
        editedAt: Date.now(),
      }));

      const now = Date.now();
      persist({
        ...data,
        items: data.items.map((item) =>
          item.id === entry.id
            ? { ...item, promotedNoteId: targetId, promotedCardId: newCard.id, updatedAt: now }
            : item,
        ),
      });
      onToast?.(`Zapisano w ${panelData.title}`);
    } finally {
      setPromotingId((cur) => (cur === entry.id ? null : cur));
    }
  };

  const openCreate = () =>
    setDialog({
      id: null,
      title: "",
      url: "",
      tags: tagFilter ?? "",
      summary: "",
      read: false,
    });

  const openEdit = (entry: FeedPageEntry) =>
    setDialog({
      id: entry.id,
      title: entry.title,
      url: entry.url ?? "",
      tags: entry.tags.join(", "),
      summary: entry.summary,
      read: entry.read,
    });

  const submitDialog = (event: FormEvent) => {
    event.preventDefault();
    if (!dialog || readOnly) return;
    const cleanTitle = dialog.title.trim();
    if (!cleanTitle) return;
    const now = Date.now();
    const url = normalizeUrlInput(dialog.url);
    const tags = parseTagsInput(dialog.tags);
    const summary = dialog.summary.trim();

    if (dialog.id) {
      persist({
        ...data,
        items: data.items.map((item) =>
          item.id === dialog.id
            ? {
                ...item,
                title: cleanTitle,
                url,
                tags,
                summary,
                read: dialog.read,
                readAt: dialog.read ? item.readAt ?? now : null,
                updatedAt: now,
              }
            : item,
        ),
      });
      onToast?.("Zapisano zmiany");
    } else {
      const created: FeedPageEntry = {
        id: crypto.randomUUID(),
        title: cleanTitle,
        url,
        summary,
        tags,
        read: dialog.read,
        readAt: dialog.read ? now : null,
        source: "owner",
        promotedNoteId: null,
        promotedCardId: null,
        createdAt: now,
        updatedAt: now,
      };
      persist({ ...data, items: [created, ...data.items] });
      if (created.read && tab === "unread") setTab("all");
      if (!created.read && tab === "read") setTab("unread");
      onToast?.("Dodano wpis");
    }
    setDialog(null);
  };

  return (
    <>
      <header className="note-toolbar page-toolbar">
        {backButton}
        <div className="page-toolbar-left">
          <div className="page-segmented" role="tablist" aria-label="Status wpisów">
            {READ_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                className="page-segmented-btn"
                aria-selected={tab === t.id}
                onClick={() => switchTab(t.id)}
              >
                <span>{t.label}</span>
                <span className="page-segmented-count">{counts[t.id]}</span>
              </button>
            ))}
          </div>
          {!readOnly && (
            <button type="button" className="icon-button page-tool-btn" aria-label="Dodaj wpis" title="Dodaj wpis" onClick={openCreate}>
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
                aria-label="Szukaj w Feedzie"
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

      <div className="page-scroll page-feed-scroll" ref={scrollerRef}>
        <div className="page-feed-canvas">
          {readingEntry ? (
            <article className="feed-reader">
              <div className="feed-reader-bar">
                <button
                  type="button"
                  className="icon-button page-tool-btn"
                  aria-label="Wróć do listy"
                  title="Wróć do listy"
                  onClick={() => setReadingId(null)}
                >
                  <ArrowLeftIcon />
                </button>
                <div className="feed-reader-actions">
                  <button
                    type="button"
                    className="icon-button page-tool-btn"
                    data-active={readingEntry.read || undefined}
                    aria-pressed={readingEntry.read}
                    aria-label={readingEntry.read ? "Oznacz jako nieprzeczytane" : "Oznacz jako przeczytane"}
                    title={readingEntry.read ? "Nieprzeczytane" : "Przeczytane"}
                    disabled={readOnly}
                    onClick={() => toggleRead(readingEntry)}
                  >
                    <CheckCircleIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-button page-tool-btn"
                    data-promoted={Boolean(readingEntry.promotedNoteId) || undefined}
                    aria-label={readingEntry.promotedNoteId ? "Otwórz w panelu" : "Zapisz w panelu"}
                    title={readingEntry.promotedNoteId ? "Otwórz w panelu" : "Zapisz w panelu"}
                    disabled={promotingId === readingEntry.id}
                    onClick={() => void promoteEntry(readingEntry)}
                  >
                    <BookmarkPlusIcon />
                  </button>
                  {readingEntry.url && (
                    <a
                      className="icon-button page-tool-btn"
                      href={readingEntry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Otwórz link"
                      title="Otwórz link"
                    >
                      <ExternalLinkIcon />
                    </a>
                  )}
                  {!readOnly && (
                    <>
                      <button
                        type="button"
                        className="icon-button page-tool-btn"
                        aria-label="Edytuj"
                        title="Edytuj"
                        onClick={() => openEdit(readingEntry)}
                      >
                        <EditIcon />
                      </button>
                      <button
                        type="button"
                        className="icon-button page-tool-btn danger"
                        aria-label="Usuń"
                        title="Usuń"
                        onClick={() => removeEntry(readingEntry)}
                      >
                        <TrashIcon />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <header className="feed-reader-head">
                <h1 className="feed-reader-title">{readingEntry.title}</h1>
                <div className="feed-reader-meta">
                  {readingEntry.url && (
                    <a className="feed-reader-host" href={readingEntry.url} target="_blank" rel="noopener noreferrer">
                      {hostOf(readingEntry.url)}
                    </a>
                  )}
                  <span>{fullDate(readingEntry.createdAt)}</span>
                  {readingEntry.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="page-inline-tag"
                      onClick={() => {
                        setReadingId(null);
                        setTagFilter((cur) => (cur === tag ? null : tag));
                      }}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              </header>

              <div className="feed-reader-body">
                {readingEntry.summary.trim() ? (
                  <MarkdownView text={readingEntry.summary} />
                ) : (
                  <p className="page-empty-hint">Brak streszczenia</p>
                )}
              </div>
            </article>
          ) : (
            <>
              <div className="page-head">
                {typeSwitcher && <div className="page-type-row">{typeSwitcher}</div>}
                <input
                  type="text"
                  className="page-title-input"
                  value={title}
                  readOnly={readOnly}
                  placeholder="Feed"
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
                    if (e.key === "Enter") {
                      e.currentTarget.blur();
                    }
                  }}
                />
                {allTags.length > 0 && (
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
                    {allTags.map(([tag]) => (
                      <button
                        key={tag}
                        type="button"
                        role="tab"
                        className="chip"
                        aria-pressed={tagFilter === tag}
                        onClick={() => setTagFilter((cur) => (cur === tag ? null : tag))}
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {visible.length === 0 ? (
                <div className="page-empty-state">
                  {!data.items.length && !readOnly ? (
                    <button type="button" className="filled-button" onClick={openCreate}>Dodaj wpis</button>
                  ) : <p>{query.trim() ? "Brak wyników" : tab === "unread" && data.items.length ? "Wszystko przeczytane" : "Brak wpisów"}</p>}
                </div>
              ) : (
                <ul className="feed-entry-list">
                  {visible.map((entry) => (
                    <li key={entry.id} className="feed-entry-item">
                      <div
                        className="feed-entry-row"
                        data-read={entry.read || undefined}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setReadingId(entry.id);
                          scrollerRef.current?.scrollTo({ top: 0, behavior: "instant" });
                        }}
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            setReadingId(entry.id);
                          }
                        }}
                      >
                        <button
                          type="button"
                          className="feed-circle-check"
                          role="checkbox"
                          aria-checked={entry.read}
                          aria-label={entry.read ? "Oznacz jako nieprzeczytane" : "Oznacz jako przeczytane"}
                          title={entry.read ? "Nieprzeczytane" : "Przeczytane"}
                          disabled={readOnly}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRead(entry);
                          }}
                        >
                          {entry.read && <CheckIcon />}
                        </button>

                        <div className="feed-entry-main">
                          <div className="feed-entry-title">{entry.title}</div>
                          <div className="feed-entry-meta">
                            {entry.url && <span className="feed-entry-host">{hostOf(entry.url)}</span>}
                            <span className="feed-entry-date">{rowDate(entry.createdAt)}</span>
                            {entry.tags.slice(0, 3).map((tag) => (
                              <span key={tag} className="feed-entry-tag">
                                #{tag}
                              </span>
                            ))}
                            {entry.promotedNoteId && (
                              <span className="feed-saved-dot" title="Zapisano w panelu" aria-label="Zapisano w panelu" />
                            )}
                          </div>
                        </div>

                        <div className="feed-entry-actions" onClick={(e) => e.stopPropagation()}>
                          {entry.url && (
                            <a
                              className="page-row-icon-btn"
                              href={entry.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="Otwórz link"
                              title="Otwórz link"
                            >
                              <ExternalLinkIcon />
                            </a>
                          )}
                          <button
                            type="button"
                            className="page-row-icon-btn"
                            data-promoted={Boolean(entry.promotedNoteId) || undefined}
                            aria-label={entry.promotedNoteId ? "Otwórz w panelu" : "Zapisz w panelu"}
                            title={entry.promotedNoteId ? "Otwórz w panelu" : "Zapisz w panelu"}
                            disabled={promotingId === entry.id}
                            onClick={() => void promoteEntry(entry)}
                          >
                            <BookmarkPlusIcon />
                          </button>
                          {!readOnly && (
                            <ItemActions wide={wide} className="page-row-icon-btn" label="Opcje wpisu" onEdit={() => openEdit(entry)} onDelete={() => removeEntry(entry)} />
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>

      <Modal open={dialog !== null} onClose={() => setDialog(null)} label={dialog?.id ? "Edytuj wpis" : "Nowy wpis"} className="modal-workspace modal-feed">
        {dialog && (
          <form className="ws-modal-form" onSubmit={submitDialog}>
            <header className="modal-header">
              <h2>{dialog.id ? "Edytuj wpis" : "Nowy wpis"}</h2>
              <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={() => setDialog(null)}>
                <CloseIcon />
              </button>
            </header>
            <div className="ws-modal-fields">
              <label className="ws-field">
                <span className="ws-field-label">Tytuł</span>
                <input
                  className="ws-input"
                  type="text"
                  value={dialog.title}
                  maxLength={MAX_FEED_TITLE}
                  onChange={(e) => setDialog({ ...dialog, title: e.target.value })}
                  required
                  autoFocus
                />
              </label>
              <div className="ws-field-row">
                <label className="ws-field">
                  <span className="ws-field-label">URL</span>
                  <input
                    className="ws-input"
                    type="text"
                    placeholder="https://"
                    value={dialog.url}
                    onChange={(e) => setDialog({ ...dialog, url: e.target.value })}
                  />
                </label>
                <label className="ws-field">
                  <span className="ws-field-label">Tagi</span>
                  <input
                    className="ws-input"
                    type="text"
                    placeholder="ai, design, ui"
                    value={dialog.tags}
                    onChange={(e) => setDialog({ ...dialog, tags: e.target.value })}
                  />
                </label>
              </div>
              <label className="ws-field">
                <span className="ws-field-label">Streszczenie</span>
                <textarea
                  className="ws-textarea"
                  rows={9}
                  value={dialog.summary}
                  maxLength={MAX_FEED_SUMMARY}
                  onChange={(e) => setDialog({ ...dialog, summary: e.target.value })}
                  placeholder="## O czym jest&#10;..."
                />
              </label>
              <label className="ws-checkbox-row">
                <input
                  type="checkbox"
                  checked={dialog.read}
                  onChange={(e) => setDialog({ ...dialog, read: e.target.checked })}
                />
                <span>Przeczytane</span>
              </label>
            </div>
            <footer className="ws-modal-foot">
              <button type="button" className="text-button" onClick={() => setDialog(null)}>
                Anuluj
              </button>
              <button type="submit" className="filled-button" disabled={!dialog.title.trim()}>
                Zapisz
              </button>
            </footer>
          </form>
        )}
      </Modal>
    </>
  );
}
