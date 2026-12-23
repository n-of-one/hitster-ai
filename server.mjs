// Tiny zero-dependency static file server for the Hitster app.
import http from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = "127.0.0.1"; // must match the Spotify Redirect URI
const PORT = 8888;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

http
  .createServer(async (req, res) => {
    // The app saves each player's progress here, so it survives restarts and
    // can be read when making new playlists.
    if (req.method === "POST" && req.url === "/progress") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1_000_000) { res.writeHead(413).end(); return; }
      }
      try {
        const data = JSON.parse(body);
        await writeFile(path.join(ROOT, "progress.json"), JSON.stringify(data, null, 2) + "\n");
        res.writeHead(204).end();
      } catch {
        res.writeHead(400).end("Bad progress data");
      }
      return;
    }
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = path.join(ROOT, urlPath === "/" ? "index.html" : urlPath);
    if (!file.startsWith(ROOT + path.sep)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } catch {
      res.writeHead(404).end("Not found");
    }
  })
  .listen(PORT, HOST, () => {
    console.log(`Hitster running at http://${HOST}:${PORT}/`);
  });
