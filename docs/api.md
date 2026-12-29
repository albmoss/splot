# Agent API

Base: `$NOTES_URL/api/v1`. Header on every request: `Authorization: Bearer nt_...` (create the token in the app: Settings → AI agents).

## Quick start

```bash
A="Authorization: Bearer $NOTES_TOKEN"; J="Content-Type: application/json"; B="$NOTES_URL/api/v1"
curl -H "$A" "$B/notes?format=lines"                 # list: id | title | second line
curl -H "$A" "$B/notes?q=coffee&format=lines"        # search: "id | title", then up to 2 best matching lines
curl -H "$A" "$B/notes/5ae5a9be?format=md"           # read one note as Markdown
curl -X PATCH -H "$A" -H "$J" "$B/notes/5ae5a9be" -d '{"replace":{"old":"po polsku","new":"po polsku (zawsze)"}}'
curl -X PATCH -H "$A" -H "$J" "$B/notes/5ae5a9be" -d '{"append":"- [ ] nowy punkt"}'
curl -X POST  -H "$A" -H "$J" "$B/notes" -d '{"body":"Tytuł\n\ntreść","folder":"Praca"}'
```

Ids are 8 characters. Any unique prefix of 6 or more works; a prefix that matches two notes gets `409 ambiguous_id`.

## Notes

The body is Markdown, max 1,000,000 characters. First line = title (a title like `projekty/studia` is just text, not a path). `#word` = tag (write the word without `#` to only mention it). `- [ ] item` / `- [x] item` = checklist. `[[Title]]` links to the note with that title (case-insensitive; with duplicate titles, the most recently edited); `[[Title|label]]` too. Single line breaks become paragraphs; lists, tables, quotes and code stay as sent. Photos/files from other sites and raw HTML are not shown: the write succeeds with `"warnings": ["external_image"]` or `["raw_html"]`.

`GET /notes` parameters (all optional): `q` (every word must occur somewhere in the note, accents and case ignored, also inside longer words, no synonyms), `tag`, `folder` (name, id, or `none` for the default folder; unknown → `400 unknown_folder`), `kind` (`note`, `list`, `inspiration`, `feed`, `panels`, `gallery`), `trash=1`, `limit` (1-500, default 50), `format=lines`, `full=1` (JSON with bodies). No match: empty text (`format=lines`) or `{"notes":[]}`.

JSON: list `{"notes":[…]}`, one note `{"note":{…}}`. Fields, present only when they say something: `id`, `title`, `kind` (if not `note`), `folder` (name, absent = default folder), `tags`, `pinned`, `progress` (lists), `edited`, `deleted`, `rev`, `snippet` (list; with `q` the matching lines)/`body`. `GET /notes/<id>` adds `backlinks` (notes that link here). `format=md` returns the same as front matter plus the body.

`PATCH /notes/<id>` fields, any combination:

| Field | Effect |
|---|---|
| `replace` | `{"old","new"}` or a list of them; `old` must occur exactly once (`409 replace_not_found` / `replace_ambiguous`, with `index`) |
| `append` | add at the end, after a blank line |
| `body` | replace the whole text |
| `pinned`, `deleted` | `true`/`false`; `deleted: true` moves to the trash (30 days), agents cannot purge |
| `folder` | folder name or id, `null` = default folder |
| `kind` | `note`, `list`, `inspiration`, `feed`, `panels`, `gallery` |
| `baseRev` | the `rev` you read; if the note changed since, nothing is saved: `409 conflict` with the current `note` |

Use `replace` or `append` instead of sending the whole `body`. With `body`, always send `baseRev`. Writes (`POST` 201, `PATCH`/`DELETE` 200) answer `{"note":{"id","rev","title"}}`; add `?full=1` to get the whole note back. `DELETE /notes/<id>` is the same as `{"deleted":true}`. A note in the trash cannot be edited until `"deleted": false`.

`POST /notes`: `body` (required), `folder` (must exist, `400 unknown_folder` otherwise; create it with `POST /folders`), `pinned`, `kind`. Without `folder` the note goes to the default folder, or to the token's first folder if the token is limited to folders. `feed`, `panels`, and `gallery` are folder-scoped pages like `note` and `list`, with a title line followed by a `splot-feed`, `splot-panels`, or `splot-gallery` JSON code fence.

## What the owner may have restricted

- Token scopes: `read` (`403 read_only_token` on writes), `read_write` (respects folder, board, ideas, feed, panels, and approval settings), and `full` (unrestricted read, write, and delete across notes, folders, board, ideas, feed, panels, files, and preview, bypassing `approval`; `#prywatne` notes remain hidden).
- Token limited to folders: other notes do not exist for you (`404`); writing outside them gets `403 out_of_scope`, and folder creation/rename/delete are blocked.
- `Pomysły` (`ideas`), `Feed` (`feed`), and `Panele` (`panels`) can be disabled per token in Settings; calls to a disabled section return `403 out_of_scope`.
- Notes tagged `#prywatne` are never visible.
- Secrets (passwords, keys, card numbers, IBAN, PESEL) may appear as `⟦sekret-1a2b3c4d⟧`. Keep these placeholders unchanged when you edit; an unknown one gets `400 unknown_secret`.
- Note writes apply immediately by default. For `read_write` tokens, `approval: "edits"` queues changes to existing notes, including moves, pins and deletions. `"all"` also queues new notes. Pending requests appear in **Do zatwierdzenia**. The API returns `202 {"proposal":{"id","status":"pending"}}` and nothing changes until they accept. `GET /proposals` lists yours with `title` and `status` (`pending`, `accepted`, `rejected`).
- Limit: 120 requests/min (`429`, `Retry-After`).

## Board (inspirations)

`kind: "inspiration"` notes form the owner's board of things they like; they never sit in a folder (`folder` is ignored with `warnings: ["folder_ignored"]`). The board is small: for a topic question read it all with `?kind=inspiration&full=1&limit=500` and judge yourself.

Body: the owner's words, blank line, link, photos. For a link preview call `POST /preview {"url"}` once per link: it returns `{url,title,description,image,markdown}`; put `markdown` after the words. Check duplicates first with `q=<domain>`.

Keep what you learn about the owner's taste in the pinned inspiration titled `Gust`: create once with `{"body":"Gust\n\n…","kind":"inspiration","pinned":true}`, then edit with `replace`/`append`, keeping their lines.

## Ideas (proactive suggestions)

Write directly to the owner's notes with `/notes` by default. For inspiration cards, use `POST /notes` with `kind: "inspiration"`.

Use `/ideas` only when the owner wants a separate collection of suggestions. New standard tokens have this permission off by default. Existing tokens keep their settings. On desktop, search for **Sugestie** in **Ustawienia** to open the collection. On mobile, use **Ustawienia → Agenci AI → Otwórz pomysły**. Idea submissions bypass note approval.

Allowed `category` values: `styl` (outfits and shopping), `moodboard`, `projekty`, `pokoj` (room and desk), `inne`.

```bash
# 1. Upload an image (optional) and create an idea
IMG=$(curl -s -X POST -H "$A" -H "Content-Type: image/jpeg" -H "X-File-Name: jacket.jpg" --data-binary @jacket.jpg "$B/files" | node -pe "JSON.parse(fs.readFileSync(0,'utf8')).file.url")
curl -X POST -H "$A" -H "$J" "$B/ideas" -d "{\"category\":\"styl\",\"title\":\"LNIANA MARYNARKA\",\"url\":\"https://example.com/item\",\"images\":[\"$IMG\"],\"body\":\"Krótki opis i dlaczego pasuje.\"}"

# 2. Submit a URL idea with automatic link preview (fetches preview image and description if body is empty)
curl -X POST -H "$A" -H "$J" "$B/ideas" -d '{"category":"pokoj","title":"Lampa na biurko","url":"https://example.com/lamp","preview":true}'

# 3. Check duplicates before posting
curl -H "$A" "$B/ideas?q=example.com&format=lines"

# 4. Read owner feedback (ratings + reasons) to learn taste
curl -H "$A" "$B/ideas?rating=rated&since=2026-12-01&format=lines"
curl -H "$A" "$B/ideas?rating=rated&full=1"
```

`POST /ideas` fields:
- `title` (required, 1-200 chars), `category` (`styl`, `moodboard`, `projekty`, `pokoj`, `inne`; default `inne`)
- `body` (optional Markdown, max 20,000 chars), `url` (optional `http`/`https` link)
- `images` (optional array, max 12 items: `/api/files/<uuid>` URLs, file UUIDs, or Markdown `![...](/api/files/<uuid>)` returned by `POST /files`)
- `preview` (`true` fetches link preview via `/preview` and adds its image if available)
- `author` (optional short label shown on the card; defaults to the token name)

`GET /ideas` parameters (all optional): `category`, `rating` (`unrated`, `rated`, `like`, `dislike`), `since` (ISO date like `2026-12-01` or epoch ms; filters `ratedAt` when `rating` is `rated`/`like`/`dislike`, otherwise `createdAt`), `q`, `limit` (1-500, default 50), `format=lines`, `full=1`.

JSON response (`GET /ideas` / `GET /ideas/<id>`): `{"ideas":[...]}` / `{"idea":{...}}` with `id`, `category`, `title`, `url`, `images`, `snippet`/`body`, `source`, `created`, and when rated: `rating` (`like`/`dislike`), `reason`, `rated`, and `promoted` (short id of the created inspiration note if the owner promoted it).

`PATCH /ideas/<id>` updates `title`, `category`, `body`, `url`, or `images` (it cannot change owner ratings). `DELETE /ideas/<id>` removes an idea. Both `?full=1` and 6+ char id prefixes work the same as `/notes`.

## Feed

`/feed` stores incoming articles, links, and summaries for triage. Writes bypass `approval`, mirror into the oldest live `kind: "feed"` page (creating `"Takeawaye"` in the default folder if none exists), and bump `rev` for sync clients.

- `GET /feed`: optional `status` (`unread`, `read`, `all`), `tag`, `q`, `since` (ISO date or epoch ms), `limit` (1-500, default 50), `format=lines`, `full=1`.
- `GET /feed/<id>`: full item JSON (`{"item":{...}}`).
- `POST /feed`: `title` (required, 1-200 chars), optional `url` (`http`/`https`), `summary` (Markdown, max 40,000 chars), `tags` (array or comma-separated string, max 20), `read` (`true`/`false`), `author`. Returns `201 {"item":{...}}`.
- `PATCH /feed/<id>`: updates `title`, `url`, `summary`, `tags`, or `read` (toggling `read` updates `readAt`).
- `POST /feed/<id>/promote`: copies the item into a panel card and links `promotedCard`/`promotedPanel`. Optional body: `panel` or `panelId`, `column` or `columnId` (id, 6+ prefix, or name), `subcategory`, `description`. When omitted, picks the first panel (creating `"Linki"` with default columns if none exists) and matches a column by tag, falling back to the first column or `"inne"`.
- `DELETE /feed/<id>`: removes the item.

## Panels

`/panels` manages board/grid panels, columns, and cards. Writes bypass `approval`, mirror each panel into a `kind: "panels"` page with the same id in the owner's folders (moving it to trash on panel delete), and bump `rev` for sync clients. Panel and column `:id` path segments accept an exact id, a 6+ char prefix, or a case-insensitive name.

- `GET /panels`: lists panels with columns and `cardsCount` (`?full=1` includes cards; `?format=lines` returns one line per panel).
- `GET /panels/<id>`: returns one panel with its columns and cards; optional filters `column`, `subcategory`, `q`, and `format=lines`.
- `POST /panels`: `name` (required, 1-80 chars), optional `layout` (`board`, `grid`), `cardStyle` (`rect`, `square`), `position`, `columns` (array of names or `{name,color}`). Returns `201`.
- `PATCH /panels/<id>` / `DELETE /panels/<id>`: updates or removes a panel and its columns and cards.
- `POST /panels/<id>/columns`: `name` (1-60 chars), optional `color` (`blue`, `indigo`, `purple`, `teal`, `green`, `coral`, `slate`), `position`. `PATCH`/`DELETE /panels/<id>/columns/<colId>` edits or removes a column and its cards.
- `POST /panels/<id>/cards`: `column` or `columnId` (name, id, or prefix) and `title` (1-160 chars), optional `url`, `description` (max 2,000), `subcategory` (max 60), `tags`, `position`. `PATCH`/`DELETE /panels/<id>/cards/<cardId>` edits, moves (`column`/`columnId`), or removes a card.

## Other

| Request | Purpose |
|---|---|
| `GET /folders` | `{folders:[{id,name,count}]}` |
| `POST /folders {"name"}` | create (1-80 chars); requires `full` or unrestricted folders |
| `PATCH /folders/<id> {"name"}` | rename folder (accepts id, 6+ prefix, or name) |
| `DELETE /folders/<id>` | soft-delete folder and move its live notes to trash |
| `GET /tags` | `{tags:{name:count}}` |
| `GET /notes/<id>/versions` | earlier versions `{id,savedAt,author,body}`, newest first |
| `POST /files` | upload: `Content-Type`, `X-File-Name`, raw bytes (50 MB max); answer has `markdown` to put in a note or `file.url` for `/ideas` |
| `GET /files/<id>` | download a file mentioned in a visible note or idea |

Errors are JSON `{"error":"…"}`. `edited` and other times are UTC, minute precision.
