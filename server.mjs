// Local server: serves public/ and the API. Run: node server.mjs [port]
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { handle, STORAGE } from "./lib/app.mjs";
const port = +process.argv[2] || +process.env.PORT || 3000, root = join(dirname(fileURLToPath(import.meta.url)), "public");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
http.createServer(async (req, res) => {
  if (req.url.startsWith("/api/")) return handle(req, res);
  let p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  if (p.endsWith("/")) p += "index.html";
  try { const f = join(root, p); res.setHeader("content-type", MIME[extname(f)] || "application/octet-stream"); res.end(await readFile(f)); }
  catch { res.statusCode = 404; res.end("Not found"); }
}).listen(port, () => console.log(`ReturnIt on http://localhost:${port} (storage: ${STORAGE})`));
