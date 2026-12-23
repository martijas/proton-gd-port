// The measuring tools' own arithmetic (tools/perf/bench.mjs, shell.mjs): the
// parts that decide what a figure means, run without a browser. A wrong CPU
// list measures another run; a save the game rewrites measures another
// setting; a click counted for the wrong half of an A/B is the result.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSettings } from "../src/save/schema";
import { migrate } from "../src/save/store";

// Plain JavaScript, so loaded by address: importing either starts nothing
// (each runs its command line only when it is the script node was given).
/* eslint-disable @typescript-eslint/no-explicit-any */
const bench: any = await import(new URL("../tools/perf/bench.mjs", import.meta.url).href);
const shell: any = await import(new URL("../tools/perf/shell.mjs", import.meta.url).href);

// --- --cores ---------------------------------------------------------------------

test("--cores: a count starts at --core-base, a list is the CPUs themselves", () => {
  assert.equal(bench.parseCores(null), null);
  assert.equal(bench.parseCores("0"), null);
  assert.equal(bench.parseCores("all"), null);
  assert.deepEqual(bench.parseCores("2", 0, 32), { cpus: [0, 1], count: 2, list: "0,1" });
  assert.deepEqual(bench.parseCores("2", 4, 32), { cpus: [4, 5], count: 2, list: "4,5" });
  assert.deepEqual(bench.parseCores("4,5", 0, 32).cpus, [4, 5]);
  assert.deepEqual(bench.parseCores("6-7,2", 0, 32), { cpus: [2, 6, 7], count: 3, list: "2,6,7" });
  // One CPU named twice is one CPU.
  assert.deepEqual(bench.parseCores("3,3,2-3", 0, 32).cpus, [2, 3]);
});

test("--cores: what cannot be a CPU set is refused, not guessed at", () => {
  assert.throws(() => bench.parseCores("two", 0, 32), /count or a CPU list/);
  assert.throws(() => bench.parseCores("7-4", 0, 32), /count or a CPU list/);
  assert.throws(() => bench.parseCores("4,", 0, 32), /count or a CPU list/);
  // A CPU this machine does not have: taskset would fail, or worse, half apply.
  assert.throws(() => bench.parseCores("2", 31, 32), /this machine has 0-31/);
  assert.throws(() => bench.parseCores("30-33", 0, 32), /CPU 32, 33/);
  // A base moves a count; with a list it would be silently ignored.
  assert.throws(() => bench.parseCores("4,5", 2, 32), /--core-base goes with a count/);
});

test("a kernel CPU list reads as the CPUs it names, a single one included", () => {
  // A lone number is one CPU here (a thread pinned to CPU 5), never a count of five.
  assert.deepEqual(bench.parseCpuList("5"), [5]);
  assert.deepEqual(bench.parseCpuList("0-3,8"), [0, 1, 2, 3, 8]);
  assert.equal(bench.parseCpuList("0-"), null);
});

// --- the save a pass boots with ---------------------------------------------------

test("the save says the offer of Performance Mode was made, unless --offer", () => {
  assert.deepEqual(bench.benchSave(null).settings, { performanceAsked: true });
  assert.deepEqual(bench.benchSave({ performanceMode: true }).settings, { performanceAsked: true, performanceMode: true });
  // --offer with no settings is no save at all: a new player's first boot.
  assert.equal(bench.benchSave(null, true), null);
  assert.deepEqual(bench.benchSave({ particles: false }, true).settings, { particles: false });
  // The run's own word wins.
  assert.equal(bench.benchSave({ performanceAsked: false }).settings.performanceAsked, false);
});

test("the game keeps every setting the save asks for: no version step rewrites one", () => {
  // Written as version 3, "high" would come back "auto" from the step to
  // version 4, and a run asking for the full-size sheets would measure others.
  for (const quality of ["high", "medium", "low", "auto"] as const) {
    const save = migrate(JSON.parse(JSON.stringify(bench.benchSave({ textureQuality: quality, performanceMode: true, particles: false, shaders: false }))));
    assert.equal(save.settings.textureQuality, quality);
    assert.equal(save.settings.performanceMode, true);
    // Both off with the mode on: version 3's step would have turned these back on.
    assert.equal(save.settings.particles, false);
    assert.equal(save.settings.shaders, false);
  }
  const asked = migrate(JSON.parse(JSON.stringify(bench.benchSave(null)))).settings as unknown as Record<string, unknown>;
  // (A game from before the offer has no such setting and drops the key.)
  if ("performanceAsked" in defaultSettings()) assert.equal(asked.performanceAsked, true);
  // Everything else is a new save's.
  const fresh = defaultSettings() as unknown as Record<string, unknown>;
  for (const k of Object.keys(fresh)) if (k !== "performanceAsked") assert.deepEqual(asked[k], fresh[k], k);
  // …and so is the main menu: the hint arrows a save with no menuOpened would lose.
  assert.deepEqual(migrate(JSON.parse(JSON.stringify(bench.benchSave(null)))).menuOpened, { garage: false, creator: false });
});

// --- --gpu-burn -------------------------------------------------------------------

/** The shader sources spriteBatch.ts holds, by the name of the constant (its text, as written). */
function batchShaders(): Map<string, string> {
  const text = readFileSync(new URL("../src/engine/gl/spriteBatch.ts", import.meta.url), "utf8");
  const out = new Map<string, string>();
  for (const m of text.matchAll(/const (\w*_SOURCE) = `([\s\S]*?)`;/g)) out.set(m[1], m[2]);
  return out;
}

test("--gpu-burn finds every sprite fragment shader the batch has, and only those", () => {
  const shaders = batchShaders();
  const fragments = [...shaders].filter(([name]) => name.includes("FRAGMENT"));
  assert.ok(fragments.length >= 1, "spriteBatch.ts has a fragment shader");
  for (const [name, src] of fragments) {
    const out: string = bench.burnShader(src, 1234);
    assert.notEqual(out, src, `${name} is given the loop`);
    // The shader's own main runs whole, inside the new one.
    assert.equal(out.match(/\bvoid\s+main\s*\(/g)?.length, 1, name);
    assert.equal(out.match(/\bvoid\s+benchSpriteMain\s*\(/g)?.length, 1, name);
    assert.ok(out.includes("i < 1234"), name);
    assert.ok(out.indexOf("benchSpriteMain();") > out.indexOf("i < 1234"), "the loop runs before the shader's own work");
    // Its colour output is the one the result is folded into, through a uniform nothing sets (0): the picture is unchanged.
    const colour = /\bout\s+vec4\s+(\w+)\s*;/.exec(src)?.[1];
    assert.ok(colour && out.includes(`${colour}.a += burn * uBenchZero;`), name);
    // Everything the shader said is still there, in order.
    assert.ok(out.startsWith(src.replace(/\bvoid\s+main\s*\(\s*\)/, "void benchSpriteMain()")), name);
    // Compiled twice (a context restored), it is not wrapped twice.
    assert.equal(bench.burnShader(out, 1234), out);
  }
  for (const [name, src] of shaders) if (!name.includes("FRAGMENT")) assert.equal(bench.burnShader(src, 1234), src, `${name} is left alone`);
});

test("--gpu-burn leaves a shader that is not a sprite's as it was", () => {
  const post = "#version 300 es\nprecision mediump float;\nin vec2 vUv;\nuniform sampler2D uScene;\nout vec4 fragColor;\nvoid main() { fragColor = texture(uScene, vUv); }\n";
  assert.equal(bench.burnShader(post, 100), post);
  // The earlier 16-way shader is found the same way: by its inputs, not by a line of its body.
  const old = "#version 300 es\nprecision mediump float;\nin vec2 vUv;\nin vec4 vTint;\nflat in int vSheet;\nout vec4 fragColor;\nvec4 sampleSheet(int i, vec2 uv) { return vec4(1.0); }\nvoid main() {\n  vec4 texel = sampleSheet(vSheet, vUv);\n  fragColor = texel * vTint;\n}\n";
  assert.ok(bench.burnShader(old, 100).includes("benchSpriteMain();"));
});

test("--gpu-burn's page script patches what the page compiles and counts it", () => {
  const g = globalThis as any;
  const had = { window: g.window, ctx: g.WebGL2RenderingContext };
  const compiled: string[] = [];
  class FakeContext {
    shaderSource(_shader: unknown, source: string): void {
      compiled.push(source);
    }
  }
  try {
    g.window = {};
    g.WebGL2RenderingContext = FakeContext;
    new Function(bench.gpuBurnInit(77))();
    const gl = new FakeContext();
    const sprite = [...batchShaders()].find(([name]) => name.includes("FRAGMENT"))![1];
    gl.shaderSource(null, sprite);
    gl.shaderSource(null, "void main() { gl_Position = vec4(0.0); }");
    assert.ok(compiled[0].includes("i < 77"));
    assert.equal(compiled[1], "void main() { gl_Position = vec4(0.0); }");
    // The run stops at the start when this stays 0: a burn that patched nothing would read as a fast GPU.
    assert.deepEqual(g.window.__benchBurn, { n: 77, patched: 1 });
  } finally {
    g.window = had.window;
    g.WebGL2RenderingContext = had.ctx;
  }
});

// --- --ab -------------------------------------------------------------------------

test("--ab takes a name and a script per state, the script as written", () => {
  assert.deepEqual(bench.parseAb([]), []);
  assert.deepEqual(bench.parseAb(["paced:gd.loop.pacing = true", "free:gd.loop.pacing = false; x = a ? b : c"]), [
    { name: "paced", js: "gd.loop.pacing = true" },
    { name: "free", js: "gd.loop.pacing = false; x = a ? b : c" },
  ]);
  // A bare name is "as it stands".
  assert.deepEqual(bench.parseAb(["base", "other:f()"])[0], { name: "base", js: "" });
  assert.throws(() => bench.parseAb(["only:one()"]), /two states or more/);
  assert.throws(() => bench.parseAb(["a:1", "a:2"]), /share a name/);
  assert.throws(() => bench.parseAb(["gd.loop.pacing = true", "b:1"]), /name:script/);
});

test("an A/B's frames and clicks are counted for the state they happened in", () => {
  // Two states, 4 s a turn, two turns each: A draws every 20 ms, B every 50 ms and holds as many again.
  const switches = [[0, 0], [4000, 1], [8000, 0], [12000, 1]];
  const rows = [];
  for (let t = 0; t < 16000; t += 10) {
    const b = Math.floor(t / 4000) % 2 === 1;
    if (!b && t % 20 === 0) rows.push({ at: t, drew: true, held: false, ticks: 5, lag: 8, gpuMs: 6 });
    if (b && t % 50 === 0) rows.push({ at: t, drew: true, held: false, ticks: 12, lag: 40, gpuMs: 45 });
    if (b && t % 50 === 20) rows.push({ at: t, drew: false, held: true, ticks: 0, lag: -1, gpuMs: 45 });
  }
  const click = (ts: number, drawn: number | null, over: object = {}) => ({ ts, dropped: false, registered: 10, submitted: 20, drawn, presented: 48, ...over });
  const clicks = [
    click(1000, 60), // A
    click(9000, 80), // A, second turn
    click(5000, 200), // B
    click(4300, 150), // B, but 300 ms after the switch: the queue is still A's
    click(7900, 180), // made in B, drawn in A's turn
    click(13000, null), // its frame's fence was never seen
    click(2000, 70, { dropped: true }), // thrown away by the game: not a click at all
    click(2500, 70, { registered: null }), // never taken by a step
  ];
  const [a, b] = bench.summarizeAb({ states: ["A", "B"], switches, end: 16000 }, rows, clicks, 700);
  assert.equal(a.name, "A");
  assert.equal(a.seconds, 8);
  assert.equal(a.turns, 2);
  assert.equal(Math.round(a.drawnFps), 50);
  assert.equal(a.heldShare, 0);
  assert.equal(a.stepsPerDrawnFrame, 5);
  assert.equal(a.gpuLagMs.avg, 8);
  assert.deepEqual([a.clicks.n, a.clicks.leftOut], [2, 0]);
  assert.equal(a.clicks.drawnMs.avg, 70);
  assert.equal(Math.round(b.drawnFps), 20);
  assert.equal(b.heldShare, 0.5);
  assert.equal(b.pacerGpuMs.avg, 45);
  // Each turn's own rate, so one bad turn shows.
  assert.deepEqual([b.drawnFpsByTurn.n, Math.round(b.drawnFpsByTurn.min), Math.round(b.drawnFpsByTurn.max)], [2, 20, 20]);
  assert.deepEqual([b.clicks.n, b.clicks.leftOut], [1, 3]);
  assert.equal(b.clicks.drawnMs.max, 200);
});

test("an A/B cut short by the pass ending keeps what it has", () => {
  const out = bench.summarizeAb({ states: ["A", "B"], switches: [[100, 0]], end: 2100 }, [{ at: 150, drew: true, held: false, ticks: 4, lag: 5, gpuMs: -1 }, { at: 50, drew: true, held: false, ticks: 4, lag: 5, gpuMs: -1 }], [], 700);
  // The frame before the first switch belongs to no state.
  assert.equal(out[0].drawnFps, 0.5);
  assert.equal(out[0].pacerGpuMs.n, 0);
  assert.deepEqual([out[1].seconds, out[1].turns, out[1].drawnFps, out[1].clicks.n], [0, 0, 0, 0]);
});

// --- a press to its picture -------------------------------------------------------

test("a press's picture is the browser's figure only while every frame draws", () => {
  const taken = [
    // Its own frame drew at once: both figures are of the same frame.
    { registered: 8, submitted: 12, frameJs: 4, drawn: 40, presented: 48 },
    // Held: the frame that took the press drew nothing, the next one did.
    { registered: 8, submitted: 30, frameJs: 4, drawn: 70, presented: 24 },
    // Its fence was never seen.
    { registered: 9, submitted: 13, frameJs: 4, drawn: null, presented: 56 },
  ];
  const every = bench.clickPicture(taken, false);
  assert.equal(every.by, "presented");
  assert.deepEqual([every.ms.n, every.ms.max], [3, 56]);
  const held = bench.clickPicture(taken, true);
  assert.equal(held.by, "gpu");
  // 24 ms would be the picture from before the press; the GPU finished the press's own frame at 70.
  assert.deepEqual([held.ms.n, held.ms.avg, held.ms.max], [2, 55, 70]);
  // What presenting adds is taken from the one press where both are the same frame.
  assert.deepEqual([held.afterGpu.n, held.afterGpu.avg], [1, 8]);
});

test("stats keeps the smallest value too", () => {
  assert.deepEqual(bench.stats([3, 1, 2]), { n: 3, avg: 2, min: 1, p50: 2, p95: 3, p99: 3, max: 3 });
  assert.equal(bench.stats([]).min, 0);
});

// --- the catalog's window ---------------------------------------------------------

test("the window is the one the desktop opens for a game, per variant", () => {
  const html: string = shell.shellHtml("shipped", "/index.html", 768);
  assert.ok(html.includes('<section class="desktop-window desktop-window--game" '));
  assert.ok(html.includes('data-shell-background="rule"'));
  // desktop.ts opens the File Explorer first and leaves it behind the game:
  // the first window's place on a 768-high screen, then the second's.
  assert.ok(html.includes('<section class="desktop-window desktop-window--explorer" aria-label="File explorer" style="left:calc(50% - min(570px, 45vw) + 0px);top:55px;z-index:1">'));
  assert.ok(html.includes('<section class="desktop-window desktop-window--game" aria-label="Application window" style="left:calc(50% - min(570px, 45vw) + 25px);top:59px;z-index:2">'));
  // The game's frame is the page's only one: bench.mjs takes the newest child frame for the game.
  assert.equal(html.match(/<iframe\b/g)?.length, 1);
  // The Explorer closed: the game's window is the first, where the Explorer's was.
  const alone: string = shell.shellHtml("no-explorer", "/index.html", 768);
  assert.ok(!alone.includes("desktop-window--explorer"));
  assert.ok(alone.includes("left:calc(50% - min(570px, 45vw) + 0px);top:55px;z-index:2"));
  assert.ok(html.includes('class="desktop-window-frame games-frame"'));
  assert.ok(html.includes("allow=\"autoplay; gamepad; pointer-lock; accelerometer; gyroscope; clipboard-write; fullscreen 'none'\" src=\"/index.html\""));
  assert.ok(shell.shellHtml("maximized", "/index.html").includes('class="desktop-window desktop-window--game is-maximized"'));
  // Before games had a window of their own: every app's window, and a background that never rests.
  const before: string = shell.shellHtml("before", "/index.html");
  assert.ok(before.includes('<section class="desktop-window" '));
  assert.ok(before.includes('data-shell-background="moving"'));
  assert.ok(shell.shellHtml("no-blur", "/index.html").includes("backdrop-filter:none !important"));
  assert.ok(shell.shellHtml("no-background", "/index.html").includes('data-shell-background="none"'));
  // A short screen: the window moves up so its bottom stays above the bar.
  assert.ok(shell.shellHtml("no-explorer", "/index.html", 400).includes("top:55px"));
  assert.ok(shell.shellHtml("no-explorer", "/index.html", 300).includes(`top:${Math.max(0, Math.min(55, 300 - 56 - 185))}px`));
  // A tall one: the second window sits a whole step below the first.
  assert.ok(shell.shellHtml("shipped", "/index.html", 1080).includes("+ 25px);top:80px;z-index:2"));
});

test("the window's frame takes only a page of its own origin, and only a known variant", () => {
  assert.throws(() => shell.shellHtml("shipped", "https://example.com/"), /a path on this origin/);
  assert.throws(() => shell.shellHtml("shipped", "//example.com/"), /a path on this origin/);
  assert.throws(() => shell.shellHtml("glass", "/index.html"), /--shell is one of/);
  // A query is kept, escaped.
  assert.ok(shell.shellHtml("shipped", '/index.html?a=1&b="2"').includes('src="/index.html?a=1&amp;b=&quot;2&quot;"'));
});

test("the frame's size follows the window's rules in the style sheet", () => {
  // min(1140px, 90vw) by min(790px, 100vh - 115px), less the border and the 42 px title bar.
  assert.deepEqual(shell.frameSize(1366, 768), [1138, 609]);
  assert.deepEqual(shell.frameSize(1920, 1080), [1138, 746]);
  assert.deepEqual(shell.frameSize(1000, 600), [898, 441]);
});

test("the host page is built from the catalog's own files when a run starts", async () => {
  const catalog = mkdtempSync(join(tmpdir(), "gd-shell-test-"));
  try {
    writeFileSync(join(catalog, "style.css"), ".desktop-window { color: red; }\n");
    writeFileSync(join(catalog, "themes.ts"), "export function initTheme(): void { (window as any).themed = true; }\n");
    writeFileSync(join(catalog, "gridBackground.ts"), "export const MARK = 'grid-from-the-catalog';\nexport function mountGridBackground(c: HTMLCanvasElement) { (c as any).mark = MARK; return { pause() {}, resume() {}, dispose() {} }; }\nexport function backgroundShouldRest(w: Iterable<{ maximized: boolean; quiet: boolean }>): boolean { for (const x of w) if (x.maximized || x.quiet) return true; return false; }\n");
    // A desktop from before games had their own window: the copy is said to be out of date.
    writeFileSync(join(catalog, "desktop.ts"), "el.className = `desktop-window`; // desktop-window-titlebar desktop-window-frame games-frame calc(50% - min(570px, 45vw)\n");
    const host = await shell.startShell({ variant: "shipped", catalog, height: 768 });
    assert.equal(host.page("/index.html"), "/__shell/shell.html?game=%2Findex.html");
    assert.equal(host.warnings.length, 1);
    assert.match(host.warnings[0], /desktop-window--game/);
    assert.match(host.warnings[0], /proton-game-performance/);
    const ask = (url: string) => {
      const got = { status: 0, headers: {} as Record<string, string>, body: "" };
      const handled: boolean = host.routes({ url }, { writeHead: (s: number, h: Record<string, string>) => ((got.status = s), (got.headers = h)), end: (b?: unknown) => (got.body = String(b ?? "")) }, { "cross-origin-embedder-policy": "require-corp" });
      return { handled, ...got };
    };
    // Anything else is the dev server's to answer.
    assert.equal(ask("/index.html").handled, false);
    assert.equal(ask("/src/main.ts").handled, false);
    const page = ask(host.page("/index.html?x=1"));
    assert.equal(page.status, 200);
    assert.ok(page.body.includes('src="/index.html?x=1"'));
    // Isolated like the game's own page, or the frame inside it could not be.
    assert.equal(page.headers["cross-origin-embedder-policy"], "require-corp");
    const js = ask("/__shell/shell.js");
    assert.ok(js.body.includes("grid-from-the-catalog"), "the catalog's background code is in the bundle");
    assert.ok(js.body.includes("proton-game-performance"));
    // The style sheet is the one on disk at the moment it is asked for.
    assert.ok(ask("/__shell/style.css").body.includes("color: red"));
    writeFileSync(join(catalog, "style.css"), ".desktop-window { color: blue; }\n");
    assert.ok(ask("/__shell/style.css").body.includes("color: blue"));
    assert.equal(ask("/__shell/other").status, 404);
    // The window as it was before copies nothing that a newer desktop.ts could have dropped.
    assert.deepEqual((await shell.startShell({ variant: "before", catalog })).warnings, []);
    await assert.rejects(shell.startShell({ variant: "shipped", catalog: join(catalog, "missing") }), /--catalog/);
  } finally {
    rmSync(catalog, { recursive: true, force: true });
  }
});

test("a run's line in the side-by-side table", () => {
  const s = (avg: number, p95: number, max: number) => ({ n: 9, avg, p95, max });
  const json = {
    realtime: [
      {
        drawnFps: 18.84, drawnIntervalMs: { p95: 83.3 }, gameSpeed: 1, stepsPerDrawnFrame: { avg: 12.7 }, canvas: [569, 305], budget: { scale: 0.5, drawFps: 60 },
        clicks: { registeredMs: s(22, 51, 73), pictureMs: s(179.4, 240, 320), pictureBy: "gpu" },
        pacing: { on: true, heldShare: 0.31 }, coresBusy: { "gpu-process": 1.012, renderer: 0.61 }, shell: { background: "rule", resting: true }, reloads: 0, strayThreads: [], errors: [],
      },
    ],
  };
  const row = shell.shellRow("shipped", "on", json);
  assert.deepEqual(
    { fps: row.fps, picture: row.picture, by: row.pictureBy, held: row.held, background: row.background, budget: row.budget, notes: row.notes },
    { fps: 18.84, picture: "179/240/320", by: "gpu", held: "31%", background: "resting", budget: "0.5@60", notes: "" },
  );
  const line: string = shell.formatShellRow(row);
  assert.match(line, /^shipped\s+on\s+18\.8\s+83\s+1\.00\s+12\.7\s+22\/51\/73\s+179\/240\/320 gpu\s+31%\s+1\.01\/0\.61\s+569x305\s+0\.5@60\s+resting$/);
  // A run the dev server reloaded under says so on its line.
  json.realtime[0].reloads = 2;
  assert.match(shell.formatShellRow(shell.shellRow("shipped", "on", json)), /\[reloaded 2x\]$/);
  assert.equal(shell.shellRow("shipped", "on", { realtime: [] }), null);
});
