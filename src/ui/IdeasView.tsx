import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { matchesQuery, plainLines } from "../../shared/text.ts";
import {
  IDEA_CATEGORIES,
  MAX_IDEA_REASON,
  type Idea,
  type IdeaCategory,
  type IdeaRating,
} from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { db, fromServer } from "../lib/db.ts";
import { useFileUrl } from "../lib/files.ts";
import { rowDate } from "../lib/format.ts";
import { sync, useUnratedIdeas } from "../lib/sync.ts";
import {
  BackIcon,
  BoardIcon,
  ExternalLinkIcon,
  SearchIcon,
  ThumbDownIcon,
  ThumbUpIcon,
  TrashIcon,
} from "./icons.tsx";
import { ImageViewer } from "./ImageViewer.tsx";

type StatusTab = "unrated" | "like" | "dislike" | "all";
type CategoryFilter = "all" | IdeaCategory;

const CATEGORY_LABELS: Record<IdeaCategory, string> = {
  styl: "Stroje i zakupy",
  moodboard: "Moodboardy",
  projekty: "Projekty",
  pokoj: "Pokój i biurko",
  inne: "Inne",
};

const STATUS_TABS: { id: StatusTab; label: string }[] = [
  { id: "unrated", label: "Do oceny" },
  { id: "like", label: "Podoba się" },
  { id: "dislike", label: "Odrzucone" },
  { id: "all", label: "Wszystkie" },
];

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function IdeaImg({ src }: { src: string }) {
  const url = useFileUrl(src);
  if (!url) return <span className="idea-img-loading" />;
  return <img src={url} alt="" loading="lazy" decoding="async" />;
}

interface IdeasViewProps {
  searchRef: Ref<HTMLInputElement>;
  backLabel: string | null;
  query: string;
  onQuery: (query: string) => void;
  onBack: () => void;
  onOpenInspiration: (noteId: string) => void;
  onToast: (text: string) => void;
}

export function IdeasView({ searchRef, backLabel, query, onQuery, onBack, onOpenInspiration, onToast }: IdeasViewProps) {
  const unratedSignal = useUnratedIdeas();
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [statusTab, setStatusTab] = useState<StatusTab>("unrated");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [sessionRated, setSessionRated] = useState<Set<string>>(() => new Set());
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const [savingReasonId, setSavingReasonId] = useState<string | null>(null);
  const [savedReasonId, setSavedReasonId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ src: string; alt: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    let alive = true;
    api
      .ideas()
      .then(({ ideas: list }) => {
        if (!alive) return;
        setIdeas(list);
        sync.setIdeas(list.filter((i) => i.rating === null).length);
        setError(null);
      })
      .catch(() => alive && setError("Dostępne tylko online"));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => load(), [load, unratedSignal]);

  const statusCounts = useMemo(() => {
    const list = ideas ?? [];
    return {
      unrated: list.filter((i) => i.rating === null).length,
      like: list.filter((i) => i.rating === "like").length,
      dislike: list.filter((i) => i.rating === "dislike").length,
      all: list.length,
    };
  }, [ideas]);

  const byStatus = useMemo(() => {
    const list = ideas ?? [];
    if (statusTab === "unrated") return list.filter((i) => i.rating === null || sessionRated.has(i.id));
    if (statusTab === "like") return list.filter((i) => i.rating === "like");
    if (statusTab === "dislike") return list.filter((i) => i.rating === "dislike");
    return list;
  }, [ideas, statusTab, sessionRated]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<IdeaCategory, number>();
    for (const idea of byStatus) counts.set(idea.category, (counts.get(idea.category) ?? 0) + 1);
    return counts;
  }, [byStatus]);

  const visible = useMemo(() => {
    let list = category === "all" ? byStatus : byStatus.filter((i) => i.category === category);
    if (query.trim()) {
      list = list.filter((i) => matchesQuery([i.title, i.body, i.url ?? "", i.reason ?? "", i.source].join("\n"), query));
    }
    return list;
  }, [byStatus, category, query]);

  const switchStatus = (next: StatusTab) => {
    setStatusTab(next);
    setSessionRated(new Set());
    scroller.current?.scrollTo({ top: 0, behavior: "instant" });
  };

  const applyIdeaUpdate = (updated: Idea) => {
    setIdeas((prev) => {
      if (!prev) return prev;
      const next = prev.map((i) => (i.id === updated.id ? updated : i));
      sync.setIdeas(next.filter((i) => i.rating === null).length);
      return next;
    });
  };

  const rate = async (idea: Idea, next: IdeaRating) => {
    const target: IdeaRating | null = idea.rating === next ? null : next;
    const draft = reasonDrafts[idea.id] ?? idea.reason ?? "";
    const reason = target === null ? null : draft.trim() || null;
    setError(null);
    if (statusTab === "unrated" && target !== null) {
      setSessionRated((prev) => new Set(prev).add(idea.id));
    }
    try {
      const { idea: updated } = await api.rateIdea(idea.id, target, reason);
      applyIdeaUpdate(updated);
      setReasonDrafts((prev) => ({ ...prev, [idea.id]: updated.reason ?? "" }));
    } catch {
      setError("Nie udało się zapisać oceny");
    }
  };

  const saveReason = async (idea: Idea) => {
    if (!idea.rating) return;
    const draft = (reasonDrafts[idea.id] ?? idea.reason ?? "").trim();
    if (draft === (idea.reason ?? "")) return;
    setSavingReasonId(idea.id);
    setError(null);
    try {
      const { idea: updated } = await api.rateIdea(idea.id, idea.rating, draft || null);
      applyIdeaUpdate(updated);
      setReasonDrafts((prev) => ({ ...prev, [idea.id]: updated.reason ?? "" }));
      setSavedReasonId(idea.id);
      window.setTimeout(() => setSavedReasonId((cur) => (cur === idea.id ? null : cur)), 1800);
    } catch {
      setError("Nie udało się zapisać powodu");
    } finally {
      setSavingReasonId((cur) => (cur === idea.id ? null : cur));
    }
  };

  const promote = async (idea: Idea) => {
    setPromotingId(idea.id);
    setError(null);
    try {
      const { idea: updated, note } = await api.promoteIdea(idea.id);
      await db.notes.put(fromServer(note));
      applyIdeaUpdate(updated);
      sync.schedule(0);
      onToast("Zapisano w Inspiracjach");
    } catch {
      setError("Nie udało się zapisać w Inspiracjach");
    } finally {
      setPromotingId((cur) => (cur === idea.id ? null : cur));
    }
  };

  const remove = async (id: string) => {
    setError(null);
    setIdeas((prev) => {
      if (!prev) return prev;
      const next = prev.filter((i) => i.id !== id);
      sync.setIdeas(next.filter((i) => i.rating === null).length);
      return next;
    });
    try {
      await api.deleteIdea(id);
    } catch {
      setError("Nie udało się usunąć pomysłu");
      load();
    }
  };

  const showOtherCategory = (categoryCounts.get("inne") ?? 0) > 0 || category === "inne";
  const categoryList = IDEA_CATEGORIES.filter((c) => c !== "inne" || showOtherCategory);

  return (
    <>
      <div className="list-pane ideas-pane">
        <header className="list-header ideas-header">
          <div className="list-toolbar">
            {backLabel !== null && (
              <button type="button" className="nav-back glass" aria-label={backLabel} onClick={onBack}>
                <BackIcon />
                <span>{backLabel}</span>
              </button>
            )}
            <h1 className="large-title">Pomysły</h1>
            <div className="toolbar-actions board-actions">
              <label className="search wide-only">
                <SearchIcon />
                <input
                  ref={searchRef}
                  type="search"
                  placeholder="Szukaj"
                  value={query}
                  onChange={(e) => onQuery(e.target.value)}
                  enterKeyHint="search"
                  autoComplete="off"
                  aria-label="Szukaj w pomysłach"
                />
              </label>
            </div>
          </div>

          <div className="ideas-filters">
            <div className="view-filter-row" role="tablist" aria-label="Status pomysłów">
              {STATUS_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  className="view-filter-tab"
                  aria-selected={statusTab === tab.id}
                  onClick={() => switchStatus(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="view-filter-count">{statusCounts[tab.id]}</span>
                </button>
              ))}
            </div>

            {backLabel === null ? (
              <select
                className="ideas-category-select"
                aria-label="Kategoria pomysłów"
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value as CategoryFilter);
                  scroller.current?.scrollTo({ top: 0, behavior: "instant" });
                }}
              >
                <option value="all">Wszystkie kategorie</option>
                {categoryList.map((cat) => (
                  <option key={cat} value={cat}>{CATEGORY_LABELS[cat]} ({categoryCounts.get(cat) ?? 0})</option>
                ))}
              </select>
            ) : (
              <div className="ideas-categories" role="tablist" aria-label="Kategorie pomysłów">
                <button
                  type="button"
                  role="tab"
                  className="chip"
                  aria-pressed={category === "all"}
                  onClick={() => {
                    setCategory("all");
                    scroller.current?.scrollTo({ top: 0, behavior: "instant" });
                  }}
                >
                  Wszystkie
                </button>
                {categoryList.map((cat) => {
                  const count = categoryCounts.get(cat) ?? 0;
                  return (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      className="chip"
                      aria-pressed={category === cat}
                      onClick={() => {
                        setCategory(cat);
                        scroller.current?.scrollTo({ top: 0, behavior: "instant" });
                      }}
                    >
                      {CATEGORY_LABELS[cat]}
                      {count > 0 && <span className="chip-count">{count}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </header>

        <div className="view-scroll" ref={scroller}>
        {error && <p className="settings-error ideas-error">{error}</p>}

        {ideas !== null && visible.length === 0 && (
          <p className="list-empty">
            {query.trim() ? "Brak wyników" : statusTab === "unrated" ? "Brak pomysłów do oceny" : "Brak pomysłów"}
          </p>
        )}

        {visible.length > 0 && (
          <ul className="ideas-grid">
            {visible.map((idea) => {
              const lines = plainLines(idea.body);
              const isLong = lines.length > 5 || idea.body.length > 280;
              const isExpanded = expanded.has(idea.id);
              const draft = reasonDrafts[idea.id] ?? idea.reason ?? "";
              const reasonChanged = draft.trim() !== (idea.reason ?? "");
              const extraImages = idea.images.length > 4 ? idea.images.length - 4 : 0;

              return (
                <li key={idea.id} className="idea-card" data-rating={idea.rating ?? undefined}>
                  {idea.images.length === 1 && (
                    <button
                      type="button"
                      className="idea-cover"
                      aria-label="Powiększ zdjęcie"
                      onClick={() => setViewer({ src: idea.images[0], alt: idea.title })}
                    >
                      <IdeaImg src={idea.images[0]} />
                    </button>
                  )}

                  {idea.images.length > 1 && (
                    <div className="idea-collage" data-count={Math.min(idea.images.length, 4)}>
                      {idea.images.slice(0, 4).map((src, i) => (
                        <button
                          key={`${i}:${src}`}
                          type="button"
                          className="idea-collage-tile"
                          aria-label="Powiększ zdjęcie"
                          onClick={() => setViewer({ src, alt: idea.title })}
                        >
                          <IdeaImg src={src} />
                          {i === 3 && extraImages > 0 && <span className="idea-collage-more">+{extraImages}</span>}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="idea-card-body">
                    <div className="idea-card-head">
                      <span className="idea-category-badge" data-category={idea.category}>
                        {CATEGORY_LABELS[idea.category]}
                      </span>
                      <span className="idea-meta">
                        {idea.source} · {rowDate(idea.createdAt)}
                      </span>
                      <button
                        type="button"
                        className="icon-button idea-delete"
                        aria-label="Usuń pomysł"
                        title="Usuń"
                        onClick={() => void remove(idea.id)}
                      >
                        <TrashIcon />
                      </button>
                    </div>

                    <h3 className="idea-title">{idea.title}</h3>

                    {lines.length > 0 && (
                      <div className="idea-text-wrap">
                        <p className="idea-text" data-clamped={(isLong && !isExpanded) || undefined}>
                          {lines.join("\n")}
                        </p>
                        {isLong && (
                          <button
                            type="button"
                            className="idea-more-btn"
                            onClick={() =>
                              setExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(idea.id)) next.delete(idea.id);
                                else next.add(idea.id);
                                return next;
                              })
                            }
                          >
                            {isExpanded ? "Mniej" : "Więcej"}
                          </button>
                        )}
                      </div>
                    )}

                    {idea.url && (
                      <a className="idea-link" href={idea.url} target="_blank" rel="noopener noreferrer">
                        <ExternalLinkIcon />
                        <span>{hostOf(idea.url)}</span>
                      </a>
                    )}
                  </div>

                  <div className="idea-card-foot">
                    <div className="idea-rate-row">
                      <button
                        type="button"
                        className="idea-rate-btn"
                        data-choice="like"
                        aria-label="Podoba się"
                        title="Podoba się"
                        aria-pressed={idea.rating === "like"}
                        onClick={() => void rate(idea, "like")}
                      >
                        <ThumbUpIcon />
                        <span>Podoba się</span>
                      </button>
                      <button
                        type="button"
                        className="idea-rate-btn"
                        data-choice="dislike"
                        aria-label="Nie podoba się"
                        title="Nie podoba się"
                        aria-pressed={idea.rating === "dislike"}
                        onClick={() => void rate(idea, "dislike")}
                      >
                        <ThumbDownIcon />
                        <span>Nie</span>
                      </button>
                      {idea.rating === "like" &&
                        (idea.promotedNoteId ? (
                          <button
                            type="button"
                            className="idea-promote-btn"
                            data-promoted="true"
                            onClick={() => onOpenInspiration(idea.promotedNoteId!)}
                          >
                            <BoardIcon />
                            <span>W Inspiracjach</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="idea-promote-btn"
                            disabled={promotingId === idea.id}
                            onClick={() => void promote(idea)}
                          >
                            <BoardIcon />
                            <span>{promotingId === idea.id ? "Zapisywanie…" : "Do Inspiracji"}</span>
                          </button>
                        ))}
                    </div>

                    {idea.rating !== null && (
                      <form
                        className="idea-reason-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void saveReason(idea);
                        }}
                      >
                        <input
                          type="text"
                          className="idea-reason-input"
                          placeholder="Powód (opcjonalnie)"
                          aria-label="Powód oceny"
                          value={draft}
                          maxLength={MAX_IDEA_REASON}
                          onChange={(e) => setReasonDrafts((prev) => ({ ...prev, [idea.id]: e.target.value }))}
                          onBlur={() => {
                            if (reasonChanged) void saveReason(idea);
                          }}
                        />
                        {(reasonChanged || savedReasonId === idea.id) && (
                          <button
                            type="submit"
                            className="text-button idea-reason-save"
                            disabled={savingReasonId === idea.id || !reasonChanged}
                          >
                            {savedReasonId === idea.id ? "Zapisano" : "Zapisz"}
                          </button>
                        )}
                      </form>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        </div>
      </div>
      <ImageViewer image={viewer} onClose={() => setViewer(null)} />
    </>
  );
}
