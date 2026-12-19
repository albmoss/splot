<div align="center">

<img src="public/notatki-192.png" width="72" height="72" alt="Splot icon">

# Splot

Apple Notes, with AI agents. A personal PWA for iPhone, Windows, and the browser, synced through a single Cloudflare Durable Object.

**[Try the live browser demo](https://albmoss.github.io/splot/)**

<img src="docs/notes.png" alt="Splot three-column desktop workspace with folders, note list, and editor" width="840">

</div>

The online demo runs completely inside your browser (`IndexedDB` and `localStorage`) with sample notes, images, and mock agent proposals. It never touches a server. You can reset it at any time from the sidebar or Settings.

The app interface is in Polish. Screenshots and the demo use made-up data.

## Everyday notes

Splot borrows its layout and feel from Apple Notes: folders on the left, a searchable collection of pages in the middle, and a plain paper editor that saves every keystroke locally before syncing.

- Create a note, checklist, table, reading feed, link panel or gallery in any folder. Sort by date, group by page type or arrange pages by hand.
- First line becomes the title, with `#tags`, 2-column tables, and `[[wiki links]]` with backlinks at the bottom of the note.
- Completed tasks move to the bottom of a list by default. Turn off `Przenoś ukończone na dół` in Settings to keep the original order on this device.
- Drag files or images directly onto a note, folder, list, or board, or paste from the clipboard without opening a dialog.
- Works offline on IndexedDB and resolves conflicts line by line, keeping overwritten versions in per-note history (up to 200 snapshots).
- Soft-deleted notes stay in the trash for 30 days.
- Font family, text size, and line spacing adjust per device in Settings.

<p align="center">
  <img src="docs/mobile_folders.png" alt="Folder sizes and shortcuts on a phone" width="31%">
  <img src="docs/mobile_pages.png" alt="Pinned pages and recent notes on a phone" width="31%">
  <img src="docs/mobile_links.png" alt="Saved links grouped by column on a phone" width="31%">
</p>

## Inspiration board

<img src="docs/inspirations.png" alt="Splot Inspiration board with pinned taste note, link card, file attachment, and photo tile" width="840">

Inspirations stay separate from regular notes in a masonry grid for photos, links, file badges, and an optional photo slideshow. Link previews are opt-in and fetched by the server only when requested.

## AI agents without messing up your notes

An agent never gets blind access to the database. Choose a token in Settings under `Agenci AI`. The [HTTP guide](docs/api.md) covers each endpoint.

- Choose `Odczyt` for reading or `Zapis` for writing. Limit access by folder and feature.
- `Pełny dostęp` lets an agent manage folders and pages, including deletions, without approval.
- Choose **Więcej → Prywatne** on a page to hide it from all API tokens after sync, including `full`. This uses the `#prywatne` tag. The page stays visible on devices signed in to your account.
- Detected passwords, keys, card numbers, IBANs, and PESELs are replaced with `⟦sekret-...⟧` placeholders when an agent reads them.
- Require approval on edits or all writes so agent changes wait in `Do akceptacji` until you accept them.

### Reviewing agent edits

<img src="docs/proposals.png" alt="Visual review queue showing a checklist diff card and a photo proposal card in dark mode" width="840">

When an agent proposes changes or new inspirations, they land in `Do akceptacji` as visual preview cards and line diffs. Accept or reject in one click or with the keyboard (`Arrow` keys, `A`, `R`). Concurrent edits you made in the meantime merge automatically on accept.

### Separate space for agent ideas

<img src="docs/ideas.png" alt="Ideas with a category filter, photo cards and rating controls" width="840">

Proactive suggestions from agents (outfits, material moodboards, desk setups, project ideas) go into `Pomysły` through `/api/v1/ideas`, leaving Inspirations and `Do akceptacji` uncluttered. Rate each card with a thumbs up or down and an optional reason, promote favorites into Inspirations in one click, and let agents query `/api/v1/ideas?rating=rated` to learn what you actually like.

## Stack

- Client: React 19, TipTap 3 (`@tiptap/markdown`), Dexie (`IndexedDB`), Vite PWA
- Server: Cloudflare Worker (`Hono`) with one SQLite-backed Durable Object (`Notebook`), R2 storage (`notatki-files`) with built-in free-tier caps (9 GB total, 450k writes / 4.5M reads per month), and WebSocket live sync

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars   # set APP_PASSWORD
npm run dev
```

To build only the offline browser demo (`dist-demo/`):

```bash
npm run build:demo
```

## Deploy your own

1. Create an R2 bucket (`notatki-files`) in your Cloudflare account or adjust `bucket_name` in [wrangler.jsonc](wrangler.jsonc).
2. Authenticate and deploy:

```bash
npx wrangler login
npm run deploy
npx wrangler secret put APP_PASSWORD
```

3. Set `NOTATKI_URL=https://your-splot.workers.dev` (and optionally `NOTATKI_PROD_PASSWORD`) in the environment or a local `.prod.vars` file so `scripts/verify-prod.mjs` and `scripts/check-icon-urls.mjs` can verify the live deployment.

## Tests

```bash
npm test          # unit tests for SQLite store, merge, redaction, previews, and agent API
npm run typecheck # app, worker, and node tsconfigs
npm run test:ui   # headless Chromium + WebKit end-to-end suite (requires Python playwright)
```
