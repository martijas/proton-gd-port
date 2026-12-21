// Runs worker.js (the relay) as a plain Node server, for a machine of your own
// such as the Raspberry Pi in relay/pi. It listens on 127.0.0.1 only: ngrok,
// on the same machine, is what the internet reaches it through.
//
//   node node-server.mjs            (HOST and PORT from the environment,
//                                    default 127.0.0.1:8787; CACHE_DIR, the
//                                    cache drive's folder, see cache.mjs)

import http from "node:http";
import { openCache } from "./cache.mjs";
import relay, { corsHeaders } from "./worker.js";

const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 8787);
/** The game's forms are a few hundred bytes; worker.js allows 8 KB. */
const MAX_BODY = 16 * 1024;
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length"]);

const cache = await openCache(process.env.CACHE_DIR, (request) => relay.fetch(request)).catch((e) => {
  console.error("cache: " + e);
  return null;
});
/**
 * What the cache holds, once a minute, for pi/dashboard.mjs: "CACHE {...}",
 * or "CACHE {"on":false}" when there's no cache drive.
 */
function logCache() {
  console.log("CACHE " + JSON.stringify(cache ? { on: true, ...cache.stats() } : { on: false }));
}
logCache();
setInterval(logCache, 60_000).unref();

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        // Stop keeping it (the rest is read and dropped) and answer.
        req.removeAllListeners("data");
        req.resume();
        reject(new Error("too big"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * One line per request on stdout, for the journal and pi/dashboard.mjs. No
 * client addresses and no request bodies: the endpoint, the result, how long
 * it took, how big the answer was, and which site asked.
 */
function logRequest(req, res, started) {
  let origin = "";
  try {
    origin = req.headers.origin ? new URL(req.headers.origin).host : "";
  } catch {}
  const line = {
    t: Date.now(),
    m: req.method,
    p: (req.url ?? "/").split("?")[0].slice(0, 80),
    s: res.statusCode,
    u: String(res.getHeader("x-upstream-status") ?? ""),
    ms: Math.round(performance.now() - started),
    b: Number(res.getHeader("content-length")) || res.bytesOut || 0,
    o: origin,
    a: res.writableFinished ? 0 : 1,
    // Where the answer came from (cache.mjs's tags; "" when not cached) and
    // which level or song it was.
    c: res.cacheTag ?? "",
    k: res.cacheLabel ?? "",
  };
  console.log("REQ " + JSON.stringify(line));
}

const server = http.createServer(async (req, res) => {
  const started = performance.now();
  res.bytesOut = 0;
  const write = res.write.bind(res);
  res.write = (chunk, ...rest) => {
    if (chunk) res.bytesOut += chunk.length;
    return write(chunk, ...rest);
  };
  res.once("close", () => logRequest(req, res, started));
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (HOP_BY_HOP.has(name) || value === undefined) continue;
      for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
    }
    const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
    let body;
    if (hasBody) {
      try {
        body = await readBody(req);
      } catch {
        res.writeHead(413, { "Content-Type": "application/json", Connection: "close" });
        res.end('{"message":"That request is too big."}', () => req.socket.destroy());
        return;
      }
    }
    const request = new Request(new URL(req.url ?? "/", "http://relay.local"), { method: req.method, headers, body });
    let response;
    const cached = cache ? await cache.fetch(request, body ? body.toString() : "", corsHeaders(request)) : null;
    if (cached) {
      response = cached.response;
      res.cacheTag = cached.tag;
      res.cacheLabel = cached.label ?? "";
      cache.count(cached.tag);
    } else {
      response = await relay.fetch(request);
    }
    const out = {};
    response.headers.forEach((value, name) => {
      out[name] = value;
    });
    res.writeHead(response.status, out);
    if (!response.body || req.method === "HEAD") {
      res.end();
      return;
    }
    // Songs are several MB: stream them instead of holding them in memory.
    const reader = response.body.getReader();
    req.on("close", () => void reader.cancel().catch(() => {}));
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise((r) => res.once("drain", r));
    }
    res.end();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
    res.end();
  }
});

server.listen(PORT, HOST, () => console.log(`relay listening on http://${HOST}:${PORT}`));
