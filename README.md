# ReturnIt: Virtual Lost & Found Board

A lost & found board for a school or a residential colony. People post what they lost or found, browse with filters, and talk privately to get items back. Nobody's phone number or email is ever shown publicly.

Built for the **Junior Track: Virtual Lost & Found Board** hackathon (5 Dec 2026).

## Features

### Must have
- **Post a lost or found item** with a name, category, where, when and a short description.
- **Browse all listings** with a Lost / Found filter and category chips (Bottles, ID & Cards, Electronics, Keys, Stationery, Bags, Clothing, Books, Sports, Jewellery, Other).
- **Private connection, no contact details:**
  - "This is mine" / "I found this" opens a private chat between finder and owner.
  - No sign-up. Each browser gets a random anonymous ID, and only a hash of it is stored on the server.
  - Phone numbers and emails typed into public fields are replaced with `[hidden]` automatically.
  - Only the two people in a chat can read it.
- **Mark as Returned:**
  - Only the person who posted an item can mark it returned. They can do it from the item or from the chat.
  - The item then leaves the board, a note is added to its chats, and the "Returned" counter goes up.

### Good to have
- **Search** across names, descriptions, places and categories.
- **Photo upload.** Photos are compressed in the browser (max 900 px JPEG) before upload.
- **Auto-suggested matches:**
  - Lost items are compared with found items using category, shared words (colour words count extra), place, and whether the dates make sense.
  - Likely pairs get a "⚡ Possible match" tag and a match % in the item view.
- **Clean, mobile-friendly design:**
  - Dark theme, 2-column cards on phones, bottom-sheet forms, and a floating Post button.
  - Unread dot for new messages.

## Tech
- Plain HTML/CSS/JS front end (`public/index.html`), no framework and no build step.
- Zero-dependency Node API (`lib/app.mjs`):
  - Locally it runs through `server.mjs`.
  - On Vercel it runs as one serverless function (`api/index.mjs`).
- Storage:
  - On Vercel: Upstash Redis via REST (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` / `KV_REST_API_TOKEN`).
  - Without those variables: a local JSON file in `data/`.

## Run locally
```bash
node server.mjs        # http://localhost:3000
node server.mjs 3007   # or pick a port
```
Requires Node 18+. There is nothing to install. The board starts with a few demo posts so the matching and chat flows can be tried right away. Delete `data/` to reset it.

## Privacy and safety
- Contact happens only inside the app's private chats.
- The chat reminds people to meet somewhere safe, like the school office or the society gate.
- Public text is scanned for phone numbers and emails, which are masked before saving.
