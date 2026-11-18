# Agent API

Base URL: your deployment, for example `https://notatki.<account>.workers.dev`.

Create a token in the app: **Settings → AI agent access**. Choose *Read and write* or *Read only*. The token is shown once. Send it in every request:

```
Authorization: Bearer nt_...
```

Rules:

- A read-only token gets `403 read_only_token` on any write.
- Agents cannot delete permanently. `DELETE` moves a note to the trash, where it stays for 30 days.
- Every agent edit keeps the previous text in the note history, so the owner can restore it.
- Limit: 120 requests per minute per token (`429 rate_limited`, see `Retry-After`).
- Note bodies are Markdown, at most 1,000,000 characters (`413 body_too_large`). The first line is the title. `#word` anywhere in the text is a tag, so write a word without `#` when you only mention it. `- [ ] item` and `- [x] item` are checklist items.
- Single line breaks become separate lines: `"Zakupy\nmleko"` is stored as `"Zakupy\n\nmleko"`. Lists, tables, quotes and code blocks are kept as sent.
- Supported in the editor: headings, bold, italic, underline (`<u>text</u>`), strikethrough, inline code, code blocks, links, bullet and numbered lists, checklists, quotes, tables, horizontal rules, photos and files from this app (see below). Images from other sites and raw HTML are not shown; the app opens notes with raw HTML read-only until the owner chooses to edit. A write that contains either still succeeds, and the answer carries `"warnings": ["external_image"]` or `["raw_html"]`.
- Every answer about one note is `{ "note": { … } }`. Values such as `kind` are lowercase.

## List notes

```bash
curl -H "Authorization: Bearer $NOTES_TOKEN" "$NOTES_URL/api/v1/notes"
```

Query parameters, all optional:

| Parameter | Meaning |
|---|---|
| `q` | search: every word must appear in the text, also inside a longer word (`typograf` finds `typografia`); case, accents and `ł` are ignored. No synonyms or translation: `typography` does not find `typografia` |
| `tag` | only notes with this tag (`zakupy` or `#zakupy`) |
| `full=1` | include `body` instead of `snippet` |
| `trash=1` | list the trash instead |
| `folder` | only notes in this folder id, or `none` for the default folder |
| `kind` | only `note`, `list` or `inspiration` (`400 invalid_kind` otherwise) |
| `limit` | 1 to 500, default 50 |

Response:

```json
{ "notes": [ { "id": "…", "kind": "note", "title": "Zakupy", "snippet": "mleko", "tags": ["dom"], "pinned": false, "folderId": null,
  "createdAt": "2026-11-15T13:26:08.256Z", "editedAt": "…", "updatedAt": "…", "deletedAt": null, "updatedBy": "user:3fa2c1d0", "rev": 412 } ] }
```

`folderId` is `null` for the default folder ("Notatki"), also when the note's folder was deleted. Without `kind` the list also contains board items (`"kind": "inspiration"`); their `folderId` is `null` as well, but they are not in the default folder. Notes with `"kind": "list"` also carry `"progress": { "done": 1, "total": 3 }`, counted from their checklist items. `rev` changes on every change of the note; send it back as `baseRev` when you edit (see below).

## Read a note

```bash
curl -H "Authorization: Bearer $NOTES_TOKEN" "$NOTES_URL/api/v1/notes/<id>"
```

## Add a note

```bash
curl -X POST "$NOTES_URL/api/v1/notes" \
  -H "Authorization: Bearer $NOTES_TOKEN" -H "Content-Type: application/json" \
  -d '{"body": "Zakupy\n\n- [ ] mleko\n- [ ] chleb\n\n#dom"}'
```

Optional fields: `"pinned": true`, `"folderId": "<folder id>"` (default: the default folder), `"kind": "list"` or `"inspiration"` (default: `note`). Returns `201` with `{ "note": { … } }`.

## Change a note

```bash
curl -X PATCH "$NOTES_URL/api/v1/notes/<id>" \
  -H "Authorization: Bearer $NOTES_TOKEN" -H "Content-Type: application/json" \
  -d '{"append": "- [ ] masło"}'
```

Fields, any combination:

| Field | Effect |
|---|---|
| `body` | replace the whole text |
| `append` | add text at the end, after a blank line |
| `pinned` | `true` or `false` |
| `deleted` | `true` moves to the trash, `false` restores |
| `folderId` | move to this folder, `null` moves to the default folder |
| `kind` | `note`, `list` or `inspiration` |
| `baseRev` | the `rev` you read (an integer); if the note changed since, nothing is saved and the answer is `409 conflict` with the current note |

Send `baseRev` whenever you replace `body` of a note you read earlier: the owner may have edited it on another device in the meantime. On `409 conflict`, merge your change into the returned `note.body` and send it again with its `rev`.

A note in the trash cannot be edited: send `"deleted": false` together with `body` or `append`, otherwise the answer is `409 note_in_trash`. A request with none of the fields gets `400 nothing_to_update`.

Changing `kind` to `inspiration` takes the note out of its folder. To turn it back into a note in a folder, send `kind` and `folderId` together.

## Lists

A list is a note with `"kind": "list"`. The app shows it with a checklist icon and its progress, and moves checked items below the open ones. The body is ordinary Markdown: the first line is the title, the items are `- [ ] item` and `- [x] item`. To add an item, `PATCH` with `{"append": "- [ ] masło"}`.

## Inspiration board

Notes with `"kind": "inspiration"` make up the owner's board of things they like: photos, links and short texts. They appear only on the board, never in a folder: `folderId` sent for one is not checked and not saved, and the answer carries `"warnings": ["folder_ignored"]` (`folder=none` leaves them out too). Read the whole board with:

```bash
curl -H "Authorization: Bearer $NOTES_TOKEN" "$NOTES_URL/api/v1/notes?kind=inspiration&full=1&limit=500"
```

The board is small, so for a question about a topic ("everything about typography") read the whole board and judge the items yourself; `q` only matches words.

A body starts with the owner's own words, then the link, then photos:

```
Podoba mi się ich typografia

<https://linear.app>
```

The owner can ask for a page preview (title, description and image). Get it from the app, which fetches the page and stores its image:

```bash
curl -X POST "$NOTES_URL/api/v1/preview" \
  -H "Authorization: Bearer $NOTES_TOKEN" -H "Content-Type: application/json" \
  -d '{"url": "https://linear.app"}'
```

The answer is `{ "url", "title", "description", "image", "markdown" }`; any of `title`, `description` and `image` may be `null`. `image` is the stored preview picture as Markdown (`![vercel.com.png](/api/files/<id>)`), and every call stores a new copy, so call it once per link. `markdown` holds the link with its preview in the board's layout. The body is the owner's words, a blank line, then `markdown`. Public `http`/`https` addresses only (`400 bad_url` otherwise); a page that cannot be read still returns the link.

For a photo, upload it (see "Photos and files") and put the returned `markdown` after the owner's words. Before saving a link, check that it is not on the board yet with `q=<domain>`.

To add to the owner's words in an existing item, replace `body` with `baseRev`: `append` adds at the end, after the link and the photos.

Keep what you learn about the owner's taste in one pinned inspiration titled `Gust`. Find it by its `title` on the board, since other items may be pinned too. Create it once with `{"body": "Gust\n\n…", "kind": "inspiration", "pinned": true}`, then edit it with `baseRev`. The owner reads and corrects it on the board, so keep their lines as they are and add yours below.

## Folders

Folders are flat. Every note is in exactly one folder; `folderId: null` is the built-in default folder, which cannot be renamed or deleted.

```bash
curl -H "Authorization: Bearer $NOTES_TOKEN" "$NOTES_URL/api/v1/folders"
```

Response: `{ "folders": [ { "id": "…", "name": "Praca", "count": 3 } ] }`, where `count` is the number of notes in the folder, not counting the trash.

```bash
curl -X POST "$NOTES_URL/api/v1/folders" \
  -H "Authorization: Bearer $NOTES_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "Praca"}'
```

The name is trimmed and must be 1 to 80 characters (`400 name_required`, `400 name_too_long`). Returns `201` with `{ "folder": { "id", "name", "count": 0 } }`. Agents cannot rename or delete folders.

A `folderId` or `folder` that does not name an existing folder gets `400 unknown_folder`.

## Photos and files

Notes reference attachments by path: a photo is `![name.jpg](/api/files/<id>)`, any other file is `[name.pdf](/api/files/<id>)`. To download one with a token, use the same id under `/api/v1`:

```bash
curl -H "Authorization: Bearer $NOTES_TOKEN" -o photo.jpg "$NOTES_URL/api/v1/files/<id>"
```

To attach a file, upload it first, then put the returned `markdown` into a note with `append` or `body`:

```bash
curl -X POST "$NOTES_URL/api/v1/files" \
  -H "Authorization: Bearer $NOTES_TOKEN" -H "Content-Type: image/jpeg" -H "X-File-Name: paragon.jpg" \
  --data-binary @paragon.jpg
```

The answer is `201` with `{ "file": { "id", "name", "mime", "size", "url" }, "markdown": "![paragon.jpg](/api/files/<id>)" }`. Limits: 50 MB per file (`413 file_too_large`), 9 GB for all files together (`507 storage_full`) and a monthly cap on uploads and downloads that keeps the notebook inside the free Cloudflare plan (`429 monthly_limit`). The request needs a `Content-Length` header, which `curl --data-binary` sends. `GET` supports `Range`. Files that no note or saved version mentions are deleted after a day.

## Other endpoints

| Method and path | Purpose |
|---|---|
| `DELETE /api/v1/notes/<id>` | move to the trash; the answer carries `snippet` instead of `body` |
| `GET /api/v1/tags` | tags with note counts |
| `GET /api/v1/notes/<id>/versions` | saved versions of a note: `{ "versions": [ { "id", "body", "savedAt", "reason", "author" } ] }`, newest first. `author` wrote that version; `reason` says why it was saved: `agent` (an agent edit replaced it), `auto` (a periodic copy while the owner edits), `conflict` (two devices edited at once) or `restore` (a restore replaced it) |

Errors are JSON: `{ "error": "not_found" }`. `updatedBy` is `user:<device>` for the owner's devices and `agent:<token name>` for agents.
