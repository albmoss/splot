import { inspirationBody } from "../../shared/board.ts";
import { mergeText } from "../../shared/merge.ts";
import { extractTags, noteTitle } from "../../shared/text.ts";
import type {
  ApiTokenInfo,
  AppSettings,
  ApprovalMode,
  FileUsage,
  FolderRecord,
  Idea,
  IdeaCategory,
  IdeaRating,
  LinkPreview,
  NoteRecord,
  NoteVersion,
  Proposal,
  SyncRequest,
  SyncResponse,
  TokenScope,
} from "../../shared/types.ts";
import { db } from "./db.ts";

export const IS_DEMO = import.meta.env.MODE === "demo" || import.meta.env.VITE_DEMO === "1";

const STATE_KEY = "splot.demo.v1";
const SEED_VERSION = 1;
const MAX_FILE = 50 * 1024 * 1024;
const LIMIT_BYTES = 9 * 1024 * 1024 * 1024;

type DemoTokenSettings = {
  scope: TokenScope;
  folders: (string | null)[] | null;
  board: boolean;
  ideas: boolean;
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

async function renderArt(width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): Promise<ArrayBuffer> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  draw(ctx, width, height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas_failed"))), "image/png");
  });
  return blob.arrayBuffer();
}

function fillGradient(ctx: CanvasRenderingContext2D, w: number, h: number, top: string, bottom: string) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

async function createDemoAssets(): Promise<Record<string, { id: string; src: string; name: string; mime: string; data: ArrayBuffer }>> {
  const defs: {
    key: string;
    id: string;
    name: string;
    mime: string;
    make: () => Promise<ArrayBuffer>;
  }[] = [
    {
      key: "setup",
      id: "10000000-0000-4000-8000-000000000001",
      name: "setup_biurka.png",
      mime: "image/png",
      make: () =>
        renderArt(640, 480, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#eef2f6", "#cfd8e3");
          ctx.fillStyle = "#d9c2a3";
          ctx.fillRect(0, 340, w, 140);
          ctx.fillStyle = "#b89f7d";
          ctx.fillRect(0, 340, w, 6);
          ctx.fillStyle = "#1e293b";
          ctx.beginPath();
          ctx.roundRect(150, 120, 340, 195, 14);
          ctx.fill();
          ctx.fillStyle = "#0f172a";
          ctx.beginPath();
          ctx.roundRect(162, 132, 316, 171, 8);
          ctx.fill();
          ctx.fillStyle = "#94a3b8";
          ctx.fillRect(302, 315, 36, 25);
          ctx.fillRect(268, 334, 104, 6);
          const screen = ctx.createLinearGradient(162, 132, 478, 303);
          screen.addColorStop(0, "#16135e");
          screen.addColorStop(1, "#3b82f6");
          ctx.fillStyle = screen;
          ctx.beginPath();
          ctx.roundRect(172, 142, 296, 151, 6);
          ctx.fill();
          ctx.fillStyle = "#e6e3ff";
          ctx.fillRect(194, 166, 92, 10);
          ctx.fillStyle = "rgba(255,255,255,0.45)";
          ctx.fillRect(194, 188, 180, 7);
          ctx.fillRect(194, 204, 140, 7);
          ctx.fillStyle = "#f8fafc";
          ctx.beginPath();
          ctx.roundRect(510, 296, 42, 44, [6, 6, 12, 12]);
          ctx.fill();
        }),
    },
    {
      key: "lampka",
      id: "10000000-0000-4000-8000-000000000002",
      name: "lampka_alu.png",
      mime: "image/png",
      make: () =>
        renderArt(600, 450, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#0f766e", "#115e59");
          const glow = ctx.createRadialGradient(340, 180, 12, 340, 240, 220);
          glow.addColorStop(0, "rgba(254, 243, 199, 0.72)");
          glow.addColorStop(1, "rgba(254, 243, 199, 0)");
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = "#e2e8f0";
          ctx.lineWidth = 10;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(210, 390);
          ctx.lineTo(250, 220);
          ctx.lineTo(350, 140);
          ctx.stroke();
          ctx.fillStyle = "#f1f5f9";
          ctx.beginPath();
          ctx.ellipse(210, 392, 58, 14, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(325, 130);
          ctx.lineTo(405, 175);
          ctx.lineTo(355, 200);
          ctx.closePath();
          ctx.fill();
        }),
    },
    {
      key: "marynarka",
      id: "10000000-0000-4000-8000-000000000003",
      name: "marynarka_len.png",
      mime: "image/png",
      make: () =>
        renderArt(600, 450, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#e7e5e4", "#a8a29e");
          ctx.fillStyle = "#d6d3d1";
          ctx.beginPath();
          ctx.roundRect(195, 76, 210, 300, 20);
          ctx.fill();
          ctx.strokeStyle = "#78716c";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(300, 90);
          ctx.lineTo(300, 368);
          ctx.moveTo(258, 92);
          ctx.lineTo(300, 205);
          ctx.lineTo(342, 92);
          ctx.stroke();
          ctx.fillStyle = "#57534e";
          ctx.beginPath();
          ctx.arc(300, 232, 6, 0, Math.PI * 2);
          ctx.arc(300, 274, 6, 0, Math.PI * 2);
          ctx.fill();
        }),
    },
    {
      key: "overshirt",
      id: "10000000-0000-4000-8000-000000000004",
      name: "overshirt_ecru.png",
      mime: "image/png",
      make: () =>
        renderArt(600, 450, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#e8dcc8", "#c6b092");
          ctx.fillStyle = "#f5efe6";
          ctx.beginPath();
          ctx.roundRect(190, 74, 220, 302, 18);
          ctx.fill();
          ctx.strokeStyle = "#b59d7e";
          ctx.lineWidth = 3;
          ctx.strokeRect(218, 178, 56, 62);
          ctx.strokeRect(326, 178, 56, 62);
          ctx.beginPath();
          ctx.moveTo(300, 82);
          ctx.lineTo(300, 366);
          ctx.stroke();
        }),
    },
    {
      key: "stal",
      id: "10000000-0000-4000-8000-000000000005",
      name: "stal_szczotkowana.png",
      mime: "image/png",
      make: () =>
        renderArt(480, 360, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#cbd5e1", "#64748b");
          ctx.strokeStyle = "rgba(255,255,255,0.22)";
          ctx.lineWidth = 2;
          for (let y = 18; y < h; y += 14) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
          }
        }),
    },
    {
      key: "dab",
      id: "10000000-0000-4000-8000-000000000006",
      name: "bielony_dab.png",
      mime: "image/png",
      make: () =>
        renderArt(480, 360, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#eadbc8", "#c8b193");
          ctx.strokeStyle = "rgba(120, 85, 45, 0.18)";
          ctx.lineWidth = 3;
          for (let y = 24; y < h; y += 26) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.bezierCurveTo(160, y - 10, 320, y + 12, w, y - 4);
            ctx.stroke();
          }
        }),
    },
    {
      key: "ceramika",
      id: "10000000-0000-4000-8000-000000000007",
      name: "ceramika_mat.png",
      mime: "image/png",
      make: () =>
        renderArt(480, 360, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#334155", "#0f172a");
          ctx.fillStyle = "#e2e8f0";
          ctx.beginPath();
          ctx.arc(240, 180, 92, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#cbd5e1";
          ctx.beginPath();
          ctx.arc(258, 196, 62, 0, Math.PI * 2);
          ctx.fill();
        }),
    },
    {
      key: "tolomeo",
      id: "10000000-0000-4000-8000-000000000008",
      name: "tolomeo_lampa.png",
      mime: "image/png",
      make: () =>
        renderArt(600, 450, (ctx, w, h) => {
          fillGradient(ctx, w, h, "#1e3a8a", "#0284c7");
          const spot = ctx.createRadialGradient(370, 180, 10, 370, 260, 230);
          spot.addColorStop(0, "rgba(255, 247, 214, 0.78)");
          spot.addColorStop(1, "rgba(255, 247, 214, 0)");
          ctx.fillStyle = spot;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = "#f8fafc";
          ctx.lineWidth = 8;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(190, 390);
          ctx.lineTo(255, 195);
          ctx.lineTo(365, 145);
          ctx.stroke();
          ctx.fillStyle = "#e2e8f0";
          ctx.beginPath();
          ctx.ellipse(190, 394, 52, 12, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(340, 134);
          ctx.lineTo(418, 184);
          ctx.lineTo(348, 206);
          ctx.closePath();
          ctx.fill();
        }),
    },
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

let seedingPromise: Promise<{ proposals: number; ideas: number }> | null = null;

export async function ensureDemoSeeded(): Promise<{ proposals: number; ideas: number }> {
  const alreadySeeded = (await db.meta.get("demoSeeded"))?.value === true;
  if (alreadySeeded && localStorage.getItem(STATE_KEY)) {
    const state = readState();
    return {
      proposals: state.proposals.length,
      ideas: state.ideas.filter((idea) => idea.rating === null).length,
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
      { id: "demo-folder-home", name: "Dom", createdAt: now - 4 * hour, updatedAt: now - 4 * hour, deletedAt: null, rev: 2 },
    ];

    const welcomeBody = [
      "Witaj w Splot",
      "Notatki w stylu Apple Notes z synchronizacją offline, tablicą Inspiracje i osobnym miejscem na pomysły od agentów AI. #demo",
      "Możesz upuścić tutaj dowolne zdjęcie lub plik, wkleić obraz ze schowka albo połączyć notatki linkiem [[Setup biurka]].",
      "| Widok | Do czego służy |\n| --- | --- |\n| Do akceptacji | Szybka ocena zmian zgłoszonych przez agenta |\n| Pomysły | Osobne propozycje dopasowane do Twojego gustu |",
    ].join("\n\n");

    const shoppingBody = [
      "Zakupy do domu",
      "- [ ] kawa ziarnista\n- [ ] papier do drukarki\n- [x] żarówki E27",
    ].join("\n\n");

    const planBody = [
      "Plan tygodnia",
      "- [x] Przejrzeć notatkę [[Witaj w Splot]]\n- [ ] Wybrać lampkę na biurko w Pomysłach\n- [ ] Uporządkować archiwum #praca",
    ].join("\n\n");

    const setupBody = [
      "Setup biurka",
      "Jasny blat, jedno ciepłe źródło światła i porządek w kablach. #dom",
      `![setup_biurka.png](${assets.setup.src})`,
    ].join("\n\n");

    const trashBody = "Stary szkic\n\nTa notatka leży w koszu i można ją przywrócić jednym kliknięciem.";

    const gustBody = "Gust\n\nProste formy, naturalne materiały, stonowane kolory, zero dużych logo.";
    const inspPhotoBody = `Jasny setup biurka\n\n![setup_biurka.png](${assets.setup.src})`;
    const inspLinkBody = "Czysta typografia i layout\n\n<https://linear.app>";
    const inspFileBody = `Katalog wymiarów\n\n[${assets.specPdf.name}](${assets.specPdf.src})`;

    const rawNotes: NoteRecord[] = [
      {
        id: "demo-note-welcome",
        body: welcomeBody,
        pinned: true,
        tags: extractTags(welcomeBody),
        createdAt: now - 6 * hour,
        editedAt: now - 15 * min,
        updatedAt: now - 15 * min,
        deletedAt: null,
        rev: 3,
        updatedBy: "user",
        folderId: null,
        kind: "note",
      },
      {
        id: "demo-note-shopping",
        body: shoppingBody,
        pinned: true,
        tags: extractTags(shoppingBody),
        createdAt: now - 5 * hour,
        editedAt: now - 25 * min,
        updatedAt: now - 25 * min,
        deletedAt: null,
        rev: 4,
        updatedBy: "user",
        folderId: null,
        kind: "list",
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
        rev: 5,
        updatedBy: "user",
        folderId: "demo-folder-work",
        kind: "list",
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
        rev: 6,
        updatedBy: "user",
        folderId: "demo-folder-home",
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
        rev: 7,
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
        rev: 8,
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
        rev: 9,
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
        rev: 10,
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
        rev: 11,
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
        title: "Lampka z anodowanego aluminium",
        before: "",
        after: `Lampka z anodowanego aluminium\n\n![${assets.lampka.name}](${assets.lampka.src})`,
        createdAt: now - 8 * min,
        status: "pending",
      },
      {
        id: "demo-prop-3",
        tokenName: "asystent",
        noteId: "demo-prop-note-coat",
        action: "create",
        kind: "inspiration",
        folderName: null,
        title: "Lniana marynarka ecru",
        before: "",
        after: `Lniana marynarka ecru\n\n<https://example.com/linen-jacket>\n\nLekki fason dopasowany do notatki Gust.\n\n![${assets.marynarka.name}](${assets.marynarka.src})`,
        createdAt: now - 12 * min,
        status: "pending",
      },
    ];

    const ideas: Idea[] = [
      {
        id: "demo-idea-1",
        category: "styl",
        title: "Overshirt z grubej bawełny",
        body: "Neutralny piaskowy odcień, dobrze łączy się z granatem i czernią.",
        url: "https://example.com/overshirt",
        images: [assets.overshirt.src],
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
        title: "Moodboard: dąb, stal i matowa ceramika",
        body: "Zestawienie materiałów pod nowy kąt do pracy.",
        url: null,
        images: [assets.stal.src, assets.dab.src, assets.ceramika.src],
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
        title: "Lampa biurkowa Artemide Tolomeo",
        body: "Klasyczne ramię z aluminium, stabilna podstawa i ciepłe światło.",
        url: "https://example.com/tolomeo",
        images: [assets.tolomeo.src],
        source: "asystent",
        createdAt: now - 35 * min,
        rating: "like",
        reason: "Świetna forma, ciepła barwa",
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
          scope: "read_write",
          folders: null,
          board: true,
          ideas: true,
          approval: "all",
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
          approval: "none",
          createdAt: now - 6 * hour,
          lastUsedAt: null,
        },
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
      await db.meta.put({ key: "demoSeeded", value: true });
    });

    const state: DemoState = {
      version: SEED_VERSION,
      rev: 12,
      nextVersionId: 2,
      settings: { redactSecrets: true },
      proposals,
      ideas,
      tokens,
      versions,
    };
    writeState(state);

    return {
      proposals: proposals.length,
      ideas: ideas.filter((idea) => idea.rating === null).length,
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
      folders: settings.folders,
      board: settings.board,
      ideas: settings.ideas,
      approval: settings.approval,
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
    entry.info = {
      ...entry.info,
      ...(settings.scope !== undefined ? { scope: settings.scope } : {}),
      ...(settings.folders !== undefined ? { folders: settings.folders } : {}),
      ...(settings.board !== undefined ? { board: settings.board } : {}),
      ...(settings.ideas !== undefined ? { ideas: settings.ideas } : {}),
      ...(settings.approval !== undefined ? { approval: settings.approval } : {}),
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
