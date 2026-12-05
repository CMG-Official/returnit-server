# ReturnIt: backend brief for Cursor

**The UI is finished. Do not redesign it.** Your job is the backend. It must stay compatible with the UI, get faster, and stay free to run.

Read this whole file before changing anything.

---

## 1. What exists today

| Part | Where | Notes |
|---|---|---|
| UI (single file) | `public/index.html` | Vanilla HTML/CSS/JS with no framework or build step. It calls the API through `api(path, opts)`. |
| API (zero deps) | `lib/app.mjs` | One `handle(req, res)` for every route. |
| Vercel entry | `api/index.mjs` + `vercel.json` | The rewrite `/api/:path*` → `/api/index?__p=:path*`. `handle()` reads `__p`. |
| Local server | `server.mjs` | `node server.mjs 3007` serves `public/` and `/api/*`. |
| Pages build | `scripts/build-pages.py` | Builds a minified copy of the UI for the public GitHub Pages repo. |

### Hosting
- **Private repo `CMG-Official/returnit-server`** runs on the Vercel project `returnit-api` at https://returnit-api.vercel.app. A push to `main` deploys to production.
- **Public repo `CMG-Official/returnit`** serves the page on GitHub Pages at https://cmg-official.github.io/returnit/. It holds only the built `index.html`. **Never put backend code or secrets in it.**
- On `*.github.io` the UI calls `https://returnit-api.vercel.app/api`; anywhere else it calls `/api`. This is the `API` const in `index.html`.
- Storage is Upstash Redis, connected to the Vercel project. The env vars are `KV_REST_API_URL` and `KV_REST_API_TOKEN` (Vercel adds them). **Never print, log or commit them.**

---

## 2. The API contract (keep it exactly)

Every request sends the header **`x-user: <random browser token>`**, 16–64 chars of `[A-Za-z0-9_-]`. The server never stores the token itself, only `uid = sha256("returnit:" + token).slice(0, 32)`. There are no accounts, phones or emails.

### Item shape (public)
```json
{ "id": "UpyBq-c9", "type": "lost|found", "name": "...", "category": "Bottles",
  "where": "...", "when": "YYYY-MM-DD", "desc": "...", "photo": "<photoId>|null",
  "status": "active|returned", "createdAt": "ISO", "returnedAt": "ISO?",
  "posterName": "Aarav", "mine": true }
```
`owner` (the uid) is **never** sent to the client.

Categories, in this order: `Bottles, ID & Cards, Electronics, Keys, Stationery, Bags, Clothing, Books, Sports, Jewellery, Other`.

### Routes
| Method + path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/meta` | | `{categories, storage}` | |
| `GET /api/items` | | `{items: Item[], returnedBefore: number, unread: number}` | |
| `POST /api/items` | `{type, name, category, where, when, desc, photo?: dataURL, nick?}` | `201 {item}` | 400 missing fields, 401 no x-user, 413 photo > 900 KB |
| `POST /api/items/:id/return` | | `{item}` | 403 if not the poster (demo `seed` items allowed), 404 |
| `POST /api/items/:id/claim` | `{text, nick?}` | `{thread: id}` (reuses an existing thread) | 400 own post or already returned, 404 |
| `GET /api/threads` | | `{threads: [{id, me:"claimer"|"poster", other, unread, item, messages:[{from, text, t}], updated}]}` | |
| `POST /api/threads/:id/messages` | `{text}` | `{ok:true}` | 404 if you are not in the thread, 400 empty |
| `POST /api/threads/:id/read` | | `{ok:true}` | 404 |
| `GET /api/photo/:id` | | image bytes, cached immutable for 1 year | 404 |

All errors return `{error: "Human readable message"}`. The UI shows that text to the user, so keep it friendly.

### Rules that must never break
1. **Privacy:**
   - `mask()` replaces phone numbers and emails in `name`, `where` and `desc` with `[hidden]` before saving.
   - Chats are visible only to their claimer and poster.
   - Never expose `owner`, `claimer`, `poster` uids or the raw token.
2. **Only the poster can mark an item returned.** Returning an item adds a `system` message to all of its threads and sets the unread flags.
3. **Demo seed:**
   - On an empty database, save the 8 seed items **once**, using `SET NX` so parallel cold starts agree on one copy.
   - Claiming a seed item gets an automatic reply so judges can try the flow.
4. **CORS:** allow only `https://cmg-official.github.io` and localhost. Methods: `GET, POST, OPTIONS`. Headers: `content-type, x-user`.
5. **Validation limits:** name 60, where 80, desc 400, message 600, nick 24.

---

## 3. Why it feels slow (measured 5 Dec 2026)

- The Vercel function runs in **`iad1` (US East)** while users are in India. Every call costs about **300–400 ms** before any work.
- **The whole database is one Redis key, `rt:db`.**
  - Every write reads the full JSON and writes it all back (two Redis round trips, and the payload grows forever).
  - Every read downloads everything.
  - Two writes on different instances can overwrite each other, because the lock only covers one process.
- `GET /api/threads` is polled every 4 s while a chat is open, and every 15 s otherwise, together with `/api/items`.

The UI already hides most of this:
- It paints instantly from `localStorage` (`rt_cache`).
- Posts and returns update the screen before the server answers.
- Unchanged polls skip re-rendering.

The fixes below are the backend's job.

---

## 4. What to build (in this order)

### Step 1: Move compute next to the users
- Set the function region to **`bom1` (Mumbai)** in `vercel.json`: `"regions": ["bom1"]`.
- Create a new Upstash Redis database in **`ap-south-1` (Mumbai)**. It is free, and **the user does this in the Vercel dashboard**: Storage → Create → Upstash. Then connect it to `returnit-api`.
- Migrate data with a one-off script: copy keys `rt:db` and `rt:photo_*` from the old DB to the new one.
- The function and DB must be in the same region, or it gets slower, not faster.

### Step 2: Split the single JSON blob into proper keys (atomic, no lost writes)
| Key | Type | Content |
|---|---|---|
| `rt:item:<id>` | hash or JSON | one item (including `owner`) |
| `rt:items` | sorted set | item ids scored by `createdAt` ms |
| `rt:thread:<id>` | JSON | `{id, item, claimer, poster, claimerName, createdAt}` |
| `rt:thread:<id>:msgs` | list | `RPUSH` each message `{from, text, t}` |
| `rt:user:<uid>:threads` | set | thread ids for a user |
| `rt:item:<id>:threads` | set | thread ids for an item |
| `rt:unread:<uid>` | set | thread ids with unread messages |
| `rt:returned` | counter | `INCR` on return; seed starts it at 12 |
| `rt:photo:<id>` | string | data URL, unchanged |

- Use the **Upstash pipeline / multi-exec REST endpoint** so each API call is **one HTTP round trip**.
- `GET /items`: `ZREVRANGE` then fetch the items in one pipeline, plus `SCARD rt:unread:<uid>`.
- Sending a message: `RPUSH` + `SADD unread` in one pipeline, with no read-modify-write.
- Keep the response shapes in section 2 **byte-compatible**. The UI must not need any change.

### Step 3: Cheaper polling
- Add `GET /api/sync?since=<ISO>`, returning `{items:[changed], threads:[changed], unread, now}`. The UI can switch to it later. Until it does, keep the old routes working.
- Optional: `ETag` / `If-None-Match` on `GET /items` and `/threads` to return `304` quickly.

### Step 4: Safety and housekeeping
- **Rate limit** per uid: 10 posts per hour and 60 messages per hour. Use `INCR` + `EXPIRE` in the same pipeline.
- **Photos:** limit to 900 KB, accept only `image/jpeg|png|webp`, and keep the immutable cache header.
- **Auto-archive:** set items older than 60 days to `status: "returned"`, or hide them from the board.

---

## 5. How to work
- **No new paid services.** Everything must stay on free tiers (Vercel Hobby, Upstash free).
- Keep zero runtime dependencies if you can. `fetch` to the Upstash REST API is enough.
- **Test locally** with `node server.mjs 3007` and open http://localhost:3007.
  - Without Redis env vars the code falls back to a JSON file in `data/`. Keep that fallback working.
- **Smoke test before every push.** The run:
  1. Post an item with a phone number in the description. It must come back `[hidden]`.
  2. Claim it from a second token. It must fail on your own post and work from the other token.
  3. As the poster, reply.
  4. A non-poster tries to mark it returned (expect 403), then the poster does it (expect 200 and a system message).
  5. A stranger's `GET /threads` must be empty.
- **Commits:** author `CMG-Official <tejasranjan01@gmail.com>`. Push to `main` on `returnit-server` only.
- **When the UI changes,** rebuild the Pages copy with `python3 scripts/build-pages.py public/index.html ../LostFound-pages/index.html`, then push the `returnit` repo.
