import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  convertPageContent,
  currentPageType,
  PAGE_TYPE_LABELS,
  PAGE_TYPE_ORDER,
  type PageTargetType,
} from "../shared/pageConvert.ts";
import {
  createEmptyFeedBody,
  createEmptyGalleryBody,
  createStarterPanelsBody,
  parseFeedPage,
  parseGalleryPage,
  parsePanelsPage,
  serializeFeedPage,
  serializeGalleryPage,
  serializePanelsPage,
} from "../shared/pages.ts";
import { contentWarnings, privateBody } from "../shared/text.ts";
import { MAX_CARD_DESC, MAX_FEED_SUMMARY, MAX_FEED_TITLE, type NoteKind, type NoteRecord } from "../shared/types.ts";
import { fromServer, mergeNote, type LocalNote } from "../src/lib/db.ts";
import { STARTER_TABLE } from "../src/lib/pagePreview.ts";
import { Store, type Sql } from "../worker/store.ts";

const FILE_ID_1 = "11111111-1111-1111-1111-111111111111";
const FILE_ID_2 = "22222222-2222-2222-2222-222222222222";
const FILE_URL_1 = `/api/files/${FILE_ID_1}`;
const FILE_URL_2 = `/api/files/${FILE_ID_2}`;

function makeStore(db = new DatabaseSync(":memory:")): Store {
  const sql: Sql = {
    all: <T>(query: string, ...params: unknown[]) => db.prepare(query).all(...(params as never[])) as T[],
    run: (query, ...params) => {
      db.prepare(query).run(...(params as never[]));
    },
    tx: (fn) => {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return new Store(sql);
}

function record(body: string, kind: NoteKind = "note", rev = 1): NoteRecord {
  return {
    id: "note-0001",
    body,
    pinned: false,
    tags: [],
    createdAt: 1,
    editedAt: 1,
    updatedAt: 1,
    deletedAt: null,
    rev,
    updatedBy: "user",
    folderId: null,
    kind,
  };
}

test("PAGE_TYPE_ORDER and PAGE_TYPE_LABELS cover all 6 page types", () => {
  assert.deepEqual(PAGE_TYPE_ORDER, ["note", "list", "table", "panels", "feed", "gallery"]);
  for (const type of PAGE_TYPE_ORDER) {
    assert.ok(PAGE_TYPE_LABELS[type].length > 0);
  }
});

test("currentPageType detects all 6 types and falls back inspiration to note", () => {
  assert.equal(currentPageType({ kind: "note", body: "Zwykła notatka" }), "note");
  assert.equal(currentPageType({ kind: "note", body: STARTER_TABLE }), "table");
  assert.equal(currentPageType({ kind: "note", body: `Budżet\n\n${STARTER_TABLE}` }), "table");
  assert.equal(currentPageType({ kind: "note", body: `Tytuł\n\nTekst\n\n${STARTER_TABLE}` }), "note");
  assert.equal(currentPageType({ kind: "list", body: "Zakupy\n\n- [ ] Mleko" }), "list");
  assert.equal(currentPageType({ kind: "panels", body: createStarterPanelsBody() }), "panels");
  assert.equal(currentPageType({ kind: "feed", body: createEmptyFeedBody() }), "feed");
  assert.equal(currentPageType({ kind: "gallery", body: createEmptyGalleryBody() }), "gallery");
  assert.equal(currentPageType({ kind: "inspiration", body: "Inspiracja" }), "note");
});

test("empty and title-only conversions preserve custom titles and use clean defaults when blank", () => {
  const blankSources: { kind: NoteKind; body: string }[] = [
    { kind: "note", body: "" },
    { kind: "list", body: "" },
    { kind: "list", body: "- [ ] " },
    { kind: "note", body: STARTER_TABLE },
    { kind: "panels", body: createStarterPanelsBody("Linki") },
    { kind: "panels", body: createStarterPanelsBody("Linki", true) },
    { kind: "feed", body: createEmptyFeedBody("Feed") },
    { kind: "gallery", body: createEmptyGalleryBody("Galeria") },
  ];

  for (const src of blankSources) {
    for (const target of PAGE_TYPE_ORDER) {
      const res = convertPageContent(src.kind, src.body, target);
      assert.equal(currentPageType(res), target, `blank ${src.kind} -> ${target}`);
      if (target === "feed") {
        const parsed = parseFeedPage(res.body);
        assert.equal(parsed.title, "Feed");
        assert.equal(parsed.items.length, 0);
      } else if (target === "panels") {
        const parsed = parsePanelsPage(res.body);
        assert.equal(parsed.title, "Linki");
        assert.equal(parsed.cards.length, 0);
      } else if (target === "gallery") {
        const parsed = parseGalleryPage(res.body);
        assert.equal(parsed.title, "Galeria");
        assert.equal(parsed.items.length, 0);
      } else if (target === "table") {
        assert.equal(res.body, STARTER_TABLE);
      }
    }
  }

  // Named title-only sources keep their custom title everywhere
  const namedSources: { kind: NoteKind; body: string }[] = [
    { kind: "note", body: "Projekt X" },
    { kind: "list", body: "Projekt X\n\n- [ ] " },
    { kind: "note", body: `Projekt X\n\n${STARTER_TABLE}` },
    { kind: "panels", body: createStarterPanelsBody("Projekt X") },
    { kind: "feed", body: createEmptyFeedBody("Projekt X") },
    { kind: "gallery", body: createEmptyGalleryBody("Projekt X") },
  ];

  for (const src of namedSources) {
    for (const target of PAGE_TYPE_ORDER) {
      const res = convertPageContent(src.kind, src.body, target);
      assert.equal(currentPageType(res), target, `named ${src.kind} -> ${target}`);
      assert.ok(res.body.startsWith("Projekt X"), `title kept for ${src.kind} -> ${target}: ${res.body}`);
    }
  }
});

test("#prywatne suffix is stripped before conversion and never leaks into items", () => {
  const privNote = privateBody("Tajny plan\n\n- Pierwszy krok\n- Drugi krok");
  const asFeed = convertPageContent("note", privNote, "feed");
  assert.equal(asFeed.kind, "feed");
  assert.ok(!asFeed.body.includes("#prywatne"));
  const feedData = parseFeedPage(asFeed.body);
  assert.equal(feedData.items.length, 2);
  assert.ok(feedData.items.every((i) => !i.tags.includes("prywatne") && !i.title.includes("#prywatne")));

  const privGallery = privateBody(createEmptyGalleryBody("Sekret"));
  const asNote = convertPageContent("gallery", privGallery, "note");
  assert.equal(asNote.body, "Sekret");
});

test("note <-> list <-> table conversions preserve tasks, links, code, pipes and images", () => {
  const noteBody = [
    "Plan tygodnia",
    "",
    "## Praca",
    "- Napisać testy",
    "1. Sprawdzić [Dokumentację](https://example.com/docs)",
    "- [x] Zrobić commit",
    "Klucz: Wartość | z kreską",
    "",
    "```ts",
    "const x = 1;",
    "```",
    "",
    `![Wykres](${FILE_URL_1})`,
  ].join("\n");

  const asList = convertPageContent("note", noteBody, "list");
  assert.equal(asList.kind, "list");
  assert.ok(asList.body.startsWith("Plan tygodnia"));
  assert.ok(asList.body.includes("## Praca"));
  assert.ok(asList.body.includes("- [ ] Napisać testy"));
  assert.ok(asList.body.includes("- [ ] Sprawdzić [Dokumentację](https://example.com/docs)"));
  assert.ok(asList.body.includes("- [x] Zrobić commit"));
  assert.ok(asList.body.includes("- [ ] Klucz: Wartość | z kreską"));
  assert.ok(asList.body.includes("const x = 1;"));
  assert.ok(asList.body.includes(FILE_URL_1));

  // list -> note keeps content intact
  const backToNote = convertPageContent("list", asList.body, "note");
  assert.equal(backToNote.kind, "note");
  assert.equal(backToNote.body, asList.body);

  // list -> table creates | Zadanie | Status | with ☑/☐ and keeps code + images below
  const listAsTable = convertPageContent("list", asList.body, "table");
  assert.equal(listAsTable.kind, "note");
  assert.equal(currentPageType(listAsTable), "table");
  assert.ok(listAsTable.body.includes("| Zadanie | Status |"));
  assert.ok(listAsTable.body.includes("☑"));
  assert.ok(listAsTable.body.includes("☐"));
  assert.ok(listAsTable.body.includes("\\|"));
  assert.ok(listAsTable.body.includes("const x = 1;"));
  assert.ok(listAsTable.body.includes(FILE_URL_1));

  // note -> table splits Key: Value and escapes pipes
  const noteAsTable = convertPageContent("note", noteBody, "table");
  assert.equal(currentPageType(noteAsTable), "table");
  assert.ok(noteAsTable.body.includes("| Pozycja | Szczegóły |"));
  assert.ok(noteAsTable.body.includes("Wartość \\| z kreską"));
  assert.ok(noteAsTable.body.includes(FILE_URL_1));

  // table -> list restores checkboxes from ☑/☐
  const tableAsList = convertPageContent("note", listAsTable.body, "list");
  assert.equal(tableAsList.kind, "list");
  assert.ok(tableAsList.body.includes("- [x]"));
  assert.ok(tableAsList.body.includes("- [ ]"));
  assert.ok(tableAsList.body.includes(FILE_URL_1));

  // table -> note formats rows as bullets and keeps content below
  const tableAsNote = convertPageContent("note", noteAsTable.body, "note");
  assert.equal(currentPageType(tableAsNote), "note");
  assert.ok(tableAsNote.body.includes("- **"));
  assert.ok(tableAsNote.body.includes(FILE_URL_1));
});

test("note with embedded table moves the table under the title when converting to table", () => {
  const body = [
    "Budżet",
    "",
    "Notatka wstępna",
    "",
    "| Pozycja | Kwota |",
    "| --- | --- |",
    "| Chleb | 5 |",
    "",
    "Uwagi końcowe",
  ].join("\n");
  assert.equal(currentPageType({ kind: "note", body }), "note");
  const res = convertPageContent("note", body, "table");
  assert.equal(currentPageType(res), "table");
  assert.ok(res.body.startsWith("Budżet\n\n| Pozycja | Kwota |"));
  assert.ok(res.body.includes("Notatka wstępna"));
  assert.ok(res.body.includes("Uwagi końcowe"));
});

test("markdown -> feed handles prose, lists, sections and tables cleanly", () => {
  // Prose note -> single feed entry preserving markdown + image
  const prose = `Dłuższa notatka\n\nPierwszy akapit z **pogrubieniem**.\n\n![Zdjęcie](${FILE_URL_1})\n\n#notatki`;
  const proseFeed = convertPageContent("note", prose, "feed");
  const proseData = parseFeedPage(proseFeed.body);
  assert.equal(proseData.title, "Dłuższa notatka");
  assert.equal(proseData.items.length, 1);
  assert.ok(proseData.items[0]!.summary.includes("**pogrubieniem**"));
  assert.ok(proseData.items[0]!.summary.includes(FILE_URL_1));
  assert.deepEqual(proseData.items[0]!.tags, ["notatki"]);

  // List -> multiple entries with read state, URL and tags
  const listBody = "Lektury\n\n- [x] [React](https://react.dev) — dokumentacja #frontend\n- [ ] Artykuł https://example.com/ai #ai";
  const listFeed = convertPageContent("list", listBody, "feed");
  const listData = parseFeedPage(listFeed.body);
  assert.equal(listData.items.length, 2);
  assert.equal(listData.items[0]!.title, "React");
  assert.equal(listData.items[0]!.url, "https://react.dev");
  assert.equal(listData.items[0]!.read, true);
  assert.deepEqual(listData.items[0]!.tags, ["frontend"]);
  assert.equal(listData.items[1]!.url, "https://example.com/ai");
  assert.equal(listData.items[1]!.read, false);

  // Table -> entries per non-empty row
  const tableBody = "Linki\n\n| Nazwa | URL | Status |\n| --- | --- | --- |\n| Vite | https://vite.dev | ☑ |\n|  |  |  |\n| Hono | https://hono.dev | ☐ |";
  const tableFeed = convertPageContent("note", tableBody, "feed");
  const tableData = parseFeedPage(tableFeed.body);
  assert.equal(tableData.items.length, 2);
  assert.equal(tableData.items[0]!.title, "Vite");
  assert.equal(tableData.items[0]!.url, "https://vite.dev");
  assert.equal(tableData.items[0]!.read, true);
  assert.equal(tableData.items[1]!.title, "Hono");
  assert.equal(tableData.items[1]!.read, false);
});

test("list -> feed keeps individual tasks in order across sections, edits and nested checkboxes", () => {
  const body = [
    "Weekend", "", "## Dom", "", "Na sobotę", "",
    "- [ ] **Zakupy**: mleko, sól — sprawdzić!",
    "  - [x] Pieczywo (2 szt.)",
    "    - [ ] Bułki",
    "  - [ ] Warzywa #targ",
    "", "## Praca", "",
    "- [x] Zajrzeć do `src/lib` i [[Projekt|planu]].",
  ].join("\n");
  const feed = parseFeedPage(convertPageContent("list", body, "feed").body);
  assert.deepEqual(feed.items.map(i => i.read), [false, true, false, false, true]);
  assert.equal(feed.items[0]!.title, "Zakupy: mleko, sól — sprawdzić!");
  assert.equal(feed.items[4]!.title.includes("`"), false);
  assert.deepEqual(feed.items[3]!.tags, ["targ"]);
  feed.items[1]!.read = false;
  feed.items[2]!.title = feed.items[2]!.title.replace("Bułki", "Kajzerki");
  const list = convertPageContent("feed", serializeFeedPage(feed), "list");
  assert.equal(list.body, body.replace("[x] Pieczywo", "[ ] Pieczywo").replace("Bułki", "Kajzerki"));
});

test("list -> feed -> list keeps links, punctuation, attachments and code with the right task", () => {
  const body = [
    "Przegląd", "",
    "- [ ] Zobacz [tekst](https://example.com/a), potem https://example.com/b.",
    "- [x] [React](https://react.dev) — dokumentacja #frontend",
    `- [ ] **Widok** ![Okno](${FILE_URL_1}) i [plik](${FILE_URL_2})`,
    "", "  ```md", "  - [x] przykład", "  ## w kodzie", "  ```",
    "- [ ] Czy działa https://example.com/wiki/Test_(a)?",
    "- [ ] Koniec.",
  ].join("\n");
  const feed = parseFeedPage(convertPageContent("list", body, "feed").body);
  assert.equal(feed.items.length, 5);
  assert.equal(feed.items[0]!.url, "https://example.com/a");
  assert.equal(feed.items[1]!.title, "React");
  assert.equal(feed.items[2]!.title, "Widok i plik");
  assert.ok(feed.items[2]!.summary.includes(FILE_URL_1));
  assert.ok(feed.items[2]!.summary.includes(FILE_URL_2));
  assert.equal(feed.items[3]!.url, "https://example.com/wiki/Test_(a)");
  assert.equal(convertPageContent("feed", serializeFeedPage(feed), "list").body, body);
});

test("feed -> list preserves edited Markdown, old checklist sections and existing links and tags", () => {
  const feed = parseFeedPage(convertPageContent("list", "Zadania\n\n- [ ] Opis\n- [ ] Dom\n- [ ] Koniec", "feed").body);
  const url = "https://example.com/a";
  Object.assign(feed.items[0]!, {
    title: "Zmiana",
    url,
    summary: `Zobacz [brief](${url}) #ważne\n\n![Plan](${FILE_URL_1})`,
    tags: ["ważne", "nowe"],
    read: true,
  });
  feed.items[1]!.summary = "- [x] Stół\n  - [ ] Krzesła";
  assert.equal(convertPageContent("feed", serializeFeedPage(feed), "list").body, [
    "Zadania", "",
    `- [x] Zmiana — Zobacz [brief](${url}) #ważne #nowe`, "",
    `  ![Plan](${FILE_URL_1})`, "",
    "## Dom", "", "- [x] Stół", "  - [ ] Krzesła", "",
    "- [ ] Koniec",
  ].join("\n"));
});

test("long task previews never become part of the task text", () => {
  for (const size of [MAX_FEED_TITLE, MAX_FEED_SUMMARY + 100]) {
    const text = "Początek " + "📌".repeat(size) + " koniec!";
    const body = `Lista\n\n- [x] ${text}\n- [ ] Drugie`;
    const feed = parseFeedPage(convertPageContent("list", body, "feed").body);
    assert.ok(feed.items.every(i => i.title.length <= MAX_FEED_TITLE && i.title.isWellFormed()));
    assert.ok(feed.items.every(i => i.summary.length <= MAX_FEED_SUMMARY && i.summary.isWellFormed()));
    assert.equal(feed.items.map(i => i.summary).join(""), text);
    assert.equal(convertPageContent("feed", serializeFeedPage(feed), "list").body, body);
  }
});

test("markdown -> panels creates board columns from H2 headings and preserves R2 file refs", () => {
  const body = [
    "Zasoby",
    "",
    "## Design",
    "- [Figma](https://figma.com) — prototypowanie #ui",
    `![Moodboard](${FILE_URL_1})`,
    "",
    "## AI",
    `- Długi opis ${"a".repeat(MAX_CARD_DESC + 300)} ![Schemat](${FILE_URL_2})`,
  ].join("\n");

  const res = convertPageContent("note", body, "panels");
  assert.equal(res.kind, "panels");
  const data = parsePanelsPage(res.body);
  assert.equal(data.title, "Zasoby");
  assert.equal(data.layout, "board");
  assert.equal(data.columns.length, 2);
  assert.equal(data.columns[0]!.name, "Design");
  assert.equal(data.columns[1]!.name, "AI");
  assert.notEqual(data.columns[0]!.color, data.columns[1]!.color);
  assert.ok(res.body.includes(FILE_URL_1), "FILE_URL_1 preserved in panels");
  assert.ok(res.body.includes(FILE_URL_2), "FILE_URL_2 preserved even when truncated");
  for (const card of data.cards) {
    assert.ok(card.description.length <= MAX_CARD_DESC);
  }
});

test("long paragraphs survive title limits and overflow into editable items", () => {
  const paragraph = "a".repeat(1999) + "📌" + "b".repeat(42000) + " koniec";
  const feed = parseFeedPage(convertPageContent("note", paragraph, "feed").body).items;
  const gallery = parseGalleryPage(convertPageContent("note", paragraph, "gallery").body).items;
  const cards = parsePanelsPage(convertPageContent("note", paragraph, "panels").body).cards;
  assert.equal(feed.map(i => i.summary).join(""), paragraph);
  assert.equal(gallery.map(i => i.note).join(""), paragraph);
  assert.equal(cards.map(c => c.description).join(""), paragraph);
  assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
  assert.ok(cards.every(c => c.description.length <= MAX_CARD_DESC && c.description.isWellFormed()));
  assert.ok(gallery.every(i => i.note.length <= 1000 && i.note.isWellFormed()));
});

test("markdown -> gallery turns images into gallery items with image src and keeps text items", () => {
  const body = [
    "Inspiracje",
    "",
    `![Fotel](${FILE_URL_1})`,
    `- [Lampa](https://example.com/lamp) — ciepłe światło #salon`,
    `![Biurko](${FILE_URL_2})`,
  ].join("\n");

  const res = convertPageContent("note", body, "gallery");
  assert.equal(res.kind, "gallery");
  const data = parseGalleryPage(res.body);
  assert.equal(data.title, "Inspiracje");
  assert.equal(data.items.length, 3);
  assert.equal(data.items[0]!.image, FILE_URL_1);
  assert.equal(data.items[0]!.title, "Fotel");
  assert.equal(data.items[1]!.url, "https://example.com/lamp");
  assert.equal(data.items[1]!.tag, "salon");
  assert.equal(data.items[2]!.image, FILE_URL_2);
});

test("structured <-> structured and structured -> markdown preserve fields, images and produce clean Markdown", () => {
  const galleryBody = serializeGalleryPage({
    title: "Pokój",
    items: [
      {
        id: "g1",
        title: "Krzesło",
        url: "https://example.com/chair",
        image: FILE_URL_1,
        note: "Jasny dąb",
        tag: "meble",
        createdAt: 1000,
      },
      {
        id: "g2",
        title: "Plakat",
        url: null,
        image: FILE_URL_2,
        note: "Minimalizm",
        tag: "sciana",
        createdAt: 2000,
      },
    ],
  });

  // gallery -> panels -> gallery round-trip
  const asPanels = convertPageContent("gallery", galleryBody, "panels");
  assert.equal(asPanels.kind, "panels");
  assert.ok(asPanels.body.includes(FILE_URL_1));
  assert.ok(asPanels.body.includes(FILE_URL_2));
  const panelsData = parsePanelsPage(asPanels.body);
  assert.equal(panelsData.layout, "board");
  assert.equal(panelsData.cards.length, 2);
  assert.equal(panelsData.cards[0]!.createdAt, 1000);

  const backToGallery = convertPageContent("panels", asPanels.body, "gallery");
  const galleryRound = parseGalleryPage(backToGallery.body);
  assert.equal(galleryRound.items.length, 2);
  assert.equal(galleryRound.items[0]!.image, FILE_URL_1);
  assert.equal(galleryRound.items[0]!.url, "https://example.com/chair");
  assert.equal(galleryRound.items[0]!.note, "Jasny dąb");
  assert.equal(galleryRound.items[0]!.tag, "meble");
  assert.equal(galleryRound.items[0]!.createdAt, 1000);

  // gallery -> feed -> panels -> feed
  const asFeed = convertPageContent("gallery", galleryBody, "feed");
  const feedData = parseFeedPage(asFeed.body);
  assert.equal(feedData.items.length, 2);
  assert.ok(feedData.items[0]!.summary.includes(FILE_URL_1));
  assert.equal(feedData.items[0]!.url, "https://example.com/chair");
  assert.deepEqual(feedData.items[0]!.tags, ["meble"]);
  assert.equal(feedData.items[0]!.createdAt, 1000);

  const feedToPanels = convertPageContent("feed", asFeed.body, "panels");
  assert.ok(feedToPanels.body.includes(FILE_URL_1));
  const panelsToFeed = convertPageContent("panels", feedToPanels.body, "feed");
  assert.ok(panelsToFeed.body.includes(FILE_URL_1));

  // gallery -> note / list / table
  for (const target of ["note", "list", "table"] as const satisfies readonly PageTargetType[]) {
    const md = convertPageContent("gallery", galleryBody, target);
    assert.equal(currentPageType(md), target);
    assert.ok(md.body.includes(`![Krzesło](${FILE_URL_1})`), `gallery -> ${target} keeps image 1`);
    assert.ok(md.body.includes(`![Plakat](${FILE_URL_2})`), `gallery -> ${target} keeps image 2`);
    assert.ok(!contentWarnings(md.body).includes("raw_html"), `gallery -> ${target} has no raw HTML`);
  }

  // feed -> note / list / table
  const richFeed = serializeFeedPage({
    title: "Wiadomości",
    items: [
      {
        id: "f1",
        title: "Nowy model",
        url: "https://example.com/ai",
        summary: `Opis modelu\n\n![Wykres](${FILE_URL_1})`,
        tags: ["ai", "tech"],
        read: true,
        readAt: 1500,
        source: "owner",
        promotedNoteId: null,
        promotedCardId: null,
        createdAt: 1000,
        updatedAt: 1500,
      },
    ],
  });
  for (const target of ["note", "list", "table"] as const) {
    const md = convertPageContent("feed", richFeed, target);
    assert.equal(currentPageType(md), target);
    assert.ok(md.body.includes(FILE_URL_1), `feed -> ${target} preserves R2 image`);
    assert.ok(!contentWarnings(md.body).includes("raw_html"), `feed -> ${target} has no raw HTML`);
  }

  // panels -> note / list / table
  const richPanels = serializePanelsPage({
    title: "Narzędzia",
    layout: "board",
    cardStyle: "rect",
    columns: [{ id: "c1", name: "dev", color: "blue" }],
    cards: [
      {
        id: "k1",
        columnId: "c1",
        title: "TypeScript",
        url: "https://typescriptlang.org",
        description: `Typowanie\n\n![Logo](${FILE_URL_1})`,
        subcategory: "lang",
        tags: ["js"],
        sourceFeedNoteId: null,
        sourceFeedItemId: null,
        createdAt: 1000,
      },
    ],
  });
  for (const target of ["note", "list", "table"] as const) {
    const md = convertPageContent("panels", richPanels, target);
    assert.equal(currentPageType(md), target);
    assert.ok(md.body.includes(FILE_URL_1), `panels -> ${target} preserves R2 image`);
    assert.ok(!contentWarnings(md.body).includes("raw_html"), `panels -> ${target} has no raw HTML`);
  }
});

test("mergeNote performs 3-way kind merge and avoids corrupting JSON across structured/markdown conflicts", () => {
  const initialNote = record("Zakupy\n\nmleko", "note", 1);

  // Local converts note -> feed while remote edits note body: local conversion wins cleanly without diff3 JSON corruption
  const feedBody = convertPageContent("note", initialNote.body, "feed").body;
  const localConverted: LocalNote = {
    ...fromServer(initialNote),
    kind: "feed",
    body: feedBody,
    updatedAt: 2,
    dirty: 1,
  };
  const remoteEdited = record("Zakupy\n\nmleko\n\nchleb", "note", 2);
  const mergedLocalWins = mergeNote(localConverted, remoteEdited, localConverted.body);
  assert.equal(mergedLocalWins.kind, "feed");
  assert.equal(mergedLocalWins.body, feedBody);
  assert.equal(mergedLocalWins.dirty, 1);
  assert.equal(parseFeedPage(mergedLocalWins.body).items.length, 1);

  // Remote converts note -> gallery while local edits note body: remote structured body wins cleanly
  const galleryBody = convertPageContent("note", initialNote.body, "gallery").body;
  const localEdited: LocalNote = {
    ...fromServer(initialNote),
    body: "Zakupy\n\nmleko\n\nmasło",
    updatedAt: 2,
    dirty: 1,
  };
  const remoteConverted = record(galleryBody, "gallery", 2);
  const mergedRemoteWins = mergeNote(localEdited, remoteConverted, localEdited.body);
  assert.equal(mergedRemoteWins.kind, "gallery");
  assert.equal(mergedRemoteWins.body, galleryBody);
  assert.equal(mergedRemoteWins.dirty, 0);

  // Local converts note -> list (both markdown): merges text AND keeps kind="list"
  const localList: LocalNote = {
    ...fromServer(initialNote),
    kind: "list",
    body: "Zakupy\n\n- [ ] mleko",
    updatedAt: 2,
    dirty: 1,
  };
  const mergedList = mergeNote(localList, remoteEdited, localList.body);
  assert.equal(mergedList.kind, "list");
  assert.equal(mergedList.dirty, 1);
  assert.ok(mergedList.body.includes("chleb"));

  // Local kind-only change (note -> list with identical body) stays dirty until server matches
  const localKindOnly: LocalNote = {
    ...fromServer(initialNote),
    kind: "list",
    updatedAt: 2,
    dirty: 1,
  };
  assert.equal(mergeNote(localKindOnly, record(initialNote.body, "note", 2), localKindOnly.body).dirty, 1);
  assert.equal(mergeNote(localKindOnly, record(initialNote.body, "list", 2), localKindOnly.body).dirty, 0);

  // Structured kind conflict (local feed vs remote gallery): picks local without running diff3
  const mergedStructConflict = mergeNote(localConverted, remoteConverted, localConverted.body);
  assert.equal(mergedStructConflict.kind, "feed");
  assert.equal(mergedStructConflict.body, feedBody);
  assert.doesNotThrow(() => parseFeedPage(mergedStructConflict.body));
});

test("sync snapshots rapid page conversions and restores the original list even when the text did not change", () => {
  const store = makeStore();
  const list = record("Zakupy\n\n- [ ] chleb", "list");
  const push = (kind: NoteKind, body: string, baseRev: number) => {
    const change = { ...list, baseRev, kind, body, updatedAt: baseRev + 1 };
    return store.sync({ since: baseRev, changes: [change] }, "user", baseRev + 1).rev;
  };
  const rev = push("list", list.body, 0);
  const noteRev = push("note", list.body, rev);
  const tableRev = push("note", STARTER_TABLE, noteRev);
  push("gallery", createEmptyGalleryBody(), tableRev);
  const versions = store.listVersions(list.id);
  assert.deepEqual(versions.map(v => v.body), [STARTER_TABLE, list.body, list.body]);
  assert.equal(store.restoreVersion(list.id, versions[2]!.id, "user", 10)?.kind, "list");
  assert.equal(store.restoreVersion(list.id, versions[1]!.id, "user", 11)?.kind, "note");
});

test("legacy versions survive migration and restore their structured type", () => {
  const db = new DatabaseSync(":memory:");
  const store = makeStore(db);
  const id = "note-restore-1";
  const t0 = 1_000_000;

  // Start as plain note
  store.createNote("Pomysł\n\nTreść notatki", false, null, "note", "user", t0, id);
  // Convert to feed (adds previous note body to versions)
  const feedBody = convertPageContent("note", "Pomysł\n\nTreść notatki", "feed").body;
  store.updateNote(id, { body: feedBody, kind: "feed" }, "user", t0 + 1_000);
  // Convert to gallery (adds feed body to versions)
  const galleryBody = convertPageContent("feed", feedBody, "gallery").body;
  store.updateNote(id, { body: galleryBody, kind: "gallery" }, "user", t0 + 2_000);

  db.exec("ALTER TABLE note_versions DROP COLUMN kind");
  makeStore(db);
  makeStore(db);
  const versions = store.listVersions(id);
  assert.equal(versions.length, 2);
  const feedVersion = versions.find((v) => v.body.includes("```splot-feed"))!;
  const noteVersion = versions.find((v) => !v.body.includes("```splot-"))!;

  // Restoring the feed version from gallery sets kind back to "feed"
  const restoredFeed = store.restoreVersion(id, feedVersion.id, "user", t0 + 3_000);
  assert.equal(restoredFeed?.kind, "feed");
  assert.equal(restoredFeed?.body, feedBody);

  // Restoring the markdown note version from feed sets kind back to "note"
  const restoredNote = store.restoreVersion(id, noteVersion.id, "user", t0 + 4_000);
  assert.equal(restoredNote?.kind, "note");
  assert.equal(restoredNote?.body, "Pomysł\n\nTreść notatki");
});
