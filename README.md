# Notatki

A small notes app in the spirit of Apple Notes. One installable web app for iPhone, Windows and the browser, synced through a single Cloudflare Durable Object.

- First line is the title, autosave while typing, search, pinning, `#tags`, checklists
- Works offline: edits are stored in IndexedDB and synced when the network returns
- Last write wins; the overwritten version is kept in the note history
- Version history with restore, trash that empties itself after 30 days
- Light and dark theme from the system setting
- Token-based API for AI agents ([docs/api.md](docs/api.md))
- No analytics, no third-party requests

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
