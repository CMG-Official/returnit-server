// ReturnIt API — shared by the local server (server.mjs) and the Vercel function (api/index.mjs).
// Storage: Upstash Redis REST when its env vars are set, otherwise a JSON file on disk.
// Privacy: nobody's phone or email is ever stored or shown. People are anonymous browser IDs
// (a random secret kept in the browser; the server only keeps its SHA-256 hash) and talk
// through private in-app chats that only the two people involved can read.
import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/* ---------------- storage ---------------- */
const RURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const RTOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const DIR = process.env.DATA_DIR || (process.env.VERCEL ? "/tmp/returnit" : join(dirname(fileURLToPath(import.meta.url)), "..", "data"));
export const STORAGE = RURL && RTOK ? "redis" : "file";
// Key namespace. "rt:" held the hackathon demo data; "rt2:" is the fresh board (old keys are kept, not deleted).
const NS = process.env.RT_NS || "rt2:";

async function redis(cmd) {
  const r = await fetch(RURL, { method: "POST", headers: { authorization: `Bearer ${RTOK}`, "content-type": "application/json" }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const store = {
  async get(key) {
    if (STORAGE === "redis") { const v = await redis(["GET", NS + key]); return v == null ? null : JSON.parse(v); }
    try { return JSON.parse(await readFile(join(DIR, key.replace(/[^a-z0-9_-]/gi, "_") + ".json"), "utf8")); } catch { return null; }
  },
  async set(key, val) {
    if (STORAGE === "redis") return redis(["SET", NS + key, JSON.stringify(val)]);
    await mkdir(DIR, { recursive: true });
    await writeFile(join(DIR, key.replace(/[^a-z0-9_-]/gi, "_") + ".json"), JSON.stringify(val));
  },
};

// First run: save the demo board once (SET NX so parallel cold starts agree on one copy).
async function loadDb() {
  const db = await store.get("db");
  if (db) return db;
  const fresh = process.env.RT_DEMO ? seed() : { items: [], threads: [], returned: 0 }; // start empty unless demo data is asked for
  if (STORAGE === "redis") { await redis(["SET", NS + "db", JSON.stringify(fresh), "NX"]); return store.get("db"); }
  await store.set("db", fresh);
  return fresh;
}
let lock = Promise.resolve();
function withDb(fn) { // serialise read-modify-write inside one process
  const run = lock.then(async () => { const db = await loadDb(); const out = await fn(db); await store.set("db", db); return out; });
  lock = run.catch(() => {});
  return run;
}
const readDb = loadDb;

/* ---------------- helpers ---------------- */
const id = () => randomBytes(6).toString("base64url");
const hash = (s) => createHash("sha256").update("returnit:" + s).digest("hex").slice(0, 32);
export const CATEGORIES = ["Bottles", "ID & Cards", "Electronics", "Keys", "Stationery", "Bags", "Clothing", "Books", "Sports", "Jewellery", "Other"];
const clean = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// hide phone numbers and emails in anything public
const mask = (s) => s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[hidden]").replace(/(\+?\d[\d\s-]{7,}\d)/g, "[hidden]");
const nick = (s) => clean(s, 24) || null;

function publicItem(it, uid) {
  const { owner, ...rest } = it;
  return { ...rest, mine: !!uid && owner === uid };
}

/* ---------------- demo data ---------------- */
function seed() {
  const now = Date.now(), d = (h) => new Date(now - h * 36e5).toISOString();
  const day = (h) => d(h).slice(0, 10);
  const SYS = "seed";
  const mk = (type, name, category, where, whenH, desc, posterName) =>
    ({ id: id(), type, name, category, where, when: day(whenH), desc, photo: null, status: "active", createdAt: d(whenH - 1), owner: SYS, posterName });
  return {
    items: [
      mk("lost", "Blue steel water bottle", "Bottles", "Basketball court", 26, "Milton 1 L bottle, navy blue with a small dent near the cap and a Pokémon sticker.", "Aarav"),
      mk("found", "Blue bottle with sticker", "Bottles", "Near the basketball court benches", 20, "Dark blue metal bottle, has a cartoon sticker. Left on the bench after PE.", "Ms. Kapoor"),
      mk("lost", "School ID card — Class 9B", "ID & Cards", "Library", 50, "Red lanyard, ID belongs to Diya S. Might have fallen between the shelves.", "Diya"),
      mk("found", "Casio scientific calculator", "Electronics", "Physics lab, back row", 8, "fx-991ES, grey. Initials scratched on the back.", "Lab assistant"),
      mk("lost", "House keys on a Spider-Man keychain", "Keys", "Colony park, near the swings", 30, "Two silver keys and one small brass key on a red Spider-Man keyring.", "Kabir"),
      mk("found", "Black hoodie, size M", "Clothing", "Auditorium row F", 44, "Plain black hoodie, left on a seat after the assembly.", "Rohan"),
      mk("lost", "Geometry box (Camlin)", "Stationery", "Room 204", 70, "Green Camlin box, compass is missing its screw.", "Meera"),
      mk("found", "Silver key bunch with red keyring", "Keys", "Park gate, Block C", 22, "Found two silver keys and a small brass one on a red cartoon keyring.", "Security guard"),
    ],
    threads: [],
    returned: 12, // items returned before this board went online
  };
}

/* ---------------- API ---------------- */
const MAX_BODY = 1.2e6;
async function body(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let s = "";
  for await (const c of req) { s += c; if (s.length > MAX_BODY) throw Object.assign(new Error("Too large"), { code: 413 }); }
  return s ? JSON.parse(s) : {};
}
function send(res, code, obj, headers = {}) {
  res.statusCode = code;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(obj));
}
const fail = (res, code, msg) => send(res, code, { error: msg });

const ORIGINS = /^(https:\/\/cmg-official\.github\.io|http:\/\/localhost(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?)$/;
export async function handle(req, res) {
  const origin = req.headers.origin;
  if (origin && ORIGINS.test(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "origin");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type, x-user");
    res.setHeader("access-control-max-age", "86400");
  }
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  const url = new URL(req.url, "http://x");
  const fwd = url.searchParams.get("__p");
  const path = fwd != null ? ("/" + fwd).replace(/\/+/g, "/").replace(/\/$/, "") : url.pathname.replace(/^\/api/, "").replace(/\/$/, "");
  const tok = req.headers["x-user"];
  const uid = tok && /^[A-Za-z0-9_-]{16,64}$/.test(tok) ? hash(tok) : null;
  const m = (re) => path.match(re);
  try {
    /* photos */
    let p = m(/^\/photo\/([\w-]+)$/);
    if (p && req.method === "GET") {
      const data = await store.get("photo_" + p[1]);
      if (!data) return fail(res, 404, "No photo");
      const [, mime, b64] = data.match(/^data:(image\/[\w+]+);base64,(.*)$/) || [];
      res.statusCode = 200; res.setHeader("content-type", mime || "image/jpeg"); res.setHeader("cache-control", "public, max-age=31536000, immutable");
      return res.end(Buffer.from(b64 || "", "base64"));
    }

    if (path === "/meta" && req.method === "GET") return send(res, 200, { categories: CATEGORIES, storage: STORAGE });

    /* list everything public */
    if (path === "/items" && req.method === "GET") {
      const db = await readDb();
      const unread = uid ? db.threads.filter((t) => (t.claimer === uid && t.unreadClaimer) || (t.poster === uid && t.unreadPoster)).length : 0;
      return send(res, 200, { items: db.items.map((i) => publicItem(i, uid)), returnedBefore: db.returned || 0, unread });
    }

    /* post an item */
    if (path === "/items" && req.method === "POST") {
      if (!uid) return fail(res, 401, "Missing browser ID");
      const b = await body(req);
      const type = b.type === "found" ? "found" : b.type === "lost" ? "lost" : null;
      const name = mask(clean(b.name, 60)), where = mask(clean(b.where, 80)), desc = mask(clean(b.desc, 400));
      const category = CATEGORIES.includes(b.category) ? b.category : "Other";
      const when = /^\d{4}-\d{2}-\d{2}$/.test(b.when || "") ? b.when : new Date().toISOString().slice(0, 10);
      if (!type || name.length < 2 || where.length < 2) return fail(res, 400, "Please fill in what it is and where.");
      let photo = null;
      if (typeof b.photo === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(b.photo)) {
        if (b.photo.length > 900e3) return fail(res, 413, "Photo too large");
        photo = id(); await store.set("photo_" + photo, b.photo);
      }
      const it = { id: id(), type, name, category, where, when, desc, photo, status: "active", createdAt: new Date().toISOString(), owner: uid, posterName: nick(b.nick) || "Anonymous" };
      await withDb((db) => { db.items.unshift(it); });
      return send(res, 201, { item: publicItem(it, uid) });
    }

    /* mark returned (only the person who posted it) */
    p = m(/^\/items\/([\w-]+)\/return$/);
    if (p && req.method === "POST") {
      const r = await withDb((db) => {
        const it = db.items.find((i) => i.id === p[1]);
        if (!it) return [404, "Not found"];
        if (it.owner !== uid && it.owner !== "seed") return [403, "Only the person who posted this can mark it returned"];
        it.status = "returned"; it.returnedAt = new Date().toISOString();
        db.threads.filter((t) => t.item === it.id).forEach((t) => { t.messages.push({ from: "system", text: "Marked as returned 🎉 This item has left the board.", t: it.returnedAt }); t.unreadClaimer = t.claimer !== uid; t.unreadPoster = t.poster !== uid; });
        return [200, publicItem(it, uid)];
      });
      return r[0] === 200 ? send(res, 200, { item: r[1] }) : fail(res, r[0], r[1]);
    }

    /* start (or reopen) a private chat about an item */
    p = m(/^\/items\/([\w-]+)\/claim$/);
    if (p && req.method === "POST") {
      if (!uid) return fail(res, 401, "Missing browser ID");
      const b = await body(req), text = clean(b.text, 600);
      const r = await withDb((db) => {
        const it = db.items.find((i) => i.id === p[1]);
        if (!it) return [404, "Not found"];
        if (it.owner === uid) return [400, "This is your own post"];
        if (it.status !== "active") return [400, "This item was already returned"];
        let t = db.threads.find((x) => x.item === it.id && x.claimer === uid);
        if (!t) { t = { id: id(), item: it.id, claimer: uid, poster: it.owner, claimerName: nick(b.nick) || "Someone", messages: [], createdAt: new Date().toISOString() }; db.threads.unshift(t); }
        if (text) { t.messages.push({ from: "claimer", text, t: new Date().toISOString() }); t.unreadPoster = true; }
        if (it.owner === "seed" && t.messages.length === 1) { // demo posts answer automatically so the flow can be tried
          t.messages.push({ from: "poster", text: it.type === "found" ? `Hi! Can you describe something only the owner would know about the ${it.name.toLowerCase()}? Then we can meet at the school office to hand it over.` : "Oh thank you so much! Where can I collect it? The school office at lunch works for me.", t: new Date(Date.now() + 1000).toISOString() });
          t.unreadClaimer = true;
        }
        return [200, t.id];
      });
      return r[0] === 200 ? send(res, 200, { thread: r[1] }) : fail(res, r[0], r[1]);
    }

    /* my conversations */
    if (path === "/threads" && req.method === "GET") {
      if (!uid) return send(res, 200, { threads: [] });
      const db = await readDb();
      const mine = db.threads.filter((t) => t.claimer === uid || t.poster === uid).map((t) => {
        const it = db.items.find((i) => i.id === t.item) || {};
        const me = t.claimer === uid ? "claimer" : "poster";
        return { id: t.id, me, other: me === "claimer" ? it.posterName || "Poster" : t.claimerName, unread: me === "claimer" ? !!t.unreadClaimer : !!t.unreadPoster,
          item: publicItem(it, uid), messages: t.messages, updated: (t.messages.at(-1) || {}).t || t.createdAt };
      }).sort((a, b) => b.updated.localeCompare(a.updated));
      return send(res, 200, { threads: mine });
    }

    /* send a message / mark read */
    p = m(/^\/threads\/([\w-]+)\/(messages|read)$/);
    if (p && req.method === "POST") {
      const b = await body(req), text = clean(b.text, 600);
      const r = await withDb((db) => {
        const t = db.threads.find((x) => x.id === p[1]);
        if (!t || (t.claimer !== uid && t.poster !== uid)) return [404, "Not found"];
        const me = t.claimer === uid ? "claimer" : "poster";
        if (p[2] === "read") { if (me === "claimer") t.unreadClaimer = false; else t.unreadPoster = false; return [200]; }
        if (!text) return [400, "Empty message"];
        t.messages.push({ from: me, text, t: new Date().toISOString() });
        if (me === "claimer") t.unreadPoster = true; else t.unreadClaimer = true;
        return [200];
      });
      return r[0] === 200 ? send(res, 200, { ok: true }) : fail(res, r[0], r[1]);
    }

    return fail(res, 404, "Unknown route");
  } catch (e) {
    console.error(e);
    return fail(res, e.code === 413 ? 413 : 500, e.code === 413 ? "Too large" : "Server error");
  }
}
