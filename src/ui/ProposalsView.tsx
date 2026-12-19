import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plainLines } from "../../shared/text.ts";
import type { NoteKind, Proposal } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { tileOf } from "../lib/board.ts";
import { lineDiff } from "../lib/diff.ts";
import { useFileUrl } from "../lib/files.ts";
import { rowDate } from "../lib/format.ts";
import { sync, usePendingProposals } from "../lib/sync.ts";
import { AttachIcon, BackIcon, CheckIcon, CloseIcon, ExternalLinkIcon } from "./icons.tsx";
import { ImageViewer } from "./ImageViewer.tsx";

type Filter = "all" | "inspiration" | "notes";

const ACTION_LABELS: Record<Proposal["action"], string> = {
  create: "Nowa",
  update: "Zmiana",
  delete: "Usunięcie",
};

interface ProposalsViewProps {
  backLabel: string | null;
  onBack: () => void;
  onToast: (text: string) => void;
}

function ProposalImage({ src, onOpen }: { src: string; onOpen: (src: string) => void }) {
  const url = useFileUrl(src);
  if (!url) return <span className="proposal-thumb proposal-thumb-loading" />;
  return (
    <button
      type="button"
      className="proposal-thumb"
      aria-label="Powiększ zdjęcie"
      onClick={(event) => {
        event.stopPropagation();
        onOpen(src);
      }}
    >
      <img src={url} alt="" loading="lazy" decoding="async" />
    </button>
  );
}

function DiffBlock({ before, after }: { before: string; after: string }) {
  const lines = lineDiff(before, after);
  return (
    <div className="diff">
      {lines.map((line, index) =>
        line.kind === "gap" ? (
          <div key={index} className="diff-gap" aria-hidden="true">
            ⋯
          </div>
        ) : (
          <div key={index} className={`diff-line diff-${line.kind}`}>
            {line.text || " "}
          </div>
        ),
      )}
    </div>
  );
}

const kindNames: Record<NoteKind, string> = {
  note: "Notatka", list: "Lista", inspiration: "Inspiracja", feed: "Feed", panels: "Panele", gallery: "Galeria",
};

function destinationLabel(kind: NoteKind, folderName: string | null): string {
  if (kind === "inspiration") return "Inspiracja";
  if (kind === "list") return folderName ? `Lista · ${folderName}` : "Lista";
  return folderName || "Notatki";
}

export function ProposalsView({ backLabel, onBack, onToast }: ProposalsViewProps) {
  const pending = usePendingProposals();
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [diffMode, setDiffMode] = useState<Record<string, boolean>>({});
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ src: string; alt: string } | null>(null);
  const cardRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const busyRef = useRef(busyIds);
  busyRef.current = busyIds;

  const load = useCallback(() => {
    let alive = true;
    api
      .proposals()
      .then(({ proposals: list }) => {
        if (!alive) return;
        const visible = list.filter((p) => !busyRef.current.has(p.id));
        setProposals(visible);
        sync.setProposals(visible.length);
        setError(null);
      })
      .catch(() => alive && setError("Dostępne tylko online"));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => load(), [load, pending]);

  const hasInspirations = useMemo(() => (proposals ?? []).some((p) => p.kind === "inspiration"), [proposals]);
  const hasNotes = useMemo(() => (proposals ?? []).some((p) => p.kind !== "inspiration"), [proposals]);
  const showFilter = hasInspirations && hasNotes;

  useEffect(() => {
    if (!showFilter && filter !== "all") setFilter("all");
  }, [showFilter, filter]);

  const filtered = useMemo(() => {
    const list = proposals ?? [];
    if (filter === "inspiration") return list.filter((p) => p.kind === "inspiration");
    if (filter === "notes") return list.filter((p) => p.kind !== "inspiration");
    return list;
  }, [proposals, filter]);

  useEffect(() => {
    if (!filtered.length) {
      setActiveId(null);
      return;
    }
    if (!activeId || !filtered.some((p) => p.id === activeId)) {
      setActiveId(filtered[0].id);
    }
  }, [filtered, activeId]);

  const decideOne = useCallback(
    async (id: string, accept: boolean) => {
      if (busyIds.has(id) || bulkBusy) return;
      const index = filtered.findIndex((p) => p.id === id);
      const nextActive = filtered[index + 1]?.id ?? filtered[index - 1]?.id ?? null;
      setError(null);
      setBusyIds((prev) => new Set(prev).add(id));
      setProposals((prev) => {
        const next = prev ? prev.filter((p) => p.id !== id) : null;
        if (next) sync.setProposals(next.length);
        return next;
      });
      if (nextActive) setActiveId(nextActive);
      try {
        await api.decide(id, accept);
        onToast(accept ? "Zatwierdzono" : "Odrzucono");
      } catch {
        setError("Nie udało się zapisać decyzji");
        load();
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        sync.schedule(0);
      }
    },
    [busyIds, bulkBusy, filtered, load, onToast],
  );

  const decideAll = async (items: Proposal[], accept: boolean) => {
    if (bulkBusy || !items.length) return;
    setBulkBusy(true);
    setError(null);
    const ids = new Set(items.map((p) => p.id));
    setProposals((prev) => {
      const next = prev ? prev.filter((p) => !ids.has(p.id)) : null;
      if (next) sync.setProposals(next.length);
      return next;
    });
    let failed = false;
    for (const item of items) {
      try {
        await api.decide(item.id, accept);
      } catch {
        failed = true;
      }
    }
    setBulkBusy(false);
    if (failed) {
      setError("Nie wszystkie zmiany dało się zastosować");
      load();
    } else {
      onToast(accept ? "Zatwierdzono wszystkie" : "Odrzucono wszystkie");
    }
    sync.schedule(0);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector("dialog[open], :popover-open")) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!filtered.length) return;
      const current = activeId ? filtered.findIndex((p) => p.id === activeId) : 0;
      const index = current >= 0 ? current : 0;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        const next = filtered[Math.min(index + 1, filtered.length - 1)];
        if (next) {
          setActiveId(next.id);
          cardRefs.current.get(next.id)?.scrollIntoView({ block: "nearest" });
        }
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        const prev = filtered[Math.max(index - 1, 0)];
        if (prev) {
          setActiveId(prev.id);
          cardRefs.current.get(prev.id)?.scrollIntoView({ block: "nearest" });
        }
      } else if ((event.key === "a" || event.key === "A") && filtered[index]) {
        event.preventDefault();
        void decideOne(filtered[index].id, true);
      } else if ((event.key === "r" || event.key === "R") && filtered[index]) {
        event.preventDefault();
        void decideOne(filtered[index].id, false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filtered, activeId, decideOne]);

  return (
    <>
      <div className="list-pane proposals-pane">
        <header className="list-header proposals-header">
          <div className="list-toolbar">
            {backLabel !== null && (
              <button type="button" className="nav-back glass" aria-label={backLabel} onClick={onBack}>
                <BackIcon />
                <span>{backLabel}</span>
              </button>
            )}
            <h1 className="large-title">Do zatwierdzenia</h1>
            {proposals !== null && proposals.length > 0 && <span className="view-count-pill">{proposals.length}</span>}
            <div className="toolbar-actions proposals-toolbar-actions">
              {filtered.length > 1 && (
                <button
                  type="button"
                  className="proposals-accept-all"
                  disabled={bulkBusy}
                  onClick={() => void decideAll(filtered, true)}
                >
                  <CheckIcon />
                  <span>Zatwierdź wszystkie</span>
                </button>
              )}
            </div>
          </div>
          {showFilter && (
            <div className="view-filter-row" role="tablist" aria-label="Filtr propozycji">
              {(
                [
                  ["all", "Wszystkie"],
                  ["inspiration", "Inspiracje"],
                  ["notes", "Notatki"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  className="view-filter-tab"
                  aria-selected={filter === key}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </header>

        <div className="view-scroll">
        {error && <p className="settings-error proposals-error">{error}</p>}

        {proposals !== null && filtered.length === 0 && <p className="list-empty">Brak propozycji</p>}

        {filtered.length > 0 && (
          <ul className="proposals-grid">
            {filtered.map((p) => {
              const hasDiff = p.action !== "delete" && p.before !== p.after;
              const showDiff = hasDiff && (diffMode[p.id] ?? p.action === "update");
              const changes = p.changes;
              const details = [
                changes?.restored && "Przywróć z kosza",
                changes?.moved && `Przenieś do ${p.folderName ?? "Notatki"}`,
                changes?.kind && `Zmień typ na „${kindNames[changes.kind]}”`,
                changes?.pinned !== undefined && (changes.pinned ? "Przypnij" : "Odepnij"),
              ].filter(Boolean);
              const afterText = p.after ?? "";
              const preview = tileOf(afterText);
              const lines = p.action === "delete" ? plainLines(p.before, 4) : preview.lines;
              const isBusy = bulkBusy || busyIds.has(p.id);
              const isActive = p.id === activeId;
              return (
                <li
                  key={p.id}
                  ref={(el) => {
                    if (el) cardRefs.current.set(p.id, el);
                    else cardRefs.current.delete(p.id);
                  }}
                  className="proposal-card"
                  data-active={isActive || undefined}
                  data-kind={p.kind}
                  onClick={() => setActiveId(p.id)}
                >
                  <div className="proposal-card-head">
                    <div className="proposal-badges">
                      <span className="proposal-kind" data-kind={p.kind}>
                        {destinationLabel(p.kind, p.folderName)}
                      </span>
                      <span className="proposal-action-badge" data-action={p.action}>
                        {ACTION_LABELS[p.action]}
                      </span>
                    </div>
                    {hasDiff && (
                      <button
                        type="button"
                        className="proposal-mode-toggle"
                        onClick={(event) => {
                          event.stopPropagation();
                          setDiffMode((prev) => ({ ...prev, [p.id]: !showDiff }));
                        }}
                      >
                        {showDiff ? "Podgląd" : "Zmiany"}
                      </button>
                    )}
                  </div>

                  <div className="proposal-meta">
                    {p.tokenName} · {rowDate(p.createdAt)}
                  </div>

                  {details.length > 0 && <div className="proposal-meta">{details.join(" · ")}</div>}
                  {preview.images.length > 0 && (
                    <div className="proposal-media" data-count={Math.min(preview.images.length, 4)}>
                      {preview.images.slice(0, 4).map((src, i) => (
                        <ProposalImage key={`${i}:${src}`} src={src} onOpen={(img) => setViewer({ src: img, alt: p.title || "Propozycja" })} />
                      ))}
                    </div>
                  )}

                  {showDiff ? (
                    <>
                      <div className="proposal-title">{p.title || "Bez tytułu"}</div>
                      <DiffBlock before={p.before} after={afterText} />
                    </>
                  ) : (
                    <div className="proposal-preview">
                      {preview.url && (
                        <a
                          className="proposal-link"
                          href={preview.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <ExternalLinkIcon />
                          <span>{preview.host || preview.url}</span>
                        </a>
                      )}
                      {preview.files.length > 0 && (
                        <div className="tile-files">
                          {preview.files.map((file, i) => (
                            <span key={`${i}:${file.src}`} className="tile-file">
                              <AttachIcon />
                              <span>{file.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="proposal-title">{p.title || lines[0] || "Bez tytułu"}</div>
                      {lines.length > 1 && <p className="proposal-excerpt">{lines.slice(1, 7).join("\n")}</p>}
                    </div>
                  )}

                  <div className="proposal-card-actions">
                    <button
                      type="button"
                      className="proposal-btn proposal-reject"
                      disabled={isBusy}
                      onClick={(event) => {
                        event.stopPropagation();
                        void decideOne(p.id, false);
                      }}
                    >
                      <CloseIcon />
                      <span>Odrzuć</span>
                    </button>
                    <button
                      type="button"
                      className="proposal-btn proposal-accept"
                      disabled={isBusy}
                      onClick={(event) => {
                        event.stopPropagation();
                        void decideOne(p.id, true);
                      }}
                    >
                      <CheckIcon />
                      <span>Zatwierdź</span>
                    </button>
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
