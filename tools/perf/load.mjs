#!/usr/bin/env node
// Loading, measured: the page opened to the main menu, then Play pressed to
// the level ready and its first moving frame. One browser, one page, the
// page's own clock. bench.mjs times frames once everything is loaded; this is
// the part before that.
//
//   node tools/perf/load.mjs [--profile laptop|laptop-cpu] [--play 21] [--out <file.json>]
//
// Needs the dev server (npm run dev, port 5199; --url to change) and a
// Chromium, found as bench.mjs finds one (--chrome picks it). The browser is
// started by bench.mjs's own launcher: headless, --mute-audio, and killed on
// every way out (a normal end, an error, the --timeout, Ctrl-C, a kill; a
// kill -9 of this script is covered by the launcher's watchdog).
//
// Profiles, as bench.mjs's of the same names: 1366x768 at devicePixelRatio 1,
// the page's main thread throttled 6x (--cpu <rate>).
//   laptop (default)  WebGL2 on SwiftShader: textures are in the GPU process's
//                     own memory, as they are in the system memory an
//                     integrated GPU shares, so the memory figures count them.
//   laptop-cpu        this machine's real GPU: textures are out of sight in
//                     video memory.
//
// Options:
//   --play <id>          after the menu, open an official level the way the
//                        level select's Play button does, with
//                        test/macros/<id>.json in the macro player, and
//                        measure to its first moving frame and --steady
//                        seconds (default 8) of play after it.
//   --settings '<json>'  merged into the save's settings before the page
//                        boots, e.g. '{"performanceMode":true}'.
//   --offer              leave the one-time offer of Performance Mode to
//                        appear (the save otherwise says it was made).
//   --cores N | <list>   the whole browser held to those CPUs (--core-base
//                        with a count), as bench.mjs's.
//   --duty N             every process of the browser stopped (N-1)/N of the
//                        time (SIGSTOP/SIGCONT), so the decode workers, the
//                        GPU process and the sound thread are slow too, not
//                        only the page's main thread as --cpu makes it.
//   --net wifi|slow      download speed and latency (20 Mbit/30 ms,
//                        4 Mbit/80 ms); default: this machine's loopback.
//   --cache              keep the browser's HTTP cache (off by default, so
//                        every file is fetched as on a first visit).
//   --hold <s>           how long the menu is left to settle before Play (4).
//   --init-js '<js>'     run before any of the page's own scripts.
//   --ctx '<json>'       merged into the options of the page's AudioContext.
//   --tasks [ms]         print every long task of at least <ms> (50) with
//                        where its time went.
//   --no-trace           skip the trace (no stacks, no decode threads): faster.
//   --page <path>        the page to open (/index.html).
//   --timeout <s>        give up after this long (300).
//   --label <text>       a name for the run, kept in the output.
//
// What it reports (everything is also in --out's JSON):
//   open      ms from navigation to the interface drawn, the main menu up and
//             the menu music started; long tasks (count, total, longest); the
//             most the browser's processes held at once, and what they hold at
//             the menu and once settled.
//   play      ms from the press to the level begun (game.startLevel
//             returned), the play screen up, the first step taken ("moving")
//             and the level's music started; long tasks; peak memory; the
//             longest gap between frames after the level started moving.
//   steady    CPU time by thread over --steady seconds of play, and the
//             sound's own per-frame work.
//   timed     how long the game's loading calls took (scene.loadSheets,
//             scene.setLevel, audio.loadLevel, ...): [start, ms inside the
//             call, ms until its promise settled].
//   bitmaps   every picture decoded: on the main thread (createImageBitmap:
//             start, ms, size) or handed back by a worker (when it arrived,
//             size, and ms since its job was posted).
//   uploads   every texImage2D of 256x256 or more: when, ms on the main
//             thread, size, and from what (ImageBitmap, HTMLImageElement,
//             data).
//   decodes   every sound decoded: bytes in, seconds and MB out, ms.
//   tasks     (with the trace) per long task: its heaviest functions by the
//             CPU profiler's samples, self and inclusive, and its commonest
//             stack; `workers`: decode time by thread.
//   memory    by kind of process (Linux, Pss), every 150 ms (memTimeline),
//             and the largest mappings of the page's and the GPU's process.

import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { benchSave, killBrowsers, launchWithBackend, newPage, parseCores, processMemory, sleep, strayThreads } from "./bench.mjs";

const argv = process.argv.slice(2);
function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = argv[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
}
function jsonArg(name) {
  const v = arg(name, null);
  if (v === null || v === true) return null;
  try {
    return JSON.parse(String(v));
  } catch (e) {
    throw new Error(`--${name} is not JSON: ${e.message}`);
  }
}

const PROFILE = String(arg("profile", "laptop"));
if (PROFILE !== "laptop" && PROFILE !== "laptop-cpu") throw new Error(`--profile is laptop or laptop-cpu, not ${PROFILE}`);
const CORE_SET = parseCores(arg("cores", null) === true ? null : arg("cores", null), Number(arg("core-base", 0)) || 0);
const CPU = Number(arg("cpu", 6)) || 1;
const NET = String(arg("net", "none"));
const SETTINGS = jsonArg("settings");
const OFFER = Boolean(arg("offer", false));
const PLAY = arg("play", null) ? Number(arg("play")) : 0;
const URL_BASE = String(arg("url", "http://127.0.0.1:5199"));
const OUT = arg("out", null) === null ? null : resolve(String(arg("out")));
const LABEL = arg("label", null) === null ? "" : String(arg("label"));
const HOLD = Number(arg("hold", 4));
const STEADY = Number(arg("steady", 8));
const INIT_JS = arg("init-js", null) === null ? null : String(arg("init-js"));
const CTX = jsonArg("ctx");
const TRACE = !arg("no-trace", false);
const PAGE = String(arg("page", "/index.html"));
const DUTY = Math.max(0, Number(arg("duty", 0)) || 0);
const TASKS = arg("tasks", null) === null ? 0 : arg("tasks") === true ? 50 : Number(arg("tasks")) || 50;
const TIMEOUT_S = Number(arg("timeout", 300)) || 300;
const W = 1366;
const H = 768;
const NETS = {
  wifi: { downloadThroughput: 20e6 / 8, uploadThroughput: 5e6 / 8, latency: 30 },
  slow: { downloadThroughput: 4e6 / 8, uploadThroughput: 1e6 / 8, latency: 80 },
};
if (NET !== "none" && !NETS[NET]) throw new Error(`--net is wifi or slow, not ${NET}`);
const log = (...a) => console.log(...a);

/**
 * Runs in the page before any of its scripts: everything that has to be
 * watched from the first byte. Records into window.__L; the page's own clock
 * (performance.now, 0 at navigation) is the time base of every figure.
 */
function harness(CFG) {
  const L = (window.__L = { marks: {}, fetches: [], bitmaps: [], uploads: [], decodes: [], starts: [], longtasks: [], loafs: [], frames: [], errors: [], audio: [], timed: {}, perFrame: {} });
  const now = () => performance.now();
  // A first visit: no save but the run's own.
  try {
    localStorage.clear();
    if (CFG.save) localStorage.setItem("gd:save", JSON.stringify(CFG.save));
  } catch {
    // a page with no storage still loads
  }
  window.addEventListener("error", (e) => L.errors.push(String(e.message)));
  window.addEventListener("unhandledrejection", (e) => L.errors.push(String(e.reason?.stack ?? e.reason)));

  // Fetches made by the page itself: when asked, when the headers came, when
  // the body was read, and how big it was. (A worker's own fetches are not
  // seen here; its pictures are, below.)
  const fetch0 = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input.url;
    const rec = { url: String(url).replace(location.origin, ""), t0: now(), t1: 0, t2: 0, bytes: 0 };
    L.fetches.push(rec);
    return fetch0.call(this, input, init).then((res) => {
      rec.t1 = now();
      for (const m of ["arrayBuffer", "json", "blob", "text"]) {
        const read = res[m];
        res[m] = function () {
          return read.call(this).then((v) => {
            rec.t2 = now();
            rec.kind = m;
            rec.bytes = v?.byteLength ?? v?.size ?? (typeof v === "string" ? v.length : 0);
            return v;
          });
        };
      }
      return res;
    });
  };

  // Pictures decoded on the main thread.
  const bitmap0 = window.createImageBitmap;
  window.createImageBitmap = function (...a) {
    const rec = { t0: now(), t1: 0, w: 0, h: 0, size: a[0]?.size ?? 0, by: "page" };
    L.bitmaps.push(rec);
    return bitmap0.apply(this, a).then((b) => {
      rec.t1 = now();
      rec.w = b.width;
      rec.h = b.height;
      return b;
    });
  };
  // Pictures decoded by a worker: each one that comes back, against the job
  // that asked for it when both carry the same `id` (decodeWorker.ts's
  // DecodeJob and DecodeReply do). Its time then includes the worker's fetch.
  const Worker0 = window.Worker;
  if (Worker0) {
    window.Worker = class extends Worker0 {
      constructor(...a) {
        super(...a);
        const jobs = new Map();
        const post = this.postMessage;
        this.postMessage = function (data, ...rest) {
          if (data && typeof data === "object" && "id" in data) jobs.set(data.id, { t0: now(), url: typeof data.url === "string" ? data.url.replace(location.origin, "") : "" });
          return post.call(this, data, ...rest);
        };
        this.addEventListener("message", (e) => {
          const d = e.data;
          const b = d instanceof ImageBitmap ? d : d?.bitmap instanceof ImageBitmap ? d.bitmap : null;
          if (!b) return;
          const job = d && typeof d === "object" && "id" in d ? jobs.get(d.id) : null;
          if (job) jobs.delete(d.id);
          L.bitmaps.push({ t0: job?.t0 ?? now(), t1: now(), w: b.width, h: b.height, size: 0, by: "worker", url: job?.url ?? "", timed: !!job });
        });
      }
    };
  }

  // Uploads: the main thread's own time in each texImage2D.
  const tex0 = WebGL2RenderingContext.prototype.texImage2D;
  WebGL2RenderingContext.prototype.texImage2D = function (...a) {
    const t = now();
    try {
      return tex0.apply(this, a);
    } finally {
      const src = a[a.length - 1];
      const fromSource = src && typeof src === "object" && !ArrayBuffer.isView(src);
      const w = fromSource ? (src.naturalWidth ?? src.width ?? 0) : typeof a[3] === "number" ? a[3] : 0;
      const h = fromSource ? (src.naturalHeight ?? src.height ?? 0) : typeof a[4] === "number" ? a[4] : 0;
      L.uploads.push({ t0: t, ms: now() - t, w, h, kind: fromSource ? src.constructor.name : "data" });
    }
  };

  // Sound: each decode, each buffer started, and the context as it was made.
  const decode0 = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function (data, ...rest) {
    const rec = { t0: now(), t1: 0, bytes: data.byteLength, seconds: 0, rate: 0, ch: 0 };
    L.decodes.push(rec);
    const p = decode0.call(this, data, ...rest);
    p?.then?.(
      (b) => {
        rec.t1 = now();
        rec.seconds = b.duration;
        rec.rate = b.sampleRate;
        rec.ch = b.numberOfChannels;
        rec.mb = (b.length * b.numberOfChannels * 4) / 1048576;
      },
      () => {
        rec.t1 = now();
        rec.failed = true;
      },
    );
    return p;
  };
  const start0 = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    L.starts.push({ t: now(), seconds: this.buffer?.duration ?? 0, at: a[1] ?? 0 });
    return start0.apply(this, a);
  };
  const AudioContext0 = window.AudioContext;
  window.AudioContext = class extends AudioContext0 {
    constructor(o) {
      super(CFG.ctxOptions ? { ...o, ...CFG.ctxOptions } : o);
      L.ctx = this;
      L.audio.push({ t: now(), opts: o, rate: this.sampleRate, base: this.baseLatency, out: this.outputLatency, state: this.state });
    }
  };

  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) L.longtasks.push({ t: e.startTime, ms: e.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {
    // no Long Tasks here
  }
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        L.loafs.push({ t: e.startTime, ms: e.duration, block: e.blockingDuration, scripts: e.scripts.map((s) => ({ ms: s.duration, inv: s.invoker, fn: s.sourceFunctionName, url: (s.sourceURL || "").replace(location.origin, "").slice(0, 80), type: s.invokerType })) });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {
    // no Long Animation Frames here
  }

  // Every frame: its start, its JS time and the sim's tick after it.
  const raf0 = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) {
    return raf0.call(this, (ts) => {
      const t = now();
      try {
        return cb(ts);
      } finally {
        L.frames.push([+t.toFixed(1), +(now() - t).toFixed(2), window.gd?.sim?.tick ?? -1]);
      }
    });
  };

  // The game's own loading calls, once the game exists (the dev server's
  // window.gd): [start, ms inside the call, ms until its promise settled].
  const wrap = (obj, method, key) => {
    const orig = obj?.[method];
    if (typeof orig !== "function" || orig.__timed) return;
    const w = function (...a) {
      const t = now();
      let r;
      try {
        r = orig.apply(this, a);
      } catch (e) {
        (L.timed[key] ??= []).push([+t.toFixed(0), +(now() - t).toFixed(1), 0]);
        throw e;
      }
      const inside = now() - t;
      if (r && typeof r.then === "function") r.then(() => (L.timed[key] ??= []).push([+t.toFixed(0), +inside.toFixed(1), +(now() - t).toFixed(1)]), () => undefined);
      else (L.timed[key] ??= []).push([+t.toFixed(0), +inside.toFixed(1), 0]);
      return r;
    };
    w.__timed = true;
    obj[method] = w;
  };
  // Calls made every frame: only their count, total and longest.
  const wrapSum = (obj, method, key) => {
    const orig = obj?.[method];
    if (typeof orig !== "function" || orig.__timed) return;
    const sum = (L.perFrame[key] = { n: 0, ms: 0, max: 0 });
    const w = function (...a) {
      const t = now();
      try {
        return orig.apply(this, a);
      } finally {
        const d = now() - t;
        sum.n++;
        sum.ms += d;
        if (d > sum.max) sum.max = d;
      }
    };
    w.__timed = true;
    obj[method] = w;
  };
  const mark = (k) => {
    if (!(k in L.marks)) L.marks[k] = now();
  };
  setInterval(() => {
    const gd = window.gd;
    if (!gd) return;
    mark("game");
    if (gd.ui) mark("interface");
    if (gd.objects) mark("objects");
    if (gd.scene) for (const m of ["loadSheets", "loadPlayer", "setLevel", "preloadPlayerPages", "releaseLevelArt"]) wrap(gd.scene, m, `scene.${m}`);
    if (gd.audio) {
      mark("audioMade");
      for (const m of ["loadUi", "loadLevel", "prefetchTrack"]) wrap(gd.audio, m, `audio.${m}`);
      for (const m of ["pulse", "update", "peak"]) wrapSum(gd.audio, m, `audio.${m}`);
      if (gd.levelTap) wrapSum(gd.levelTap, "update", "levelTap.update");
    }
    wrap(gd, "begin", "game.begin");
    wrap(gd, "restart", "game.restart");
    if (gd.stack?.top?.name === "menu" && gd.ui) mark("menu");
    if (gd.stack?.top?.name === "play") mark("playScreen");
    if (gd.sim && gd.sim.tick > 0) mark("moving");
  }, 4);
  if (CFG.initJs) new Function(CFG.initJs)();
}

/** CPU time so far (ms, from 10 ms ticks) of every thread of the browser, by "process kind:thread name". */
function threadCpu(browser) {
  const out = {};
  try {
    for (const pid of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
      let cmd;
      try {
        cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      } catch {
        continue;
      }
      if (!cmd.includes(browser.dir)) continue;
      const type = /--type=([a-z-]+)/.exec(cmd)?.[1] ?? "browser";
      for (const tid of readdirSync(`/proc/${pid}/task`)) {
        try {
          const st = readFileSync(`/proc/${pid}/task/${tid}/stat`, "utf8");
          // The name sits in brackets and may itself hold spaces; the fields after it are counted from the last bracket.
          const name = st.slice(st.indexOf("(") + 1, st.lastIndexOf(")")).replace(/[\d/#]+$/, "");
          const f = st.slice(st.lastIndexOf(")") + 2).split(" ");
          const key = `${type}:${name}`;
          out[key] = (out[key] ?? 0) + (Number(f[11]) + Number(f[12])) * 10;
        } catch {
          // the thread ended while it was being read
        }
      }
    }
  } catch {
    // no /proc here
  }
  return out;
}
/** The busiest threads between two threadCpu readings. */
function cpuDiff(a, b, wallMs) {
  return Object.fromEntries(
    Object.entries(b)
      .map(([k, v]) => [k, v - (a[k] ?? 0)])
      .filter(([, v]) => v >= 20)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 16)
      .map(([k, v]) => [k, `${v} ms (${((v / wallMs) * 100).toFixed(1)}% of a core)`]),
  );
}

/** The pids of every process of the browser. */
function browserPids(browser) {
  const pids = [];
  for (const pid of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(browser.dir) && Number(pid) !== browser.watchdog?.pid) pids.push(pid);
    } catch {
      // gone
    }
  }
  return pids;
}

let duty = null;
/**
 * --duty N: a shell that stops every process of the browser for N-1 parts in
 * N, 4 ms on at a time. It lets them all go again when it is told to end, and
 * ends by itself when this script is gone; a browser killed while stopped
 * dies all the same (SIGKILL does not wait for SIGCONT).
 */
function startDuty(browser) {
  if (!DUTY) return;
  const pids = browserPids(browser).join(" ");
  const run = 0.004;
  const stop = (run * (DUTY - 1)).toFixed(3);
  duty = spawn("/bin/sh", ["-c", `trap 'kill -CONT ${pids} 2>/dev/null; exit' TERM INT; while kill -0 ${process.pid} 2>/dev/null; do kill -STOP ${pids} 2>/dev/null; sleep ${stop}; kill -CONT ${pids} 2>/dev/null; sleep ${run}; done; kill -CONT ${pids} 2>/dev/null`], { stdio: "ignore" });
  log(`duty: ${pids.split(" ").length} processes stopped ${stop} s of every ${(run * DUTY).toFixed(3)}`);
}
function stopDuty() {
  try {
    duty?.kill("SIGTERM");
  } catch {
    // already gone
  }
  duty = null;
}

/**
 * The trace, read: for each long task the page reported, where the CPU
 * profiler's samples fell (self and inclusive, and the commonest stack), the
 * main thread's CPU time between two moments, and decode time by thread.
 */
function readTrace(events, L) {
  const names = new Map();
  let navTs = 0, mainPid = 0, mainTid = 0;
  for (const e of events) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args.name);
  for (const e of events) {
    if (e.name === "navigationStart" && e.args?.data?.documentLoaderURL?.includes(PAGE.split("?")[0])) {
      navTs = e.ts;
      mainPid = e.pid;
      mainTid = e.tid;
    }
  }
  const toMs = (ts) => (ts - navTs) / 1000;
  // The profiler's samples of the page's main thread, in time order.
  const nodes = new Map();
  const samples = [];
  const profiles = new Map();
  for (const e of events) if (e.name === "Profile" && e.pid === mainPid) profiles.set(e.id, { start: e.args.data.startTime, tid: e.tid });
  const cursor = new Map();
  for (const c of events.filter((e) => e.name === "ProfileChunk" && e.pid === mainPid).sort((a, b) => a.ts - b.ts)) {
    const p = profiles.get(c.id);
    if (!p || p.tid !== mainTid) continue;
    const d = c.args.data;
    for (const n of d.cpuProfile?.nodes ?? []) nodes.set(n.id, { parent: n.parent, fn: n.callFrame.functionName || "(anonymous)", url: (n.callFrame.url || "").replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, ""), line: n.callFrame.lineNumber });
    let t = cursor.get(c.id) ?? p.start;
    const ids = d.cpuProfile?.samples ?? [];
    for (let i = 0; i < ids.length; i++) {
      t += d.timeDeltas[i];
      samples.push([t, ids[i]]);
    }
    cursor.set(c.id, t);
  }
  samples.sort((a, b) => a[0] - b[0]);
  const label = (n) => `${n.fn}${n.url ? ` (${n.url.split("/").slice(-2).join("/")}:${n.line + 1})` : ""}`;
  const stackOf = (id) => {
    const out = [];
    for (let n = nodes.get(id); n; n = nodes.get(n.parent)) if (n.fn !== "(root)") out.push(label(n));
    return out;
  };
  const main = events.filter((e) => e.pid === mainPid && e.tid === mainTid && e.ph === "X");
  const tasks = [];
  let si = 0;
  for (const t of L.longtasks.map((x) => ({ ts: navTs + x.t * 1000, dur: x.ms * 1000 })).sort((a, b) => a.ts - b.ts)) {
    const a = t.ts, b = t.ts + t.dur;
    while (si < samples.length && samples[si][0] < a) si++;
    const self = new Map(), incl = new Map(), stacks = new Map();
    let n = 0;
    for (let j = si; j < samples.length && samples[j][0] <= b; j++) {
      const st = stackOf(samples[j][1]);
      if (!st.length) continue;
      n++;
      self.set(st[0], (self.get(st[0]) ?? 0) + 1);
      for (const f of new Set(st)) incl.set(f, (incl.get(f) ?? 0) + 1);
      // The stack as the page's own functions (the ones with a file), under whatever was running.
      const own = st.filter((f) => f.includes("("));
      const key = (own.length ? [st[0], ...own.filter((f) => f !== st[0]).slice(0, 7)] : st.slice(0, 7)).join(" < ");
      stacks.set(key, (stacks.get(key) ?? 0) + 1);
    }
    const inside = main
      .filter((e) => e.ts >= a && e.ts + e.dur <= b && e.dur >= 0.15 * t.dur && !/RunTask|RunMicrotasks|ThreadController|SimpleWatcher|Receive mojo|Closure|TaskGraph|WebFrameScheduler/.test(e.name))
      .map((e) => `${e.name}${e.args?.data?.functionName ? `:${e.args.data.functionName}` : ""}${e.args?.data?.url ? ` ${String(e.args.data.url).split("/").pop().slice(0, 40)}` : ""} ${(e.dur / 1000).toFixed(0)}ms`)
      .slice(0, 6);
    const rank = (m, k) => [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, k).map(([f, c]) => `${((c / Math.max(1, n)) * 100).toFixed(0)}% ${f}`);
    tasks.push({ t: +toMs(a).toFixed(0), ms: +(t.dur / 1000).toFixed(0), samples: n, self: rank(self, t.dur >= 400000 ? 30 : 5), incl: rank(incl, 8), stack: [...stacks.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "", inside });
  }
  // The main thread's own CPU time (the thread clock: what the JS and the
  // uploads cost, whatever else the machine was doing).
  const runTasks = main.filter((e) => e.name === "RunTask" || e.name === "ThreadControllerImpl::RunTask");
  const cpuBetween = (a, b) => {
    let t = 0;
    for (const e of runTasks) if (e.ts >= navTs + a * 1000 && e.ts < navTs + b * 1000) t += (e.tdur ?? 0) / 1000;
    return +t.toFixed(0);
  };
  const kinds = new Map();
  for (const e of events) {
    if (e.ph !== "X" || !/Decode Image|ImageDecodeTask|Decode LazyPixelRef|DecodeAudio|AudioBuffer|decodeAudio|ImageFrameGenerator|PNGImageDecoder|ImageBitmap|AudioFileReader|AsyncAudioDecoder/i.test(e.name)) continue;
    const key = `${e.name} [${(names.get(`${e.pid}:${e.tid}`) ?? "?").replace(/[\d/]+$/, "")}]`;
    const r = kinds.get(key) ?? { n: 0, wall: 0, cpu: 0, max: 0 };
    r.n++;
    r.wall += e.dur / 1000;
    r.cpu += (e.tdur ?? 0) / 1000;
    r.max = Math.max(r.max, e.dur / 1000);
    kinds.set(key, r);
  }
  const workers = Object.fromEntries([...kinds.entries()].map(([k, v]) => [k, { n: v.n, wallMs: +v.wall.toFixed(0), cpuMs: +v.cpu.toFixed(0), maxMs: +v.max.toFixed(0) }]));
  return { tasks, cpuBetween, workers };
}

async function main() {
  // Whatever happens, the run ends and takes its browser with it.
  setTimeout(() => {
    console.error(`load.mjs: gave up after ${TIMEOUT_S} s`);
    stopDuty();
    killBrowsers();
    process.exit(1);
  }, TIMEOUT_S * 1000).unref();

  try {
    const r = await fetch(URL_BASE + PAGE);
    if (!r.ok) throw new Error(String(r.status));
  } catch (e) {
    throw new Error(`The dev server is not answering at ${URL_BASE} (npm run dev): ${e.message}`);
  }
  const software = PROFILE === "laptop";
  const { browser, backend, renderer, chrome } = await launchWithBackend(arg("backend", null), software, { width: W, height: H, coreSet: CORE_SET, chrome: arg("chrome", null) ? String(arg("chrome")) : undefined });
  try {
    const page = await newPage(browser);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await page.send("Network.setCacheDisabled", { cacheDisabled: !arg("cache", false) });
    if (NETS[NET]) await page.send("Network.emulateNetworkConditions", { offline: false, ...NETS[NET] });
    const cfg = { save: benchSave(SETTINGS, OFFER), initJs: INIT_JS, ctxOptions: CTX };
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${harness.toString()})(${JSON.stringify(cfg)})` });
    if (CPU !== 1) await page.send("Emulation.setCPUThrottlingRate", { rate: CPU });

    // Memory, every 150 ms from before the page opens: [ms, total MB, by kind].
    const mem = [];
    let sampling = true;
    const t0wall = Date.now();
    (async () => {
      while (sampling) {
        const m = processMemory(browser, false);
        mem.push({ t: Date.now() - t0wall, total: Math.round(m?.totalMB ?? 0), kinds: Object.fromEntries(Object.entries(m?.byKind ?? {}).map(([k, v]) => [k, Math.round(v)])) });
        await sleep(150);
      }
    })();

    const events = [];
    let traceDone = null;
    if (TRACE) {
      browser.on((m) => {
        if (m.method === "Tracing.dataCollected") events.push(...m.params.value);
        if (m.method === "Tracing.tracingComplete") traceDone?.();
      });
      await browser.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-v8.cpu_profiler", "blink.user_timing", "toplevel", "v8", "loading", "media", "audio", "blink.decodeimage"], excludedCategories: ["*"], recordMode: "recordUntilFull" } });
    }

    const cpu0 = threadCpu(browser);
    // --duty: a first page of the same site keeps its renderer process for the
    // real one, so the list of processes to stop has it from the start.
    if (DUTY) {
      await page.send("Page.navigate", { url: `${URL_BASE}/host-config.json` });
      await sleep(800);
      startDuty(browser);
    }
    const navWall = Date.now();
    await page.send("Page.navigate", { url: URL_BASE + PAGE });
    const waitFor = async (expr, ms = 150000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await page.eval(expr).catch(() => false)) return;
        await sleep(100);
      }
      throw new Error(`timed out waiting for ${expr}; page errors: ${await page.eval("JSON.stringify(window.__L?.errors)").catch(() => "?")}`);
    };

    // --- open: to the main menu, its music, and HOLD seconds to settle
    await waitFor(`!!window.__L?.marks.menu`);
    await waitFor(`window.__L.starts.some((s) => s.seconds > 20)`, 60000).catch(() => undefined);
    await sleep(HOLD * 1000);
    const openEnd = await page.eval("performance.now()");
    const cpu1 = threadCpu(browser);
    const wall1 = Date.now();
    const memTopOpen = processMemory(browser)?.top ?? null;

    // --- play: the press, to the first moving frame, then steady play
    let playAt = null, steady = null;
    if (PLAY) {
      await page.eval(`(async () => { const gd = window.gd; const { parseMacro } = await import("/src/debug/macro.ts"); const res = await fetch("/test/macros/${PLAY}.json", { cache: "no-store" }); if (!res.ok) throw new Error("no macro for level ${PLAY}"); gd.mods.macro.macro = parseMacro(await res.text()); gd.mods.macro.play(); })()`);
      await sleep(500);
      playAt = await page.eval(`(() => { const L = window.__L; L.marks.press = performance.now(); window.gd.startLevel(${PLAY}, false).then(() => { L.marks.begun = performance.now(); }, (e) => L.errors.push(String(e?.stack ?? e))); return L.marks.press; })()`);
      await waitFor(`!!window.__L.marks.moving`);
      await sleep(1500);
      const a = threadCpu(browser);
      const wa = Date.now();
      const pf0 = JSON.parse(await page.eval("JSON.stringify(window.__L.perFrame)"));
      const fr0 = await page.eval("window.__L.frames.length");
      await sleep(STEADY * 1000);
      const b = threadCpu(browser);
      const wb = Date.now();
      const pf1 = JSON.parse(await page.eval("JSON.stringify(window.__L.perFrame)"));
      const fr1 = await page.eval("window.__L.frames.length");
      steady = {
        seconds: (wb - wa) / 1000,
        frames: fr1 - fr0,
        threads: cpuDiff(a, b, wb - wa),
        perFrame: Object.fromEntries(Object.keys(pf1).map((k) => [k, { calls: pf1[k].n - (pf0[k]?.n ?? 0), msPerFrame: +((pf1[k].ms - (pf0[k]?.ms ?? 0)) / Math.max(1, fr1 - fr0)).toFixed(4), max: +pf1[k].max.toFixed(2) }])),
      };
    }
    const memTopEnd = processMemory(browser)?.top ?? null;
    const stray = strayThreads(browser, CORE_SET);
    const audioEnd = await page.eval(`(() => { const c = window.__L.ctx; const ps = c?.playbackStats; return c ? { rate: c.sampleRate, base: c.baseLatency, out: c.outputLatency, state: c.state, t: c.currentTime, heap: performance.memory?.usedJSHeapSize, stats: ps ? { underrunDuration: ps.underrunDuration ?? ps.fallbackFramesDuration, underrunEvents: ps.underrunEvents ?? ps.fallbackFramesEvents, total: ps.totalDuration ?? ps.totalFramesDuration, avgLatency: ps.averageLatency, maxLatency: ps.maximumLatency } : null } : null; })()`);
    const game = await page.eval(`(() => { const gd = window.gd; return gd ? { textureRes: gd.textureRes ?? null, performanceMode: !!gd.save?.get?.().settings?.performanceMode, canvas: [gd.gl?.gl?.drawingBufferWidth ?? 0, gd.gl?.gl?.drawingBufferHeight ?? 0] } : null; })()`).catch(() => null);
    const L = JSON.parse(await page.eval("JSON.stringify(window.__L, (k, v) => (k === 'ctx' ? undefined : v))"));
    sampling = false;
    stopDuty();
    let trace = { tasks: [], cpuBetween: () => null, workers: {} };
    if (TRACE) {
      const done = new Promise((r) => (traceDone = r));
      await browser.send("Tracing.end");
      await Promise.race([done, sleep(90000)]);
      trace = readTrace(events, L);
    }

    // --- the report
    const m = L.marks;
    const sum = (xs) => xs.reduce((s, x) => s + x, 0);
    const longIn = (a, b) => L.longtasks.filter((x) => x.t >= a && x.t < b);
    const long = (a, b) => ({ longTasks: longIn(a, b).length, longTaskMs: +sum(longIn(a, b).map((x) => x.ms)).toFixed(0), longest: +Math.max(0, ...longIn(a, b).map((x) => x.ms)).toFixed(0) });
    // The memory samples are on this side's clock; the page's 0 is the navigation.
    const navOff = navWall - t0wall;
    const peak = (a, b) => mem.filter((r) => r.t >= navOff + a && r.t <= navOff + b).reduce((best, r) => (!best || r.total > best.total ? r : best), null);
    const memAt = (pt) => mem.reduce((best, r) => (Math.abs(r.t - navOff - pt) < Math.abs(best.t - navOff - pt) ? r : best), mem[0]);
    const menuMusic = L.starts.find((s) => s.seconds > 20);
    const levelMusic = playAt ? L.starts.find((s) => s.t > playAt && s.seconds > 20) : null;
    const res = {
      label: LABEL, profile: PROFILE, backend, renderer, chrome, cores: CORE_SET?.list ?? null, strayThreads: stray, cpu: CPU, duty: DUTY, net: NET, settings: SETTINGS, offer: OFFER, url: URL_BASE + PAGE, game,
      marks: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, +v.toFixed(0)])),
      open: { toInterface: m.interface ?? null, toMenu: m.menu, toMenuMusic: menuMusic?.t ?? null, ...long(0, openEnd), peakMem: peak(0, openEnd), memAtMenu: memAt(m.menu), memSettled: memAt(openEnd), threads: cpuDiff(cpu0, cpu1, wall1 - navWall) },
      play: playAt
        ? {
            press: playAt, toBegun: m.begun - playAt, toPlayScreen: m.playScreen - playAt, toMoving: m.moving - playAt, toMusic: levelMusic ? levelMusic.t - playAt : null, ...long(playAt, Infinity), peakMem: peak(playAt, Infinity), memEnd: mem[mem.length - 1],
            worstFrameGapAfterMoving: (() => {
              const fr = L.frames.filter((f) => f[0] > m.moving);
              let g = 0;
              for (let i = 1; i < fr.length; i++) g = Math.max(g, fr[i][0] - fr[i - 1][0]);
              return +g.toFixed(0);
            })(),
          }
        : null,
      steady, timed: L.timed, memTopOpen, memTopEnd,
      cpuMain: { open: trace.cpuBetween(0, m.menu), play: playAt ? trace.cpuBetween(playAt, m.begun) : null },
      audio: { ctx: L.audio, end: audioEnd, decodes: L.decodes.map((d) => ({ at: +d.t0.toFixed(0), ms: +(d.t1 - d.t0).toFixed(0), kb: +(d.bytes / 1024).toFixed(0), seconds: +d.seconds.toFixed(1), rate: d.rate, mb: +(d.mb ?? 0).toFixed(1) })), starts: L.starts.map((s) => ({ t: +s.t.toFixed(0), seconds: +s.seconds.toFixed(1) })) },
      bitmaps: L.bitmaps.map((b) => ({ at: +b.t0.toFixed(0), ms: +(b.t1 - b.t0).toFixed(0), w: b.w, h: b.h, kb: +(b.size / 1024).toFixed(0), by: b.by, ...(b.by === "worker" ? { url: b.url, timed: b.timed } : {}) })),
      uploads: L.uploads.filter((u) => u.w * u.h >= 256 * 256).map((u) => ({ at: +u.t0.toFixed(0), ms: +u.ms.toFixed(1), w: u.w, h: u.h, kind: u.kind })),
      fetches: L.fetches.map((f) => ({ url: f.url, at: +f.t0.toFixed(0), head: +(f.t1 - f.t0).toFixed(0), done: f.t2 ? +(f.t2 - f.t0).toFixed(0) : null, kb: +(f.bytes / 1024).toFixed(0), kind: f.kind })),
      longtasks: L.longtasks.map((x) => ({ t: +x.t.toFixed(0), ms: +x.ms.toFixed(0) })),
      loafs: L.loafs.filter((x) => x.block > 0).map((x) => ({ t: +x.t.toFixed(0), ms: +x.ms.toFixed(0), block: +x.block.toFixed(0), scripts: x.scripts.map((s) => `${s.ms.toFixed(0)}ms ${s.type} ${s.inv?.slice(0, 60)} ${s.fn} ${s.url}`) })),
      tasks: trace.tasks, workers: trace.workers, errors: L.errors, memTimeline: mem.map((r) => [r.t - navOff, r.total, r.kinds]),
    };
    if (OUT) {
      mkdirSync(dirname(OUT), { recursive: true });
      writeFileSync(OUT, JSON.stringify(res, null, 1));
    }
    const secs = (v) => (v === undefined || v === null || Number.isNaN(v) ? "-" : `${(v / 1000).toFixed(2)} s`);
    const held = (r) => (r ? `${r.total} MB (${Object.entries(r.kinds).map(([k, v]) => `${k} ${v}`).join(", ")})` : "-");
    const uploadsOf = (kind) => res.uploads.filter((u) => u.kind === kind);
    log(`${LABEL || PROFILE}: ${renderer?.slice(0, 70)}; CPU ${CPU}x slower${CORE_SET ? `, held to CPU ${CORE_SET.list}` : ""}${DUTY ? `, running 1 part in ${DUTY}` : ""}, net ${NET}, settings ${JSON.stringify(SETTINGS)}${game ? `; sheets ${game.textureRes ?? "?"}, canvas ${game.canvas.join("x")}` : ""}`);
    if (stray.length) log(`  NOT HELD to CPU ${CORE_SET.list}: ${stray.slice(0, 6).join("; ")}${stray.length > 6 ? ` and ${stray.length - 6} more` : ""}`);
    log(`open: interface ${secs(m.interface)}, menu ${secs(m.menu)}, menu music ${secs(menuMusic?.t)}; long tasks ${res.open.longTasks}, ${res.open.longTaskMs} ms in all, longest ${res.open.longest}; main thread CPU ${res.cpuMain.open ?? "-"} ms`);
    log(`  memory: peak ${held(res.open.peakMem)}; at the menu ${held(res.open.memAtMenu)}; settled ${held(res.open.memSettled)}`);
    if (res.play) {
      log(`play: begun ${secs(res.play.toBegun)}, moving ${secs(res.play.toMoving)}, music ${secs(res.play.toMusic)} after the press; long tasks ${res.play.longTasks}, ${res.play.longTaskMs} ms in all, longest ${res.play.longest}; main thread CPU ${res.cpuMain.play ?? "-"} ms; longest gap between frames once moving ${res.play.worstFrameGapAfterMoving} ms`);
      log(`  memory: peak ${held(res.play.peakMem)}; at the end ${held(res.play.memEnd)}`);
    }
    log(`timed (start ms, ms inside, ms to settle): ${Object.entries(L.timed).map(([k, v]) => `${k} ${v.map((r) => r.join("/")).join(" ")}`).join("; ")}`);
    for (const kind of [...new Set(res.uploads.map((u) => u.kind))]) log(`uploads from ${kind}: ${uploadsOf(kind).length}, ${sum(uploadsOf(kind).map((u) => u.ms)).toFixed(0)} ms on the main thread; 1024 and up: ${uploadsOf(kind).filter((u) => u.w >= 1024).map((u) => `${u.w}x${u.h}@${u.at} ${u.ms}ms`).join(", ")}`);
    for (const by of ["page", "worker"]) {
      const list = res.bitmaps.filter((b) => b.by === by);
      if (list.length) log(`pictures decoded by ${by === "page" ? "the page" : "a worker"}: ${list.length}; 1024 and up: ${list.filter((b) => b.w >= 1024).map((b) => `${b.w}x${b.h}@${b.at} ${b.ms}ms`).join(", ")}`);
    }
    log(`sound decoded: ${res.audio.decodes.map((d) => `${d.seconds}s/${d.kb}KB@${d.at} ${d.ms}ms ${d.mb}MB`).join("; ")}`);
    log(`sound context: ${JSON.stringify(L.audio)} ${JSON.stringify(audioEnd)}`);
    if (steady) log(`steady play, ${steady.seconds.toFixed(1)} s, ${steady.frames} frames (${(steady.frames / steady.seconds).toFixed(1)} a second): ${JSON.stringify(steady.threads)}; per frame ${JSON.stringify(steady.perFrame)}`);
    log(`threads while opening: ${JSON.stringify(res.open.threads)}`);
    if (memTopEnd) log(`largest mappings at the end: ${JSON.stringify(memTopEnd)}`);
    if (Object.keys(trace.workers).length) log(`decode time by thread: ${JSON.stringify(trace.workers)}`);
    if (TASKS) {
      for (const t of trace.tasks.filter((t) => t.ms >= TASKS)) log(`  task at ${t.t} ms, ${t.ms} ms [${t.inside.join(" | ")}]\n     self: ${t.self.slice(0, 5).join("; ")}\n     incl: ${t.incl.slice(0, 6).join("; ")}\n     stack: ${t.stack}`);
    }
    if (L.errors.length) log(`PAGE ERRORS: ${L.errors.slice(0, 5).join(" | ")}`);
    if (OUT) log(`Results: ${OUT}`);
  } finally {
    stopDuty();
    await browser.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    stopDuty();
    killBrowsers();
    process.exit(1);
  },
);
