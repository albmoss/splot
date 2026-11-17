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
- Note bodies are Markdown, at most 1,000,000 characters (`413 body_too_large`). The first line is the title. `#word` is a tag. `- [ ] item` and `- [x] item` are checklist items.
- Single line breaks become separate lines: `"Zakupy\nmleko"` is stored as `"Zakupy\n\nmleko"`. Lists, tables, quotes and code blocks are kept as sent.
- Supported in the editor: headings, bold, italic, underline (`<u>text</u>`), strikethrough, inline code, code blocks, links, bullet and numbered lists, checklists, quotes, tables, horizontal rules, photos and files from this app (see below). Images from other sites and raw HTML are not shown; the app opens notes with raw HTML read-only until the owner chooses to edit.

## List notes

```bash
curl -H "Authorization: Bearer $NOTES_TOKEN" "$NOTES_URL/api/v1/notes"
```

Query parameters, all optional:

| Parameter | Meaning |
|---|---|
| `q` | full-text search, case and accent insensitive |
| `tag` | only notes with this tag (`zakupy` or `#zakupy`) |
| `full=1` | include `body` instead of `snippet` |
| `trash=1` | list the trash instead |
| `folder` | only notes in this folder id, or `none` for the default folder |
| `kind` | only `note`, `list` or `inspiration` (`400 invalid_kind` otherwise) |
| `limit` | 1 to 500, default 50 |

Response:

```json
{ "notes": [ { "id": "…", "kind": "note", "title": "Zakupy", "snippet": "mleko", "tags": ["dom"], "pinned": false, "folderId": null,
  "createdAt": "2026-11-15T13:26:08.256Z", "editedAt": "…", "updatedAt": "…", "deletedAt": null, "updatedBy": "user:3fa2c1d0" } ] }
```

`folderId` is `null` for the default folder ("Notatki"), also when the note's folder was deleted. Notes with `"kind": "list"` also carry `"progress": { "done": 1, "total": 3 }`, counted from their checklist items.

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

Optional fields: `"pinned": true`, `"folderId": "<folder id>"` (default: the default folder), `"kind": "list"` or `"inspiration"` (default: `note`). Returns `201` with the created note.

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

A note in the trash cannot be edited: send `"deleted": false` together with `body` or `append`, otherwise the answer is `409 note_in_trash`.

## Lists

A list is a note with `"kind": "list"`. The app shows it with a checklist icon and its progress, and moves checked items below the open ones. The body is ordinary Markdown: the first line is the title, the items are `- [ ] item` and `- [x] item`. To add an item, `PATCH` with `{"append": "- [ ] masło"}`.

## Inspiration board

Notes with `"kind": "inspiration"` make up the owner's board of things they like: photos, links and short texts. They appear only on the board, never in a folder (`folderId` is ignored for them and `folder=none` leaves them out). Read the whole board with:

```bash
curl -H "Authorization: Bearer $NOTES_TOKEN" "$NOTES_URL/api/v1/notes?kind=inspiration&full=1&limit=500"
```

A typical body starts with the owner's own words about what they like, followed by the link. When the owner asked for a preview, the page title sits right above the link and the page description and preview image follow it. Photos are `![name](/api/files/<id>)`; download them as described below to look at them.

Keep what you learn about the owner's taste in one pinned inspiration titled `Gust`. Create it once with `{"body": "Gust\n\n…", "kind": "inspiration", "pinned": true}`, then update it with `PATCH`. The owner reads and corrects it on the board, so look at the current text before you write.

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
| `DELETE /api/v1/notes/<id>` | move to the trash |
| `GET /api/v1/tags` | tags with note counts |
| `GET /api/v1/notes/<id>/versions` | saved versions of a note |

Errors are JSON: `{ "error": "not_found" }`. `updatedBy` is `user:<device>` for the owner's devices and `agent:<token name>` for agents.
