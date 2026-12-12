// The tunnel to RobTop's level servers, /api/robtop-server/*: the game's
// "autodetect" server mode looks for it on the host the page came from.
// Browsers can't read boomlings.com's replies from another site, so this
// passes the game's form on and hands the reply back. Shared by `npm start`
// (server/serve.mjs) and the dev server (vite.config.ts), so both answer the
// same way. No dependencies beyond Node 20+.
//
//   POST /api/robtop-server/<endpoint>.php   the game's form
//   GET  /api/robtop-server/audio?url=…      a song from the known hosts

import { Readable } from "node:stream";

const ROBTOP = "https://www.boomlings.com/database/";
/** The read-only endpoints the game uses; nothing else is passed on. */
const ENDPOINTS = new Set([
  "getGJLevels21.php",
  "downloadGJLevel22.php",
  "getGJMapPacks21.php",
  "getGJGauntlets21.php",
  "getGJSongInfo.php",
  "getGJUsers20.php",
  "getGJLevelLists.php",
  "getGJComments21.php",
]);
const AUDIO_HOSTS = [/(^|\.)ngfiles\.com$/, /^geometrydashfiles\.b-cdn\.net$/, /^geometrydashcontent\.b-cdn\.net$/];
const MAX_FORM_BYTES = 8 * 1024;
const MAX_AUDIO_BYTES = 60 * 1024 * 1024;
const OFFLINE = "The level servers aren't answering right now. Try again in a bit.";

function cors(res) {
  // Other sites may point their "host API" mode here.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function fail(res, status, message) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ message }));
}

function readForm(req) {
  return new Promise((done, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_FORM_BYTES) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function tunnel(req, res, endpoint) {
  if (!ENDPOINTS.has(endpoint)) return fail(res, 404, "That isn't something the game asks for.");
  if (req.method !== "POST") return fail(res, 405, "Send the form as a POST.");
  let form;
  try {
    form = await readForm(req);
  } catch {
    return fail(res, 413, "That request is too big.");
  }
  try {
    const upstream = await fetch(ROBTOP + endpoint, {
      method: "POST",
      // The servers refuse browser user agents; the game sends none.
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "", Accept: "*/*" },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await upstream.text();
    if (!upstream.ok) return fail(res, 502, OFFLINE);
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(text);
  } catch {
    fail(res, 502, OFFLINE);
  }
}

async function audio(req, res, raw) {
  let url;
  try {
    url = new URL(raw ?? "");
  } catch {
    return fail(res, 400, "This sound isn't available.");
  }
  url.protocol = "https:";
  if (!AUDIO_HOSTS.some((re) => re.test(url.hostname))) return fail(res, 404, "This sound isn't available.");
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    const length = Number(upstream.headers.get("content-length") ?? 0);
    if (!upstream.ok || !upstream.body || length > MAX_AUDIO_BYTES) return fail(res, 404, "This sound isn't available.");
    res.writeHead(200, {
      "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "Cache-Control": "public, max-age=604800",
      ...(length > 0 ? { "Content-Length": String(length) } : {}),
    });
    let sent = 0;
    const body = Readable.fromWeb(upstream.body);
    body.on("data", (c) => {
      sent += c.length;
      if (sent > MAX_AUDIO_BYTES) body.destroy();
    });
    body.on("error", () => res.destroy());
    res.on("close", () => body.destroy());
    body.pipe(res);
  } catch {
    if (res.headersSent) res.destroy();
    else fail(res, 502, OFFLINE);
  }
}

/**
 * Answers `req` if it is for the tunnel; false, leaving it alone, if it is not.
 * `url` is the request's address, parsed.
 */
export function handleRobtopTunnel(req, res, url) {
  const match = /^\/api\/robtop-server\/(.+)$/.exec(url.pathname);
  if (!match) return false;
  cors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return true;
  }
  if (match[1] === "audio") void audio(req, res, url.searchParams.get("url"));
  else void tunnel(req, res, match[1]);
  return true;
}
