// A small server for hosting the built game yourself:
//
//   npm start            (PORT, default 8080; GD_OUT, default dist/)
//
// It serves the built folder as static files and answers /api/robtop-server/*,
// the tunnel the game's "autodetect" server mode looks for on the host it was
// loaded from. No dependencies beyond Node 20+.

import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { handleRobtopTunnel } from "./tunnel.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function dotEnv() {
  const file = join(ROOT, ".env");
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
}

const env = { ...dotEnv(), ...process.env };
const outSetting = env.GD_OUT || "dist";
const OUT = isAbsolute(outSetting) ? outSetting : resolve(ROOT, outSetting);
const PORT = Number(env.PORT) || 8080;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".fnt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

function fail(res, status, message) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ message }));
}

function serveFile(req, res, pathname) {
  const root = resolve(OUT);
  let file = normalize(join(root, decodeURIComponent(pathname)));
  if (file !== root && !file.startsWith(root + sep)) return fail(res, 403, "Not here.");
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file) || !statSync(file).isFile()) return fail(res, 404, "Not found.");
  const headers = { "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" };
  // The host config is meant to be edited in place, so it is never cached.
  if (file.endsWith("host-config.json")) headers["Cache-Control"] = "no-store";
  res.writeHead(200, headers);
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (handleRobtopTunnel(req, res, url)) return;
  if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "Not here.");
  serveFile(req, res, url.pathname);
});

if (!existsSync(join(OUT, "index.html"))) {
  console.warn(`Nothing built in ${OUT} yet. Run "npm run assets" and "npm run build" first.`);
}
server.listen(PORT, () => console.log(`Geometry Dash on http://localhost:${PORT} (serving ${OUT})`));
