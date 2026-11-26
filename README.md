# Splot

A small notes app in the spirit of Apple Notes. One installable web app for iPhone, Windows and the browser, synced through a single Cloudflare Durable Object.

- First line is the title, autosave while typing, search, pinning, `#tags`, checklists, `[[links]]` between notes with backlinks
- Lists show progress below the title. Checked items move to the bottom.
- New tables start with two columns, a header row and one body row.
- Inspiration board: photos, links and short notes in a grid, with an optional photo slideshow
- Paste a photo into a note or inspiration from the clipboard
- Works offline: edits are stored in IndexedDB and synced when the network returns
- Last write wins; the overwritten version is kept in the note history
- Restore an older version from note history, or open a note in Recently Deleted to recover it within 30 days
- Light and dark theme from the system setting
- On desktop, Settings and Recently Deleted stay at the bottom of the folder sidebar.
- Adjust note font, text size and line spacing per device in Settings → Appearance, with a live preview on desktop
- Token-based API for AI agents ([docs/api.md](docs/api.md)): tokens limited to chosen folders, `#prywatne` notes and secrets hidden from agents, optional approval of agent edits
- No analytics, no third-party requests from the app (a link preview on the board is fetched by the server, only when asked)

## Stack

React, TipTap (Markdown storage), Dexie, Vite PWA on the client. Cloudflare Worker with one SQLite-backed Durable Object on the server, WebSocket push for live updates.

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars   # set APP_PASSWORD
npm run dev
```

## Deploy

```bash
npx wrangler login
npm run deploy
npx wrangler secret put APP_PASSWORD
```

The free Workers plan is enough for personal use.

## Tests

```bash
npm test          # sync and conflict rules
npm run typecheck
```
