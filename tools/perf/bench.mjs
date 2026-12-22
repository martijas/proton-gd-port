#!/usr/bin/env node
// Performance benchmark for the port, driven over the Chrome DevTools Protocol.
//
//   node tools/perf/bench.mjs [--out <dir>] [--only menu,grief] [--dpr 1,2]
//   node tools/perf/bench.mjs --compare <baselineDir> [--out <dir>]
//
// Needs the dev server (npm run dev, port 5199; --url to change) and a
// Chromium (--chrome, default /usr/bin/chromium). No npm dependencies.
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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
const CHROME = String(arg("chrome", "/usr/bin/chromium"));
const OUT = resolve(String(arg("out", join(tmpdir(), "gd-perf", new Date().toISOString().replace(/[:.]/g, "-")))));
const VERBOSE = Boolean(arg("verbose", false));
let REPEAT = Math.max(1, Number(arg("repeat", 1)) || 1);

const W = 1280;
const H = 720;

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
  { name: "grief", url: "/debug.html?level=149992717&macro=1", kind: "level", frames: 1500, captures: [300, 900, 1499], at2x: { frames: 600, captures: [300, 599] } },
];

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

class Browser {
  static async launch(backendFlags) {
    const dir = mkdtempSync(join(tmpdir(), "gd-bench-profile-"));
    const proc = spawn(
      CHROME,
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

async function launchWithBackend(only) {
  const list = only ? BACKENDS.filter((b) => b.name.startsWith(only)) : BACKENDS;
  for (const backend of list) {
    let browser;
    try {
      browser = await Browser.launch(backend.flags);
      const renderer = await probeBackend(browser);
      if (renderer) return { browser, backend: backend.name, flags: backend.flags, renderer };
      vlog(`${backend.name}: no WebGL2`);
    } catch (e) {
      vlog(`${backend.name}: ${e.message}`);
    }
    await browser?.close();
  }
  throw new Error("No Chromium backend gave WebGL2.");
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

  function isReady() {
    if (CFG.kind === "level") return (window.__gd?.levelReady ?? 0) > 0;
    return window.gd?.stack?.top?.name === "menu" && !!window.gd.ui;
  }

  function instrument() {
    if (CFG.kind === "level") {
      const g = window.__gd;
      wrap(g.scene, "tick", "sceneTick");
      wrap(g.scene, "update", "sceneUpdate");
      wrap(g.scene, "draw", "sceneDraw");
      const sim = g.sim;
      if (sim) wrap(sim, "step", "sim");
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
  function fingerprint() {
    const sim = window.__gd?.sim;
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

  async function pump() {
    const captures = new Set(CFG.captures);
    for (let f = 0; f < CFG.frames; f++) {
      B.frame = f;
      vnow += STEP;
      if (f === 0) seed = CFG.seed >>> 0;
      if (CFG.kind === "level") instrument(); // a restart makes a new sim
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
      glCtx ??= glCanvas()?.getContext("webgl2") ?? null;
      glCtx?.finish();
      const t2 = realNow();
      const row = { f, js: t1 - t0, gpu: t2 - t1 };
      for (const k in acc) row[k] = acc[k];
      B.frames.push(row);
      if (CFG.countGL) B.gl.push({ ...glCounts });
      if (CFG.kind === "level") fingerprint();
      if (f === 0) B.firstFrameMs = realNow();
      if (captures.has(f)) {
        const c = glCanvas();
        const g = CFG.kind === "level" ? window.__gd : null;
        B.captures[f] = { png: c.toDataURL("image/png"), tick: g?.sim?.tick ?? null, hash: B.hash ?? null, w: c.width, h: c.height };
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
    // A fresh profile, so the save the main menu reads is the default one.
    const cfg = { kind: sc.kind, frames: sc.frames, captures: sc.captures, seed: 12345, countGL: !!opts.count, marks: !!opts.count, settleMs: 300 };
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
    const limit = t0 + (opts.timeoutMs ?? Number(arg("timeout", 120000)));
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
      const g = window.__gd;
      return { frames: B.frames, gl: B.gl, captures: B.captures, readyAt: B.readyAt, firstFrameAt: B.firstFrameMs, isolated: self.crossOriginIsolated, physicsHash: B.hash ?? null,
        endTick: g?.sim?.tick ?? null, dead: g?.sim?.state?.dead ?? null, finished: g?.sim?.state?.finished ?? null,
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
  const fr = timing.frames;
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
    physicsDeterministic: timing.physicsHash === count?.physicsHash,
    dead: timing.dead,
    finished: timing.finished,
    canvas: timing.canvas,
    longFrames: { over8: fr.filter((r) => r.js > 8).length, over16: fr.filter((r) => r.js > 16.7).length, over33: fr.filter((r) => r.js > 33.3).length },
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
  process.stdout.write(`  ${tag}: counting pass… `);
  const c = await runPass(browser, sc, dpr, { count: true, origin });
  log(`${(c.wallMs / 1000).toFixed(1)} s`);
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
    const b = c.captures[f];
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
  log("scenario            frames  load ms  js avg   p50    p95    p99    max   | sim    tick   upd    draw  | gpu avg | >16ms | garb KB/f   GCs(min/maj)  draws/f  gl calls/f");
  for (const r of results) {
    const p = r.phases;
    const g = (k, s = "avg") => f2(p[k]?.[s]);
    log(
      `${`${r.name}@${r.dpr}x`.padEnd(19)} ${String(r.frames).padStart(6)} ${f2(r.loadMs).padStart(8)} ${g("js").padStart(6)} ${g("js", "p50").padStart(6)} ${g("js", "p95").padStart(6)} ${g("js", "p99").padStart(6)} ${g("js", "max").padStart(6)} | ${g("sim").padStart(6)} ${g("sceneTick").padStart(6)} ${(r.name === "menu" ? g("uiDraw") : g("sceneUpdate")).padStart(6)} ${g("sceneDraw").padStart(6)} | ${g("gpu").padStart(7)} | ${String(r.longFrames.over16).padStart(5)} | ${f2(r.heap.garbageKBPerFrame).padStart(10)}  ${r.gc ? `${r.gc.minor}/${r.gc.major}` : "-"}`.padEnd(0) +
        `${"".padStart(Math.max(0, 14 - (r.gc ? `${r.gc.minor}/${r.gc.major}`.length : 1)))}${f2(r.gl?.drawsPerFrame.avg).padStart(7)}  ${f2(r.gl?.callsPerFrame.avg).padStart(9)}`,
    );
  }
  log("(ms per frame; sim = sim.step, tick = scene.tick, upd = scene.update (menu: ui.draw), draw = scene.draw; gpu = gl.finish after the frame)");
  const physNondet = results.filter((r) => r.physicsHash !== null && r.physicsHash !== undefined && !r.physicsDeterministic).map((r) => `${r.name}@${r.dpr}x`);
  if (physNondet.length) log(`Physics hash differed between the two loads: ${physNondet.join(", ")}`);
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
  log("scenario            metric            before    after    change");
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
    ["gpu (finish)", (r) => r.phases.gpu?.avg],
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
      log(`${`${c.name}@${c.dpr}x`.padEnd(19)} ${label.padEnd(16)} ${f2(x).padStart(8)} ${f2(y).padStart(8)}   ${pct(x, y)}`);
    }
    if (b.endTick !== c.endTick || b.finished !== c.finished || b.dead !== c.dead || b.physicsHash !== c.physicsHash) {
      log(`${`${c.name}@${c.dpr}x`.padEnd(19)} GAMEPLAY CHANGED: end tick ${b.endTick} -> ${c.endTick}, finished ${b.finished} -> ${c.finished}, dead ${b.dead} -> ${c.dead}, physics hash ${b.physicsHash} -> ${c.physicsHash}`);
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
        `${cap.file.padEnd(36)} max ${String(d.maxDiff).padStart(3)}  >2: ${String(d.over2).padStart(7)}  any: ${String(d.anyDiff ?? "-").padStart(7)}  ${bc.tick !== cap.tick ? `tick ${bc.tick}->${cap.tick} ` : ""}${ok ? "same" : flaky ? "DIFFERS (frame not deterministic in one of the runs; ignore)" : `DIFFERS -> ${join(diffDir, cap.file)}`}`,
      );
    }
  }
  log(bad ? `${bad} reference frame(s) changed.` : "Every deterministic reference frame matches the baseline (max channel diff <= 2).");
  log(gameplayChanged ? `${gameplayChanged} scenario(s) played differently.` : "Gameplay identical: same physics hash (every player state of every frame) and end state in every level.");
  return bad + gameplayChanged;
}

// --- main ------------------------------------------------------------------------------

async function main() {
  let base = null;
  let scenarios = SCENARIOS;
  let dprs = String(arg("dpr", "1,2")).split(",").map(Number).filter((x) => x > 0);
  let dpr2Only = ["menu", "grief"]; // the 2x run covers these; the rest at 1x only
  if (COMPARE) {
    base = JSON.parse(readFileSync(join(COMPARE, "results.json"), "utf8"));
    // Same scenarios, frames, captures and sizes as the baseline.
    scenarios = base.config.scenarios;
    dprs = [...new Set(base.results.map((r) => r.dpr))];
    dpr2Only = base.config.dpr2Only;
    if (arg("repeat", null) === null && base.config.repeat) REPEAT = base.config.repeat;
  }
  const only = arg("only", null);
  if (only) scenarios = scenarios.filter((s) => String(only).split(",").includes(s.name));
  if (arg("frames", null)) scenarios = scenarios.map((s) => ({ ...s, frames: Number(arg("frames")), captures: s.captures.filter((c) => c < Number(arg("frames"))) }));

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
  const { browser, backend, renderer, flags } = await launchWithBackend(arg("backend", null));
  log(`Chromium backend: ${backend} — ${renderer}`);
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
    config: { url: BASE_URL, width: W, height: H, dprs, dpr2Only, repeat: REPEAT, backend, renderer, flags, chrome: CHROME, scenarios },
    results,
  };
  writeFileSync(join(OUT, "results.json"), JSON.stringify(out, null, 1));
  printSummary(results);
  log(`\nTook ${out.totalSeconds.toFixed(0)} s. Results: ${join(OUT, "results.json")}`);
  if (base) {
    if (base.config.renderer !== renderer) log(`Note: baseline ran on "${base.config.renderer}", this run on "${renderer}".`);
    const bad = printCompare(base, out, OUT, resolve(COMPARE));
    if (bad) process.exitCode = 2;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
