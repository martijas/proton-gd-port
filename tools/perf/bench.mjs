#!/usr/bin/env node
// Performance benchmark for the port, driven over the Chrome DevTools Protocol.
//
//   node tools/perf/bench.mjs [--out <dir>] [--only menu,grief] [--dpr 1,2]
//   node tools/perf/bench.mjs --compare <baselineDir> [--out <dir>]
//
// Needs the dev server (npm run dev, port 5199; --url to change) and a
// Chromium (--chrome, default /usr/bin/chromium). No npm dependencies.
//
// Scenarios (--only takes a comma list of these names):
//   menu                         index.html's main menu, 1200 frames
//   stereo-madness, clubstep,    debug.html replaying test/macros/<id>.json
//   deadlocked, grief            (the bare scene: no menus, no sound)
//   play-deadlocked, play-grief  real play: index.html boots to the main menu,
//                                then opens the level with the same call the
//                                level select's Play button (or an online
//                                level's page) makes, with the macro loaded in
//                                the mod menu's macro player. Menus, pause
//                                button, sound and settings all as a player
//                                has them. The first attempt holds 1 s before
//                                it starts (2 s in a two-player level), so
//                                these run 60 (120) frames longer.
//   play-society                 the same, on Society (online 127323087, to
//                                the official track): a particle-heavy level.
//
// Profiles (--profile):
//   normal (default)  1280x720 at devicePixelRatio 1 and 2, the first GPU
//                     backend that works; "gpu" is a gl.finish() after each
//                     frame.
//   lowend            a weak machine: 1920x1080 at devicePixelRatio 2 (the
//                     game draws 3840x2160), the CPU throttled 4x
//                     (Emulation.setCPUThrottlingRate; --cpu <rate> to
//                     change) and WebGL2 on SwiftShader, Chromium's software
//                     renderer, so fill rate costs what it costs. "gpu" is
//                     gl.finish() plus a 1-pixel readPixels, which cannot
//                     return before the frame is really drawn; "frame" (js +
//                     gpu) is then the whole frame's cost. A 4K frame on
//                     SwiftShader is ~0.5 s, so the runs are short
//                     (scenario.lowend: 300 timed frames, 90 for GRIEF's
//                     ~0.5 s ones) and there is no counting pass (--count
//                     adds it); about 4 minutes.
//                     The distribution's /usr/bin/chromium may not start
//                     SwiftShader; the profile then tries Playwright's
//                     Chrome for Testing and Google Chrome (chromeCandidates).
//   Either profile takes --size WxH, --dpr, --cpu <rate>, --sync finish|readpixels
//   and --backend <name prefix>, --count / --no-count (the second, counting
//   pass) to override a part of it.
//
// Measuring one compromise at a time:
//   --settings '<json>'   merged into the save's settings before the page
//                         boots (index.html scenarios: menu, play-*), e.g.
//                         --settings '{"performanceMode":true}' for
//                         Performance Mode, or '{"particles":false}'.
//                         Every key of src/save/schema.ts Settings works; an
//                         unknown key is dropped by the save's own migrate.
//                         Each index.html pass starts from a cleared
//                         localStorage, so one pass's save never leaks into
//                         the next.
//   --setup-js '<js>'     run once in the page when the scenario is ready,
//                         before the first timed frame. In debug.html the
//                         scene is window.__gd.scene and the sim
//                         window.__gd.sim; in index.html the game is
//                         window.gd (gd.scene, gd.sim, gd.gl, gd.loop,
//                         gd.budget).
//                         Performance Mode's automatic resolution and half
//                         rate never move here (the virtual clock gives every
//                         frame exactly 1/60 s), so a step is pinned instead:
//                         --settings '{"performanceMode":true}' with
//                         --setup-js 'gd.budget.pin(0.75)' (or pin(0.5), or
//                         'gd.budget.pin(null, 30)' for half rate). The mode's
//                         frame cap skips only the picture: the sim still
//                         steps every frame, so the physics hash still holds.
//   --frame-js '<js>'     run before every frame, outside the timed part.
//                         Needed for game flags that Game.render sets again
//                         each frame from the settings (applyMods,
//                         applyPerformance): patch the method instead, e.g.
//                         --setup-js 'gd.applyPerformance = () => { gd.gl.resize(1) }'.
//   Compare such a run against a baseline taken without it:
//     node tools/perf/bench.mjs --compare <base> --settings '{"particles":false}' --out <dir>
//   The pictures will differ (that is the compromise; diff images land in
//   <out>/diffs), but the physics hash must not: "GAMEPLAY CHANGED" means
//   the option changed how the level plays. Exit code 3 when gameplay
//   changed, 2 when only pictures did.
//
// A --compare run takes the baseline's scenarios, frames, sizes, profile and
// backend preference; --settings, --setup-js and --frame-js are this run's
// own (a baseline's are printed if it had any).
//
// How a scenario runs. A script injected before the page's own takes over
// requestAnimationFrame, performance.now and Math.random:
//   - no frame is handed out until the page is ready (the level built, or the
//     main menu up), so loading time never leaks into the run;
//   - each frame then advances a virtual clock by exactly 1/60 s, so every
//     run steps the sim the same number of ticks per frame and every
//     animation sees the same dt, however slow or fast the machine is;
//   - Math.random is a seeded generator, reseeded at the first frame;
//   - frames are pumped back to back (a macrotask between them so promises and
//     fetches still land), not at the screen's 60 Hz, so a whole level takes
//     seconds instead of minutes. After each frame gl.finish() is timed
//     separately (the GPU's share), outside the frame's JS time.
// Each scenario is loaded twice: a clean timing pass, and a counting pass that
// also wraps every WebGL call and records a GC trace. Both capture the same
// reference frames, which doubles as a determinism check.

import { spawn } from "node:child_process";
import { createServer, request as httpRequest } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";

// --- arguments -----------------------------------------------------------------

const argv = process.argv.slice(2);
function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = argv[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
}
const COMPARE = arg("compare", null);
const BASE_URL = String(arg("url", "http://127.0.0.1:5199"));
let CHROME = String(arg("chrome", "/usr/bin/chromium"));

/**
 * The Chromium builds the lowend profile tries, in order, until one gives
 * WebGL2 on SwiftShader: the distribution's Chromium may ship SwiftShader's
 * library yet fail to start it (Arch/Void builds: "ANGLE Display::initialize
 * error ... Internal Vulkan error"), while Chrome for Testing (Playwright's
 * download) and Google Chrome bring a working one. --chrome picks one.
 */
function chromeCandidates() {
  if (arg("chrome", null)) return [CHROME];
  const out = ["/usr/bin/chromium"];
  const pw = join(homedir(), ".cache", "ms-playwright");
  try {
    for (const d of readdirSync(pw).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
      const exe = join(pw, d, "chrome-linux64", "chrome");
      if (existsSync(exe)) out.push(exe);
    }
  } catch {
    // no Playwright browsers
  }
  if (existsSync("/opt/google/chrome/chrome")) out.push("/opt/google/chrome/chrome");
  return out;
}
const OUT = resolve(String(arg("out", join(tmpdir(), "gd-perf", new Date().toISOString().replace(/[:.]/g, "-")))));
const VERBOSE = Boolean(arg("verbose", false));
let REPEAT = Math.max(1, Number(arg("repeat", 1)) || 1);

function jsonArg(name) {
  const v = arg(name, null);
  if (v === null || v === true) return null;
  try {
    return JSON.parse(String(v));
  } catch (e) {
    throw new Error(`--${name} is not JSON: ${e.message}`);
  }
}
const SETTINGS = jsonArg("settings");
const SETUP_JS = arg("setup-js", null) === null ? null : String(arg("setup-js"));
const FRAME_JS = arg("frame-js", null) === null ? null : String(arg("frame-js"));

/** The machine a run pretends to be. A --compare run takes its baseline's. */
const PROFILES = {
  normal: { width: 1280, height: 720, dprs: [1, 2], cpu: 1, sync: "finish", count: true, timeoutMs: 120000 },
  lowend: { width: 1920, height: 1080, dprs: [2], cpu: 4, sync: "readpixels", count: false, timeoutMs: 600000 },
};
let PROFILE = String(arg("profile", "normal"));

// Set in main() once the profile (maybe the baseline's) is known.
let W = 1280;
let H = 720;
let CPU = 1;
let SYNC = "finish";
let COUNT = true;

/**
 * The scenarios. `frames` frames at 1/60 s each (4 sim ticks a frame);
 * `captures` are frame indices (0-based) whose picture is saved.
 * The levels replay test/macros/<id>.json through debug.html, from the start.
 */
const SCENARIOS = [
  { name: "menu", url: "/index.html", kind: "menu", frames: 1200, captures: [30, 600, 1199] },
  // Whole levels: each macro finishes a little before its last frame here.
  { name: "stereo-madness", url: "/debug.html?level=1&macro=1", kind: "level", frames: 5160, captures: [120, 1500, 3000, 4500] },
  { name: "clubstep", url: "/debug.html?level=14&macro=1", kind: "level", frames: 5210, captures: [300, 1600, 3200, 4800] },
  { name: "deadlocked", url: "/debug.html?level=20&macro=1", kind: "level", frames: 6000, captures: [400, 1800, 3600, 5400] },
  // GRIEF draws ~20 ms a frame all the way through; its first 25 s are enough.
  { name: "grief", url: "/debug.html?level=149992717&macro=1", kind: "level", frames: 1500, captures: [300, 900, 1499], at2x: { frames: 600, captures: [300, 599] }, lowend: { frames: 90, captures: [89] } },
  // Real play: the game page, the level opened as a player opens it, the
  // macro played by the mod menu's macro player. 60 frames more than the
  // debug.html runs above for the first attempt's 1 s hold (120 for 2 s);
  // those `warm` frames (the level standing still) run but are left out of
  // the timings.
  { name: "play-deadlocked", url: "/index.html", kind: "play", play: { level: 20 }, warm: 60, frames: 6060, captures: [460, 1860, 3660, 5460], lowend: { frames: 360, captures: [200, 359] } },
  // GRIEF is a two-player level: its first attempt holds 2 s, for the guide.
  { name: "play-grief", url: "/index.html", kind: "play", play: { level: 149992717, online: true }, warm: 120, frames: 1620, captures: [420, 1020, 1619], at2x: { frames: 720, captures: [420, 719] }, lowend: { frames: 210, captures: [209] } },
  // Society, a level whose particles cost about a fifth of a weak machine's
  // frame (under 5% on the two above), for what turning them off saves.
  // Played to the official track, as play-grief is.
  { name: "play-society", url: "/index.html", kind: "play", play: { level: 127323087, online: true }, warm: 120, frames: 1620, captures: [420, 1020, 1619], lowend: { frames: 240, captures: [239] } },
];
// What the lowend profile runs, at its own frame counts (scenario.lowend).
const LOWEND_SCENARIOS = ["menu", "deadlocked", "grief", "play-deadlocked", "play-grief", "play-society"];
for (const sc of SCENARIOS) {
  if (sc.name === "menu") sc.lowend = { frames: 300, captures: [30, 299] };
  if (sc.name === "deadlocked") sc.lowend = { frames: 300, captures: [140, 299] };
}

// --- small helpers -------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const vlog = (...a) => VERBOSE && console.log(...a);

function stats(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return { n: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))];
  const sum = v.reduce((a, b) => a + b, 0);
  return { n: v.length, avg: sum / v.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: v[v.length - 1] };
}

// --- PNG (decode for diffs, encode for diff images) ----------------------------

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8;
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString("latin1", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
    } else if (kind === "IDAT") idat.push(data);
    else if (kind === "IEND") break;
    pos += 12 + len;
  }
  if (depth !== 8 || interlace !== 0 || (type !== 6 && type !== 2)) throw new Error(`unsupported PNG (depth ${depth}, type ${type})`);
  const bpp = type === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let x = line[i];
      if (f === 1) x += a;
      else if (f === 2) x += b;
      else if (f === 3) x += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        x += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = x & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      out[o] = cur[x * bpp];
      out[o + 1] = cur[x * bpp + 1];
      out[o + 2] = cur[x * bpp + 2];
      out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255;
    }
    prev.set(cur);
  }
  return { width, height, data: out };
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const chunk = (kind, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(kind, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Per-pixel comparison of two PNG files. diffOut, when given, gets an amplified difference image. */
function diffPng(fileA, fileB, diffOut) {
  const a = decodePng(readFileSync(fileA));
  const b = decodePng(readFileSync(fileB));
  if (a.width !== b.width || a.height !== b.height) return { sizeMismatch: true, maxDiff: 255, over2: a.width * a.height, meanDiff: 255 };
  let maxDiff = 0, over2 = 0, any = 0, sum = 0;
  const img = diffOut ? new Uint8Array(a.data.length) : null;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    if (d > maxDiff) maxDiff = d;
    if (d > 2) over2++;
    if (d > 0) any++;
    sum += d;
    if (img) {
      const g = (a.data[i] + a.data[i + 1] + a.data[i + 2]) / 12;
      img[i] = d > 2 ? 255 : g;
      img[i + 1] = d > 2 ? 0 : g + (d > 0 ? 80 : 0);
      img[i + 2] = d > 2 ? 0 : g;
      img[i + 3] = 255;
    }
  }
  if (img && over2 > 0) writeFileSync(diffOut, encodePng(a.width, a.height, img));
  return { maxDiff, over2, anyDiff: any, meanDiff: sum / (a.width * a.height) };
}

// --- isolating proxy ---------------------------------------------------------------

/**
 * Serves the dev server through a local port that adds COOP/COEP headers, so
 * the page is cross-origin isolated and performance.now() ticks in 5 us steps
 * instead of 100 us. Everything the pages load is same-origin, so nothing else
 * changes. (Adding the headers through CDP's Fetch domain does not isolate.)
 */
async function startProxy(target) {
  const up = new URL(target);
  const server = createServer((req, res) => {
    const fwd = httpRequest(
      { host: up.hostname, port: up.port, path: req.url, method: req.method, headers: { ...req.headers, host: up.host } },
      (r) => {
        const headers = { ...r.headers, "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "cross-origin-resource-policy": "same-origin" };
        res.writeHead(r.statusCode ?? 502, headers);
        r.pipe(res);
      },
    );
    fwd.on("error", () => {
      res.statusCode = 502;
      res.end();
    });
    req.pipe(fwd);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

// --- Chromium + CDP ---------------------------------------------------------------

const BACKENDS = [
  { name: "angle-gl (GPU)", flags: ["--use-angle=gl", "--ignore-gpu-blocklist"] },
  { name: "angle-vulkan (GPU)", flags: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist"] },
  { name: "egl (GPU)", flags: ["--use-gl=egl", "--ignore-gpu-blocklist"] },
  { name: "swiftshader (CPU)", flags: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
];
/**
 * The lowend profile's: SwiftShader, Chromium's software GL, so filling
 * pixels costs CPU time the way it costs a weak GPU. Tried in order; the
 * renderer string has to name SwiftShader for one to count.
 */
const SLOW_BACKENDS = [
  { name: "swiftshader-angle", flags: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-gpu", "--ignore-gpu-blocklist"] },
  { name: "swiftshader-webgl", flags: ["--use-gl=angle", "--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader", "--enable-gpu"] },
  { name: "swiftshader (CPU)", flags: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
];

class Browser {
  static async launch(backendFlags, chrome = CHROME) {
    const dir = mkdtempSync(join(tmpdir(), "gd-bench-profile-"));
    const proc = spawn(
      chrome,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${dir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--autoplay-policy=no-user-gesture-required",
        "--mute-audio",
        "--enable-precise-memory-info",
        `--window-size=${W},${H}`,
        ...backendFlags,
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    const portFile = join(dir, "DevToolsActivePort");
    for (let i = 0; i < 200 && !existsSync(portFile); i++) await sleep(50);
    if (!existsSync(portFile)) {
      proc.kill("SIGKILL");
      throw new Error(`Chromium did not start: ${stderr.slice(-500)}`);
    }
    await sleep(50);
    const [port, path] = readFileSync(portFile, "utf8").split("\n");
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = rej;
    });
    const b = new Browser();
    b.proc = proc;
    b.dir = dir;
    b.ws = ws;
    ws.onmessage = (e) => b.onMessage(JSON.parse(e.data));
    return b;
  }

  nextId = 0;
  pending = new Map();
  listeners = [];

  onMessage(m) {
    if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`));
      else p.resolve(m.result);
      return;
    }
    for (const l of this.listeners) l(m);
  }

  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  on(fn) {
    this.listeners.push(fn);
    return () => (this.listeners = this.listeners.filter((l) => l !== fn));
  }

  async close() {
    try {
      await this.send("Browser.close");
    } catch {
      // already gone
    }
    await sleep(200);
    this.proc.kill("SIGKILL");
    try {
      rmSync(this.dir, { recursive: true, force: true });
    } catch {
      // the profile folder is temporary anyway
    }
  }
}

async function newPage(browser) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const page = {
    targetId,
    sessionId,
    send: (m, p) => browser.send(m, p, sessionId),
    async eval(expression) {
      const r = await browser.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    },
    close: () => browser.send("Target.closeTarget", { targetId }),
  };
  return page;
}

async function probeBackend(browser) {
  const page = await newPage(browser);
  try {
    return await page.eval(`(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return null;
      const d = gl.getExtension('WEBGL_debug_renderer_info');
      return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    })()`);
  } finally {
    await page.close();
  }
}

async function launchWithBackend(only, slow) {
  const all = slow ? SLOW_BACKENDS : BACKENDS;
  const list = only ? [...BACKENDS, ...SLOW_BACKENDS].filter((b, i, a) => b.name.startsWith(only) && a.findIndex((x) => x.name === b.name) === i) : all;
  for (const chrome of slow ? chromeCandidates() : [CHROME]) {
    if (!existsSync(chrome)) continue;
    for (const backend of list) {
      let browser;
      try {
        browser = await Browser.launch(backend.flags, chrome);
        const renderer = await probeBackend(browser);
        if (renderer && (!slow || only || /swiftshader/i.test(renderer))) {
          CHROME = chrome;
          return { browser, backend: backend.name, flags: backend.flags, renderer };
        }
        vlog(`${chrome} ${backend.name}: ${renderer ? `not SwiftShader (${renderer})` : "no WebGL2"}`);
      } catch (e) {
        vlog(`${chrome} ${backend.name}: ${e.message}`);
      }
      await browser?.close();
    }
  }
  throw new Error(slow ? "No Chromium here gives WebGL2 on SwiftShader (tried: " + chromeCandidates().join(", ") + "); pass --chrome." : "No Chromium backend gave WebGL2.");
}

// --- the injected page harness ---------------------------------------------------

/** Runs in the page before any of its scripts. `CFG` is replaced with the scenario's settings. */
function pageHarness(CFG) {
  const realNow = performance.now.bind(performance);
  const STEP = 1000 / 60;
  const B = (window.__bench = {
    cfg: CFG,
    frame: -1,
    released: false,
    done: false,
    error: null,
    readyAt: 0,
    firstFrameMs: 0,
    setLevelMs: 0,
    frames: [],
    captures: {},
    heap: [],
    gl: [],
    marks: [],
  });

  // index.html: a fresh save, with the run's settings, before the game reads
  // it. (One browser runs every pass, and the game writes its save as it goes.)
  if (CFG.kind !== "level") {
    try {
      localStorage.clear();
      if (CFG.settings) localStorage.setItem("gd:save", JSON.stringify({ version: 3, settings: CFG.settings }));
    } catch (e) {
      B.error = `could not write the save: ${e}`;
    }
  }

  // Virtual clock: fixed epoch, frozen until the first frame, 1/60 s a frame.
  let vnow = 1000;
  performance.now = () => vnow;

  // Seeded Math.random (mulberry32), reseeded at the first frame.
  let seed = CFG.seed >>> 0;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // requestAnimationFrame: queued here, run by the pump below.
  let queue = [];
  let nextId = 1;
  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.push({ id, cb });
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    queue = queue.filter((e) => e.id !== id);
  };

  // GL call counting (counting pass only): every WebGL2 method, by name.
  const glCounts = Object.create(null);
  let counting = false;
  if (CFG.countGL) {
    const proto = WebGL2RenderingContext.prototype;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d || typeof d.value !== "function" || name === "constructor") continue;
      const orig = d.value;
      proto[name] = function (...a) {
        if (counting) glCounts[name] = (glCounts[name] ?? 0) + 1;
        return orig.apply(this, a);
      };
    }
  }

  // Phase timers: wrap a method on an object so its time adds to acc[key].
  const acc = Object.create(null);
  function wrap(obj, method, key) {
    if (!obj || typeof obj[method] !== "function" || obj[method].__benchWrapped) return;
    const orig = obj[method];
    const w = function (...a) {
      const t = realNow();
      try {
        return orig.apply(this, a);
      } finally {
        acc[key] = (acc[key] ?? 0) + (realNow() - t);
      }
    };
    w.__benchWrapped = true;
    obj[method] = w;
  }

  const menuUp = () => window.gd?.stack?.top?.name === "menu" && !!window.gd.ui;
  let playStarted = false;
  let playOpened = false;

  /**
   * Real play: from the main menu, the level opened with the call the level
   * select's Play button makes (game.startLevel), or for an online level the
   * one its page makes once downloaded (game.startOnlineLevel, the level read
   * from test/levels as debug.html reads it), with test/macros/<id>.json in
   * the mod menu's macro player.
   */
  async function startPlay() {
    const gd = window.gd;
    const id = CFG.play.level;
    const { parseMacro } = await import("/src/debug/macro.ts");
    const res = await fetch(`/test/macros/${id}.json`, { cache: "no-store" });
    if (!res.ok) throw new Error(`no macro for level ${id}`);
    gd.mods.macro.macro = parseMacro(await res.text());
    if (!gd.mods.macro.play()) throw new Error("the macro player did not start");
    if (CFG.play.online) {
      const { loadLevel } = await import("/src/level/decode.ts");
      const [data, meta] = await Promise.all([fetch(`/test/levels/${id}.txt`), fetch(`/test/levels/${id}.json`)]);
      if (!data.ok || !meta.ok) throw new Error(`level ${id} is not saved in test/levels`);
      const raw = new TextDecoder("latin1").decode(new Uint8Array(await data.arrayBuffer()));
      const info = await meta.json();
      // The official track rather than the level's custom song: a custom song
      // would be fetched through the online servers. The sound does not touch
      // the simulation; the music volume is 0 anyway (see runPass).
      info.song = { kind: "official", index: 0 };
      await gd.startOnlineLevel(info, { ...(await loadLevel(raw)), capacity: info.capacity }, false);
    } else {
      await gd.startLevel(id, false);
    }
    playOpened = true;
  }

  function isReady() {
    if (CFG.kind === "level") return (window.__gd?.levelReady ?? 0) > 0;
    if (CFG.kind === "play") {
      if (!playStarted) {
        if (!menuUp()) return false;
        playStarted = true;
        startPlay().catch((e) => (B.error = String(e?.stack ?? e)));
        return false;
      }
      const gd = window.gd;
      return playOpened && !!gd.sim && gd.stack.top?.name === "play" && !gd.loading;
    }
    return menuUp();
  }

  function instrument() {
    if (CFG.kind === "level") {
      const g = window.__gd;
      wrap(g.scene, "tick", "sceneTick");
      wrap(g.scene, "update", "sceneUpdate");
      wrap(g.scene, "draw", "sceneDraw");
      const sim = g.sim;
      if (sim) wrap(sim, "step", "sim");
    } else if (CFG.kind === "play") {
      const g = window.gd;
      wrap(g.stack, "update", "uiUpdate");
      wrap(g.stack, "build", "uiBuild");
      wrap(g.ui, "draw", "uiDraw");
      wrap(g.scene, "tick", "sceneTick");
      wrap(g.scene, "update", "sceneUpdate");
      wrap(g.scene, "draw", "sceneDraw");
      if (g.sim) wrap(g.sim, "step", "sim");
    } else {
      const g = window.gd;
      wrap(g.stack, "update", "uiUpdate");
      wrap(g.stack, "build", "uiBuild");
      wrap(g.ui, "draw", "uiDraw");
      wrap(g.scene, "update", "sceneUpdate");
      wrap(g.scene, "draw", "sceneDraw");
    }
  }

  const port = new MessageChannel();
  let resume = null;
  port.port1.onmessage = () => resume?.();
  const yieldTask = () =>
    new Promise((r) => {
      resume = r;
      port.port2.postMessage(0);
    });

  // Physics fingerprint: every frame folds the run's tick and both players'
  // exact state (the doubles' bits) into a running FNV-1a hash, outside the
  // timed part. Any change in how the level plays changes it.
  const f64 = new Float64Array(1);
  const u32 = new Uint32Array(f64.buffer);
  let hash = 0x811c9dc5;
  const mix = (x) => {
    f64[0] = +x;
    for (let i = 0; i < 2; i++) {
      hash ^= u32[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  };
  const FIELDS = ["x", "y", "yVel", "xVel", "rotation", "mode", "speed", "dead", "finished", "onGround"];
  const liveSim = () => (CFG.kind === "play" ? window.gd?.sim : window.__gd?.sim);
  function fingerprint() {
    const sim = liveSim();
    if (!sim) return;
    mix(sim.tick);
    for (const st of [sim.state, sim.state2]) {
      if (!st) continue;
      for (const k of FIELDS) {
        const v = st[k];
        mix(typeof v === "string" ? v.length * 31 + v.charCodeAt(0) : v === true ? 1 : v === false ? 0 : v ?? -1);
      }
    }
    B.hash = hash;
  }

  const glCanvas = () => document.getElementById("gl");
  let glCtx = null;
  const pixel = new Uint8Array(4);
  const frameJs = CFG.frameJs ? new Function(CFG.frameJs) : null;

  /**
   * Waits for the frame's GPU work. "finish": gl.finish(). "readpixels":
   * that, then one pixel of the drawing buffer read back, which cannot return
   * before the frame is really drawn (a software GL or a driver may let finish
   * return early).
   */
  function sync() {
    const gl = (glCtx ??= glCanvas()?.getContext("webgl2") ?? null);
    if (!gl) return;
    gl.finish();
    if (CFG.sync !== "readpixels") return;
    const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    if (bound) gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    if (bound) gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound);
  }

  async function pump() {
    const captures = new Set(CFG.captures);
    for (let f = 0; f < CFG.frames; f++) {
      B.frame = f;
      vnow += STEP;
      if (f === 0) seed = CFG.seed >>> 0;
      if (CFG.kind !== "menu") instrument(); // a restart makes a new sim
      if (frameJs) frameJs();
      for (const k in acc) acc[k] = 0;
      const cbs = queue;
      queue = [];
      if (CFG.countGL) {
        for (const k in glCounts) delete glCounts[k];
        counting = true;
      }
      const t0 = realNow();
      for (const e of cbs) e.cb(vnow);
      const t1 = realNow();
      counting = false;
      sync();
      const t2 = realNow();
      const row = { f, js: t1 - t0, gpu: t2 - t1, frame: t2 - t0 };
      for (const k in acc) row[k] = acc[k];
      B.frames.push(row);
      if (CFG.countGL) B.gl.push({ ...glCounts });
      if (CFG.kind !== "menu") fingerprint();
      if (f === 0) B.firstFrameMs = realNow();
      if (captures.has(f)) {
        const c = glCanvas();
        B.captures[f] = { png: c.toDataURL("image/png"), tick: CFG.kind !== "menu" ? (liveSim()?.tick ?? null) : null, hash: B.hash ?? null, w: c.width, h: c.height };
      }
      if (CFG.marks && (f === 0 || f === CFG.frames - 1)) performance.mark(`bench-${f === 0 ? "start" : "end"}`);
      await yieldTask();
    }
    B.done = true;
  }

  const poll = setInterval(() => {
    try {
      if (!isReady()) return;
      clearInterval(poll);
      B.readyAt = realNow();
      if (CFG.kind === "level") {
        const hb = document.getElementById("hitboxes");
        if (hb) hb.checked = false;
      }
      instrument();
      if (CFG.setupJs) new Function(CFG.setupJs)();
      B.released = true;
      // Give whatever the ready state kicked off a moment to land, so the
      // first frames do not depend on how fast the machine is.
      setTimeout(() => pump().catch((e) => (B.error = String(e?.stack ?? e))), CFG.settleMs);
    } catch (e) {
      B.error = String(e?.stack ?? e);
      clearInterval(poll);
    }
  }, 2);
}

// --- running a scenario -------------------------------------------------------------

async function runPass(browser, sc, dpr, opts) {
  const page = await newPage(browser);
  try {
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: dpr, mobile: false });
    if (CPU !== 1) await page.send("Emulation.setCPUThrottlingRate", { rate: CPU });
    // The save the page boots with: the defaults, plus --settings. Real play
    // also turns the sound down, since the music's beat pulses the picture by
    // what the sound card happens to have played, which no two runs share.
    // It has no other effect: the simulation never reads the sound.
    const settings = sc.kind === "play" ? { musicVolume: 0, sfxVolume: 0, ...(SETTINGS ?? {}) } : SETTINGS;
    const cfg = { kind: sc.kind, play: sc.play ?? null, frames: sc.frames, captures: sc.captures, seed: 12345, countGL: !!opts.count, marks: !!opts.count, settleMs: 300, settings, setupJs: SETUP_JS, frameJs: FRAME_JS, sync: SYNC };
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${pageHarness.toString()})(${JSON.stringify(cfg)});` });
    const errors = [];
    const off = browser.on((m) => {
      if (m.sessionId !== page.sessionId) return;
      if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    });

    let traceEvents = null;
    let traceDone = null;
    if (opts.count) {
      traceEvents = [];
      traceDone = new Promise((res) => {
        const offT = browser.on((m) => {
          if (m.method === "Tracing.dataCollected") traceEvents.push(...m.params.value);
          if (m.method === "Tracing.tracingComplete") {
            offT();
            res();
          }
        });
      });
      await browser.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "blink.user_timing", "v8"], excludedCategories: ["*"] }, transferMode: "ReportEvents" });
    }

    const t0 = Date.now();
    await page.send("Page.navigate", { url: opts.origin + sc.url });
    const limit = t0 + Number(arg("timeout", PROFILES[PROFILE].timeoutMs));
    let st;
    for (;;) {
      st = await page.eval(`({ released: !!window.__bench?.released, done: !!window.__bench?.done, frame: window.__bench?.frame ?? -1, error: window.__bench?.error ?? null })`).catch(() => null);
      if (st?.error) throw new Error(st.error);
      if (st?.done) break;
      if (Date.now() > limit) throw new Error(`${sc.name}: timed out (frame ${st?.frame}, released ${st?.released}); page errors: ${errors.slice(0, 3).join(" | ")}`);
      await sleep(st?.released ? 200 : 50);
    }
    const wallMs = Date.now() - t0;
    const heap = await page.send("Runtime.getHeapUsage").catch(() => null);
    const result = await page.eval(`(() => {
      const B = window.__bench;
      const g = window.__gd ?? window.gd;
      const list = g?.scene?.list;
      return { frames: B.frames, gl: B.gl, captures: B.captures, readyAt: B.readyAt, firstFrameAt: B.firstFrameMs, isolated: self.crossOriginIsolated, physicsHash: B.hash ?? null,
        endTick: g?.sim?.tick ?? null, dead: g?.sim?.state?.dead ?? null, finished: g?.sim?.state?.finished ?? null,
        attempt: window.gd?.run?.attempt ?? null,
        drawList: list?.stats ? { ...list.stats, dynamicRun: list.dynamic?.length ?? null, hasLive: !!g.scene.live } : null,
        canvas: (() => { const c = document.getElementById('gl'); return c ? [c.width, c.height] : null; })() };
    })()`);
    let gc = null;
    if (opts.count) {
      await browser.send("Tracing.end");
      await traceDone;
      gc = countGc(traceEvents);
    }
    off();
    return { ...result, wallMs, errors, gc, heapEnd: heap };
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** GC events between the bench-start and bench-end marks of the trace. */
function countGc(events) {
  const mark = (name) => events.find((e) => e.name === name && (e.cat ?? "").includes("blink.user_timing"))?.ts;
  const start = mark("bench-start") ?? -Infinity;
  const end = mark("bench-end") ?? Infinity;
  const out = { minor: 0, major: 0, minorMs: 0, majorMs: 0, freedMB: 0 };
  for (const e of events) {
    if (e.ts < start || e.ts > end || e.ph !== "X") continue;
    const n = e.name;
    if (n === "MinorGC" || n === "MajorGC") {
      const kind = n === "MinorGC" ? "minor" : "major";
      out[kind]++;
      out[`${kind}Ms`] += (e.dur ?? 0) / 1000;
      const a = e.args ?? {};
      const before = a.usedHeapSizeBefore ?? a.data?.usedHeapSizeBefore;
      const after = a.usedHeapSizeAfter ?? a.data?.usedHeapSizeAfter;
      if (before !== undefined && after !== undefined) out.freedMB += (before - after) / 1048576;
    }
  }
  out.window = { start, end };
  return out;
}

function summarize(sc, timing, count) {
  const fr = timing.frames.filter((r) => r.f >= (sc.warm ?? 0));
  const keys = [...new Set(fr.flatMap((r) => Object.keys(r)))].filter((k) => k !== "f");
  const phases = {};
  for (const k of keys) phases[k] = stats(fr.map((r) => r[k] ?? 0));
  // Garbage made per frame: what the GCs during the counting pass freed.
  const gcFreed = count?.gc ? count.gc.freedMB * 1024 : null;
  const glPerFrame = {};
  let draws = [], calls = [];
  if (count?.gl?.length) {
    for (const g of count.gl) {
      let total = 0, d = 0;
      for (const [k, v] of Object.entries(g)) {
        total += v;
        if (k.startsWith("draw")) d += v;
        glPerFrame[k] = (glPerFrame[k] ?? 0) + v;
      }
      calls.push(total);
      draws.push(d);
    }
    for (const k of Object.keys(glPerFrame)) glPerFrame[k] = +(glPerFrame[k] / count.gl.length).toFixed(2);
  }
  const top = Object.fromEntries(Object.entries(glPerFrame).sort((a, b) => b[1] - a[1]).slice(0, 25));
  return {
    name: sc.name,
    frames: fr.length,
    loadMs: timing.readyAt,
    firstFrameMs: timing.firstFrameAt,
    wallMs: timing.wallMs,
    endTick: timing.endTick,
    physicsHash: timing.physicsHash,
    physicsDeterministic: count ? timing.physicsHash === count.physicsHash : null,
    warmFrames: sc.warm ?? 0,
    dead: timing.dead,
    finished: timing.finished,
    canvas: timing.canvas,
    longFrames: { over8: fr.filter((r) => r.js > 8).length, over16: fr.filter((r) => r.js > 16.7).length, over33: fr.filter((r) => r.js > 33.3).length },
    // Whole frames (js + the GPU wait) over a 60 Hz and a 30 Hz budget.
    longWholeFrames: { over16: fr.filter((r) => (r.frame ?? r.js + r.gpu) > 16.7).length, over33: fr.filter((r) => (r.frame ?? r.js + r.gpu) > 33.3).length },
    attempt: timing.attempt ?? null,
    drawList: timing.drawList ?? null,
    phases,
    heap: { endUsedMB: timing.heapEnd ? timing.heapEnd.usedSize / 1048576 : null, garbageKBPerFrame: gcFreed === null ? null : gcFreed / Math.max(1, fr.length) },
    timerIsolated: timing.isolated,
    gc: count?.gc ?? null,
    gl: count?.gl?.length ? { callsPerFrame: stats(calls), drawsPerFrame: stats(draws), byName: top } : null,
    errors: [...new Set([...(timing.errors ?? []), ...(count?.errors ?? [])])].slice(0, 10),
  };
}

function savePng(dir, dataUrl) {
  writeFileSync(dir, Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
}

async function runScenario(browser, sc, dpr, outDir, origin) {
  const tag = `${sc.name}@${dpr}x`;
  const timings = [];
  for (let r = 0; r < REPEAT; r++) {
    process.stdout.write(`  ${tag}: timing pass${REPEAT > 1 ? ` ${r + 1}/${REPEAT}` : ""}… `);
    const t = await runPass(browser, sc, dpr, { origin });
    log(`${t.frames.length} frames, ${(t.wallMs / 1000).toFixed(1)} s`);
    timings.push(t);
  }
  let c = null;
  if (COUNT) {
    process.stdout.write(`  ${tag}: counting pass… `);
    c = await runPass(browser, sc, dpr, { count: true, origin });
    log(`${(c.wallMs / 1000).toFixed(1)} s`);
  }
  // With repeats, the timing pass whose average frame is the median one is kept.
  timings.sort((a, b) => stats(a.frames.map((x) => x.js)).avg - stats(b.frames.map((x) => x.js)).avg);
  const timing = timings[Math.floor(timings.length / 2)];
  const sum = summarize(sc, timing, c);
  if (REPEAT > 1) sum.repeatAvgJs = timings.map((t) => stats(t.frames.map((x) => x.js)).avg);
  // Reference frames: the timing pass's are kept; the counting pass's are the
  // determinism check (same frame, same tick, drawn by a second page load).
  const dir = join(outDir, "frames");
  mkdirSync(dir, { recursive: true });
  sum.captures = [];
  for (const f of sc.captures) {
    const a = timing.captures[f];
    const b = c?.captures[f];
    if (!a) continue;
    const file = `${sc.name}@${dpr}x-f${String(f).padStart(5, "0")}.png`;
    savePng(join(dir, file), a.png);
    let det = null;
    if (b) {
      const tmp = join(dir, `.det-${file}`);
      savePng(tmp, b.png);
      det = diffPng(join(dir, file), tmp, null);
      det.sameTick = a.tick === b.tick;
      rmSync(tmp);
    }
    sum.captures.push({ frame: f, tick: a.tick, hash: a.hash, file, size: [a.w, a.h], determinism: det, deterministic: det ? det.maxDiff === 0 && det.sameTick : null });
  }
  sum.dpr = dpr;
  return sum;
}

// --- reporting ---------------------------------------------------------------------

const f2 = (x) => (x === undefined || x === null ? "-" : Number(x).toFixed(2));

function printSummary(results) {
  log("");
  log("scenario               frames  load ms  js avg   p50    p95    p99    max   | sim    tick   upd    draw  | gpu avg | frame avg  p95   >33ms | >16ms | garb KB/f   GCs(min/maj)  draws/f  gl calls/f");
  for (const r of results) {
    const p = r.phases;
    const g = (k, s = "avg") => f2(p[k]?.[s]);
    log(
      `${`${r.name}@${r.dpr}x`.padEnd(22)} ${String(r.frames).padStart(6)} ${f2(r.loadMs).padStart(8)} ${g("js").padStart(6)} ${g("js", "p50").padStart(6)} ${g("js", "p95").padStart(6)} ${g("js", "p99").padStart(6)} ${g("js", "max").padStart(6)} | ${g("sim").padStart(6)} ${g("sceneTick").padStart(6)} ${(r.name === "menu" ? g("uiDraw") : g("sceneUpdate")).padStart(6)} ${g("sceneDraw").padStart(6)} | ${g("gpu").padStart(7)} | ${g("frame").padStart(9)} ${g("frame", "p95").padStart(6)} ${String(r.longWholeFrames?.over33 ?? "-").padStart(6)} | ${String(r.longFrames.over16).padStart(5)} | ${f2(r.heap.garbageKBPerFrame).padStart(10)}  ${r.gc ? `${r.gc.minor}/${r.gc.major}` : "-"}`.padEnd(0) +
        `${"".padStart(Math.max(0, 14 - (r.gc ? `${r.gc.minor}/${r.gc.major}`.length : 1)))}${f2(r.gl?.drawsPerFrame.avg).padStart(7)}  ${f2(r.gl?.callsPerFrame.avg).padStart(9)}`,
    );
  }
  log(`(ms per frame; sim = sim.step, tick = scene.tick, upd = scene.update (menu: ui.draw), draw = scene.draw; gpu = ${SYNC === "readpixels" ? "gl.finish + a 1-pixel readPixels" : "gl.finish"} after the frame; frame = js + gpu, >33ms counts whole frames over 33.3 ms)`);
  for (const r of results) {
    const d = r.drawList;
    if (d) log(`  ${`${r.name}@${r.dpr}x`.padEnd(22)} draw list: ${d.sprites} sprites, ${d.dynamic} dynamic (culled where they are, not where they were built), live scene ${d.hasLive ? "yes" : "no"}${r.attempt !== null ? `; attempt ${r.attempt}` : ""}; end tick ${r.endTick}, finished ${r.finished}, dead ${r.dead}`);
  }
  const physNondet = results.filter((r) => r.physicsHash !== null && r.physicsHash !== undefined && r.physicsDeterministic === false).map((r) => `${r.name}@${r.dpr}x`);
  if (physNondet.length) log(`Physics hash differed between the two loads: ${physNondet.join(", ")}`);
  if (!COUNT) log("(no counting pass: no GL call counts, GC trace or second-load determinism check; --count adds it)");
  const nondet = results.flatMap((r) => r.captures.filter((c) => c.deterministic === false).map((c) => `${r.name}@${r.dpr}x f${c.frame} (max diff ${c.determinism.maxDiff}, ${c.determinism.over2} px >2${c.determinism.sameTick ? "" : ", tick differs"})`));
  log(nondet.length ? `Not deterministic between two loads: ${nondet.join("; ")}` : "Every reference frame drew identically on both loads.");
}

function pct(a, b) {
  if (!a) return "-";
  const d = ((b - a) / a) * 100;
  return `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`;
}

function printCompare(base, cur, outDir, baseDir) {
  let gameplayChanged = 0;
  log("");
  log("before/after (ms per frame, lower is better)");
  log("scenario               metric            before    after    change");
  const rows = [
    ["js avg", (r) => r.phases.js?.avg],
    ["js p50", (r) => r.phases.js?.p50],
    ["js p95", (r) => r.phases.js?.p95],
    ["js p99", (r) => r.phases.js?.p99],
    ["sim step", (r) => r.phases.sim?.avg],
    ["scene.tick", (r) => r.phases.sceneTick?.avg],
    ["scene.update", (r) => r.phases.sceneUpdate?.avg],
    ["scene.draw", (r) => r.phases.sceneDraw?.avg],
    ["ui.draw", (r) => r.phases.uiDraw?.avg],
    ["gpu (sync)", (r) => r.phases.gpu?.avg],
    ["frame avg", (r) => r.phases.frame?.avg],
    ["frame p95", (r) => r.phases.frame?.p95],
    ["load ms", (r) => r.loadMs],
    ["garbage KB/frame", (r) => r.heap.garbageKBPerFrame],
    ["heap used MB (end)", (r) => r.heap.endUsedMB],
    ["minor GCs", (r) => r.gc?.minor],
    ["major GCs", (r) => r.gc?.major],
    ["draws/frame", (r) => r.gl?.drawsPerFrame.avg],
    ["gl calls/frame", (r) => r.gl?.callsPerFrame.avg],
  ];
  for (const c of cur.results) {
    const b = base.results.find((x) => x.name === c.name && x.dpr === c.dpr);
    if (!b) continue;
    for (const [label, get] of rows) {
      const x = get(b), y = get(c);
      if ((x === undefined || x === null) && (y === undefined || y === null)) continue;
      log(`${`${c.name}@${c.dpr}x`.padEnd(22)} ${label.padEnd(16)} ${f2(x).padStart(8)} ${f2(y).padStart(8)}   ${pct(x, y)}`);
    }
    if (b.endTick !== c.endTick || b.finished !== c.finished || b.dead !== c.dead || b.physicsHash !== c.physicsHash) {
      log(`${`${c.name}@${c.dpr}x`.padEnd(22)} GAMEPLAY CHANGED: end tick ${b.endTick} -> ${c.endTick}, finished ${b.finished} -> ${c.finished}, dead ${b.dead} -> ${c.dead}, physics hash ${b.physicsHash} -> ${c.physicsHash}`);
      gameplayChanged++;
    }
  }
  log("");
  log("reference frames vs baseline (max channel diff, pixels differing by >2, pixels differing at all)");
  let bad = 0;
  const diffDir = join(outDir, "diffs");
  mkdirSync(diffDir, { recursive: true });
  for (const c of cur.results) {
    const b = base.results.find((x) => x.name === c.name && x.dpr === c.dpr);
    if (!b) continue;
    for (const cap of c.captures) {
      const bc = b.captures.find((x) => x.frame === cap.frame);
      if (!bc) continue;
      const d = diffPng(join(baseDir, "frames", bc.file), join(outDir, "frames", cap.file), join(diffDir, cap.file));
      const flaky = bc.deterministic === false || cap.deterministic === false;
      const ok = d.maxDiff <= 2 && bc.tick === cap.tick && (bc.hash ?? null) === (cap.hash ?? null);
      if (!ok && !flaky) bad++;
      log(
        `${cap.file.padEnd(40)} max ${String(d.maxDiff).padStart(3)}  >2: ${String(d.over2).padStart(7)}  any: ${String(d.anyDiff ?? "-").padStart(7)}  ${bc.tick !== cap.tick ? `tick ${bc.tick}->${cap.tick} ` : ""}${ok ? "same" : flaky ? "DIFFERS (frame not deterministic in one of the runs; ignore)" : `DIFFERS -> ${join(diffDir, cap.file)}`}`,
      );
    }
  }
  log(bad ? `${bad} reference frame(s) changed.` : "Every deterministic reference frame matches the baseline (max channel diff <= 2).");
  log(gameplayChanged ? `${gameplayChanged} scenario(s) played differently.` : "Gameplay identical: same physics hash (every player state of every frame) and end state in every level.");
  return { bad, gameplayChanged };
}

// --- main ------------------------------------------------------------------------------

async function main() {
  let base = null;
  if (COMPARE) {
    base = JSON.parse(readFileSync(join(COMPARE, "results.json"), "utf8"));
    PROFILE = base.config.profile ?? "normal";
  }
  const prof = PROFILES[PROFILE];
  if (!prof) throw new Error(`--profile is normal or lowend, not ${PROFILE}`);
  const size = String(arg("size", `${prof.width}x${prof.height}`)).split("x").map(Number);
  W = size[0];
  H = size[1];
  CPU = Number(arg("cpu", prof.cpu)) || 1;
  SYNC = String(arg("sync", prof.sync));
  COUNT = arg("no-count", false) ? false : arg("count", false) ? true : prof.count;
  let scenarios = SCENARIOS;
  let dprs = arg("dpr", null) ? String(arg("dpr")).split(",").map(Number).filter((x) => x > 0) : prof.dprs;
  let dpr2Only = ["menu", "grief", "play-grief"]; // the 2x run covers these; the rest at 1x only
  if (PROFILE === "lowend") {
    // Its own short runs, every one at its devicePixelRatio.
    scenarios = SCENARIOS.filter((s) => LOWEND_SCENARIOS.includes(s.name)).map(({ at2x, lowend, ...s }) => ({ ...s, ...lowend }));
    dpr2Only = scenarios.map((s) => s.name);
  }
  if (COMPARE) {
    // Same scenarios, frames, captures, sizes and machine as the baseline.
    scenarios = base.config.scenarios;
    dprs = [...new Set(base.results.map((r) => r.dpr))];
    dpr2Only = base.config.dpr2Only;
    if (base.config.width) [W, H] = [base.config.width, base.config.height];
    if (base.config.cpu) CPU = base.config.cpu;
    if (base.config.sync) SYNC = base.config.sync;
    if (base.config.count !== undefined && !arg("count", false) && !arg("no-count", false)) COUNT = base.config.count;
    if (!arg("chrome", null) && base.config.chrome && existsSync(base.config.chrome)) CHROME = base.config.chrome;
    if (arg("repeat", null) === null && base.config.repeat) REPEAT = base.config.repeat;
    const theirs = JSON.stringify({ settings: base.config.settings ?? null, setupJs: base.config.setupJs ?? null, frameJs: base.config.frameJs ?? null });
    const ours = JSON.stringify({ settings: SETTINGS, setupJs: SETUP_JS, frameJs: FRAME_JS });
    if (theirs !== ours) log(`Baseline ran with ${theirs}; this run with ${ours}.`);
  }
  const only = arg("only", null);
  if (only) scenarios = scenarios.filter((s) => String(only).split(",").includes(s.name));
  if (arg("frames", null)) scenarios = scenarios.map((s) => ({ ...s, frames: Number(arg("frames")), captures: s.captures.filter((c) => c < Number(arg("frames"))) }));
  if (arg("captures", null)) {
    const want = String(arg("captures")).split(",").map(Number).filter((x) => Number.isInteger(x) && x >= 0);
    scenarios = scenarios.map(({ at2x, ...s }) => ({ ...s, captures: want.filter((c) => c < s.frames) }));
  }

  try {
    const r = await fetch(BASE_URL + "/debug.html");
    if (!r.ok) throw new Error(String(r.status));
  } catch (e) {
    throw new Error(`The dev server is not answering at ${BASE_URL} (npm run dev): ${e.message}`);
  }

  mkdirSync(OUT, { recursive: true });
  const started = Date.now();
  const proxy = arg("no-isolate", false) ? null : await startProxy(BASE_URL);
  const origin = proxy?.origin ?? BASE_URL;
  const { browser, backend, renderer, flags } = await launchWithBackend(arg("backend", null), PROFILE === "lowend");
  log(`Chromium backend: ${backend} — ${renderer}`);
  log(`Profile ${PROFILE}: ${W}x${H} at devicePixelRatio ${dprs.join(", ")}, CPU ${CPU}x slower, GPU wait by ${SYNC}${SETTINGS ? `; settings ${JSON.stringify(SETTINGS)}` : ""}${SETUP_JS ? `; setup-js ${SETUP_JS}` : ""}${FRAME_JS ? `; frame-js ${FRAME_JS}` : ""}`);
  log(`Writing to ${OUT}`);
  const results = [];
  try {
    for (const dpr of dprs) {
      for (const sc of scenarios) {
        if (dpr !== 1 && !dpr2Only.includes(sc.name)) continue;
        results.push(await runScenario(browser, dpr !== 1 && sc.at2x ? { ...sc, ...sc.at2x } : sc, dpr, OUT, origin));
      }
    }
  } finally {
    await browser.close();
    proxy?.close();
  }
  const out = {
    when: new Date().toISOString(),
    totalSeconds: (Date.now() - started) / 1000,
    config: { url: BASE_URL, profile: PROFILE, width: W, height: H, cpu: CPU, sync: SYNC, count: COUNT, dprs, dpr2Only, repeat: REPEAT, backend, renderer, flags, chrome: CHROME, settings: SETTINGS, setupJs: SETUP_JS, frameJs: FRAME_JS, scenarios },
    results,
  };
  writeFileSync(join(OUT, "results.json"), JSON.stringify(out, null, 1));
  printSummary(results);
  log(`\nTook ${out.totalSeconds.toFixed(0)} s. Results: ${join(OUT, "results.json")}`);
  if (base) {
    if (base.config.renderer !== renderer) log(`Note: baseline ran on "${base.config.renderer}", this run on "${renderer}".`);
    const { bad, gameplayChanged } = printCompare(base, out, OUT, resolve(COMPARE));
    if (gameplayChanged) process.exitCode = 3;
    else if (bad) process.exitCode = 2;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
