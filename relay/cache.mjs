// The relay's cache: keeps every level, song and answer it has passed on, on
// a drive of its own (the SSD plugged into the Pi), so the next request for
// it is answered from there instead of from RobTop's servers.
//
// - Levels (downloadGJLevel22) are kept for good. Before one is sent again
//   the relay checks it is still the newest version: a level's version
//   number goes up whenever its creator updates it, and every search the
//   game makes lists the versions of the levels it finds, so usually that's
//   already known. Otherwise the relay asks RobTop for that one level's
//   listing (a few hundred bytes) instead of downloading the whole level. A
//   newer version is downloaded and kept in place of the old one. If RobTop
//   can't be reached, the kept copy is sent anyway.
// - Songs and sounds (/audio) are kept for good: an address always holds the
//   same file.
// - Searches, comments and lists are kept a few minutes; song info, map
//   packs and gauntlets longer.
//
// node-server.mjs uses it when CACHE_DIR is a folder holding a file named
// .gd-relay-cache (pi/setup.sh puts one on the drive it mounts). Without
// that, nothing is cached: the Pi's SD card would wear out and fill up.

import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const MINUTE = 60_000;
/** A level checked this recently is sent without asking RobTop again. */
const LEVEL_FRESH = 10 * MINUTE;
/** How long the other answers are kept, by endpoint. */
const TTL = {
  "getGJLevels21.php": 3 * MINUTE,
  "getGJLevelLists.php": 3 * MINUTE,
  "getGJComments21.php": 2 * MINUTE,
  "getGJUsers20.php": 10 * MINUTE,
  "getGJSongInfo.php": 7 * 24 * 60 * MINUTE,
  "getGJMapPacks21.php": 24 * 60 * MINUTE,
  "getGJGauntlets21.php": 24 * 60 * MINUTE,
};
/** Songs are removed, least recently used first, when free space drops below this. */
const KEEP_FREE = 8 * 1024 ** 3;
const MARKER = ".gd-relay-cache";

const sha = (s) => createHash("sha256").update(s).digest("hex");

/** A RobTop answer worth keeping: not a refusal, an error page or "-1". */
function goodAnswer(status, text) {
  return status === 200 && text.length > 2 && !text.startsWith("-") && !text.trimStart().startsWith("<") && !text.startsWith("error code");
}

/** "1:id:2:name:5:version:…" → Map of key → value (one level's part of an answer). */
function pairs(s) {
  const parts = s.split(":");
  const m = new Map();
  for (let i = 0; i + 1 < parts.length; i += 2) m.set(parts[i], parts[i + 1]);
  return m;
}

/** id → version for every level in a getGJLevels21 answer. */
function searchVersions(text) {
  const out = new Map();
  const levels = text.split("#")[0];
  if (!levels) return out;
  for (const one of levels.split("|")) {
    const p = pairs(one);
    const id = Number(p.get("1")), v = Number(p.get("5"));
    if (id > 0 && Number.isFinite(v)) out.set(id, v);
  }
  return out;
}

/** The version in a downloadGJLevel22 answer. */
function downloadVersion(text) {
  const v = Number(pairs(text.split("#")[0]).get("5"));
  return Number.isFinite(v) ? v : null;
}

async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Returns null when `dir` isn't a cache drive. Otherwise an object whose
 * fetch(request, formText) answers like the relay's own fetch, with
 * { response, tag, label }: tag says where the answer came from
 * ("hit", "checked", "miss", "updated", "stale" or "" when not cached) and
 * label names what was asked for (a level or song id).
 */
export async function openCache(dir, relayFetch) {
  if (!dir || !fs.existsSync(path.join(dir, MARKER))) return null;
  for (const d of ["levels", "audio", "api"]) await fsp.mkdir(path.join(dir, d), { recursive: true });
  // Partial files left by a power cut.
  for (const d of ["levels", "audio", "api"]) {
    for (const f of await fsp.readdir(path.join(dir, d))) if (f.endsWith(".tmp")) await fsp.rm(path.join(dir, d, f), { force: true });
  }

  /** id → { version, at }: the newest version RobTop has listed lately. */
  const listed = new Map();
  const inflight = new Map();
  const counts = { levels: 0, songs: 0, other: 0, bytes: 0, hits: 0, misses: 0 };
  // What's on the drive, counted once at the start.
  for (const [d, key] of [["levels", "levels"], ["audio", "songs"], ["api", "other"]]) {
    for (const f of await fsp.readdir(path.join(dir, d))) {
      if (f.endsWith(".json")) continue;
      counts[key]++;
      try {
        counts.bytes += (await fsp.stat(path.join(dir, d, f))).size;
      } catch {}
    }
  }

  const once = (key, fn) => {
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  const robtop = async (endpoint, form) => {
    const res = await relayFetch(
      new Request(`http://relay.local/${endpoint}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form }),
    );
    return { status: res.status, upstream: res.headers.get("x-upstream-status") ?? "", text: await res.text() };
  };

  const textResponse = (text, cors) =>
    new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...cors } });

  const noteListed = (text) => {
    const now = Date.now();
    for (const [id, version] of searchVersions(text)) listed.set(id, { version, at: now });
    // Keep the map from growing without end.
    if (listed.size > 200_000) for (const k of [...listed.keys()].slice(0, 50_000)) listed.delete(k);
  };

  async function store(file, text, kind) {
    let before = 0;
    try {
      before = (await fsp.stat(file)).size;
    } catch {
      counts[kind]++;
    }
    await writeAtomic(file, text);
    counts.bytes += Buffer.byteLength(text) - before;
  }

  // --- levels ----------------------------------------------------------------

  /** Returns { text, tag } to send, or { status, text, upstream } to pass on. */
  async function level(id, form) {
    const data = path.join(dir, "levels", `${id}.txt`);
    const metaFile = path.join(dir, "levels", `${id}.json`);
    const meta = await readJson(metaFile);
    const kept = meta && fs.existsSync(data);
    const now = Date.now();
    const send = async (tag) => ({ text: await fsp.readFile(data, "utf8"), tag });

    if (kept) {
      if (now - meta.checked < LEVEL_FRESH) return send("hit");
      const seen = listed.get(id);
      if (seen && now - seen.at < LEVEL_FRESH && seen.version === meta.version) {
        meta.checked = now;
        await writeAtomic(metaFile, JSON.stringify(meta));
        return send("hit");
      }
      if (!seen || now - seen.at >= LEVEL_FRESH) {
        // Ask for this level's listing alone: its version, without the level.
        const params = new URLSearchParams(form);
        const check = new URLSearchParams({ secret: params.get("secret") ?? "", gameVersion: params.get("gameVersion") ?? "22", binaryVersion: params.get("binaryVersion") ?? "42", type: "0", str: String(id), page: "0" });
        try {
          const r = await robtop("getGJLevels21.php", check.toString());
          if (goodAnswer(r.status, r.text)) noteListed(r.text);
        } catch {}
        const fresh = listed.get(id);
        if (fresh && now - fresh.at < LEVEL_FRESH && fresh.version === meta.version) {
          meta.checked = now;
          await writeAtomic(metaFile, JSON.stringify(meta));
          return send("checked");
        }
        if (!fresh || now - fresh.at >= LEVEL_FRESH) {
          // RobTop didn't answer: the kept copy is better than nothing.
          return send("stale");
        }
      }
    }

    // Not kept, or a newer version is out.
    const r = await robtop("downloadGJLevel22.php", form);
    if (!goodAnswer(r.status, r.text)) {
      if (kept) return send("stale");
      return { status: r.status, text: r.text, upstream: r.upstream };
    }
    const version = downloadVersion(r.text);
    await store(data, r.text, "levels");
    await writeAtomic(metaFile, JSON.stringify({ version, fetched: now, checked: now, hash: sha(r.text).slice(0, 16) }));
    if (version !== null) listed.set(id, { version, at: now });
    return { text: r.text, tag: kept ? "updated" : "miss" };
  }

  // --- other answers ---------------------------------------------------------

  async function answer(endpoint, form, cors) {
    const ttl = TTL[endpoint];
    // The form is the same every time for the same question (the game sends
    // no per-player fields to these), so it is the key.
    const key = sha(endpoint + "\n" + form);
    const data = path.join(dir, "api", `${key}.txt`);
    const metaFile = path.join(dir, "api", `${key}.json`);
    const meta = await readJson(metaFile);
    const kept = meta && fs.existsSync(data);
    if (kept && Date.now() - meta.at < ttl) {
      const text = await fsp.readFile(data, "utf8");
      if (endpoint === "getGJLevels21.php") noteListed(text);
      return { response: textResponse(text, cors), tag: "hit" };
    }
    const r = await robtop(endpoint, form);
    if (!goodAnswer(r.status, r.text)) {
      if (kept) return { response: textResponse(await fsp.readFile(data, "utf8"), cors), tag: "stale" };
      const headers = { "Content-Type": r.status === 200 ? "text/plain; charset=utf-8" : "application/json", ...cors };
      if (r.upstream) headers["X-Upstream-Status"] = r.upstream;
      return { response: new Response(r.text, { status: r.status, headers }), tag: "" };
    }
    if (endpoint === "getGJLevels21.php") noteListed(r.text);
    await store(data, r.text, "other");
    await writeAtomic(metaFile, JSON.stringify({ at: Date.now() }));
    return { response: textResponse(r.text, cors), tag: kept ? "updated" : "miss" };
  }

  // --- songs -----------------------------------------------------------------

  let lastEvict = 0;
  async function makeRoom() {
    if (Date.now() - lastEvict < 10 * MINUTE) return;
    lastEvict = Date.now();
    const free = () => {
      const s = fs.statfsSync(dir);
      return s.bavail * s.bsize;
    };
    if (free() >= KEEP_FREE) return;
    const files = [];
    for (const f of await fsp.readdir(path.join(dir, "audio"))) {
      if (!f.endsWith(".bin")) continue;
      try {
        const st = await fsp.stat(path.join(dir, "audio", f));
        files.push({ f, t: st.mtimeMs, size: st.size });
      } catch {}
    }
    files.sort((a, b) => a.t - b.t);
    for (const { f, size } of files) {
      if (free() >= KEEP_FREE) break;
      await fsp.rm(path.join(dir, "audio", f), { force: true });
      await fsp.rm(path.join(dir, "audio", f.replace(/\.bin$/, ".json")), { force: true });
      counts.songs--;
      counts.bytes -= size;
    }
  }

  async function audio(request, cors) {
    const raw = new URL(request.url).searchParams.get("url") ?? "";
    let address;
    try {
      address = new URL(raw);
      address.protocol = "https:";
    } catch {
      return { response: await relayFetch(request), tag: "" };
    }
    const key = sha(address.href);
    const bin = path.join(dir, "audio", `${key}.bin`);
    const metaFile = path.join(dir, "audio", `${key}.json`);
    const label = address.pathname.split("/").filter(Boolean).pop()?.slice(0, 24) ?? "";
    const meta = await readJson(metaFile);
    if (meta && fs.existsSync(bin)) {
      const now = new Date();
      fsp.utimes(bin, now, now).catch(() => {}); // most recently used
      const stream = fs.createReadStream(bin);
      const body = new ReadableStream({
        start(c) {
          stream.on("data", (d) => c.enqueue(new Uint8Array(d)));
          stream.on("end", () => c.close());
          stream.on("error", (e) => c.error(e));
        },
        cancel() {
          stream.destroy();
        },
      });
      return {
        response: new Response(body, {
          headers: { "Content-Type": meta.type, "Content-Length": String(meta.size), "Cache-Control": "public, max-age=604800", ...cors },
        }),
        tag: "hit",
        label,
      };
    }
    const res = await relayFetch(request);
    if (!res.ok || !res.body || inflight.has(key)) return { response: res, tag: "", label };
    // Pass it on and write it down at the same time. If the player leaves
    // before it's through, the rest is still read so the file is complete.
    const type = res.headers.get("content-type") ?? "application/octet-stream";
    const expected = Number(res.headers.get("content-length") ?? 0);
    const tmp = `${bin}.${process.pid}.tmp`;
    const out = fs.createWriteStream(tmp);
    const reader = res.body.getReader();
    let written = 0, gone = false, finished;
    const done = new Promise((r) => (finished = r));
    inflight.set(key, done);
    const finish = async (ok) => {
      await new Promise((r) => out.end(r));
      if (ok && written > 0 && (!expected || written === expected)) {
        await fsp.rename(tmp, bin);
        await writeAtomic(metaFile, JSON.stringify({ url: address.href, type, size: written, at: Date.now() }));
        counts.songs++;
        counts.bytes += written;
        makeRoom().catch(() => {});
      } else {
        await fsp.rm(tmp, { force: true });
      }
      inflight.delete(key);
      finished();
    };
    const pump = async (c) => {
      try {
        for (;;) {
          const { done: end, value } = await reader.read();
          if (end) {
            await finish(true);
            if (!gone) c.close();
            return;
          }
          written += value.length;
          if (!out.write(value)) await new Promise((r) => out.once("drain", r));
          if (!gone) c.enqueue(value);
        }
      } catch (e) {
        await finish(false);
        if (!gone) c.error(e);
      }
    };
    const body = new ReadableStream({
      start(c) {
        pump(c);
      },
      cancel() {
        gone = true;
      },
    });
    const headers = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return { response: new Response(body, { status: res.status, headers }), tag: "miss", label };
  }

  return {
    dir,
    stats() {
      let free = 0, size = 0;
      try {
        const s = fs.statfsSync(dir);
        free = s.bavail * s.bsize;
        size = s.blocks * s.bsize;
      } catch {}
      return { ...counts, free, size };
    },
    count(tag) {
      if (tag === "hit" || tag === "checked" || tag === "stale") counts.hits++;
      else if (tag === "miss" || tag === "updated") counts.misses++;
    },
    async fetch(request, form, cors) {
      const url = new URL(request.url);
      const name = url.pathname.split("/").filter(Boolean).pop() ?? "";
      if (request.method === "GET" && name === "audio") return audio(request, cors);
      if (request.method !== "POST") return null;
      if (name === "downloadGJLevel22.php") {
        const id = Number(new URLSearchParams(form).get("levelID"));
        // Daily, weekly and event levels (-1, -2, -3) change: always asked for.
        if (!Number.isInteger(id) || id <= 0) return null;
        const r = await once(`level:${id}`, () => level(id, form));
        if (r.tag) return { response: textResponse(r.text, cors), tag: r.tag, label: String(id) };
        const headers = { "Content-Type": r.status === 200 ? "text/plain; charset=utf-8" : "application/json", ...cors };
        if (r.upstream) headers["X-Upstream-Status"] = r.upstream;
        return { response: new Response(r.text, { status: r.status, headers }), tag: "", label: String(id) };
      }
      if (TTL[name]) {
        const label = name === "getGJSongInfo.php" ? new URLSearchParams(form).get("songID") ?? "" : "";
        return { ...(await answer(name, form, cors)), label };
      }
      return null;
    },
  };
}
