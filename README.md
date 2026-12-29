# Splot

A personal notebook that works offline and syncs across devices. Keep notes, checklists, tables, reading feeds, link boards and galleries in the same folders.

**[Try the demo](https://albmoss.github.io/splot/)** · [Agent API](docs/api.md)

The interface is in Polish. The demo keeps sample data in your browser.

Use the page type menu to switch an existing page between views. Switching back before editing restores the original content. **Cofnij** (Ctrl+Z) and **Ponów** (Ctrl+Shift+Z) also work after saving and reloading. Each browser keeps its own history of up to 32 snapshots per page. Only the current content syncs to other devices.

![Splot folders, pages and editor](docs/notes.png)

<p align="center">
  <img src="docs/mobile_folders.png" alt="Folder sizes and shortcuts on a phone" width="31%">
  <img src="docs/mobile_pages.png" alt="Pinned pages and recent notes on a phone" width="31%">
  <img src="docs/mobile_links.png" alt="Saved links grouped by column on a phone" width="31%">
</p>

## Agent access

Create a token in **Ustawienia → Agenci AI**. On desktop, new tokens start with read-only access to all non-private folder pages. Enable writing to allow edits, then choose whether the agent should ask before changing or creating notes. **Do zatwierdzenia** appears only while requests are pending.

Right-click a page or open **⋯** and select **Prywatne**. After sync, no API token can read the page, including a `full` token. It stays visible on your signed-in devices.

<details>
<summary>Checklists, privacy, edit review, inspiration board and ideas</summary>

![Checklist menu with automatic sorting of completed tasks](docs/checklist.png)

![Private page in the context menu](docs/privacy.png)
![Reviewing suggested edits](docs/proposals.png)
![Inspiration board](docs/inspirations.png)
![Ideas by category](docs/ideas.png)

</details>

## Run locally

Copy `.dev.vars.example` to `.dev.vars`, set `APP_PASSWORD`, then run `npm install` and `npm run dev`. For the browser-only build, run `npm run build:demo`.

<details>
<summary>Cloudflare deployment and tests</summary>

Create the R2 bucket named in [wrangler.jsonc](wrangler.jsonc). Set `NOTATKI_URL` in your environment or local `.prod.vars` for deployment checks.

```sh
npx wrangler login
npm run deploy
npx wrangler secret put APP_PASSWORD
```

Run `npm test` and `npm run typecheck`. The UI suite (`npm run test:ui`) needs Python Playwright with Chromium and WebKit.

</details>
