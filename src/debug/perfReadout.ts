// The hidden readout: what the game is doing on this device, in figures.
//
// For a device nobody can put a profiler on. It is loaded only when asked for
// (main.ts: `perf=1` in the address, or "gd.perf" = "1" in the page's
// storage) and only observes: the loop tells it about each refresh
// (Game.onFrame), it reads the pacer, the budget and the save, and it counts
// the textures the game uploads by watching this one context's upload calls.
// Nothing here reaches the sim or changes what is drawn but its own lines of
// text in the corner.
//
// What each line answers:
//   1. who draws: the graphics card's name (a software one is the answer to
//      most "why is it slow" questions on its own);
//   2. how big the picture is, and what Performance Mode has decided;
//   3. frames drawn a second and how far apart, against refreshes delivered;
//   4. the game's own work a refresh, and how many 240 Hz steps each drawn
//      frame had to run (4 at 60 fps; 16 at 15), and the level's speed
//      against the clock (under 1: the loop's quarter-second clamp is
//      cutting time, so the level is in slow motion). Both only over the
//      refreshes the level was running in: a death's pause is not slowness;
//   5. how long the graphics card takes over a frame and how many frames it
//      still owes (FramePacer): large here with small figures on line 4 is a
//      card that cannot keep up. With Performance Mode off the pacer looks
//      once a refresh, so a card that keeps up reads one refresh, not less;
//   6. a press: how late its handler ran, and, for one made while the level
//      was running, how long until the step that took it;
//   7. memory: textures as RGBA, the script heap, what the device reports;
//   8. stalls: tasks over 50 ms in the last 10 s; the sound's own delay;
//      whether the page is inside another.

import type { Game } from "../game/game";

/** The window every figure is taken over, and how often the text is rewritten. */
const WINDOW_MS = 2000;
const REFRESH_MS = 500;
const LONG_TASK_WINDOW_MS = 10_000;

interface FrameSample {
  now: number;
  drawn: boolean;
  workMs: number;
  /** 240 Hz steps the level took in this refresh. */
  steps: number;
  /** Whether the level was running through this refresh: at its end and at the end of the one before. */
  live: boolean;
  /** Milliseconds since the refresh before. */
  dt: number;
  /** Milliseconds since the frame drawn before, on a drawn frame. */
  gap: number;
  gpuMs: number;
  unfinished: number;
}

interface PressSample {
  /** The event's own time. */
  at: number;
  /** Milliseconds from the event to its handler. */
  handler: number;
  /** Milliseconds from the event to the step that took it; NaN until taken, or for a press no step took. */
  step: number;
}

interface Stat {
  avg: number;
  p95: number;
  max: number;
}

function stat(values: number[]): Stat {
  if (values.length === 0) return { avg: NaN, p95: NaN, max: NaN };
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    avg: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    max: sorted[sorted.length - 1],
  };
}

const n0 = (v: number): string => (Number.isFinite(v) ? v.toFixed(0) : "-");
const n1 = (v: number): string => (Number.isFinite(v) ? v.toFixed(1) : "-");

/**
 * Counts this context's textures by watching its upload calls: the size each
 * texture was last given, dropped when it is deleted. The wrappers sit on the
 * context object itself, not on the prototype, and pass everything through.
 */
function watchTextures(gl: WebGL2RenderingContext): Map<WebGLTexture, [number, number]> {
  const sizes = new Map<WebGLTexture, [number, number]>();
  const note = (w: number, h: number): void => {
    try {
      const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
      if (bound && w > 0 && h > 0) sizes.set(bound, [w, h]);
    } catch {
      // A lost context has nothing bound.
    }
  };
  type AnyFn = (...args: unknown[]) => unknown;
  const own = gl as unknown as Record<string, AnyFn>;
  const texImage2D = own.texImage2D.bind(gl) as AnyFn;
  own.texImage2D = (...a: unknown[]): unknown => {
    const out = texImage2D(...a);
    if (a[0] === gl.TEXTURE_2D && a[1] === 0) {
      // (target, level, internalformat, width, height, border, format, type, pixels) or
      // (target, level, internalformat, format, type, source).
      if (a.length >= 9) note(Number(a[3]), Number(a[4]));
      else {
        const src = a[a.length - 1] as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | null;
        note(Number(src?.width ?? src?.videoWidth ?? 0), Number(src?.height ?? src?.videoHeight ?? 0));
      }
    }
    return out;
  };
  const texStorage2D = own.texStorage2D.bind(gl) as AnyFn;
  own.texStorage2D = (...a: unknown[]): unknown => {
    const out = texStorage2D(...a);
    if (a[0] === gl.TEXTURE_2D) note(Number(a[3]), Number(a[4]));
    return out;
  };
  const deleteTexture = own.deleteTexture.bind(gl) as AnyFn;
  own.deleteTexture = (...a: unknown[]): unknown => {
    if (a[0]) sizes.delete(a[0] as WebGLTexture);
    return deleteTexture(...a);
  };
  return sizes;
}

/** Puts the readout on the page and starts it. Call before `game.boot()` so the art's uploads are counted. */
export function attachPerfReadout(game: Game): void {
  const gl = game.gl.gl;
  const textures = watchTextures(gl);

  const el = document.createElement("pre");
  el.style.cssText =
    "position:fixed;left:4px;top:4px;margin:0;padding:4px 6px;font:11px/1.25 monospace;color:#fff;background:rgba(0,0,0,.72);z-index:99;pointer-events:none;white-space:pre;max-width:96vw;overflow:hidden";
  document.body.appendChild(el);

  let frames: FrameSample[] = [];
  let longTasks: [number, number][] = [];
  const presses: PressSample[] = [];
  const worst = { gap: 0, work: 0, steps: 0, gpu: 0, step: 0 };
  let lastDrawn = NaN;
  let lastSim: unknown = null;
  let lastTick = 0;
  let lastNow = NaN;
  let wasStepping = false;

  game.onFrame((now, drawn, workMs) => {
    const sim = game.sim;
    const lastSimBefore = lastSim;
    const steps = sim && sim === lastSim ? Math.max(0, sim.tick - lastTick) : 0;
    lastSim = sim;
    lastTick = sim ? sim.tick : 0;
    const pacer = game.loop.pacer;
    const stepping = game.stepping;
    const live = stepping && wasStepping && sim === lastSimBefore;
    frames.push({
      now,
      drawn,
      workMs,
      steps,
      live,
      dt: now - lastNow,
      gap: drawn ? now - lastDrawn : NaN,
      gpuMs: pacer ? pacer.gpuMs : NaN,
      unfinished: pacer ? pacer.unfinished : NaN,
    });
    if (drawn) lastDrawn = now;
    lastNow = now;
    wasStepping = stepping;
    // A refresh's first step takes every press made since the one before
    // (InputState), and that step runs as the refresh's work starts: so a
    // press still waiting when a refresh has stepped was taken at its start.
    const started = performance.now() - workMs;
    for (const p of presses) {
      if (!Number.isNaN(p.step)) continue;
      if (steps > 0) p.step = Math.max(0, started - p.at);
      // The level stopped (a death, a menu) before any step came: nothing took it.
      else if (!stepping) p.step = Infinity;
    }
  });

  const press = (e: Event): void => {
    if ((e as KeyboardEvent).repeat) return;
    // Only a press made while the level is running waits for a step: at a
    // menu, or while a death holds the level, no step takes it (Infinity).
    presses.push({ at: e.timeStamp, handler: performance.now() - e.timeStamp, step: game.stepping ? NaN : Infinity });
    if (presses.length > 20) presses.shift();
  };
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("keydown", press, true);

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask" });
  } catch {
    // A browser without long-task timing shows none.
  }

  const update = (): void => {
    const now = performance.now();
    frames = frames.filter((f) => now - f.now < WINDOW_MS);
    longTasks = longTasks.filter((t) => now - t[0] < LONG_TASK_WINDOW_MS);
    const drawn = frames.filter((f) => f.drawn);
    const span = frames.length > 1 ? (frames[frames.length - 1].now - frames[0].now) / 1000 : 0;
    const gaps = stat(drawn.map((f) => f.gap).filter(Number.isFinite));
    const work = stat(frames.map((f) => f.workMs));
    // Steps a drawn frame: every refresh's steps since the frame drawn
    // before, over the refreshes the level was running in.
    const perDrawn: number[] = [];
    let run = 0;
    let total = 0;
    let liveMs = 0;
    for (const f of frames) {
      if (!f.live) {
        run = 0;
        continue;
      }
      run += f.steps;
      total += f.steps;
      liveMs += f.dt;
      if (f.drawn) {
        perDrawn.push(run);
        run = 0;
      }
    }
    const steps = stat(perDrawn);
    const gpu = stat(drawn.map((f) => f.gpuMs).filter(Number.isFinite));
    const owed = stat(drawn.map((f) => f.unfinished).filter(Number.isFinite));
    const taken = presses.filter((p) => Number.isFinite(p.step));
    const toHandler = stat(presses.map((p) => p.handler));
    const toStep = stat(taken.map((p) => p.step));
    let bytes = 0;
    let big = 0;
    for (const [w, h] of textures.values()) {
      bytes += w * h * 4;
      if (w >= 4096 || h >= 4096) big++;
    }
    worst.gap = Math.max(worst.gap, gaps.max || 0);
    worst.work = Math.max(worst.work, work.max || 0);
    worst.steps = Math.max(worst.steps, steps.max || 0);
    worst.gpu = Math.max(worst.gpu, gpu.max || 0);
    worst.step = Math.max(worst.step, toStep.max || 0);

    const canvas = game.canvas;
    const settings = game.save.get().settings;
    const speed = liveMs > 0 ? total / 240 / (liveMs / 1000) / (game.loop.timeScale || 1) : NaN;
    const heap = (performance as { memory?: { usedJSHeapSize: number } }).memory;
    const deviceMemory = (navigator as { deviceMemory?: number }).deviceMemory;
    const ctx = game.audio?.engine.ctx as (AudioContext & { outputLatency?: number }) | undefined;
    const framed = window.parent !== window;
    el.textContent = [
      game.gl.rendererName.slice(0, 110) || "(no name given)",
      `canvas ${canvas.width}x${canvas.height}  page ${canvas.clientWidth}x${canvas.clientHeight}  dpr ${window.devicePixelRatio}  mode ${settings.performanceMode ? "on" : "off"}  scale ${game.budget.scale}  cap ${n0(game.loop.drawFps)}  art ${game.textureRes ?? "-"} (${settings.textureQuality})`,
      `fps ${n1(span ? drawn.length / span : NaN)} drawn of ${n1(span ? frames.length / span : NaN)}   gap ${n0(gaps.avg)} avg ${n0(gaps.p95)} p95 ${n0(gaps.max)} max ms (worst ${n0(worst.gap)})`,
      `work ${n1(work.avg)} avg ${n1(work.p95)} p95 ${n1(work.max)} max ms (worst ${n0(worst.work)})   steps/frame ${n1(steps.avg)} avg ${n0(steps.max)} max (worst ${n0(worst.steps)})   speed ${Number.isFinite(speed) ? speed.toFixed(2) : "-"}`,
      `gpu ${n0(gpu.avg)} avg ${n0(gpu.max)} max ms a frame (worst ${n0(worst.gpu)})   owed ${n1(owed.avg)} avg ${n0(owed.max)} max frames   paced ${game.loop.pacer ? (game.loop.pacing ? "yes" : "no") : "-"}`,
      `press: handler ${n0(toHandler.avg)} avg ${n0(toHandler.max)} max   step ${n0(toStep.avg)} avg ${n0(toStep.max)} max ms (worst ${n0(worst.step)}, ${taken.length} of the last ${presses.length})`,
      `textures ${n0(bytes / 1048576)} MiB in ${textures.size} (${big} at 4096)   heap ${heap ? n0(heap.usedJSHeapSize / 1048576) : "-"} MiB   device ${deviceMemory ?? "-"} GB, ${navigator.hardwareConcurrency ?? "-"} threads`,
      `long tasks (10 s) ${longTasks.length}, ${n0(longTasks.reduce((a, t) => a + t[1], 0))} ms   sound ${ctx ? `${n0(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000)} ms late, ${ctx.state}` : "-"}   framed ${framed ? "yes" : "no"}`,
    ].join("\n");
  };
  window.setInterval(update, REFRESH_MS);
  update();
}
