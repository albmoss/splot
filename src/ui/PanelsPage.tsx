import { useMediaQuery, WIDE_QUERY } from "./useMediaQuery.ts";
import { ItemActions } from "./ItemActions.tsx";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type MutableRefObject, type ReactNode } from "react";
import {
  parsePanelsPage,
  serializePanelsPage,
  type PanelsPageCard,
  type PanelsPageColumn,
  type PanelsPageData,
} from "../../shared/pages.ts";
import { matchesQuery } from "../../shared/text.ts";
import {
  MAX_CARD_DESC,
  MAX_CARD_TITLE,
  MAX_COLUMN_NAME,
  MAX_SUBCATEGORY,
  PANEL_COLORS,
  type PanelCardStyle,
  type PanelColor,
} from "../../shared/types.ts";
import type { LocalNote } from "../lib/db.ts";
import { ContextMenu, placeMenu, type MenuState } from "./ContextMenu.tsx";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CloseIcon,
  ColumnAfterIcon,
  ColumnsViewIcon,
  EditIcon,
  ExternalLinkIcon,
  GridViewIcon,
  MoreIcon,
  PlusIcon,
  RectCardIcon,
  SearchIcon,
  SquareCardIcon,
  TrashIcon,
} from "./icons.tsx";
import { ConfirmDialog, Modal } from "./Modal.tsx";

const COLOR_LABELS: Record<PanelColor, string> = {
  blue: "Niebieski",
  indigo: "Indygo",
  purple: "Fioletowy",
  teal: "Morski",
  green: "Zielony",
  coral: "Koralowy",
  slate: "Grafitowy",
};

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

interface PanelsPageProps {
  note: LocalNote;
  readOnly: boolean;
  backButton: ReactNode;
  toolbarEnd: ReactNode;
  typeSwitcher?: ReactNode;
  flushTitleRef?: MutableRefObject<(() => void) | null>;
  onChangeBody: (nextBody: string) => void;
  onToast?: (text: string) => void;
}

interface ColumnDialogState {
  id: string | null;
  name: string;
  color: PanelColor;
}

interface CardDialogState {
  id: string | null;
  columnId: string;
  title: string;
  url: string;
  subcategory: string;
  description: string;
}

interface ConfirmState {
  title: string;
  message: string;
  action: string;
  run: () => void;
}

const ungrouped: PanelsPageColumn = { id: "", name: "Bez kolumny", color: "slate" };

export function PanelsPage({ note, readOnly, backButton, toolbarEnd, typeSwitcher, flushTitleRef, onChangeBody, onToast }: PanelsPageProps) {
  const wide = useMediaQuery(WIDE_QUERY);
  const data = useMemo(() => parsePanelsPage(note.body), [note.body]);
  const layout = data.layout === "canvas" ? "grid" : data.layout;
  const columns = useMemo(() => data.cards.some((c) => !c.columnId) ? [...data.columns, ungrouped] : data.columns, [data]);
  const [title, setTitle] = useState(data.title);
  const titleRef = useRef(title);
  titleRef.current = title;
  const titleFocused = useRef(false);
  const titleTimer = useRef<number | undefined>(undefined);
  const [subcategory, setSubcategory] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [columnDialog, setColumnDialog] = useState<ColumnDialogState | null>(null);
  const [cardDialog, setCardDialog] = useState<CardDialogState | null>(null);
  const [showSubcategory, setShowSubcategory] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropColumnId, setDropColumnId] = useState<string | null>(null);
  const [dropBeforeId, setDropBeforeId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSubcategory(null);
    setQuery("");
    setSearchOpen(false);
  }, [note.id]);

  useEffect(() => {
    if (!titleFocused.current) setTitle(data.title);
  }, [data.title, note.id]);

  useEffect(() => () => clearTimeout(titleTimer.current), []);

  const persist = useCallback(
    (next: PanelsPageData) => {
      if (readOnly) return;
      onChangeBody(serializePanelsPage(next));
    },
    [onChangeBody, readOnly],
  );

  const commitTitle = useCallback(
    (raw: string) => {
      clearTimeout(titleTimer.current);
      const clean = raw.trim() || "Panele";
      if (clean !== data.title) persist({ ...data, title: clean });
    },
    [data, persist],
  );

  useEffect(() => {
    if (!flushTitleRef) return;
    flushTitleRef.current = () => {
      clearTimeout(titleTimer.current);
      titleTimer.current = undefined;
      const clean = titleRef.current.trim() || "Panele";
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
      const clean = value.trim() || "Panele";
      if (clean !== data.title) persist({ ...data, title: clean });
    }, 350);
  };

  const subcategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of data.cards) {
      const sub = card.subcategory.trim();
      if (!sub) continue;
      counts.set(sub, (counts.get(sub) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pl"));
  }, [data.cards]);

  useEffect(() => {
    if (subcategory && !subcategories.some(([s]) => s === subcategory)) setSubcategory(null);
  }, [subcategory, subcategories]);

  const filteredCards = useMemo(() => {
    let list = data.cards;
    if (subcategory) list = list.filter((c) => c.subcategory.trim() === subcategory);
    if (query.trim()) {
      list = list.filter((c) =>
        matchesQuery([c.title, c.url ?? "", c.description, c.subcategory, c.tags.join(" ")].join("\n"), query),
      );
    }
    return list;
  }, [data.cards, subcategory, query]);

  const cardsByColumn = useMemo(() => {
    const map = new Map<string, PanelsPageCard[]>();
    for (const col of columns) map.set(col.id, []);
    for (const card of filteredCards) {
      const bucket = map.get(card.columnId);
      if (bucket) bucket.push(card);
    }
    return map;
  }, [columns, filteredCards]);

  const toggleSearch = () => {
    if (searchOpen) {
      setQuery("");
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  };

  const setLayout = (next: "board" | "grid") => {
    if (next !== data.layout) persist({ ...data, layout: next });
  };

  const setCardStyle = (cardStyle: PanelCardStyle) => {
    if (cardStyle !== data.cardStyle) persist({ ...data, cardStyle });
  };

  const openCreateColumn = () => {
    if (readOnly) return;
    setColumnDialog({
      id: null,
      name: "",
      color: PANEL_COLORS[data.columns.length % PANEL_COLORS.length]!,
    });
  };

  const submitColumn = (event: FormEvent) => {
    event.preventDefault();
    if (!columnDialog || readOnly) return;
    const name = columnDialog.name.trim();
    if (!name) return;
    if (columnDialog.id) {
      persist({
        ...data,
        columns: data.columns.map((c) => (c.id === columnDialog.id ? { ...c, name, color: columnDialog.color } : c)),
      });
      onToast?.("Zapisano kolumnę");
    } else {
      const created: PanelsPageColumn = {
        id: crypto.randomUUID(),
        name,
        color: columnDialog.color,
      };
      persist({ ...data, columns: [...data.columns, created] });
      onToast?.("Dodano kolumnę");
    }
    setColumnDialog(null);
  };

  const moveColumn = (colId: string, delta: -1 | 1) => {
    if (readOnly) return;
    const idx = data.columns.findIndex((c) => c.id === colId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= data.columns.length) return;
    const nextCols = [...data.columns];
    const [moved] = nextCols.splice(idx, 1);
    nextCols.splice(target, 0, moved!);
    persist({ ...data, columns: nextCols });
  };

  const requestDeleteColumn = (col: PanelsPageColumn) => {
    if (readOnly) return;
    const count = data.cards.filter((c) => c.columnId === col.id).length;
    setConfirm({
      title: `Usunąć kolumnę „${col.name}”?`,
      message: count ? `${count} kart w tej kolumnie zniknie` : "Kolumna jest pusta",
      action: "Usuń",
      run: () => {
        persist({
          ...data,
          columns: data.columns.filter((c) => c.id !== col.id),
          cards: data.cards.filter((c) => c.columnId !== col.id),
        });
        onToast?.("Usunięto kolumnę");
      },
    });
  };

  const openCreateCard = (columnId?: string) => {
    if (readOnly) return;
    setShowSubcategory(false);
    const targetCol = columnId ?? data.columns[0]?.id ?? "";
    setCardDialog({
      id: null,
      columnId: targetCol,
      title: "",
      url: "",
      subcategory: subcategory ?? "",
      description: "",
    });
  };

  const openEditCard = (card: PanelsPageCard) => {
    if (readOnly) return;
    setShowSubcategory(Boolean(card.subcategory));
    setCardDialog({
      id: card.id,
      columnId: card.columnId,
      title: card.title,
      url: card.url ?? "",
      subcategory: card.subcategory,
      description: card.description,
    });
  };

  const submitCard = (event: FormEvent) => {
    event.preventDefault();
    if (!cardDialog || readOnly) return;
    const cleanTitle = cardDialog.title.trim();
    if (!cleanTitle) return;
    const url = normalizeUrlInput(cardDialog.url);
    const sub = cardDialog.subcategory.trim();
    const desc = cardDialog.description.trim();

    if (cardDialog.id) {
      persist({
        ...data,
        cards: data.cards.map((c) =>
          c.id === cardDialog.id
            ? { ...c, columnId: cardDialog.columnId, title: cleanTitle, url, subcategory: sub, description: desc }
            : c,
        ),
      });
      onToast?.("Zapisano kartę");
    } else {
      const created: PanelsPageCard = {
        id: crypto.randomUUID(),
        columnId: cardDialog.columnId,
        title: cleanTitle,
        url,
        description: desc,
        subcategory: sub,
        tags: [],
        sourceFeedNoteId: null,
        sourceFeedItemId: null,
        createdAt: Date.now(),
      };
      persist({ ...data, cards: [...data.cards, created] });
      onToast?.("Dodano kartę");
      setQuery("");
    }
    setCardDialog(null);
  };

  const deleteCard = (card: PanelsPageCard) => {
    if (readOnly) return;
    persist({ ...data, cards: data.cards.filter((c) => c.id !== card.id) });
    onToast?.("Usunięto kartę");
  };

  const dropCard = (cardId: string, targetColumnId: string, beforeCardId: string | null) => {
    if (readOnly || beforeCardId === cardId) return;
    const dragged = data.cards.find((c) => c.id === cardId);
    if (!dragged) return;
    const without = data.cards.filter((c) => c.id !== cardId);
    const movedCard: PanelsPageCard = { ...dragged, columnId: targetColumnId };
    if (beforeCardId) {
      const targetIndex = without.findIndex((c) => c.id === beforeCardId);
      if (targetIndex >= 0) {
        without.splice(targetIndex, 0, movedCard);
        persist({ ...data, cards: without });
        return;
      }
    }
    let lastColIdx = -1;
    for (let i = 0; i < without.length; i++) {
      if (without[i]!.columnId === targetColumnId) lastColIdx = i;
    }
    if (lastColIdx >= 0) without.splice(lastColIdx + 1, 0, movedCard);
    else without.push(movedCard);
    persist({ ...data, cards: without });
  };

  const clearDrag = () => {
    setDraggingId(null);
    setDropColumnId(null);
    setDropBeforeId(null);
  };

  const onCardDragStart = (event: DragEvent<HTMLElement>, card: PanelsPageCard) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", card.id);
    setDraggingId(card.id);
  };

  const onCardDragOver = (event: DragEvent<HTMLElement>, colId: string, cardId: string) => {
    if (!draggingId || draggingId === cardId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (dropColumnId !== colId) setDropColumnId(colId);
    if (dropBeforeId !== cardId) setDropBeforeId(cardId);
  };

  const onColumnDragOver = (event: DragEvent<HTMLElement>, colId: string) => {
    if (!draggingId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropColumnId !== colId) setDropColumnId(colId);
    if (dropBeforeId !== null) setDropBeforeId(null);
  };

  const onColumnDrop = (event: DragEvent<HTMLElement>, colId: string, beforeCardId: string | null) => {
    event.preventDefault();
    event.stopPropagation();
    const id = draggingId || event.dataTransfer.getData("text/plain");
    clearDrag();
    if (id) dropCard(id, colId, beforeCardId);
  };

  const openColumnMenu = (event: React.MouseEvent<HTMLButtonElement>, col: PanelsPageColumn, index: number) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const items = [
      {
        label: "Edytuj",
        icon: <EditIcon />,
        danger: false,
        run: () => setColumnDialog({ id: col.id, name: col.name, color: col.color }),
      },
      ...(index > 0
        ? [
            {
              label: "Przesuń w lewo",
              shortLabel: "W lewo",
              icon: <ArrowLeftIcon />,
              danger: false,
              run: () => moveColumn(col.id, -1),
            },
          ]
        : []),
      ...(index < data.columns.length - 1
        ? [
            {
              label: "Przesuń w prawo",
              shortLabel: "W prawo",
              icon: <ArrowRightIcon />,
              danger: false,
              run: () => moveColumn(col.id, 1),
            },
          ]
        : []),
      {
        label: "Usuń",
        icon: <TrashIcon />,
        danger: true,
        run: () => requestDeleteColumn(col),
      },
    ];
    setMenu(placeMenu(rect.left, rect.bottom + 6, items));
  };

  const renderCard = (card: PanelsPageCard, col: PanelsPageColumn, draggable: boolean) => {
    const host = card.url ? hostOf(card.url) : null;
    const isDragging = draggingId === card.id;
    const isDropBefore = dropColumnId === col.id && dropBeforeId === card.id && draggingId !== card.id;

    const colNameKey = col.name.trim().toLowerCase();
    const subKey = card.subcategory.trim().toLowerCase();
    const visibleTags = card.tags.filter((t) => {
      const k = t.trim().toLowerCase();
      return k && k !== colNameKey && k !== subKey;
    });

    return (
      <article
        key={card.id}
        className="panel-card"
        data-style={data.cardStyle}
        data-dragging={isDragging || undefined}
        data-drop-before={isDropBefore || undefined}
        draggable={draggable}
        onDragStart={draggable ? (e) => onCardDragStart(e, card) : undefined}
        onDragEnd={draggable ? clearDrag : undefined}
        onDragOver={draggable ? (e) => onCardDragOver(e, col.id, card.id) : undefined}
        onDrop={draggable ? (e) => onColumnDrop(e, col.id, card.id) : undefined}
      >
        <div className="panel-card-top">
          <span className="panel-card-host" title={host ?? undefined}>
            {host ?? "Notatka"}
          </span>
          <div className="panel-card-actions">
            {card.url && (
              <a
                className="panel-card-icon-btn"
                href={card.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Otwórz link"
                title="Otwórz link"
                onClick={(e) => e.stopPropagation()}
              >
                <ExternalLinkIcon />
              </a>
            )}
            {!readOnly && (
              <ItemActions wide={wide} card className="panel-card-icon-btn" label="Opcje karty" onEdit={() => openEditCard(card)} onDelete={() => deleteCard(card)} />
            )}
          </div>
        </div>

        <div className="panel-card-main">
          {card.url ? (
            <a className="panel-card-title" href={card.url} target="_blank" rel="noopener noreferrer">
              {card.title}
            </a>
          ) : (
            <div className="panel-card-title">{card.title}</div>
          )}
          {card.description && <p className="panel-card-desc">{card.description}</p>}
        </div>

        {(card.subcategory || visibleTags.length > 0) && (
          <div className="panel-card-foot">
            {card.subcategory && (
              <button
                type="button"
                className="panel-subcat-pill"
                onClick={() => setSubcategory((cur) => (cur === card.subcategory ? null : card.subcategory))}
              >
                {card.subcategory}
              </button>
            )}
            {visibleTags.slice(0, 2).map((tag) => (
              <span key={tag} className="panel-tag-chip">
                #{tag}
              </span>
            ))}
          </div>
        )}
      </article>
    );
  };

  return (
    <>
      <header className="note-toolbar page-toolbar">
        {backButton}
        <div className="page-toolbar-left">
          <div className="page-icon-toggle" role="group" aria-label="Układ">
            <button
              type="button"
              className="page-icon-toggle-btn"
              aria-pressed={layout === "board"}
              aria-label="Tablica"
              title="Tablica"
              onClick={() => setLayout("board")}
            >
              <ColumnsViewIcon />
            </button>
            <button
              type="button"
              className="page-icon-toggle-btn"
              aria-pressed={layout === "grid"}
              aria-label="Siatka"
              title="Siatka"
              onClick={() => setLayout("grid")}
            >
              <GridViewIcon />
            </button>
          </div>

          <div className="page-icon-toggle" role="group" aria-label="Kształt kart">
            <button
              type="button"
              className="page-icon-toggle-btn"
              aria-pressed={data.cardStyle === "rect"}
              aria-label="Prostokąty"
              title="Prostokąty"
              onClick={() => setCardStyle("rect")}
            >
              <RectCardIcon />
            </button>
            <button
              type="button"
              className="page-icon-toggle-btn"
              aria-pressed={data.cardStyle === "square"}
              aria-label="Kwadraciki"
              title="Kwadraciki"
              onClick={() => setCardStyle("square")}
            >
              <SquareCardIcon />
            </button>
          </div>

          {!readOnly && (
            <>
              <button
                type="button"
                className="icon-button page-tool-btn"
                aria-label="Nowa kolumna"
                title="Nowa kolumna"
                onClick={openCreateColumn}
              >
                <ColumnAfterIcon />
              </button>
              <button
                type="button"
                className="icon-button page-tool-btn"
                aria-label="Nowa karta"
                title="Nowa karta"
                onClick={() => openCreateCard()}
              >
                <PlusIcon />
              </button>
            </>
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
                aria-label="Szukaj w panelach"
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

      <div className="page-panels-body">
        <div className="page-panels-head">
          {typeSwitcher && <div className="page-type-row">{typeSwitcher}</div>}
          <input
            type="text"
            className="page-title-input"
            value={title}
            readOnly={readOnly}
            placeholder="Panele"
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
          {subcategories.length > 0 && (
            <div className="page-filter-chips" role="tablist" aria-label="Podkategorie">
              <button
                type="button"
                role="tab"
                className="chip"
                aria-pressed={subcategory === null}
                onClick={() => setSubcategory(null)}
              >
                Wszystkie
              </button>
              {subcategories.map(([sub]) => (
                <button
                  key={sub}
                  type="button"
                  role="tab"
                  className="chip"
                  aria-pressed={subcategory === sub}
                  onClick={() => setSubcategory((cur) => (cur === sub ? null : sub))}
                >
                  {sub}
                </button>
              ))}
            </div>
          )}
        </div>

        {columns.length === 0 ? (
          <div className="page-empty-state">
            {!readOnly ? <button type="button" className="filled-button" onClick={() => openCreateCard()}>Dodaj kartę</button> : <p>Brak kolumn</p>}
          </div>
        ) : layout === "board" ? (
          <div className="panels-board-wrap">
            <div className="panels-board-track">
              {columns.map((col, idx) => {
                const cards = cardsByColumn.get(col.id) ?? [];
                const isDropTarget = dropColumnId === col.id && dropBeforeId === null && draggingId !== null;
                return (
                  <section
                    key={col.id}
                    className="panel-column"
                    data-drop-column={isDropTarget || undefined}
                    onDragOver={!readOnly ? (e) => onColumnDragOver(e, col.id) : undefined}
                    onDrop={!readOnly ? (e) => onColumnDrop(e, col.id, null) : undefined}
                  >
                    <header className="panel-col-head">
                      <span className="panel-col-dot" data-color={col.color} aria-hidden="true" />
                      <h2 className="panel-col-title">{col.name}</h2>
                      <span className="panel-col-count">{cards.length}</span>
                      {!readOnly && (
                        <div className="panel-col-actions">
                          <button
                            type="button"
                            className="panel-col-btn"
                            aria-label={`Dodaj kartę do ${col.name}`}
                            title="Dodaj kartę"
                            onClick={() => openCreateCard(col.id)}
                          >
                            <PlusIcon />
                          </button>
                          {col.id && <button
                            type="button"
                            className="panel-col-btn"
                            aria-label={`Opcje kolumny ${col.name}`}
                            title="Opcje kolumny"
                            onClick={(e) => openColumnMenu(e, col, idx)}
                          >
                            <MoreIcon />
                          </button>}
                        </div>
                      )}
                    </header>
                    <div className="panel-col-cards">
                      {cards.map((card) => renderCard(card, col, !readOnly))}
                      {cards.length === 0 && !readOnly && (
                        <button
                          type="button"
                          className="panel-col-empty"
                          aria-label={`Dodaj kartę do ${col.name}`}
                          title="Dodaj kartę"
                          onClick={() => openCreateCard(col.id)}
                        >
                          <PlusIcon />
                        </button>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="panels-grid-wrap">
            {columns.map((col, idx) => {
              const cards = cardsByColumn.get(col.id) ?? [];
              if ((query.trim() || subcategory) && cards.length === 0) return null;
              return (
                <section key={col.id} className="panel-grid-section">
                  <header className="panel-grid-head">
                    <span className="panel-col-dot" data-color={col.color} aria-hidden="true" />
                    <h2 className="panel-col-title">{col.name}</h2>
                    <span className="panel-col-count">{cards.length}</span>
                    {!readOnly && (
                      <div className="panel-col-actions">
                        <button
                          type="button"
                          className="panel-col-btn"
                          aria-label={`Dodaj kartę do ${col.name}`}
                          title="Dodaj kartę"
                          onClick={() => openCreateCard(col.id)}
                        >
                          <PlusIcon />
                        </button>
                        {col.id && <button
                          type="button"
                          className="panel-col-btn"
                          aria-label={`Opcje kolumny ${col.name}`}
                          title="Opcje kolumny"
                          onClick={(e) => openColumnMenu(e, col, idx)}
                        >
                          <MoreIcon />
                        </button>}
                      </div>
                    )}
                  </header>
                  <div className="panel-cards-grid" data-style={data.cardStyle}>
                    {cards.map((card) => renderCard(card, col, false))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      <ContextMenu menu={menu} />

      <Modal
        open={columnDialog !== null}
        onClose={() => setColumnDialog(null)}
        label={columnDialog?.id ? "Edytuj kolumnę" : "Nowa kolumna"}
        className="modal-workspace modal-compact"
      >
        {columnDialog && (
          <form className="ws-modal-form" onSubmit={submitColumn}>
            <header className="modal-header">
              <h2>{columnDialog.id ? "Edytuj kolumnę" : "Nowa kolumna"}</h2>
              <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={() => setColumnDialog(null)}>
                <CloseIcon />
              </button>
            </header>
            <div className="ws-modal-fields">
              <label className="ws-field">
                <span className="ws-field-label">Nazwa</span>
                <input
                  className="ws-input"
                  type="text"
                  maxLength={MAX_COLUMN_NAME}
                  value={columnDialog.name}
                  onChange={(e) => setColumnDialog({ ...columnDialog, name: e.target.value })}
                  required
                  autoFocus
                />
              </label>
              <div className="ws-field">
                <span className="ws-field-label">Kolor</span>
                <div className="ws-color-row" role="radiogroup" aria-label="Kolor kolumny">
                  {PANEL_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      role="radio"
                      className="ws-color-swatch"
                      data-color={color}
                      aria-checked={columnDialog.color === color}
                      aria-label={COLOR_LABELS[color]}
                      title={COLOR_LABELS[color]}
                      onClick={() => setColumnDialog({ ...columnDialog, color })}
                    />
                  ))}
                </div>
              </div>
            </div>
            <footer className="ws-modal-foot">
              <button type="button" className="text-button" onClick={() => setColumnDialog(null)}>
                Anuluj
              </button>
              <button type="submit" className="filled-button" disabled={!columnDialog.name.trim()}>
                Zapisz
              </button>
            </footer>
          </form>
        )}
      </Modal>

      <Modal
        open={cardDialog !== null}
        onClose={() => setCardDialog(null)}
        label={cardDialog?.id ? "Edytuj kartę" : "Nowa karta"}
        className="modal-workspace card-editor"
      >
        {cardDialog && (
          <form className="ws-modal-form" onSubmit={submitCard}>
            <header className="modal-header">
              <h2>{cardDialog.id ? "Edytuj kartę" : "Nowa karta"}</h2>
              <button type="button" className="icon-button glass" aria-label="Zamknij" onClick={() => setCardDialog(null)}>
                <CloseIcon />
              </button>
            </header>
            <div className="card-fields">
              <input className="card-name" aria-label="Tytuł" placeholder="Tytuł karty" maxLength={MAX_CARD_TITLE}
                autoFocus required value={cardDialog.title} onChange={(e) => setCardDialog({ ...cardDialog, title: e.target.value })} />
              <input className="card-address" aria-label="URL" placeholder="Wklej link" inputMode="url"
                value={cardDialog.url} onChange={(e) => setCardDialog({ ...cardDialog, url: e.target.value })} />
              <textarea aria-label="Opis" placeholder="Dodaj opis…" rows={3} maxLength={MAX_CARD_DESC}
                value={cardDialog.description} onChange={(e) => setCardDialog({ ...cardDialog, description: e.target.value })} />
              <div className="card-options">
                {data.columns.length > 0 && (
                  <select aria-label="Kolumna" value={cardDialog.columnId}
                    onChange={(e) => setCardDialog({ ...cardDialog, columnId: e.target.value })}>
                    <option value="">Bez kolumny</option>
                    {data.columns.map((col) => <option key={col.id} value={col.id}>{col.name}</option>)}
                  </select>
                )}
                {showSubcategory ? (
                  <input aria-label="Podkategoria" placeholder="Podkategoria" maxLength={MAX_SUBCATEGORY}
                    autoFocus={!cardDialog.subcategory} value={cardDialog.subcategory}
                    onChange={(e) => setCardDialog({ ...cardDialog, subcategory: e.target.value })} />
                ) : (
                  <button type="button" onClick={() => setShowSubcategory(true)}><PlusIcon />Podkategoria</button>
                )}
              </div>
            </div>
            <footer className="ws-modal-foot">
              <button type="submit" className="filled-button" disabled={!cardDialog.title.trim()}>
                {!cardDialog.id ? "Dodaj kartę" : "Zapisz"}
              </button>
            </footer>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        action={confirm?.action ?? ""}
        onConfirm={() => confirm?.run()}
        onClose={() => setConfirm(null)}
      />
    </>
  );
}
