import { inspirationBody } from "../../shared/board.ts";
import { mergeText } from "../../shared/merge.ts";
import { serializeFeedPage, serializeGalleryPage, serializePanelsPage } from "../../shared/pages.ts";
import { extractTags, noteTitle } from "../../shared/text.ts";
import type {
  ApiTokenInfo,
  AppSettings,
  ApprovalMode,
  FeedItem,
  FileUsage,
  FolderRecord,
  Idea,
  IdeaCategory,
  IdeaRating,
  LinkPreview,
  NoteRecord,
  NoteVersion,
  Panel,
  PanelCard,
  PanelColor,
  PanelColumn,
  PanelWithData,
  Proposal,
  SyncRequest,
  SyncResponse,
  TokenScope,
} from "../../shared/types.ts";
import type {
  CardInput,
  CardPatchInput,
  ColumnInput,
  ColumnPatchInput,
  FeedInput,
  FeedPatchInput,
  PanelInput,
  PanelPatchInput,
  PromoteFeedInput,
} from "./api.ts";
import { db } from "./db.ts";
import { DEMO_IMAGE_URLS } from "./demoAssets.ts";

export const IS_DEMO = import.meta.env.MODE === "demo" || import.meta.env.VITE_DEMO === "1";

const STATE_KEY = "splot.demo.v1";
const SEED_VERSION = 5;
const MAX_FILE = 50 * 1024 * 1024;
const LIMIT_BYTES = 9 * 1024 * 1024 * 1024;

type DemoTokenSettings = {
  scope: TokenScope;
  folders: (string | null)[] | null;
  board: boolean;
  ideas: boolean;
  feed: boolean;
  panels: boolean;
  approval: ApprovalMode;
};

interface DemoTokenEntry {
  info: ApiTokenInfo;
  hash: string;
}

interface DemoState {
  version: number;
  rev: number;
  nextVersionId: number;
  settings: AppSettings;
  proposals: Proposal[];
  ideas: Idea[];
  feed: FeedItem[];
  panels: PanelWithData[];
  tokens: DemoTokenEntry[];
  versions: NoteVersion[];
}

function defaultState(): DemoState {
  return {
    version: SEED_VERSION,
    rev: 12,
    nextVersionId: 10,
    settings: { redactSecrets: true },
    proposals: [],
    ideas: [],
    feed: [],
    panels: [],
    tokens: [],
    versions: [],
  };
}

function readState(): DemoState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as Partial<DemoState>;
    if (parsed.version !== SEED_VERSION) return defaultState();
    return {
      version: SEED_VERSION,
      rev: typeof parsed.rev === "number" ? parsed.rev : 1,
      nextVersionId: typeof parsed.nextVersionId === "number" ? parsed.nextVersionId : 1,
      settings: parsed.settings ?? { redactSecrets: true },
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      ideas: Array.isArray(parsed.ideas) ? parsed.ideas : [],
      feed: Array.isArray(parsed.feed) ? parsed.feed : [],
      panels: Array.isArray(parsed.panels) ? parsed.panels : [],
      tokens: Array.isArray(parsed.tokens) ? parsed.tokens : [],
      versions: Array.isArray(parsed.versions) ? parsed.versions : [],
    };
  } catch {
    return defaultState();
  }
}

function writeState(state: DemoState) {
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

async function fetchAssetBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("demo_asset_failed");
  return res.arrayBuffer();
}

async function createDemoAssets(): Promise<Record<string, { id: string; src: string; name: string; mime: string; data: ArrayBuffer }>> {
  const defs: {
    key: string;
    id: string;
    name: string;
    mime: string;
    make: () => Promise<ArrayBuffer>;
  }[] = [
    { key: "mac", id: "10000000-0000-4000-8000-000000000001", name: "macintosh_classic.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.mac) },
    { key: "lawa", id: "10000000-0000-4000-8000-000000000002", name: "lampa_lawa.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.lawa) },
    { key: "skyline", id: "10000000-0000-4000-8000-000000000003", name: "skyline_r32.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.skyline) },
    { key: "sneakers", id: "10000000-0000-4000-8000-000000000004", name: "sneakersy_noc.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.sneakers) },
    { key: "beton", id: "10000000-0000-4000-8000-000000000005", name: "brutalizm_mediolan.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.beton) },
    { key: "chrom", id: "10000000-0000-4000-8000-000000000006", name: "chrom_lakier.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.chrom) },
    { key: "tokio", id: "10000000-0000-4000-8000-000000000007", name: "tokio_deszcz.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.tokio) },
    { key: "audio", id: "10000000-0000-4000-8000-000000000008", name: "sciana_audio.jpg", mime: "image/jpeg", make: () => fetchAssetBuffer(DEMO_IMAGE_URLS.audio) },
    {
      key: "specPdf",
      id: "10000000-0000-4000-8000-000000000009",
      name: "specyfikacja_biurka.pdf",
      mime: "application/pdf",
      make: async () => new TextEncoder().encode("%PDF-1.4\n% Splot demo attachment\n").buffer,
    },
  ];

  const entries = await Promise.all(
    defs.map(async (def) => ({
      key: def.key,
      id: def.id,
      src: `/api/files/${def.id}`,
      name: def.name,
      mime: def.mime,
      data: await def.make(),
    })),
  );
  return Object.fromEntries(entries.map((entry) => [entry.key, entry]));
}

let seedingPromise: Promise<{ proposals: number; ideas: number; feedUnread: number; panelCards: number }> | null = null;

export async function ensureDemoSeeded(): Promise<{ proposals: number; ideas: number; feedUnread: number; panelCards: number }> {
  const seededVersion = (await db.meta.get("demoSeeded"))?.value;
  if (seededVersion === SEED_VERSION && localStorage.getItem(STATE_KEY)) {
    const state = readState();
    return {
      proposals: state.proposals.length,
      ideas: state.ideas.filter((idea) => idea.rating === null).length,
      feedUnread: state.feed.filter((item) => !item.read).length,
      panelCards: state.panels.reduce((sum, panel) => sum + panel.cards.length, 0),
    };
  }
  if (seedingPromise) return seedingPromise;

  seedingPromise = (async () => {
    const now = Date.now();
    const min = 60_000;
    const hour = 60 * min;
    const assets = await createDemoAssets();

    const folders: FolderRecord[] = [
      { id: "demo-folder-work", name: "Praca", createdAt: now - 5 * hour, updatedAt: now - 5 * hour, deletedAt: null, rev: 1 },
      { id: "demo-folder-design", name: "Design", createdAt: now - 4.5 * hour, updatedAt: now - 4.5 * hour, deletedAt: null, rev: 2 },
      { id: "demo-folder-home", name: "Dom", createdAt: now - 4 * hour, updatedAt: now - 4 * hour, deletedAt: null, rev: 3 },
      { id: "demo-folder-study", name: "Studia", createdAt: now - 3.5 * hour, updatedAt: now - 3.5 * hour, deletedAt: null, rev: 4 },
    ];

    const welcomeBody = [
      "Witaj w Splot",
      "Jedna przestrzeń na strony tekstowe, listy, tablice linków, feed z lekturami i galerie. #demo",
      "Możesz upuścić tutaj dowolne zdjęcie lub plik, wkleić obraz ze schowka albo połączyć strony linkiem [[Setup biurka]].",
      "| Widok | Do czego służy |\n| --- | --- |\n| Panele | Kolumny i siatka zapisanych linków |\n| Feed | Kolejka artykułów i streszczeń |\n| Galeria | Wizualne karty ze zdjęciami i linkami |",
    ].join("\n\n");

    const linkiPageBody = serializePanelsPage({
      title: "Linki",
      layout: "board",
      cardStyle: "rect",
      columns: [
        { id: "col-design", name: "design", color: "purple" },
        { id: "col-ai", name: "ai", color: "blue" },
        { id: "col-nauka", name: "nauka", color: "teal" },
        { id: "col-seo", name: "seo", color: "green" },
        { id: "col-cv", name: "cv i praca", color: "indigo" },
        { id: "col-studia", name: "studia", color: "coral" },
      ],
      cards: [
        {
          id: "card-1",
          columnId: "col-design",
          title: "Emil Kowalski: Great Animations",
          url: "https://emilkowal.ski/ui/great-animations",
          description: "Zasady tempa, przerwalności i krzywych ruchu w nowoczesnych interfejsach webowych.",
          subcategory: "ui apek",
          tags: ["animacje"],
          sourceFeedNoteId: "demo-note-feed",
          sourceFeedItemId: "feed-entry-2",
          createdAt: now - 2 * hour,
        },
        {
          id: "card-2",
          columnId: "col-design",
          title: "Mobbin",
          url: "https://mobbin.com",
          description: "Katalog prawdziwych ekranów i przepływów z aplikacji iOS, Android oraz web.",
          subcategory: "komponenty",
          tags: [],
          sourceFeedNoteId: null,
          sourceFeedItemId: null,
          createdAt: now - 4 * hour,
        },
        {
          id: "card-3",
          columnId: "col-ai",
          title: "Building Effective Agents",
          url: "https://anthropic.com/engineering/building-effective-agents",
          description: "Praktyczne wzorce pętli narzędziowych i lekkich harnessów bez zbędnych warstw.",
          subcategory: "harnessy",
          tags: ["agenty"],
          sourceFeedNoteId: null,
          sourceFeedItemId: null,
          createdAt: now - 3 * hour,
        },
        {
          id: "card-4",
          columnId: "col-ai",
          title: "OpenRouter Models",
          url: "https://openrouter.ai/models",
          description: "Szybkie porównanie cen, kontekstu i opóźnień modeli API w jednym miejscu.",
          subcategory: "narzędzia",
          tags: [],
          sourceFeedNoteId: null,
          sourceFeedItemId: null,
          createdAt: now - 6 * hour,
        },
        {
          id: "card-5",
          columnId: "col-nauka",
          title: "SQLite FTS5 Documentation",
          url: "https://sqlite.org/fts5.html",
          description: "Dokumentacja zapytań pełnotekstowych, rankingowania BM25 i tokenizatorów.",
          subcategory: "bazy danych",
          tags: [],
          sourceFeedNoteId: null,
          sourceFeedItemId: null,
          createdAt: now - 10 * hour,
        },
        {
          id: "card-6",
          columnId: "col-seo",
          title: "Ahrefs Webmaster Tools",
          url: "https://ahrefs.com/webmaster-tools",
          description: "Audyt techniczny strony, linki zwrotne i podstawowy monitoring widoczności.",
          subcategory: "narzędzia",
          tags: [],
          sourceFeedNoteId: null,
          sourceFeedItemId: null,
          createdAt: now - 12 * hour,
        },
        {
          id: "card-7",
          columnId: "col-cv",
          title: "Linear Careers Craft",
          url: "https://linear.app/now",
          description: "Przykłady zwięzłego opisywania projektów produktowych i wpływu technicznego.",
          subcategory: "portfolio",
          tags: [],
          sourceFeedNoteId: null,
          sourceFeedItemId: null,
          createdAt: now - 14 * hour,
        },
      ],
    });

    const feedPageBody = serializeFeedPage({
      title: "Takeawaye",
      items: [
        {
          id: "feed-entry-1",
          title: "Jak budować lekkie harnessy dla agentów kodujących bez nadmiarowych frameworków",
          url: "https://anthropic.com/engineering/building-effective-agents",
          summary: [
            "## O czym jest",
            "Praktyczny przegląd prostych pętli narzędziowych i wzorców orkiestracji agentów w środowisku produkcyjnym.",
            "## Co działa",
            "- Krótkie, jednoznaczne definicje narzędzi z walidacją argumentów",
            "- Izolacja kontekstu podagentów do konkretnego zadania",
            "- Weryfikacja efektów zamiast samego kodu wyjścia",
            "## Wniosek",
            "> Najlepszy harness ma mało abstrakcji i mocne testy integracyjne dla kluczowych narzędzi.",
          ].join("\n\n"),
          tags: ["ai", "agenty", "architektura"],
          read: false,
          readAt: null,
          source: "asystent",
          promotedNoteId: null,
          promotedCardId: null,
          createdAt: now - 35 * min,
          updatedAt: now - 35 * min,
        },
        {
          id: "feed-entry-2",
          title: "Optyczny rytm i mikroanimacje w interfejsach desktopowych",
          url: "https://emilkowal.ski/ui/great-animations",
          summary: [
            "## O czym jest",
            "Zestaw konkretnych reguł projektowania przejść i stanów komponentów, które sprawiają, że aplikacja webowa reaguje jak natywna.",
            "## Co działa",
            "1. Krótkie krzywe `ease-out` poniżej 200 ms dla interakcji przycisków i zakładek.",
            "2. Brak przesadnego bounce przy codziennych akcjach w narzędziach roboczych.",
            "3. Spójna geometria promieni i cienkie linie podziału zamiast ciężkich cieni.",
          ].join("\n\n"),
          tags: ["design", "ui", "animacje"],
          read: false,
          readAt: null,
          source: "asystent",
          promotedNoteId: "demo-note-linki",
          promotedCardId: "card-1",
          createdAt: now - 3 * hour,
          updatedAt: now - 2 * hour,
        },
        {
          id: "feed-entry-3",
          title: "SQLite FTS5 i lokalny cache w aplikacjach offline first",
          url: "https://sqlite.org/fts5.html",
          summary: [
            "## O czym jest",
            "Notatki o indeksowaniu pełnotekstowym i szybkim filtrowaniu lokalnych zbiorów danych w przeglądarce i na workerach.",
            "## Co działa",
            "- Prefix search z tokenizatorem `unicode61` dla polskich znaków",
            "- Utrzymywanie lekkich indeksów pochodnych z triggerami",
          ].join("\n\n"),
          tags: ["nauka", "sqlite", "backend"],
          read: true,
          readAt: now - hour,
          source: "owner",
          promotedNoteId: null,
          promotedCardId: null,
          createdAt: now - 26 * hour,
          updatedAt: now - hour,
        },
      ],
    });

    const galleryPageBody = serializeGalleryPage({
      title: "Galeria",
      items: [
        {
          id: "gal-1",
          title: "Macintosh Classic na ciemnym biurku",
          url: "https://linear.app",
          image: assets.mac.src,
          note: "Kompaktowa bryła i ciepły kontrast lampy z boku.",
          tag: "sprzęt",
          createdAt: now - 2 * hour,
        },
        {
          id: "gal-2",
          title: "Brutalizm w Mediolanie",
          url: null,
          image: assets.beton.src,
          note: "Rytm podziałów i surowa faktura betonu.",
          tag: "architektura",
          createdAt: now - 5 * hour,
        },
        {
          id: "gal-3",
          title: "Tokio po deszczu",
          url: "https://unsplash.com",
          image: assets.tokio.src,
          note: "Odbicia na mokrym asfalcie i spokojny kadr nocny.",
          tag: "kolor",
          createdAt: now - 9 * hour,
        },
        {
          id: "gal-4",
          title: "Ściana audio z orzecha",
          url: null,
          image: assets.audio.src,
          note: "Zabudowa pod winyle z czystą symetrią półek.",
          tag: "wnętrze",
          createdAt: now - 14 * hour,
        },
        {
          id: "gal-5",
          title: "Referencje typograficzne",
          url: "https://rauno.me/craft",
          image: null,
          note: "Zbiór detali mikrointerakcji i proporcji interfejsu.",
          tag: "ui",
          createdAt: now - 20 * hour,
        },
      ],
    });

    const shoppingBody = [
      "Zakupy do domu",
      "- [ ] kawa ziarnista\n- [ ] papier do drukarki\n- [x] żarówki E27",
    ].join("\n\n");

    const planBody = [
      "Plan tygodnia",
      "- [x] Przejrzeć stronę [[Witaj w Splot]]\n- [ ] Ocenić nowe pomysły od agenta\n- [ ] Uporządkować archiwum #praca",
    ].join("\n\n");

    const setupBody = [
      "Setup biurka",
      "Ciemny kąt, jedno ciepłe światło i stary Macintosh na honorowym miejscu. #dom",
      `![${assets.mac.name}](${assets.mac.src})`,
    ].join("\n\n");

    const trashBody = "Stary szkic\n\nTa notatka leży w koszu i można ją przywrócić jednym kliknięciem.";

    const gustBody = "Gust\n\nRetro sprzęt, nocne miasto, surowy beton i ciepłe światło.";
    const inspPhotoBody = `Macintosh Classic\n\n![${assets.mac.name}](${assets.mac.src})`;
    const inspLinkBody = "Czysta typografia i layout\n\n<https://linear.app>";
    const inspFileBody = `Katalog wymiarów\n\n[${assets.specPdf.name}](${assets.specPdf.src})`;

    const extraWorkNotes: { id: string; body: string; kind: NoteRecord["kind"]; offsetHours: number }[] = [
      { id: "demo-work-2", body: "Architektura API\n\nJednolity sync offline przez Dexie i przyrostowe rewizje. #praca", kind: "note", offsetHours: 4 },
      { id: "demo-work-3", body: "Notatki ze spotkań\n\nUstalenia z przeglądu interfejsu i uproszczenie paska bocznego. #praca", kind: "note", offsetHours: 7 },
      { id: "demo-work-4", body: "Checklist wdrożenia\n\n- [x] Sprawdzić tryb ciemny\n- [x] Przetestować skróty klawiszowe\n- [ ] Weryfikacja mobilna", kind: "list", offsetHours: 11 },
      { id: "demo-work-5", body: "Priorytety kwartału\n\nSkupienie na szybkości otwierania stron i niezawodnej synchronizacji.", kind: "note", offsetHours: 16 },
      { id: "demo-work-6", body: "Retrospektywa sprintu\n\nMniej warstw pośrednich, prostszy model danych oparty o strony.", kind: "note", offsetHours: 24 },
      { id: "demo-work-7", body: "Benchmarki zapytań\n\nCzasy odpowiedzi poniżej 12 ms przy pełnym indeksie lokalnym.", kind: "note", offsetHours: 36 },
      { id: "demo-work-8", body: "Specyfikacja synchronizacji\n\nTrójstronne scalanie tekstu przy konfliktach offline.", kind: "note", offsetHours: 48 },
      { id: "demo-work-9", body: "Plan testów\n\n- [x] Import i eksport Markdown\n- [ ] Testy drag and drop kart", kind: "list", offsetHours: 60 },
    ];

    const rawNotes: NoteRecord[] = [
      {
        id: "demo-note-welcome",
        body: welcomeBody,
        pinned: true,
        tags: extractTags(welcomeBody),
        createdAt: now - 6 * hour,
        editedAt: now - 10 * min,
        updatedAt: now - 10 * min,
        deletedAt: null,
        rev: 3,
        updatedBy: "user",
        folderId: null,
        kind: "note",
      },
      {
        id: "demo-note-linki",
        body: linkiPageBody,
        pinned: true,
        tags: extractTags(linkiPageBody),
        createdAt: now - 5 * hour,
        editedAt: now - 12 * min,
        updatedAt: now - 12 * min,
        deletedAt: null,
        rev: 4,
        updatedBy: "user",
        folderId: null,
        kind: "panels",
      },
      {
        id: "demo-note-feed",
        body: feedPageBody,
        pinned: true,
        tags: extractTags(feedPageBody),
        createdAt: now - 4 * hour,
        editedAt: now - 18 * min,
        updatedAt: now - 18 * min,
        deletedAt: null,
        rev: 5,
        updatedBy: "user",
        folderId: null,
        kind: "feed",
      },
      {
        id: "demo-note-gallery",
        body: galleryPageBody,
        pinned: false,
        tags: extractTags(galleryPageBody),
        createdAt: now - 4 * hour,
        editedAt: now - 22 * min,
        updatedAt: now - 22 * min,
        deletedAt: null,
        rev: 6,
        updatedBy: "user",
        folderId: "demo-folder-design",
        kind: "gallery",
      },
      {
        id: "demo-note-shopping",
        body: shoppingBody,
        pinned: false,
        tags: extractTags(shoppingBody),
        createdAt: now - 5 * hour,
        editedAt: now - 25 * min,
        updatedAt: now - 25 * min,
        deletedAt: null,
        rev: 7,
        updatedBy: "user",
        folderId: null,
        kind: "list",
      },
      {
        id: "demo-note-quick",
        body: "Szybkie zapiski\n\nPomysły do sprawdzenia w wolnej chwili.",
        pinned: false,
        tags: [],
        createdAt: now - 8 * hour,
        editedAt: now - 3 * hour,
        updatedAt: now - 3 * hour,
        deletedAt: null,
        rev: 8,
        updatedBy: "user",
        folderId: null,
        kind: "note",
      },
      {
        id: "demo-note-plan",
        body: planBody,
        pinned: false,
        tags: extractTags(planBody),
        createdAt: now - 3 * hour,
        editedAt: now - 40 * min,
        updatedAt: now - 40 * min,
        deletedAt: null,
        rev: 9,
        updatedBy: "user",
        folderId: "demo-folder-work",
        kind: "list",
      },
      ...extraWorkNotes.map((item, idx) => ({
        id: item.id,
        body: item.body,
        pinned: false,
        tags: extractTags(item.body),
        createdAt: now - (item.offsetHours + 2) * hour,
        editedAt: now - item.offsetHours * hour,
        updatedAt: now - item.offsetHours * hour,
        deletedAt: null,
        rev: 20 + idx,
        updatedBy: "user",
        folderId: "demo-folder-work",
        kind: item.kind,
      })),
      {
        id: "demo-design-2",
        body: "Typografia i siatki\n\nSkala nagłówków, rytm 4 px i wyrównanie optyczne ikon. #design",
        pinned: false,
        tags: ["design"],
        createdAt: now - 6 * hour,
        editedAt: now - 2 * hour,
        updatedAt: now - 2 * hour,
        deletedAt: null,
        rev: 30,
        updatedBy: "user",
        folderId: "demo-folder-design",
        kind: "note",
      },
      {
        id: "demo-design-3",
        body: "Palety Dark Mode\n\nSpokojne powierzchnie bez jaskrawych obramowań i czytelny kontrast tekstu. #design",
        pinned: false,
        tags: ["design"],
        createdAt: now - 10 * hour,
        editedAt: now - 5 * hour,
        updatedAt: now - 5 * hour,
        deletedAt: null,
        rev: 31,
        updatedBy: "user",
        folderId: "demo-folder-design",
        kind: "note",
      },
      {
        id: "demo-design-4",
        body: "Proporcje kafelków\n\nTreemap folderów skalowany potęgowo dla czytelności małych pozycji.",
        pinned: false,
        tags: [],
        createdAt: now - 18 * hour,
        editedAt: now - 14 * hour,
        updatedAt: now - 14 * hour,
        deletedAt: null,
        rev: 32,
        updatedBy: "user",
        folderId: "demo-folder-design",
        kind: "note",
      },
      {
        id: "demo-note-setup",
        body: setupBody,
        pinned: false,
        tags: extractTags(setupBody),
        createdAt: now - 2 * hour,
        editedAt: now - hour,
        updatedAt: now - hour,
        deletedAt: null,
        rev: 33,
        updatedBy: "user",
        folderId: "demo-folder-home",
        kind: "note",
      },
      {
        id: "demo-home-2",
        body: "Lista na wyjazd\n\n- [x] Ładowarka USB-C\n- [ ] Słuchawki\n- [ ] Dokumenty #dom",
        pinned: false,
        tags: ["dom"],
        createdAt: now - 16 * hour,
        editedAt: now - 12 * hour,
        updatedAt: now - 12 * hour,
        deletedAt: null,
        rev: 34,
        updatedBy: "user",
        folderId: "demo-folder-home",
        kind: "list",
      },
      {
        id: "demo-study-1",
        body: "Algorytmy i struktury\n\nDrzewa przedziałowe, indeksy odwrócone i złożoność zamortyzowana. #nauka",
        pinned: false,
        tags: ["nauka"],
        createdAt: now - 22 * hour,
        editedAt: now - 19 * hour,
        updatedAt: now - 19 * hour,
        deletedAt: null,
        rev: 35,
        updatedBy: "user",
        folderId: "demo-folder-study",
        kind: "note",
      },
      {
        id: "demo-note-trash",
        body: trashBody,
        pinned: false,
        tags: [],
        createdAt: now - 7 * hour,
        editedAt: now - 3 * hour,
        updatedAt: now - 2 * hour,
        deletedAt: now - 2 * hour,
        rev: 36,
        updatedBy: "user",
        folderId: null,
        kind: "note",
      },
      {
        id: "demo-insp-gust",
        body: gustBody,
        pinned: true,
        tags: [],
        createdAt: now - 8 * hour,
        editedAt: now - hour,
        updatedAt: now - hour,
        deletedAt: null,
        rev: 37,
        updatedBy: "asystent",
        folderId: null,
        kind: "inspiration",
      },
      {
        id: "demo-insp-photo",
        body: inspPhotoBody,
        pinned: false,
        tags: [],
        createdAt: now - 4 * hour,
        editedAt: now - 50 * min,
        updatedAt: now - 50 * min,
        deletedAt: null,
        rev: 38,
        updatedBy: "user",
        folderId: null,
        kind: "inspiration",
      },
      {
        id: "demo-insp-link",
        body: inspLinkBody,
        pinned: false,
        tags: [],
        createdAt: now - 3 * hour,
        editedAt: now - 70 * min,
        updatedAt: now - 70 * min,
        deletedAt: null,
        rev: 39,
        updatedBy: "user",
        folderId: null,
        kind: "inspiration",
      },
      {
        id: "demo-insp-pdf",
        body: inspFileBody,
        pinned: false,
        tags: [],
        createdAt: now - 2 * hour,
        editedAt: now - 90 * min,
        updatedAt: now - 90 * min,
        deletedAt: null,
        rev: 40,
        updatedBy: "user",
        folderId: null,
        kind: "inspiration",
      },
    ];

    const proposals: Proposal[] = [
      {
        id: "demo-prop-1",
        tokenName: "asystent",
        noteId: "demo-note-shopping",
        action: "update",
        kind: "list",
        folderName: null,
        title: "Zakupy do domu",
        before: shoppingBody,
        after: `${shoppingBody}\n- [ ] filtr do dzbanka`,
        createdAt: now - 6 * min,
        status: "pending",
      },
      {
        id: "demo-prop-2",
        tokenName: "asystent",
        noteId: "demo-prop-note-lamp",
        action: "create",
        kind: "inspiration",
        folderName: null,
        title: "Lampa lawa w pomarańczu",
        before: "",
        after: `Lampa lawa w pomarańczu\n\n![${assets.lawa.name}](${assets.lawa.src})`,
        createdAt: now - 8 * min,
        status: "pending",
      },
      {
        id: "demo-prop-3",
        tokenName: "asystent",
        noteId: "demo-prop-note-skyline",
        action: "create",
        kind: "inspiration",
        folderName: null,
        title: "Nissan Skyline R32 nocą",
        before: "",
        after: `Nissan Skyline R32 nocą\n\n<https://example.com/skyline-r32>\n\nCzerwony lakier pod latarniami, pasuje do notatki Gust.\n\n![${assets.skyline.name}](${assets.skyline.src})`,
        createdAt: now - 12 * min,
        status: "pending",
      },
    ];

    const ideas: Idea[] = [
      {
        id: "demo-idea-1",
        category: "styl",
        title: "Low-topy w czerni i pomarańczu",
        body: "Kontrastowe sneakersy pod ciemne spodnie i nocne wyjścia.",
        url: "https://example.com/low-tops",
        images: [assets.sneakers.src],
        source: "asystent",
        createdAt: now - 5 * min,
        rating: null,
        reason: null,
        ratedAt: null,
        promotedNoteId: null,
      },
      {
        id: "demo-idea-2",
        category: "moodboard",
        title: "Moodboard: beton, chrom i neon",
        body: "Brutalizm z Mediolanu, detal klasycznego auta i Tokio po deszczu.",
        url: null,
        images: [assets.beton.src, assets.chrom.src, assets.tokio.src],
        source: "asystent",
        createdAt: now - 12 * min,
        rating: null,
        reason: null,
        ratedAt: null,
        promotedNoteId: null,
      },
      {
        id: "demo-idea-3",
        category: "projekty",
        title: "Skrót klawiszowy do wysyłania zrzutów do Splota",
        body: "Mały skrypt, który wysyła obraz ze schowka prosto na /api/v1/files i tworzy notatkę.",
        url: null,
        images: [],
        source: "asystent",
        createdAt: now - 20 * min,
        rating: null,
        reason: null,
        ratedAt: null,
        promotedNoteId: null,
      },
      {
        id: "demo-idea-4",
        category: "pokoj",
        title: "Ściana audio z orzecha",
        body: "Zabudowa na winyle, dwa gramofony i tuner na środku.",
        url: "https://example.com/audio-wall",
        images: [assets.audio.src],
        source: "asystent",
        createdAt: now - 35 * min,
        rating: "like",
        reason: "Ciepłe drewno i porządek",
        ratedAt: now - 10 * min,
        promotedNoteId: null,
      },
    ];

    const tokens: DemoTokenEntry[] = [
      {
        hash: "demo-hash-1",
        info: {
          id: "demo-tok-1",
          name: "asystent",
          scope: "full",
          folders: null,
          board: true,
          ideas: true,
          feed: true,
          panels: true,
          approval: "none",
          createdAt: now - 8 * hour,
          lastUsedAt: now - 5 * min,
        },
      },
      {
        hash: "demo-hash-2",
        info: {
          id: "demo-tok-2",
          name: "czytnik",
          scope: "read",
          folders: ["demo-folder-work"],
          board: false,
          ideas: false,
          feed: true,
          panels: true,
          approval: "none",
          createdAt: now - 6 * hour,
          lastUsedAt: null,
        },
      },
    ];

    const feed: FeedItem[] = [
      {
        id: "demo-feed-1",
        title: "Jak budować lekkie harnessy dla agentów kodujących bez nadmiarowych frameworków",
        url: "https://anthropic.com/engineering/building-effective-agents",
        summary: [
          "## O czym jest",
          "Praktyczny przegląd prostych pętli narzędziowych i wzorców orkiestracji agentów w środowisku produkcyjnym.",
          "## Co działa",
          "- Krótkie, jednoznaczne definicje narzędzi z walidacją argumentów",
          "- Izolacja kontekstu podagentów do konkretnego zadania",
          "- Weryfikacja efektów zamiast samego kodu wyjścia",
          "## Haczyki",
          "Zbyt głębokie drzewa delegacji zwiększają opóźnienie i utrudniają śledzenie błędów. Lepiej utrzymywać płaską strukturę i czytelny stan pośredni.",
          "## Wniosek",
          "> Najlepszy harness ma mało abstrakcji i mocne testy integracyjne dla kluczowych narzędzi.",
        ].join("\n\n"),
        tags: ["ai", "agenty", "architektura"],
        read: false,
        readAt: null,
        source: "asystent",
        promotedCardId: null,
        promotedPanelId: null,
        createdAt: now - 35 * min,
        updatedAt: now - 35 * min,
      },
      {
        id: "demo-feed-2",
        title: "Optyczny rytm i mikroanimacje w interfejsach desktopowych",
        url: "https://emilkowal.ski/ui/great-animations",
        summary: [
          "## O czym jest",
          "Zestaw konkretnych reguł projektowania przejść i stanów komponentów, które sprawiają, że aplikacja webowa reaguje jak natywna.",
          "## Co działa",
          "1. Krótkie krzywe `ease-out` poniżej 200 ms dla interakcji przycisków i zakładek.",
          "2. Brak przesadnego bounce przy codziennych akcjach w narzędziach roboczych.",
          "3. Spójna geometria promieni i cienkie linie podziału zamiast ciężkich cieni.",
          "## Wniosek",
          "Ruch ma potwierdzać relację przestrzenną, a nie odwracać uwagę od treści.",
        ].join("\n\n"),
        tags: ["design", "ui", "animacje"],
        read: false,
        readAt: null,
        source: "asystent",
        promotedCardId: "demo-card-1",
        promotedPanelId: "demo-panel-linki",
        createdAt: now - 3 * hour,
        updatedAt: now - 2 * hour,
      },
      {
        id: "demo-feed-3",
        title: "SQLite FTS5 i lokalny cache w aplikacjach offline first",
        url: "https://sqlite.org/fts5.html",
        summary: [
          "## O czym jest",
          "Notatki o indeksowaniu pełnotekstowym i szybkim filtrowaniu lokalnych zbiorów danych w przeglądarce i na workerach.",
          "## Co działa",
          "- Prefix search z tokenizatorem `unicode61` dla polskich znaków",
          "- Utrzymywanie lekkich indeksów pochodnych z triggerami",
          "## Haczyki",
          "Przy dużych aktualizacjach zbiorczych warto przebudowywać indeks w jednej transakcji.",
        ].join("\n\n"),
        tags: ["nauka", "sqlite", "backend"],
        read: true,
        readAt: now - hour,
        source: "user",
        promotedCardId: null,
        promotedPanelId: null,
        createdAt: now - 26 * hour,
        updatedAt: now - hour,
      },
    ];

    const linkiColumns: PanelColumn[] = [
      { id: "demo-col-design", panelId: "demo-panel-linki", name: "design", color: "purple", position: 0, createdAt: now - 5 * hour, updatedAt: now - 5 * hour },
      { id: "demo-col-ai", panelId: "demo-panel-linki", name: "ai", color: "blue", position: 1, createdAt: now - 5 * hour, updatedAt: now - 5 * hour },
      { id: "demo-col-nauka", panelId: "demo-panel-linki", name: "nauka", color: "teal", position: 2, createdAt: now - 5 * hour, updatedAt: now - 5 * hour },
      { id: "demo-col-seo", panelId: "demo-panel-linki", name: "seo", color: "green", position: 3, createdAt: now - 5 * hour, updatedAt: now - 5 * hour },
      { id: "demo-col-cv", panelId: "demo-panel-linki", name: "cv i praca", color: "indigo", position: 4, createdAt: now - 5 * hour, updatedAt: now - 5 * hour },
      { id: "demo-col-studia", panelId: "demo-panel-linki", name: "studia", color: "coral", position: 5, createdAt: now - 5 * hour, updatedAt: now - 5 * hour },
    ];

    const linkiCards: PanelCard[] = [
      {
        id: "demo-card-1",
        panelId: "demo-panel-linki",
        columnId: "demo-col-design",
        title: "Emil Kowalski: Great Animations",
        url: "https://emilkowal.ski/ui/great-animations",
        description: "Zasady tempa, przerwalności i krzywych ruchu w nowoczesnych interfejsach webowych.",
        subcategory: "ui apek",
        tags: ["animacje"],
        position: 0,
        sourceFeedId: "demo-feed-2",
        createdAt: now - 2 * hour,
        updatedAt: now - 2 * hour,
      },
      {
        id: "demo-card-2",
        panelId: "demo-panel-linki",
        columnId: "demo-col-design",
        title: "Mobbin",
        url: "https://mobbin.com",
        description: "Katalog prawdziwych ekranów i przepływów z aplikacji iOS, Android oraz web.",
        subcategory: "komponenty",
        tags: [],
        position: 1,
        sourceFeedId: null,
        createdAt: now - 4 * hour,
        updatedAt: now - 4 * hour,
      },
      {
        id: "demo-card-3",
        panelId: "demo-panel-linki",
        columnId: "demo-col-ai",
        title: "Building Effective Agents",
        url: "https://anthropic.com/engineering/building-effective-agents",
        description: "Praktyczne wzorce pętli narzędziowych i lekkich harnessów bez zbędnych warstw.",
        subcategory: "harnessy agentów",
        tags: ["agenty"],
        position: 0,
        sourceFeedId: null,
        createdAt: now - 3 * hour,
        updatedAt: now - 3 * hour,
      },
      {
        id: "demo-card-4",
        panelId: "demo-panel-linki",
        columnId: "demo-col-ai",
        title: "OpenRouter Models",
        url: "https://openrouter.ai/models",
        description: "Szybkie porównanie cen, kontekstu i opóźnień modeli API w jednym miejscu.",
        subcategory: "narzędzia",
        tags: [],
        position: 1,
        sourceFeedId: null,
        createdAt: now - 6 * hour,
        updatedAt: now - 6 * hour,
      },
      {
        id: "demo-card-5",
        panelId: "demo-panel-linki",
        columnId: "demo-col-nauka",
        title: "SQLite FTS5 Documentation",
        url: "https://sqlite.org/fts5.html",
        description: "Dokumentacja zapytań pełnotekstowych, rankingowania BM25 i tokenizatorów.",
        subcategory: "bazy danych",
        tags: [],
        position: 0,
        sourceFeedId: null,
        createdAt: now - 10 * hour,
        updatedAt: now - 10 * hour,
      },
      {
        id: "demo-card-6",
        panelId: "demo-panel-linki",
        columnId: "demo-col-seo",
        title: "Ahrefs Webmaster Tools",
        url: "https://ahrefs.com/webmaster-tools",
        description: "Audyt techniczny strony, linki zwrotne i podstawowy monitoring widoczności.",
        subcategory: "narzędzia",
        tags: [],
        position: 0,
        sourceFeedId: null,
        createdAt: now - 12 * hour,
        updatedAt: now - 12 * hour,
      },
      {
        id: "demo-card-7",
        panelId: "demo-panel-linki",
        columnId: "demo-col-cv",
        title: "Linear Careers Craft",
        url: "https://linear.app/now",
        description: "Przykłady zwięzłego opisywania projektów produktowych i wpływu technicznego.",
        subcategory: "portfolio",
        tags: [],
        position: 0,
        sourceFeedId: null,
        createdAt: now - 14 * hour,
        updatedAt: now - 14 * hour,
      },
    ];

    const panels: PanelWithData[] = [
      {
        id: "demo-panel-linki",
        name: "Linki",
        layout: "board",
        cardStyle: "rect",
        position: 0,
        createdAt: now - 5 * hour,
        updatedAt: now - 2 * hour,
        columns: linkiColumns,
        cards: linkiCards,
      },
    ];

    const versions: NoteVersion[] = [
      {
        id: 1,
        noteId: "demo-note-plan",
        body: "Plan tygodnia\n\n- [ ] Przejrzeć notatkę [[Witaj w Splot]]\n- [ ] Wybrać lampkę na biurko",
        savedAt: now - 2 * hour,
        createdAt: now - 2 * hour,
        reason: "auto",
        author: "user",
      },
    ];

    const fileRecords = Object.values(assets).map((asset) => ({
      id: asset.id,
      name: asset.name,
      mime: asset.mime,
      data: asset.data,
      pending: 0 as const,
      createdAt: now - hour,
    }));

    await db.transaction("rw", db.notes, db.folders, db.files, db.meta, async () => {
      await db.notes.clear();
      await db.folders.clear();
      await db.files.clear();
      await db.folders.bulkPut(folders.map((folder) => ({ ...folder, dirty: 0 as const })));
      await db.notes.bulkPut(
        rawNotes.map((note) => ({
          ...note,
          dirty: 0 as const,
          base: { body: note.body, pinned: note.pinned, deletedAt: note.deletedAt, folderId: note.folderId },
        })),
      );
      await db.files.bulkPut(fileRecords);
      await db.meta.put({ key: "lastRev", value: 12 });
      await db.meta.put({ key: "demoSeeded", value: SEED_VERSION });
    });

    const state: DemoState = {
      version: SEED_VERSION,
      rev: 12,
      nextVersionId: 2,
      settings: { redactSecrets: true },
      proposals,
      ideas,
      feed,
      panels,
      tokens,
      versions,
    };
    writeState(state);

    return {
      proposals: proposals.length,
      ideas: ideas.filter((idea) => idea.rating === null).length,
      feedUnread: feed.filter((item) => !item.read).length,
      panelCards: panels.reduce((sum, panel) => sum + panel.cards.length, 0),
    };
  })();

  try {
    return await seedingPromise;
  } finally {
    seedingPromise = null;
  }
}

export async function resetDemo(): Promise<void> {
  localStorage.removeItem(STATE_KEY);
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("notatki.draft")) localStorage.removeItem(key);
  }
  await db.transaction("rw", db.notes, db.folders, db.files, db.meta, async () => {
    await db.notes.clear();
    await db.folders.clear();
    await db.files.clear();
    await db.meta.clear();
  });
  location.reload();
}

export const demoApi = {
  async login(_password: string): Promise<{ ok: true }> {
    return { ok: true };
  },
  async logout(): Promise<{ ok: true }> {
    return { ok: true };
  },
  async session(): Promise<{ ok: true }> {
    return { ok: true };
  },
  async sync(req: SyncRequest): Promise<SyncResponse> {
    await ensureDemoSeeded();
    const state = readState();
    let rev = state.rev;
    const now = Date.now();
    const notes: NoteRecord[] = [];
    const folders: FolderRecord[] = [];
    const applied: string[] = [];

    for (const folder of req.folders ?? []) {
      rev += 1;
      folders.push({ ...folder, rev });
    }

    for (const change of req.changes) {
      rev += 1;
      const existing = await db.notes.get(change.id);
      if (existing && existing.rev > 0 && existing.body !== change.body) {
        state.versions.unshift({
          id: state.nextVersionId++,
          noteId: change.id,
          body: existing.body,
          savedAt: now,
          createdAt: existing.editedAt,
          reason: "auto",
          author: "user",
        });
      }
      notes.push({
        id: change.id,
        body: change.body,
        pinned: change.pinned,
        tags: extractTags(change.body),
        createdAt: change.createdAt,
        editedAt: change.editedAt,
        updatedAt: change.updatedAt,
        deletedAt: change.deletedAt,
        rev,
        updatedBy: "user",
        folderId: change.folderId ?? null,
        kind: change.kind ?? "note",
      });
      applied.push(change.id);
    }

    state.rev = rev;
    writeState(state);
    return { rev, notes, purged: [], applied, folders };
  },
  async versions(id: string): Promise<{ versions: NoteVersion[] }> {
    const state = readState();
    return { versions: state.versions.filter((v) => v.noteId === id).slice(0, 200) };
  },
  async restoreVersion(id: string, versionId: number): Promise<{ note: NoteRecord }> {
    const state = readState();
    const version = state.versions.find((v) => v.noteId === id && v.id === versionId);
    const local = await db.notes.get(id);
    if (!version || !local) throw new Error("not_found");
    const now = Date.now();
    if (local.body !== version.body) {
      state.versions.unshift({
        id: state.nextVersionId++,
        noteId: id,
        body: local.body,
        savedAt: now,
        createdAt: local.editedAt,
        reason: "restore",
        author: "user",
      });
    }
    state.rev += 1;
    const restored: NoteRecord = {
      id: local.id,
      body: version.body,
      pinned: local.pinned,
      tags: extractTags(version.body),
      createdAt: local.createdAt,
      editedAt: now,
      updatedAt: Math.max(now, local.updatedAt + 1),
      deletedAt: local.deletedAt,
      rev: state.rev,
      updatedBy: "user",
      folderId: local.folderId,
      kind: local.kind,
    };
    writeState(state);
    await db.notes.put({
      ...restored,
      dirty: 0,
      base: { body: restored.body, pinned: restored.pinned, deletedAt: restored.deletedAt, folderId: restored.folderId },
    });
    return { note: restored };
  },
  async purge(id: string): Promise<{ ok: true }> {
    const local = await db.notes.get(id);
    if (!local || local.deletedAt === null) throw new Error("not_in_trash");
    await db.notes.delete(id);
    const state = readState();
    state.versions = state.versions.filter((v) => v.noteId !== id);
    state.rev += 1;
    writeState(state);
    return { ok: true };
  },
  async emptyTrash(): Promise<{ purged: number }> {
    const trashed = await db.notes.filter((n) => n.deletedAt !== null).toArray();
    const ids = trashed.map((n) => n.id);
    if (ids.length) await db.notes.bulkDelete(ids);
    const idSet = new Set(ids);
    const state = readState();
    state.versions = state.versions.filter((v) => !idSet.has(v.noteId));
    if (ids.length) state.rev += 1;
    writeState(state);
    return { purged: ids.length };
  },
  async tokens(): Promise<{ tokens: ApiTokenInfo[] }> {
    await ensureDemoSeeded();
    return { tokens: readState().tokens.map((t) => t.info) };
  },
  async createToken(name: string, settings: DemoTokenSettings): Promise<{ token: ApiTokenInfo; secret: string }> {
    const state = readState();
    const id = crypto.randomUUID();
    const token: ApiTokenInfo = {
      id,
      name: name.trim() || "agent",
      scope: settings.scope,
      folders: settings.scope === "full" ? null : settings.folders,
      board: settings.scope === "full" ? true : settings.board,
      ideas: settings.scope === "full" ? true : settings.ideas,
      feed: settings.scope === "full" ? true : settings.feed,
      panels: settings.scope === "full" ? true : settings.panels,
      approval: settings.scope === "full" ? "none" : settings.approval,
      createdAt: Date.now(),
      lastUsedAt: null,
    };
    const secret = `nt_demo_${id.replace(/-/g, "").slice(0, 24)}`;
    state.tokens.unshift({ info: token, hash: id });
    writeState(state);
    return { token, secret };
  },
  async updateToken(id: string, settings: Partial<DemoTokenSettings>): Promise<{ token: ApiTokenInfo }> {
    const state = readState();
    const entry = state.tokens.find((t) => t.info.id === id);
    if (!entry) throw new Error("not_found");
    const scope = settings.scope ?? entry.info.scope;
    entry.info = {
      ...entry.info,
      scope,
      ...(settings.folders !== undefined ? { folders: settings.folders } : {}),
      ...(settings.board !== undefined ? { board: settings.board } : {}),
      ...(settings.ideas !== undefined ? { ideas: settings.ideas } : {}),
      ...(settings.feed !== undefined ? { feed: settings.feed } : {}),
      ...(settings.panels !== undefined ? { panels: settings.panels } : {}),
      ...(settings.approval !== undefined ? { approval: settings.approval } : {}),
      ...(scope === "full" ? { folders: null, board: true, ideas: true, feed: true, panels: true, approval: "none" as const } : {}),
    };
    writeState(state);
    return { token: entry.info };
  },
  async revokeToken(id: string): Promise<{ ok: true }> {
    const state = readState();
    state.tokens = state.tokens.filter((t) => t.info.id !== id);
    writeState(state);
    return { ok: true };
  },
  async settings(): Promise<AppSettings> {
    await ensureDemoSeeded();
    return readState().settings;
  },
  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    const state = readState();
    state.settings = settings;
    writeState(state);
    return state.settings;
  },
  async proposals(): Promise<{ proposals: Proposal[] }> {
    await ensureDemoSeeded();
    return { proposals: readState().proposals };
  },
  async decide(id: string, accept: boolean): Promise<{ ok: true }> {
    const state = readState();
    const index = state.proposals.findIndex((p) => p.id === id);
    if (index === -1) throw new Error("not_found");
    const [proposal] = state.proposals.splice(index, 1);
    if (accept) {
      const now = Date.now();
      state.rev += 1;
      const current = await db.notes.get(proposal.noteId);
      if (proposal.action === "delete") {
        if (current) {
          await db.notes.put({
            ...current,
            deletedAt: now,
            pinned: false,
            updatedAt: Math.max(now, current.updatedAt + 1),
            rev: state.rev,
            dirty: 0,
          });
        }
      } else {
        const nextBody =
          proposal.action === "create" || !current
            ? proposal.after ?? proposal.before
            : proposal.after === null
              ? current.body
              : current.body === proposal.before
                ? proposal.after
                : mergeText(proposal.before, proposal.after, current.body);
        const folders = await db.folders.filter((f) => f.deletedAt === null).toArray();
        const folderId =
          proposal.kind === "inspiration"
            ? null
            : proposal.folderName
              ? (folders.find((f) => f.name === proposal.folderName)?.id ?? current?.folderId ?? null)
              : (current?.folderId ?? null);
        if (current && current.body !== nextBody) {
          state.versions.unshift({
            id: state.nextVersionId++,
            noteId: current.id,
            body: current.body,
            savedAt: now,
            createdAt: current.editedAt,
            reason: "agent",
            author: `agent:${proposal.tokenName}`,
          });
        }
        const record: NoteRecord = {
          id: proposal.noteId,
          body: nextBody,
          pinned: current?.pinned ?? false,
          tags: extractTags(nextBody),
          createdAt: current?.createdAt ?? now,
          editedAt: now,
          updatedAt: Math.max(now, (current?.updatedAt ?? 0) + 1),
          deletedAt: null,
          rev: state.rev,
          updatedBy: `agent:${proposal.tokenName}`,
          folderId,
          kind: proposal.kind,
        };
        await db.notes.put({
          ...record,
          dirty: 0,
          base: { body: record.body, pinned: record.pinned, deletedAt: record.deletedAt, folderId: record.folderId },
        });
      }
    }
    writeState(state);
    return { ok: true };
  },
  async ideas(): Promise<{ ideas: Idea[] }> {
    await ensureDemoSeeded();
    return { ideas: readState().ideas };
  },
  async rateIdea(id: string, rating: IdeaRating | null, reason?: string | null): Promise<{ idea: Idea }> {
    const state = readState();
    const idea = state.ideas.find((item) => item.id === id);
    if (!idea) throw new Error("not_found");
    if (rating === null) {
      idea.rating = null;
      idea.reason = null;
      idea.ratedAt = null;
    } else {
      idea.rating = rating;
      idea.reason = typeof reason === "string" && reason.trim() ? reason.trim() : null;
      idea.ratedAt = Date.now();
    }
    writeState(state);
    return { idea };
  },
  async promoteIdea(id: string): Promise<{ idea: Idea; note: NoteRecord }> {
    const state = readState();
    const idea = state.ideas.find((item) => item.id === id);
    if (!idea) throw new Error("not_found");
    if (idea.promotedNoteId) {
      const existing = await db.notes.get(idea.promotedNoteId);
      if (existing && existing.deletedAt === null) {
        return { idea, note: existing };
      }
    }
    const now = Date.now();
    state.rev += 1;
    const noteId = crypto.randomUUID();
    const noteBody = inspirationBody({
      images: idea.images,
      url: idea.url,
      preview: null,
      note: [idea.title, idea.body].filter(Boolean).join("\n\n"),
    });
    const note: NoteRecord = {
      id: noteId,
      body: noteBody,
      pinned: false,
      tags: extractTags(noteBody),
      createdAt: now,
      editedAt: now,
      updatedAt: now,
      deletedAt: null,
      rev: state.rev,
      updatedBy: "user",
      folderId: null,
      kind: "inspiration",
    };
    idea.promotedNoteId = noteId;
    writeState(state);
    await db.notes.put({
      ...note,
      dirty: 0,
      base: { body: note.body, pinned: false, deletedAt: null, folderId: null },
    });
    return { idea, note };
  },
  async deleteIdea(id: string): Promise<{ ok: true }> {
    const state = readState();
    state.ideas = state.ideas.filter((item) => item.id !== id);
    writeState(state);
    return { ok: true };
  },
  async feed(): Promise<{ items: FeedItem[] }> {
    await ensureDemoSeeded();
    return { items: readState().feed };
  },
  async createFeedItem(input: FeedInput): Promise<{ item: FeedItem }> {
    const state = readState();
    const now = Date.now();
    const item: FeedItem = {
      id: crypto.randomUUID(),
      title: input.title.trim(),
      url: input.url ?? null,
      summary: input.summary?.trim() ?? "",
      tags: input.tags ?? [],
      read: input.read === true,
      readAt: input.read ? now : null,
      source: "user",
      promotedCardId: null,
      promotedPanelId: null,
      createdAt: now,
      updatedAt: now,
    };
    state.feed.unshift(item);
    writeState(state);
    return { item };
  },
  async updateFeedItem(id: string, patch: FeedPatchInput): Promise<{ item: FeedItem }> {
    const state = readState();
    const item = state.feed.find((entry) => entry.id === id);
    if (!item) throw new Error("not_found");
    const now = Date.now();
    if (patch.title !== undefined) item.title = patch.title.trim();
    if (patch.url !== undefined) item.url = patch.url;
    if (patch.summary !== undefined) item.summary = patch.summary.trim();
    if (patch.tags !== undefined) item.tags = patch.tags;
    if (patch.read !== undefined) {
      item.read = patch.read;
      item.readAt = patch.read ? now : null;
    }
    item.updatedAt = now;
    writeState(state);
    return { item };
  },
  async promoteFeedItem(
    id: string,
    input: PromoteFeedInput = {},
  ): Promise<{ item: FeedItem; card: PanelCard; panel: Panel; column: PanelColumn }> {
    const state = readState();
    const item = state.feed.find((entry) => entry.id === id);
    if (!item) throw new Error("not_found");
    const now = Date.now();
    let panel = input.panelId
      ? state.panels.find((p) => p.id === input.panelId)
      : state.panels[0];
    if (!panel) {
      panel = {
        id: crypto.randomUUID(),
        name: "Linki",
        layout: "board",
        cardStyle: "rect",
        position: 0,
        createdAt: now,
        updatedAt: now,
        columns: [
          { id: crypto.randomUUID(), panelId: "", name: "ai", color: "blue", position: 0, createdAt: now, updatedAt: now },
        ],
        cards: [],
      };
      panel.columns[0]!.panelId = panel.id;
      state.panels.push(panel);
    }
    let column = input.columnId
      ? panel.columns.find((c) => c.id === input.columnId)
      : panel.columns.find((c) => item.tags.some((t) => t.toLowerCase() === c.name.toLowerCase())) ?? panel.columns[0];
    if (!column) {
      column = {
        id: crypto.randomUUID(),
        panelId: panel.id,
        name: "ogólne",
        color: "slate",
        position: panel.columns.length,
        createdAt: now,
        updatedAt: now,
      };
      panel.columns.push(column);
    }
    const plainDesc = item.summary
      .replace(/^#+\s+.+$/gm, "")
      .replace(/[*_`>#-]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
    const card: PanelCard = {
      id: crypto.randomUUID(),
      panelId: panel.id,
      columnId: column.id,
      title: item.title,
      url: item.url,
      description: input.description?.trim() ?? plainDesc,
      subcategory: input.subcategory?.trim() ?? (item.tags[0] ?? ""),
      tags: item.tags.slice(0, 3),
      position: panel.cards.filter((c) => c.columnId === column!.id).length,
      sourceFeedId: item.id,
      createdAt: now,
      updatedAt: now,
    };
    panel.cards.push(card);
    item.promotedCardId = card.id;
    item.promotedPanelId = panel.id;
    item.updatedAt = now;
    writeState(state);
    const { columns: _cols, cards: _cards, ...panelSummary } = panel;
    return { item, card, panel: panelSummary, column };
  },
  async deleteFeedItem(id: string): Promise<{ ok: true }> {
    const state = readState();
    state.feed = state.feed.filter((item) => item.id !== id);
    writeState(state);
    return { ok: true };
  },
  async panels(): Promise<{ panels: PanelWithData[] }> {
    await ensureDemoSeeded();
    return { panels: readState().panels };
  },
  async createPanel(input: PanelInput): Promise<{ panel: PanelWithData }> {
    const state = readState();
    const now = Date.now();
    const panelId = crypto.randomUUID();
    const palette: PanelColor[] = ["blue", "indigo", "purple", "teal", "green", "coral", "slate"];
    const columns: PanelColumn[] = (input.columns ?? []).map((col, idx) => ({
      id: crypto.randomUUID(),
      panelId,
      name: col.name.trim(),
      color: col.color ?? palette[idx % palette.length]!,
      position: idx,
      createdAt: now,
      updatedAt: now,
    }));
    const panel: PanelWithData = {
      id: panelId,
      name: input.name.trim(),
      layout: input.layout ?? "board",
      cardStyle: input.cardStyle ?? "rect",
      position: state.panels.length,
      createdAt: now,
      updatedAt: now,
      columns,
      cards: [],
    };
    state.panels.push(panel);
    writeState(state);
    return { panel };
  },
  async updatePanel(id: string, patch: PanelPatchInput): Promise<{ panel: Panel }> {
    const state = readState();
    const panel = state.panels.find((p) => p.id === id);
    if (!panel) throw new Error("not_found");
    if (patch.name !== undefined) panel.name = patch.name.trim();
    if (patch.layout !== undefined) panel.layout = patch.layout;
    if (patch.cardStyle !== undefined) panel.cardStyle = patch.cardStyle;
    if (patch.position !== undefined) panel.position = patch.position;
    panel.updatedAt = Date.now();
    writeState(state);
    const { columns: _cols, cards: _cards, ...summary } = panel;
    return { panel: summary };
  },
  async deletePanel(id: string): Promise<{ ok: true }> {
    const state = readState();
    state.panels = state.panels.filter((p) => p.id !== id);
    writeState(state);
    return { ok: true };
  },
  async createPanelColumn(panelId: string, input: ColumnInput): Promise<{ column: PanelColumn }> {
    const state = readState();
    const panel = state.panels.find((p) => p.id === panelId);
    if (!panel) throw new Error("not_found");
    const now = Date.now();
    const column: PanelColumn = {
      id: crypto.randomUUID(),
      panelId,
      name: input.name.trim(),
      color: input.color ?? "blue",
      position: input.position ?? panel.columns.length,
      createdAt: now,
      updatedAt: now,
    };
    panel.columns.push(column);
    writeState(state);
    return { column };
  },
  async updatePanelColumn(panelId: string, colId: string, patch: ColumnPatchInput): Promise<{ column: PanelColumn }> {
    const state = readState();
    const panel = state.panels.find((p) => p.id === panelId);
    const column = panel?.columns.find((c) => c.id === colId);
    if (!column) throw new Error("not_found");
    if (patch.name !== undefined) column.name = patch.name.trim();
    if (patch.color !== undefined) column.color = patch.color;
    if (patch.position !== undefined) column.position = patch.position;
    column.updatedAt = Date.now();
    writeState(state);
    return { column };
  },
  async deletePanelColumn(panelId: string, colId: string): Promise<{ ok: true }> {
    const state = readState();
    const panel = state.panels.find((p) => p.id === panelId);
    if (!panel) throw new Error("not_found");
    panel.columns = panel.columns.filter((c) => c.id !== colId);
    panel.cards = panel.cards.filter((c) => c.columnId !== colId);
    writeState(state);
    return { ok: true };
  },
  async createPanelCard(panelId: string, input: CardInput): Promise<{ card: PanelCard }> {
    const state = readState();
    const panel = state.panels.find((p) => p.id === panelId);
    if (!panel) throw new Error("not_found");
    const now = Date.now();
    const card: PanelCard = {
      id: crypto.randomUUID(),
      panelId,
      columnId: input.columnId,
      title: input.title.trim(),
      url: input.url ?? null,
      description: input.description?.trim() ?? "",
      subcategory: input.subcategory?.trim() ?? "",
      tags: input.tags ?? [],
      position: input.position ?? panel.cards.filter((c) => c.columnId === input.columnId).length,
      sourceFeedId: null,
      createdAt: now,
      updatedAt: now,
    };
    panel.cards.push(card);
    writeState(state);
    return { card };
  },
  async updatePanelCard(panelId: string, cardId: string, patch: CardPatchInput): Promise<{ card: PanelCard }> {
    const state = readState();
    const panel = state.panels.find((p) => p.id === panelId);
    const card = panel?.cards.find((c) => c.id === cardId);
    if (!card) throw new Error("not_found");
    if (patch.columnId !== undefined) card.columnId = patch.columnId;
    if (patch.title !== undefined) card.title = patch.title.trim();
    if (patch.url !== undefined) card.url = patch.url;
    if (patch.description !== undefined) card.description = patch.description.trim();
    if (patch.subcategory !== undefined) card.subcategory = patch.subcategory.trim();
    if (patch.tags !== undefined) card.tags = patch.tags;
    if (patch.position !== undefined) card.position = patch.position;
    card.updatedAt = Date.now();
    writeState(state);
    return { card };
  },
  async deletePanelCard(panelId: string, cardId: string): Promise<{ ok: true }> {
    const state = readState();
    const panel = state.panels.find((p) => p.id === panelId);
    if (!panel) throw new Error("not_found");
    panel.cards = panel.cards.filter((c) => c.id !== cardId);
    writeState(state);
    return { ok: true };
  },
  async usage(): Promise<FileUsage> {
    const files = await db.files.toArray();
    const bytes = files.reduce((sum, file) => sum + (file.data?.byteLength ?? file.blob?.size ?? 0), 0);
    return {
      files: files.length,
      bytes,
      limitBytes: LIMIT_BYTES,
      maxFileBytes: MAX_FILE,
      month: { writes: files.length, reads: 0, writeLimit: 450_000, readLimit: 4_500_000 },
    };
  },
  async preview(url: string): Promise<LinkPreview> {
    try {
      const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
      return { url: parsed.href, title: parsed.hostname.replace(/^www\./, ""), description: null, image: null };
    } catch {
      return { url, title: url, description: null, image: null };
    }
  },
};

export function demoSeedTitle(body: string): string {
  return noteTitle(body);
}

export type DemoCategory = IdeaCategory;
