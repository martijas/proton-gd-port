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
//   deadlocked, fingerdash,      (the bare scene: no menus, no sound)
//   grief
//   play-deadlocked,             real play: index.html boots to the main menu,
//   play-fingerdash, play-grief  then opens the level with the same call the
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
//                     backend that works; "gpu" is a gl.finish() and a
//                     1-pixel readPixels after each frame (see --sync).
//   lowend            a weak machine: 1920x1080 at devicePixelRatio 2 (the
//                     game draws 3840x2160), the CPU throttled 4x
//                     (Emulation.setCPUThrottlingRate; --cpu <rate> to
//                     change) and WebGL2 on SwiftShader, Chromium's software
//                     renderer, so fill rate costs what it costs. "frame"
//                     (js + gpu) is the whole frame's cost. A 4K frame on
//                     SwiftShader is ~0.5 s, so the runs are short
//                     (scenario.lowend: 300 timed frames, 90 for GRIEF's
//                     ~0.5 s ones) and there is no counting pass (--count
//                     adds it); about 4 minutes.
//                     The distribution's /usr/bin/chromium may not start
//                     SwiftShader; the profile then tries Playwright's
//                     Chrome for Testing and Google Chrome (chromeCandidates).
//   laptop            a small school laptop (an 11.6 inch Chromebook: a
//                     2-core Celeron N4020, Intel UHD 600, 4 GB): 1366x768 at
//                     devicePixelRatio 1, the CPU throttled 6x, WebGL2 on
//                     SwiftShader and the readPixels wait, as lowend. Runs
//                     menu, fingerdash, play-fingerdash and the first seconds
//                     of play-deadlocked and play-grief (scenario.laptop);
//                     --only may name any other. The counting pass runs
//                     unthrottled, since it only counts. --size 1920x1080
//                     for the same machine on a bigger screen.
//   laptop-cpu        the same, on this machine's real GPU: only the CPU
//                     is slow. SwiftShader's fill costs far more than
//                     a real integrated GPU's and its threads are not
//                     throttled, so neither profile is that laptop: the pair
//                     brackets it (laptop: the picture is what costs;
//                     laptop-cpu: nothing but the JS does).
//   --cores N         holds the whole browser (page, GPU process and
//                     SwiftShader's threads, sound) to N cores with taskset:
//                     `--profile laptop --cores 2` is the nearest thing here
//                     to a 2-core machine with a GPU that cannot keep up.
//                     Two runs at once must not share cores (a shared pair
//                     drew 3.8 fps where the run alone drew 12.5; even alone,
//                     the same 2-core run differed by 40%): give each its
//                     own with --core-base B (CPUs B..B+N-1) or name them,
//                     `--cores 4,5` or `--cores 4-7`. SwiftShader pins its
//                     worker threads to CPUs 0..N-1 whatever taskset said, so
//                     the browser is started with a small preload library
//                     that keeps every thread on the set (built once with
//                     cc into ~/.cache/gd-bench; a run says so if it could
//                     not be, and names any thread it finds outside the set).
//   --sync readpixels|finish
//                     how "gpu" waits for a frame. readpixels (every
//                     profile's): gl.finish(), then one pixel of the drawing
//                     buffer read back, which cannot return before the frame
//                     is really drawn. finish: gl.finish() alone, which in
//                     Chrome does not wait at all (0.04 ms for a frame that
//                     cost 55.8), so that column is not a measurement. It is
//                     kept for baselines taken that way (the normal and
//                     laptop-cpu profiles used it): a --compare run takes
//                     its baseline's wait and leaves gpu and frame out of
//                     the table when it was finish. Take such a baseline
//                     again before comparing GPU or whole-frame times.
//   --gpu-burn N      N turns of a loop in every pixel a sprite shader
//                     draws (burnShader below; the picture is unchanged): a
//                     slow GPU's stand-in on a real one, for what SwiftShader
//                     cannot show (a real driver's queue, real fences). With
//                     `--profile laptop-cpu`, about 150000 turns bring this
//                     machine's GPU down to a small laptop's frame times.
//   Any profile takes --size WxH, --dpr, --cpu <rate> and --backend <name
//   prefix>, --count / --no-count (the second, counting pass) to override a
//   part of it.
//
// What the counting pass adds, a block per scenario under the table:
//   overdraw          the screen-space area of every instance the sprite
//                     batches are handed, clipped to the canvas, in screens
//                     (1 = every pixel shaded once), a frame; by the part of
//                     the scene that drew it (the draw layers B5..T4, the
//                     background, the ground, the player, the interface), by
//                     blend byte and by the texture it samples; the heaviest
//                     frame; and the share of the submitted area that falls
//                     off the canvas. results.json has every cell
//                     (results[].overdraw.byPartBlend) and a row per second
//                     of the level (results[].timeline: js, gpu, overdraw).
//   passes            binds of a framebuffer other than the screen, and
//                     full-screen draws (the screen-effect band's triangle,
//                     blitFramebuffer), a frame, and in how many frames.
//   textures          every texture the game's context holds, as RGBA8 bytes
//                     (width x height x 4), how many are 4096x4096, and the
//                     sizes (results[].textures.sizes). Both passes.
//   memory            decoded sound (every AudioBuffer: 4 bytes a sample a
//                     channel), the JS heap, and what each of the browser's
//                     processes holds (Linux, Pss), with the largest mappings
//                     of the page's and the GPU's process
//                     (results[].memory.top). On SwiftShader the textures
//                     are in the GPU process's own memory, as they are in the
//                     system memory an integrated GPU shares.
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
//                         the next. The save is written as one from a later
//                         version of the game, so no version step rewrites a
//                         setting the run asked for (benchSave).
//   --offer               the save otherwise says the one-time offer of
//                         Performance Mode was already made
//                         (settings.performanceAsked), or the alert would
//                         land in a reference frame: on a software renderer
//                         it comes up at the main menu. --offer leaves it to
//                         appear, as on a new save.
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
//   --init-js '<js>'      run before any of the page's own scripts: for what
//                         has to be in place before the game makes its GL
//                         context or compiles a shader. A flat-colour sprite
//                         shader, to see what the texture lookup costs:
//                         --init-js 'const s = WebGL2RenderingContext.prototype.shaderSource;
//                           WebGL2RenderingContext.prototype.shaderSource = function (sh, src) {
//                             return s.call(this, sh, src.replace("texture(uSheet, vUv)", "vec4(0.5)")); }'
//                         (The sprite shaders sample one sheet, uSheet. The
//                         earlier 16-way sampleSheet(vSheet, vUv) chain is
//                         gone, so a script that patches that line changes
//                         nothing now: the scratch scripts flat.js and one.js
//                         of the investigation that found the chain's cost
//                         no longer apply.)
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
//     seconds instead of minutes. After each frame the wait for the GPU is
//     timed separately (--sync; the GPU's share), outside the frame's JS time;
//   - the game's pacing on the GPU (GameLoop.pacing: a frame's picture held
//     back while earlier frames are unfinished) is switched off. Frames
//     handed over back to back would mostly be held, and a held frame leaves
//     the picture before it on the canvas: a reference capture would show the
//     wrong frame. Real-time passes measure with it.
// Each scenario is loaded twice: a clean timing pass, and a counting pass that
// also wraps every WebGL call and records a GC trace. Both capture the same
// reference frames, which doubles as a determinism check.
//
// Real time (--realtime [seconds], default: to the level's end or 600 s).
// The pump above gives every frame 1/60 s whatever it cost, so it cannot
// show what a slow machine does to the loop: more 240 Hz steps per drawn
// frame, the loop's 0.25 s clamp (slow motion past it), Performance Mode's
// budget moving, the GPU falling behind the page. With --realtime the page
// keeps its own clock, random numbers and requestAnimationFrame, under the
// profile's throttle, and is only watched. One pass per scenario, written to
// <out>/realtime.json (beside results.json, never over it); no reference
// frames, no physics hash check (the macro still plays by ticks, so the
// level's course is the same; `finished` says whether it got to the end).
//   node tools/perf/bench.mjs --profile laptop --only play-fingerdash --realtime 60 \
//     --settings '{"performanceMode":true}' --out <dir>
// It reports: frames drawn a second and the gaps between them; JS per frame;
// sim steps per drawn frame (4 at 60 fps; the histogram shows the catch-up);
// the level's speed against the real clock (under 1: slow motion) and the
// frames the clamp cut; Performance Mode's budget when the level came up and
// each change after; and, per drawn frame, how far behind the GPU is: a
// fence (gl.fenceSync) ends every drawn frame, and its row has the ms until
// the fence was seen signalled and how many earlier frames were still
// unfinished then. A fence only changes state between tasks, so those
// figures are as coarse as the gaps in the page's own work (a 2 ms timer,
// and the start and end of every frame).
//   Pacing: the game paces itself on the GPU (src/engine/gl/framePacer.ts),
//   and a real-time pass keeps that on: it reports the frames held, the GPU
//   time and the queue depth as the pacer has them. --no-pacing switches it
//   off for a before/after (or use --ab, below, for both in one pass).
//   --realtime-sync   waits for the GPU inside every frame (the profile's
//                     wait), as a pipeline with no slack would: the frame
//                     rate a page that blocked on the GPU would get.
//   --ab name:js      given once per state, two or more: an A/B inside one
//                     pass. The states take turns, --ab-ms each (4000), and
//                     each state's script runs when its turn starts:
//                       --ab 'paced:gd.loop.pacing = true' --ab 'free:gd.loop.pacing = false'
//                     Frames, steps, GPU lag and clicks are then reported per
//                     state (a click belongs to the state it was made in; one
//                     made in the first 700 ms of a turn, or drawn after the
//                     turn ended, is left out). Two separate runs of one
//                     setup differed by up to 3x here, with whatever else
//                     the machine was doing; states inside one run by about
//                     15%. realtime.json: realtime[].ab.
//   --shell [variant] the game inside a window of a copy of the Proton
//                     Catalog desktop, which is where players run it, and
//                     where it has cost 4-5x the bare page (the window's
//                     blur and the moving background are drawn by the same
//                     GPU). The copy has the File Explorer window the
//                     desktop keeps open behind a game's, whose blur alone
//                     cost the game more than half its frames (7.1 fps
//                     against 19.8). tools/perf/shell.mjs has the variants
//                     (shipped, maximized, each part removed, as it was
//                     before), and, run by itself, measures a list of them
//                     side by side.
//   --clicks [ms]     play-* scenarios: a mouse press and release sent through
//                     the DevTools protocol about every <ms> (default 700,
//                     plus a random 0-200), from 1.5 s after the level is up.
//                     The macro keeps playing (it overrides what the press
//                     would do), so the level's load is the same; each press
//                     is followed, from the event's own timestamp, to its
//                     pointerdown handler, to the 240 Hz step whose
//                     InputState.input() call takes it from the queue (the
//                     tick is kept), to the end of the first drawn frame
//                     after that step, to that frame's fence (the GPU has
//                     drawn it), and to the browser's own Event Timing figure
//                     (the next picture presented after the handler). In
//                     headless Chromium "presented" is the compositor's swap,
//                     not light from a screen. realtime.json keeps every
//                     click (realtime[].clicks.list).
//                     "A press to its picture" (clicks.pictureMs) is the
//                     figure to quote. With every frame drawing it is Event
//                     Timing's. Once a frame can be held (pacing), the next
//                     picture presented may still be the one from before the
//                     press, so it is the press's own frame drawn by the GPU,
//                     with what presenting adds reported beside it.
//
// Loading (the page opened to the menu, Play pressed to the first moving
// frame, long tasks with stacks, uploads, decodes, memory) is measured by
// tools/perf/load.mjs, not here: this file starts its clock once everything
// is loaded.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus as hostCpus, homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync, inflateSync } from "node:zlib";

/** False when a test imports this file for its helpers: nothing is launched and no handler is installed. */
const IS_MAIN = (() => {
  try {
    // Through whatever link it was started by.
    return Boolean(process.argv[1]) && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

// --- arguments -----------------------------------------------------------------

const argv = IS_MAIN ? process.argv.slice(2) : [];
function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = argv[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
}
/** Every value of a flag given more than once (--ab). */
function args(name) {
  const out = [];
  for (let i = 0; i < argv.length - 1; i++) if (argv[i] === `--${name}`) out.push(argv[i + 1]);
  return out;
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
const INIT_JS = arg("init-js", null) === null ? null : String(arg("init-js"));
/** --realtime [seconds]: the page's own clock and requestAnimationFrame (see the header). 0: off. */
const REALTIME = arg("realtime", null) === null ? 0 : arg("realtime") === true ? 600 : Math.max(1, Number(arg("realtime")) || 600);
/** --realtime-sync: wait for the GPU inside every real-time frame, as a pipeline with no slack would. */
const REALTIME_SYNC = Boolean(arg("realtime-sync", false));
/**
 * --shell [variant]: with --realtime, the game runs where players have it:
 * in a window of a copy of the Proton Catalog desktop (tools/perf/shell.mjs,
 * which names the variants; "shipped" when none is given). null: the bare page.
 */
const SHELL = arg("shell", null) === null ? null : arg("shell") === true ? "shipped" : String(arg("shell"));
/**
 * --clicks [ms]: with --realtime on a play-* scenario, a mouse click sent
 * through the DevTools protocol about every <ms> (default 700, each a random
 * 0-200 ms later so they do not lock to the frames), and how long each took
 * to reach the sim and the screen. 0: none.
 */
const CLICKS = arg("clicks", null) === null ? 0 : arg("clicks") === true ? 700 : Math.max(100, Number(arg("clicks")) || 700);
/** --no-pacing: the loop's pacing on the GPU switched off for a real-time pass (the virtual clock always runs without it). */
const NO_PACING = Boolean(arg("no-pacing", false));
/** --offer: leaves the one-time offer of Performance Mode to appear, as on a new save. */
const OFFER = Boolean(arg("offer", false));
/** --gpu-burn N: N turns of a loop in every sprite fragment, a slow real GPU's stand-in. 0: none. */
const GPU_BURN = Math.max(0, Math.floor(Number(arg("gpu-burn", 0)) || 0));

/**
 * The CPUs a --cores run is held to, as taskset's list, or null for all of
 * them. `spec` is a count ("2": CPUs base..base+1, `base` from --core-base)
 * or the CPUs themselves ("4,5", "4-7", "2,6-7"), so two runs side by side
 * can each have their own: two that share CPUs 0-1 measure each other (a
 * shared pair drew 3.8 fps where the same run alone drew 12.5).
 */
/** A kernel-style CPU list ("4,5", "4-7", "2,6-7") as sorted numbers; null when it is not one. */
export function parseCpuList(text) {
  const cpus = [];
  for (const part of String(text).trim().split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m || (m[2] !== undefined && Number(m[2]) < Number(m[1]))) return null;
    for (let c = Number(m[1]); c <= Number(m[2] ?? m[1]); c++) if (!cpus.includes(c)) cpus.push(c);
  }
  return cpus.sort((a, b) => a - b);
}
export function parseCores(spec, base = 0, ncpu = hostCpus().length) {
  if (spec === null || spec === undefined || spec === false || spec === "" || spec === 0 || spec === "0" || spec === "all") return null;
  const text = String(spec).trim();
  let cpus = [];
  if (/^\d+$/.test(text)) {
    const b = Math.floor(Number(base) || 0);
    if (b < 0) throw new Error(`--core-base is ${base}`);
    for (let i = 0; i < Number(text); i++) cpus.push(b + i);
  } else {
    if (Number(base)) throw new Error("--core-base goes with a count (--cores 2), not with a list of CPUs");
    cpus = parseCpuList(text);
    if (!cpus) throw new Error(`--cores is a count or a CPU list like 4,5 or 4-7, not ${spec}`);
  }
  const over = cpus.filter((c) => c >= ncpu);
  if (over.length) throw new Error(`--cores names CPU ${over.join(", ")}; this machine has 0-${ncpu - 1}`);
  return { cpus, count: cpus.length, list: cpus.join(",") };
}
/**
 * --cores N | <CPU list>, --core-base B: the whole browser (page, GPU
 * process, SwiftShader's threads, sound) held to those CPUs. null: all.
 */
const CORE_SET = IS_MAIN ? parseCores(arg("cores", null) === true ? null : arg("cores", null), Number(arg("core-base", 0)) || 0) : null;
const CORES = CORE_SET?.count ?? 0;

/**
 * --ab name:js, given two or more times, with --realtime: the states of an
 * in-run A/B. Each is a name and the script that switches the page to it
 * ("paced:gd.loop.pacing = true"); an empty script is "as it stands".
 */
export function parseAb(list) {
  const states = list.map((s) => {
    const text = String(s);
    const i = text.indexOf(":");
    const name = (i < 0 ? text : text.slice(0, i)).trim();
    if (!/^[\w.-]+$/.test(name)) throw new Error(`--ab is name:script, not ${text}`);
    return { name, js: i < 0 ? "" : text.slice(i + 1) };
  });
  if (states.length === 1) throw new Error("--ab needs two states or more (give it once per state)");
  if (new Set(states.map((s) => s.name)).size !== states.length) throw new Error("--ab: two states share a name");
  return states;
}
const AB = IS_MAIN ? parseAb(args("ab")) : [];
/** --ab-ms: how long each state of the A/B holds before the next takes over. */
const AB_MS = Math.max(500, Number(arg("ab-ms", 4000)) || 4000);
/** A click this soon after a switch is left out: the frames queued on the GPU are still the last state's. */
const AB_SETTLE_MS = 700;

/**
 * A save's version no step of the game's `migrate` reaches (src/save/store.ts:
 * each step is `version < N`), so the settings a run asks for are the ones it
 * gets. Written as the current version, a later step would rewrite them: the
 * step to version 4 turns textureQuality "high" into "auto".
 */
const SAVE_AS_GIVEN = 1000;
/**
 * The save an index.html pass boots with: the game's defaults, the run's
 * --settings over them, and the one-time offer of Performance Mode marked as
 * already made (settings.performanceAsked), so its alert never lands in a
 * reference frame or under a click; `offer` leaves it to appear as on a new
 * save. The main menu is a new save's too (its two hint arrows). A game from before the offer drops the key (its migrate keeps only
 * what it knows). null: no save at all.
 */
export function benchSave(settings, offer = false) {
  const merged = { ...(offer ? {} : { performanceAsked: true }), ...(settings ?? {}) };
  // A stored save with no menuOpened is read as an old player's, who has found
  // the icon kit and the creator: the main menu would lose a new save's two
  // hint arrows, which every baseline taken with no save has.
  return Object.keys(merged).length ? { version: SAVE_AS_GIVEN, settings: merged, menuOpened: { garage: false, creator: false } } : null;
}

/**
 * --gpu-burn: a sprite fragment shader given `n` turns of a loop to do before
 * its own work, so each pixel costs a real GPU real time: a stand-in for a
 * GPU that cannot keep up, on one that can. Any other shader comes back as it
 * was. The picture is the same to the bit: the loop's result is multiplied by
 * a uniform nothing sets (so it is 0, and the compiler cannot know) before it
 * is added to the colour.
 *
 * It tells a sprite shader by its inputs (vUv and vTint and no gl_Position:
 * the batch's program and the opaque one drawOpaque uses), not by any line
 * of its body, and wraps main() whole, so it holds whatever the shader does
 * inside. Runs in the page (gpuBurnInit): no reference to anything outside.
 */
export function burnShader(src, n) {
  if (!/\bvUv\b/.test(src) || !/\bvTint\b/.test(src) || /\bgl_Position\b/.test(src)) return src;
  const out = /\bout\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/.exec(src)?.[1];
  const main = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;
  if (!out || !main.test(src) || src.includes("benchSpriteMain")) return src;
  return `${src.replace(main, "void benchSpriteMain()")}
uniform highp float uBenchZero;
void main() {
  highp float burn = 0.0;
  for (int i = 0; i < ${Math.floor(n)}; i++) burn += sin(gl_FragCoord.x * float(i) + burn);
  benchSpriteMain();
  ${out}.a += burn * uBenchZero;
}
`;
}
/** The script that puts `burnShader` under every shader the page compiles (run before the page's own, as --init-js is). */
export function gpuBurnInit(n) {
  return `{
  const burn = ${burnShader.toString()};
  const shaderSource = WebGL2RenderingContext.prototype.shaderSource;
  const seen = (window.__benchBurn = { n: ${Math.floor(n)}, patched: 0 });
  WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
    const out = burn(String(source), seen.n);
    if (out !== String(source)) seen.patched++;
    return shaderSource.call(this, shader, out);
  };
}`;
}

/** The machine a run pretends to be. A --compare run takes its baseline's. */
const PROFILES = {
  normal: { width: 1280, height: 720, dprs: [1, 2], cpu: 1, sync: "readpixels", count: true, timeoutMs: 120000 },
  // software: WebGL2 on SwiftShader. own: which of a scenario's own frame counts it runs (scenario.lowend, scenario.laptop).
  lowend: { width: 1920, height: 1080, dprs: [2], cpu: 4, sync: "readpixels", count: false, timeoutMs: 600000, software: true, own: "lowend" },
  // The counting pass only counts, so it runs unthrottled (countCpu).
  laptop: { width: 1366, height: 768, dprs: [1], cpu: 6, sync: "readpixels", count: true, countCpu: 1, timeoutMs: 600000, software: true, own: "laptop" },
  // The same machine with this one's real GPU: only the CPU is slow.
  "laptop-cpu": { width: 1366, height: 768, dprs: [1], cpu: 6, sync: "readpixels", count: true, countCpu: 1, timeoutMs: 600000, software: false, own: "laptop" },
};
let PROFILE = String(arg("profile", "normal"));

// Set in main() once the profile (maybe the baseline's) is known.
let W = 1280;
let H = 720;
let CPU = 1;
/** The counting pass's throttle, when the profile gives it its own. */
let COUNT_CPU = 0;
let SYNC = "readpixels";
let COUNT = true;

/**
 * The scenarios. `frames` frames at 1/60 s each (4 sim ticks a frame);
 * `captures` are frame indices (0-based) whose picture is saved.
 * The levels replay test/macros/<id>.json through debug.html, from the start.
 */
/** Real play of Fingerdash on the laptop profile: the whole level. */
const LAPTOP_FD = 5220;
const SCENARIOS = [
  { name: "menu", url: "/index.html", kind: "menu", frames: 1200, captures: [30, 600, 1199] },
  // Whole levels: each macro finishes a little before its last frame here.
  { name: "stereo-madness", url: "/debug.html?level=1&macro=1", kind: "level", frames: 5160, captures: [120, 1500, 3000, 4500] },
  { name: "clubstep", url: "/debug.html?level=14&macro=1", kind: "level", frames: 5210, captures: [300, 1600, 3200, 4800] },
  { name: "deadlocked", url: "/debug.html?level=20&macro=1", kind: "level", frames: 6000, captures: [400, 1800, 3600, 5400] },
  // Fingerdash (official 21): the macro finishes at tick 20610, frame 5153.
  // (The laptop profile runs its first 30 s here and the whole level as play-fingerdash.)
  { name: "fingerdash", url: "/debug.html?level=21&macro=1", kind: "level", frames: 5220, captures: [300, 1500, 2900, 4300], laptop: { frames: 1800, captures: [300, 1500] } },
  // GRIEF draws ~20 ms a frame all the way through; its first 25 s are enough.
  { name: "grief", url: "/debug.html?level=149992717&macro=1", kind: "level", frames: 1500, captures: [300, 900, 1499], at2x: { frames: 600, captures: [300, 599] }, lowend: { frames: 90, captures: [89] } },
  // Real play: the game page, the level opened as a player opens it, the
  // macro played by the mod menu's macro player. 60 frames more than the
  // debug.html runs above for the first attempt's 1 s hold (120 for 2 s);
  // those `warm` frames (the level standing still) run but are left out of
  // the timings.
  { name: "play-deadlocked", url: "/index.html", kind: "play", play: { level: 20 }, warm: 60, frames: 6060, captures: [460, 1860, 3660, 5460], lowend: { frames: 360, captures: [200, 359] }, laptop: { frames: 660, captures: [460, 659] } },
  { name: "play-fingerdash", url: "/index.html", kind: "play", play: { level: 21 }, warm: 60, frames: 5280, captures: [360, 1560, 2960, 4360], laptop: { frames: LAPTOP_FD + 60, captures: [360, 1560, 2960, 4360].filter((c) => c < LAPTOP_FD + 60) } },
  // GRIEF is a two-player level: its first attempt holds 2 s, for the guide.
  { name: "play-grief", url: "/index.html", kind: "play", play: { level: 149992717, online: true }, warm: 120, frames: 1620, captures: [420, 1020, 1619], at2x: { frames: 720, captures: [420, 719] }, lowend: { frames: 210, captures: [209] }, laptop: { frames: 420, captures: [300, 419] } },
  // Society, a level whose particles cost about a fifth of a weak machine's
  // frame (under 5% on the two above), for what turning them off saves.
  // Played to the official track, as play-grief is.
  { name: "play-society", url: "/index.html", kind: "play", play: { level: 127323087, online: true }, warm: 120, frames: 1620, captures: [420, 1020, 1619], lowend: { frames: 240, captures: [239] } },
];
// What the lowend profile runs, at its own frame counts (scenario.lowend).
const LOWEND_SCENARIOS = ["menu", "deadlocked", "grief", "play-deadlocked", "play-grief", "play-society"];
// The laptop profile's, each with its own frame count too (scenario.laptop).
const LAPTOP_SCENARIOS = ["menu", "fingerdash", "play-fingerdash", "play-deadlocked", "play-grief"];
const OWN_SCENARIOS = { lowend: LOWEND_SCENARIOS, laptop: LAPTOP_SCENARIOS };
for (const sc of SCENARIOS) {
  if (sc.name === "menu") {
    sc.lowend = { frames: 300, captures: [30, 299] };
    sc.laptop = { frames: 600, captures: [30, 599] };
  }
  if (sc.name === "deadlocked") sc.lowend = { frames: 300, captures: [140, 299] };
}

// --- small helpers -------------------------------------------------------------

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const vlog = (...a) => VERBOSE && console.log(...a);

export function stats(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return { n: 0, avg: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))];
  const sum = v.reduce((a, b) => a + b, 0);
  return { n: v.length, avg: sum / v.length, min: v[0], p50: q(0.5), p95: q(0.95), p99: q(0.99), max: v[v.length - 1] };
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
async function startProxy(target, routes = null) {
  const up = new URL(target);
  // What makes a page cross-origin isolated; a route's own answers carry them too.
  const isolate = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "cross-origin-resource-policy": "same-origin" };
  const server = createServer((req, res) => {
    // --shell: the host page and its files, on the game's own origin.
    if (routes?.(req, res, isolate)) return;
    const fwd = httpRequest(
      { host: up.hostname, port: up.port, path: req.url, method: req.method, headers: { ...req.headers, host: up.host } },
      (r) => {
        const headers = { ...r.headers, ...isolate };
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

/** Every browser this run started and has not closed yet. */
const LIVE_BROWSERS = new Set();

/** Kills every browser still up, at once and without waiting: for the exit and signal handlers. */
export function killBrowsers() {
  for (const b of LIVE_BROWSERS) b.killNow();
  LIVE_BROWSERS.clear();
}
// No headless browser outlives the benchmark, however it ends: a normal exit,
// an error, a timeout, Ctrl-C or a kill. (One left behind keeps a page of the
// game running, menu music and all, until someone finds it.) A kill -9 of
// the benchmark itself runs none of this; each browser's watchdog (launch)
// covers that.
// They go in with the first browser (Browser.launch), so they cover load.mjs
// and shell.mjs, which start theirs through this file, and a test that only
// imports a helper gets none.
let exitHandlers = false;
function installExitHandlers() {
  if (exitHandlers) return;
  exitHandlers = true;
  process.on("exit", killBrowsers);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      killBrowsers();
      process.exit(sig === "SIGINT" ? 130 : 143);
    });
  }
  for (const ev of ["uncaughtException", "unhandledRejection"]) {
    process.on(ev, (e) => {
      console.error(e);
      killBrowsers();
      process.exit(1);
    });
  }
}

/**
 * A preload library that makes a process keep the CPUs it was started on.
 * SwiftShader gives each of its worker threads a CPU of its own by number,
 * 0..N-1 for the N it may use, whatever taskset said: under `taskset -c 4,5`
 * its two workers would sit on CPUs 0 and 1, outside the set, beside whatever
 * else runs there. With both calls answered "done" and nothing changed, every
 * thread stays on the set it inherits.
 */
const KEEP_CPUS_C = `#define _GNU_SOURCE
#include <sched.h>
#include <pthread.h>
int sched_setaffinity(pid_t pid, size_t n, const cpu_set_t *m) { (void)pid; (void)n; (void)m; return 0; }
int pthread_setaffinity_np(pthread_t t, size_t n, const cpu_set_t *m) { (void)t; (void)n; (void)m; return 0; }
`;
/** undefined: not tried yet; null: no compiler here. */
let keepCpusLib;
/**
 * The library's path, built once (its name carries the source's hash); null
 * without a C compiler. It is kept in the user's own cache folder, not the
 * shared temp folder: the browser loads whatever file is at this path.
 */
function keepCpusLibrary() {
  if (keepCpusLib !== undefined) return keepCpusLib;
  const hash = createHash("sha1").update(KEEP_CPUS_C).digest("hex").slice(0, 12);
  const dir = join(homedir(), ".cache", "gd-bench");
  const so = join(dir, `keep-cpus-${hash}.so`);
  if (!existsSync(so)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const c = join(dir, `keep-cpus-${hash}-${process.pid}.c`);
    const part = `${so}.${process.pid}`;
    writeFileSync(c, KEEP_CPUS_C);
    // Built beside its place and moved in, so a run starting at the same moment never loads half a file.
    const made = ["cc", "gcc", "clang"].some((cc) => spawnSync(cc, ["-shared", "-fPIC", "-O2", "-o", part, c], { stdio: "ignore" }).status === 0);
    rmSync(c, { force: true });
    if (made) renameSync(part, so);
  }
  keepCpusLib = existsSync(so) ? so : null;
  return keepCpusLib;
}

/**
 * What goes in front of the browser's own command for a --cores run: taskset
 * (every process the browser starts inherits the set) and, when it could be
 * built, the library above.
 */
export function coresPrefix(set = CORE_SET) {
  if (!set) return [];
  const lib = keepCpusLibrary();
  return ["taskset", "-c", set.list, ...(lib ? ["env", `LD_PRELOAD=${lib}`] : [])];
}

/**
 * The threads of a browser's processes that may run on a CPU outside the
 * set, as "process/thread: CPUs" (Linux). Empty when the set held, which is
 * what a --cores figure rests on.
 */
export function strayThreads(browser, set = CORE_SET) {
  const out = [];
  if (!set) return out;
  const allowed = new Set(set.cpus);
  try {
    for (const pid of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
      let cmd;
      try {
        cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      } catch {
        continue;
      }
      // (The watchdog's command line names the profile folder too; it is this script's own child, outside the set.)
      if (!cmd.includes(browser.dir) || Number(pid) === browser.watchdog?.pid) continue;
      const type = /--type=([a-z-]+)/.exec(cmd)?.[1] ?? "browser";
      let tids = [];
      try {
        tids = readdirSync(`/proc/${pid}/task`);
      } catch {
        continue;
      }
      for (const tid of tids) {
        try {
          const status = readFileSync(`/proc/${pid}/task/${tid}/status`, "utf8");
          const list = /^Cpus_allowed_list:\s*(\S+)/m.exec(status)?.[1];
          if (!list) continue;
          if ((parseCpuList(list) ?? []).some((c) => !allowed.has(c))) out.push(`${type}/${/^Name:\s*(.*)$/m.exec(status)?.[1] ?? tid}: ${list}`);
        } catch {
          // the thread ended while it was being read
        }
      }
    }
  } catch {
    // no /proc here
  }
  return [...new Set(out)];
}

export class Browser {
  /** `opts`: { width, height, coreSet (parseCores) } for a caller with a window and CPUs of its own. */
  static async launch(backendFlags, chrome = CHROME, opts = {}) {
    installExitHandlers();
    const dir = mkdtempSync(join(tmpdir(), "gd-bench-profile-"));
    // --cores: the browser and every process it starts inherit the CPU set.
    const taskset = coresPrefix(opts.coreSet === undefined ? CORE_SET : opts.coreSet);
    const proc = spawn(
      [...taskset, chrome][0],
      [
        ...[...taskset, chrome].slice(1),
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
        `--window-size=${opts.width ?? W},${opts.height ?? H}`,
        ...backendFlags,
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    const b = new Browser();
    b.proc = proc;
    b.dir = dir;
    LIVE_BROWSERS.add(b);
    // The watchdog: a shell of its own session that waits for this process to
    // go and then kills the browser, if it is still the one started here (its
    // command line names the profile folder). It is what closes the browser
    // when the benchmark is killed outright and no handler runs.
    if (proc.pid && existsSync("/bin/sh") && existsSync("/proc")) {
      const script = `while kill -0 ${process.pid} 2>/dev/null; do sleep 1; done; if grep -qa -- '${dir}' /proc/${proc.pid}/cmdline 2>/dev/null; then kill -9 ${proc.pid}; fi; rm -rf '${dir}'`;
      b.watchdog = spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" });
      b.watchdog.unref();
    }
    try {
      const portFile = join(dir, "DevToolsActivePort");
      for (let i = 0; i < 200 && !existsSync(portFile); i++) await sleep(50);
      if (!existsSync(portFile)) throw new Error(`Chromium did not start: ${stderr.slice(-500)}`);
      await sleep(50);
      const [port, path] = readFileSync(portFile, "utf8").split("\n");
      const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
      await new Promise((res, rej) => {
        ws.onopen = res;
        ws.onerror = rej;
      });
      b.ws = ws;
      ws.onmessage = (e) => b.onMessage(JSON.parse(e.data));
      return b;
    } catch (e) {
      b.killNow();
      throw e;
    }
  }

  /** The browser's process and its profile folder, gone now; safe to call twice. */
  killNow() {
    LIVE_BROWSERS.delete(this);
    try {
      this.proc?.kill("SIGKILL");
    } catch {
      // already gone
    }
    try {
      this.watchdog?.kill("SIGKILL");
    } catch {
      // already gone
    }
    try {
      rmSync(this.dir, { recursive: true, force: true });
    } catch {
      // the profile folder is temporary anyway
    }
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
      // Never waits on a browser that has stopped answering.
      await Promise.race([this.send("Browser.close"), sleep(3000)]);
    } catch {
      // already gone
    }
    await sleep(200);
    this.killNow();
  }
}

export async function newPage(browser) {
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
    /**
     * Evaluates in the page's child frame (--shell: the game, inside the host
     * page's window), in the frame's newest document. undefined while there
     * is none. Needs `watchFrames` first.
     */
    async frameEval(expression) {
      const ctx = page.frameContexts?.at(-1);
      if (!ctx) return undefined;
      const r = await browser.send("Runtime.evaluate", { expression, contextId: ctx.id, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    },
    /** Keeps `frameContexts`: the script contexts of the page's child frames, oldest first. After Runtime.enable. */
    async watchFrames() {
      page.frameContexts = [];
      const top = (await browser.send("Page.getFrameTree", {}, sessionId)).frameTree.frame.id;
      return browser.on((m) => {
        if (m.sessionId !== sessionId) return;
        if (m.method === "Runtime.executionContextCreated") {
          const c = m.params.context;
          if (c.auxData?.isDefault && c.auxData.frameId !== top) page.frameContexts.push(c);
        } else if (m.method === "Runtime.executionContextDestroyed") {
          page.frameContexts = page.frameContexts.filter((c) => c.id !== m.params.executionContextId);
        } else if (m.method === "Runtime.executionContextsCleared") {
          page.frameContexts = [];
        }
      });
    },
  };
  return page;
}

/** CPU time so far (ms, from 10 ms ticks) of a browser's processes, by kind ("renderer", "gpu-process", ...). Linux. */
export function processCpu(browser) {
  const out = {};
  try {
    for (const pid of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
      try {
        const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
        if (!cmd.includes(browser.dir) || Number(pid) === browser.watchdog?.pid) continue;
        const kind = /--type=([a-z-]+)/.exec(cmd)?.[1] ?? "browser";
        // utime and stime: the 14th and 15th fields, counted from after the name's closing bracket.
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        out[kind] = (out[kind] ?? 0) + (Number(f[11]) + Number(f[12])) * 10;
      } catch {
        // the process ended while it was being read
      }
    }
  } catch {
    // no /proc here
  }
  return out;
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

/**
 * A browser on the first backend that gives WebGL2 (`slow`: on SwiftShader).
 * `opts` goes to Browser.launch; opts.chrome names the one browser to try.
 */
export async function launchWithBackend(only, slow, opts = {}) {
  const all = slow ? SLOW_BACKENDS : BACKENDS;
  const list = only ? [...BACKENDS, ...SLOW_BACKENDS].filter((b, i, a) => b.name.startsWith(only) && a.findIndex((x) => x.name === b.name) === i) : all;
  for (const chrome of opts.chrome ? [opts.chrome] : slow ? chromeCandidates() : [CHROME]) {
    if (!existsSync(chrome)) continue;
    for (const backend of list) {
      let browser;
      try {
        browser = await Browser.launch(backend.flags, chrome, opts);
        const renderer = await probeBackend(browser);
        if (renderer && (!slow || only || /swiftshader/i.test(renderer))) {
          CHROME = chrome;
          return { browser, backend: backend.name, flags: backend.flags, renderer, chrome };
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
    reloads: 0,
  });
  // A pass is one load of the page. The dev server reloads a page whose
  // source changed under it, and the pass then starts over: its figures are
  // the new load's, which is said beside them.
  try {
    B.reloads = Number(sessionStorage.getItem("bench:loads") ?? 0);
    sessionStorage.setItem("bench:loads", String(B.reloads + 1));
  } catch {
    // no storage: not counted
  }

  // index.html: a fresh save, with the run's settings, before the game reads
  // it. (One browser runs every pass, and the game writes its save as it goes.)
  if (CFG.kind !== "level") {
    try {
      localStorage.clear();
      if (CFG.save) localStorage.setItem("gd:save", JSON.stringify(CFG.save));
    } catch (e) {
      B.error = `could not write the save: ${e}`;
    }
  }

  // Every texture the game's context holds, by its size: what is uploaded,
  // not what is drawn. Kept in both passes (an upload is rare).
  const textures = new Map();
  let texturePeak = 0;
  {
    const proto = WebGL2RenderingContext.prototype;
    const note = (gl, w, h) => {
      if (gl.canvas?.id !== "gl" || !(w > 0) || !(h > 0)) return;
      const t = gl.getParameter(gl.TEXTURE_BINDING_2D);
      if (!t) return;
      textures.set(t, [w, h]);
      let sum = 0;
      for (const [tw, th] of textures.values()) sum += tw * th * 4;
      if (sum > texturePeak) texturePeak = sum;
    };
    const texImage2D = proto.texImage2D;
    proto.texImage2D = function (...a) {
      const r = texImage2D.apply(this, a);
      try {
        if (a[0] === this.TEXTURE_2D && a[1] === 0) {
          const src = a.length >= 9 ? null : a[5];
          if (src) note(this, src.naturalWidth ?? src.videoWidth ?? src.width, src.naturalHeight ?? src.videoHeight ?? src.height);
          else note(this, a[3], a[4]);
        }
      } catch {
        // counting must never break an upload
      }
      return r;
    };
    const texStorage2D = proto.texStorage2D;
    proto.texStorage2D = function (...a) {
      const r = texStorage2D.apply(this, a);
      try {
        if (a[0] === this.TEXTURE_2D) note(this, a[3], a[4]);
      } catch {
        // as above
      }
      return r;
    };
    const deleteTexture = proto.deleteTexture;
    proto.deleteTexture = function (t) {
      textures.delete(t);
      return deleteTexture.call(this, t);
    };
  }
  B.textures = () => {
    const sizes = [...textures.values()].sort((a, b) => b[0] * b[1] - a[0] * a[1]);
    let bytes = 0;
    for (const [w, h] of sizes) bytes += w * h * 4;
    return { count: sizes.length, bytes, peakBytes: texturePeak, at4096: sizes.filter(([w, h]) => w >= 4096 && h >= 4096).length, sizes: sizes.map(([w, h]) => `${w}x${h}`) };
  };

  // Decoded sound: every AudioBuffer the page decodes is held as 32-bit
  // floats, a channel at a time, at the sound card's rate.
  B.audio = { buffers: 0, bytes: 0, seconds: 0 };
  {
    const proto = (window.BaseAudioContext ?? window.AudioContext)?.prototype;
    const decode = proto?.decodeAudioData;
    if (decode) {
      proto.decodeAudioData = function (...a) {
        const note = (buf) => {
          try {
            B.audio.buffers++;
            B.audio.bytes += buf.length * buf.numberOfChannels * 4;
            B.audio.seconds += buf.duration;
          } catch {
            // counting must never break a decode
          }
        };
        const ok = a[1];
        if (typeof ok === "function") a[1] = (buf) => (note(buf), ok(buf));
        const r = decode.apply(this, a);
        if (typeof ok !== "function") r?.then?.(note, () => undefined);
        return r;
      };
    }
  }

  // --init-js: before any of the page's scripts (a patched shaderSource, say).
  if (CFG.initJs) {
    try {
      new Function(CFG.initJs)();
    } catch (e) {
      B.error = `--init-js: ${e?.stack ?? e}`;
    }
  }

  // --ab: each state's script, compiled now so a slip in one stops the run
  // before it starts, and run at each change of state (abSwitch).
  const abStates = [];
  for (const s of CFG.ab ?? []) {
    try {
      abStates.push({ name: s.name, run: s.js ? new Function(s.js) : null });
    } catch (e) {
      B.error = `--ab ${s.name}: ${e?.stack ?? e}`;
    }
  }

  // Virtual clock: fixed epoch, frozen until the first frame, 1/60 s a frame.
  // (--realtime leaves the page its own clock, random numbers and frames.)
  let vnow = 1000;
  if (!CFG.realtime) performance.now = () => vnow;

  // Seeded Math.random (mulberry32), reseeded at the first frame.
  let seed = CFG.seed >>> 0;
  if (!CFG.realtime) {
    Math.random = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // requestAnimationFrame: queued here, run by the pump below.
  let queue = [];
  let nextId = 1;
  const nativeRaf = window.requestAnimationFrame.bind(window);
  if (!CFG.realtime) {
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      queue.push({ id, cb });
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      queue = queue.filter((e) => e.id !== id);
    };
  }

  // GL call counting (counting pass only): every WebGL2 method, by name.
  const glCounts = Object.create(null);
  let counting = false;
  if (CFG.countGL) {
    const proto = WebGL2RenderingContext.prototype;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d || typeof d.value !== "function" || name === "constructor") continue;
      const orig = d.value;
      // Render-target passes: a framebuffer other than the screen bound
      // ("@pass"), and a draw that is not the sprite batch's instanced one
      // ("@fullscreen": the screen-effect band's triangle over the screen).
      const extra = name === "bindFramebuffer" ? "@pass" : name === "drawArrays" || name === "blitFramebuffer" ? "@fullscreen" : null;
      proto[name] = function (...a) {
        if (counting) {
          glCounts[name] = (glCounts[name] ?? 0) + 1;
          if (extra && (extra !== "@pass" || a[1])) glCounts[extra] = (glCounts[extra] ?? 0) + 1;
        }
        return orig.apply(this, a);
      };
    }
  }

  // Overdraw (counting pass only): the screen-space area of every instance a
  // sprite batch is handed, clipped to the viewport, in screens (1 = every
  // pixel of the canvas shaded once), by the part of the scene that drew it,
  // by blend byte and by the texture unit it samples. The vertex shader's
  // own arithmetic (spriteBatch.ts VERTEX_SOURCE), done here on the cpu.
  const AREA_PARTS = 19; // 16 scene parts, then: after the parts, the interface, anything else
  const LABEL_AFTER = 16, LABEL_UI = 17, LABEL_OTHER = 18;
  const area = CFG.countGL
    ? { label: LABEL_OTHER, cur: new Float64Array(AREA_PARTS * 8), curSheet: new Float64Array(16), sum: new Float64Array(AREA_PARTS * 8), sumSheet: new Float64Array(16),
        total: [], ui: [], submitted: 0, visible: 0, instances: 0, alphaPass: 0, peak: null }
    : null;
  B.area = area;
  const polyA = new Float64Array(32);
  const polyB = new Float64Array(32);
  /** The area of a convex polygon (n corners in polyA) inside the clip square. */
  function clippedArea(n) {
    let a = polyA, b = polyB, m = n;
    for (let e = 0; e < 4; e++) {
      const axis = e >> 1, sign = e & 1 ? -1 : 1;
      let k = 0;
      for (let i = 0; i < m; i++) {
        const j = i + 1 === m ? 0 : i + 1;
        const x0 = a[2 * i], y0 = a[2 * i + 1], x1 = a[2 * j], y1 = a[2 * j + 1];
        const d0 = sign * (axis ? y0 : x0) + 1, d1 = sign * (axis ? y1 : x1) + 1;
        if (d0 >= 0) {
          b[2 * k] = x0;
          b[2 * k + 1] = y0;
          k++;
        }
        if (d0 >= 0 !== d1 >= 0) {
          const t = d0 / (d0 - d1);
          b[2 * k] = x0 + (x1 - x0) * t;
          b[2 * k + 1] = y0 + (y1 - y0) * t;
          k++;
        }
      }
      m = k;
      const s = a;
      a = b;
      b = s;
      if (m < 3) return 0;
    }
    let sum = 0;
    for (let i = 0; i < m; i++) {
      const j = i + 1 === m ? 0 : i + 1;
      sum += a[2 * i] * a[2 * j + 1] - a[2 * j] * a[2 * i + 1];
    }
    return Math.abs(sum) / 2;
  }
  const areaBytes = new WeakMap();
  function measure(data, count, start, cam, alphaPass) {
    let u8 = areaBytes.get(data.buffer);
    if (!u8) areaBytes.set(data.buffer, (u8 = new Uint8Array(data.buffer)));
    const base = data.byteOffset;
    const { cos, sin, sx, sy, mx, my } = cam;
    const row = area.label * 8;
    for (let i = start; i < start + count; i++) {
      const o = i * 12;
      const dx = (data[o + 4] - cam.cx) * mx, dy = data[o + 5] - cam.cy;
      const ax = data[o] * my, ay = data[o + 1], bx = data[o + 2] * my, by = data[o + 3];
      const Cx = (dx * cos + dy * sin) * sx, Cy = (-dx * sin + dy * cos) * sy;
      const Ux = (ax * cos + ay * sin) * sx, Uy = (-ax * sin + ay * cos) * sy;
      const Vx = (bx * cos + by * sin) * sx, Vy = (-bx * sin + by * cos) * sy;
      const fo = base + i * 48 + 44;
      const tri = u8[fo + 3] === 1;
      const full = Math.abs(Ux * Vy - Uy * Vx) * (tri ? 2 : 4);
      if (!(full > 0)) continue;
      const ex = Math.abs(Ux) + Math.abs(Vx), ey = Math.abs(Uy) + Math.abs(Vy);
      let vis;
      if (Math.abs(Cx) + ex <= 1 && Math.abs(Cy) + ey <= 1) vis = full;
      else if (Cx - ex >= 1 || Cx + ex <= -1 || Cy - ey >= 1 || Cy + ey <= -1) vis = 0;
      else {
        polyA[0] = Cx - Ux + Vx;
        polyA[1] = Cy - Uy + Vy;
        polyA[2] = Cx + Ux + Vx;
        polyA[3] = Cy + Uy + Vy;
        if (tri) {
          polyA[4] = Cx - Ux - Vx;
          polyA[5] = Cy - Uy - Vy;
        } else {
          polyA[4] = Cx + Ux - Vx;
          polyA[5] = Cy + Uy - Vy;
          polyA[6] = Cx - Ux - Vx;
          polyA[7] = Cy - Uy - Vy;
        }
        vis = clippedArea(tri ? 3 : 4);
      }
      const blend = u8[fo + 2] & 7;
      area.submitted += full / 4;
      area.instances++;
      if (vis <= 0) continue;
      const screens = vis / 4;
      area.cur[row + blend] += screens;
      area.curSheet[u8[fo] & 15] += screens;
      // A band that does not hold the background draws its additive sprites twice (SpriteBatch.bandAlpha).
      if (alphaPass && (blend === 1 || blend === 2 || blend === 3)) area.alphaPass += screens;
    }
  }
  /** Wraps one sprite batch's view and draw calls; once per batch. */
  function hookBatch(batch) {
    if (!area || !batch || batch.__benchArea) return;
    batch.__benchArea = true;
    const cam = { cx: 0, cy: 0, sx: 1, sy: 1, cos: 1, sin: 0, mx: 1, my: 1 };
    const beginFrame = batch.beginFrame;
    batch.beginFrame = function (cx, cy, wide, high, degrees = 0) {
      cam.cx = cx;
      cam.cy = cy;
      cam.sx = 2 / wide;
      cam.sy = 2 / high;
      const r = (degrees * Math.PI) / 180;
      cam.cos = Math.cos(r);
      cam.sin = Math.sin(r);
      return beginFrame.call(this, cx, cy, wide, high, degrees);
    };
    const setMirror = batch.setMirror;
    batch.setMirror = function (f) {
      cam.mx = 1 - 2 * f;
      cam.my = f >= 0.5 ? -1 : 1;
      return setMirror.call(this, f);
    };
    // drawOpaque (a background image, drawn with blending off) hands what it
    // may not draw that way to `draw`, on this same batch: its instances are
    // measured here, once, and not again on the way through.
    let inOpaque = false;
    const draw = batch.draw;
    batch.draw = function (data, count, start = 0) {
      if (counting && count > 0 && !inOpaque) measure(data, count, start, cam, this.bandAlpha === true);
      return draw.call(this, data, count, start);
    };
    const drawOpaque = batch.drawOpaque;
    if (typeof drawOpaque === "function") {
      batch.drawOpaque = function (data, count, start = 0) {
        if (counting && count > 0) measure(data, count, start, cam, this.bandAlpha === true);
        inOpaque = true;
        try {
          return drawOpaque.call(this, data, count, start);
        } finally {
          inOpaque = false;
        }
      };
    }
  }
  /** Names what is drawing, for `measure`: `label` while obj.method runs, `after` once it returns. */
  function hookLabel(obj, method, label, after) {
    if (!area || !obj || typeof obj[method] !== "function" || obj[`__benchLabel_${method}`]) return;
    obj[`__benchLabel_${method}`] = true;
    const orig = obj[method];
    obj[method] = function (...a) {
      area.label = label === null ? a[0] : label;
      try {
        return orig.apply(this, a);
      } finally {
        area.label = after;
      }
    };
  }
  function hookArea() {
    if (!area) return;
    const g = CFG.kind === "level" ? window.__gd : window.gd;
    const scene = g?.scene;
    hookBatch(scene?.batch);
    hookBatch(g?.batch);
    hookLabel(scene, "drawPart", null, LABEL_AFTER);
    hookLabel(scene, "draw", LABEL_OTHER, LABEL_OTHER);
    hookLabel(g?.ui, "draw", LABEL_UI, LABEL_OTHER);
  }
  function areaFrame(f) {
    let total = 0, ui = 0;
    for (let i = 0; i < area.cur.length; i++) {
      const v = area.cur[i];
      total += v;
      if (i >= LABEL_UI * 8 && i < (LABEL_UI + 1) * 8) ui += v;
      area.sum[i] += v;
    }
    for (let i = 0; i < 16; i++) area.sumSheet[i] += area.curSheet[i];
    area.total.push(total);
    area.ui.push(ui);
    area.visible += total;
    if (!area.peak || total > area.peak.total) area.peak = { frame: f, total, parts: Array.from(area.cur), sheets: Array.from(area.curSheet) };
    area.cur.fill(0);
    area.curSheet.fill(0);
  }

  // Phase timers: wrap a method on an object so its time adds to acc[key].
  const acc = Object.create(null);
  // A key's timer runs once at a time: a wrapped method that calls another
  // under the same key (drawOpaque falling back to draw) is not counted twice.
  const running = Object.create(null);
  function wrap(obj, method, key) {
    if (!obj || typeof obj[method] !== "function" || obj[method].__benchWrapped) return;
    const orig = obj[method];
    const w = function (...a) {
      if (running[key]) return orig.apply(this, a);
      running[key] = true;
      const t = realNow();
      try {
        return orig.apply(this, a);
      } finally {
        running[key] = false;
        acc[key] = (acc[key] ?? 0) + (realNow() - t);
      }
    };
    w.__benchWrapped = true;
    obj[method] = w;
  }

  const menuUp = () => window.gd?.stack?.top?.name === "menu" && !!window.gd.ui;
  // The main menu asks the network for the news feed as it opens, and its
  // News button gains a "!" when the feed lands: a capture taken before that
  // differs from one taken after by nothing the game's code did (a compare
  // read "1 reference frame changed" for exactly that mark). So the menu
  // scenario hands out no frame until the feed has landed or failed, 8 s at
  // most; B.news says which, for the report.
  let newsAsked = 0;
  let newsFeed = null;
  function newsLanded() {
    if (!newsAsked) {
      newsAsked = realNow();
      import("/src/online/news.ts").then((m) => (newsFeed = m.news ?? false), () => (newsFeed = false));
    }
    const landed = newsFeed && !newsFeed.loading && (newsFeed.feed != null || newsFeed.failure != null);
    if (!landed && newsFeed !== false && realNow() - newsAsked <= 8000) return false;
    B.news = { landed: !!landed, waitedMs: Math.round(realNow() - newsAsked) };
    return true;
  }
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
    return menuUp() && newsLanded();
  }

  function instrument() {
    // The area hooks first: a timer wrapped under one of them would be
    // wrapped again, and count its time twice.
    hookArea();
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
    // Inside scene.draw (and ui.draw): choosing what is on screen, and the
    // time spent in the batch's own GL calls (the upload and the draw).
    const g = CFG.kind === "level" ? window.__gd : window.gd;
    wrap(g?.scene?.list, "visible", "gather");
    wrap(g?.scene?.batch, "draw", "glSubmit");
    wrap(g?.scene?.batch, "drawOpaque", "glSubmit");
    if (g?.batch !== g?.scene?.batch) {
      wrap(g?.batch, "draw", "glSubmit");
      wrap(g?.batch, "drawOpaque", "glSubmit");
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
   * Waits for the frame's GPU work. "readpixels": gl.finish(), then one pixel
   * of the drawing buffer read back, which cannot return before the frame is
   * really drawn. "finish": gl.finish() alone, which in Chrome does not wait
   * (the call is passed on to the GPU process and returns: 0.04 ms for a
   * frame that readPixels showed to cost 55.8), so the gpu column is then
   * not a measurement; it is kept for comparing against a baseline taken
   * that way.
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
      if (area) areaFrame(f);
      if (f % 60 === 0 && performance.memory) B.heap.push(performance.memory.usedJSHeapSize);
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

  // --realtime: the page keeps its own clock and its own frames; each
  // requestAnimationFrame callback is only watched. One row per callback:
  // its timestamp, its JS time, the GPU wait (--realtime-sync), the sim
  // steps it ran, whether it drew, the tick it ended on, the time in
  // sim.step, Performance Mode's resolution step and the canvas height.
  //
  // Behind the page's back, how far the GPU is: every drawn frame ends with a
  // fence (gl.fenceSync), and the fences are asked between tasks whether the
  // GPU has got that far (a fence's state only moves between tasks, so the
  // answer is as fine as the gaps between the page's own work: a timer every
  // 2 ms, and the start and end of each frame). A row's last three columns:
  // ms from the frame's end until its fence was seen signalled (-1: never),
  // the frames still unfinished on the GPU when this one was handed over,
  // and the rAF callback's start by the real clock.
  //
  // Clicks (--clicks): each pointerdown is followed from the event's own
  // timestamp (when the browser took it from the DevTools protocol) to its
  // handler, to the step that took the press from the game's input queue
  // (InputState.input, the call Game.tick makes), to the end of the first
  // drawn frame after that step, to that frame's fence.
  let recording = false;
  //
  // Pacing (the game's own FramePacer, loop.pacing): a frame it holds runs
  // its steps and draws nothing. A row's next columns: the --ab state it ran
  // in, whether the pacer held it, and the pacer's own figures as it had
  // them at the frame's end (a frame's GPU time, how many unfinished frames
  // it allows, how many there were), and whether pacing was on.
  const rt = (B.rt = { rows: [], started: 0, ended: 0, endedBy: "", clicks: [], events: [], longTasks: [], loaf: [], abSwitches: [], extra: null, origin: performance.timeOrigin, fencesLeft: 0 });
  // --ab: the state the clock says it is, switched to at a frame's start (or
  // when the pass begins), outside anything timed. [when, state] is kept.
  let abNow = -1;
  const abSwitch = (now) => {
    if (!abStates.length) return;
    const i = Math.floor(Math.max(0, now - rt.started) / CFG.abMs) % abStates.length;
    if (i === abNow) return;
    abNow = i;
    try {
      abStates[i].run?.();
    } catch (e) {
      B.error = `--ab ${abStates[i].name}: ${e?.stack ?? e}`;
    }
    rt.abSwitches.push([now, i]);
  };
  if (CFG.realtime) {
    let finishedAt = 0;
    const fences = [];
    // Whether the game's pacer held the frame now running: its `begin` says so.
    let heldNow = false;
    const hookPacer = () => {
      const p = window.gd?.loop?.pacer;
      if (!p || p.__benchHeld || typeof p.begin !== "function") return;
      p.__benchHeld = true;
      const begin = p.begin;
      p.begin = function (now) {
        const held = begin.call(this, now);
        if (held) heldNow = true;
        return held;
      };
    };
    const pollFences = () => {
      if (!fences.length) return;
      const gl = (glCtx ??= glCanvas()?.getContext("webgl2") ?? null);
      if (!gl) return;
      const now = realNow();
      while (fences.length) {
        const f = fences[0];
        const st = gl.clientWaitSync(f.sync, 0, 0);
        if (st === gl.TIMEOUT_EXPIRED) break;
        gl.deleteSync(f.sync);
        fences.shift();
        f.row[9] = st === gl.WAIT_FAILED ? -1 : now - f.at;
        for (const c of f.clicks) c.doneAt = now;
      }
    };
    setInterval(pollFences, 2);
    const hookInput = () => {
      const inp = window.gd?.input;
      if (!inp || inp.__benchClicks) return;
      inp.__benchClicks = true;
      const input = inp.input;
      inp.input = function (player) {
        const r = input.call(this, player);
        if (recording && (player ?? 1) === 1 && r.buttons && r.buttons.includes(true)) {
          const now = realNow();
          for (const c of rt.clicks) {
            if (c.regAt !== undefined || c.dropped) continue;
            c.regAt = now;
            c.regTick = liveSim()?.tick ?? -1;
          }
        }
        return r;
      };
      // A press the game throws away: the level was not stepping (the player dead, a menu up).
      for (const name of ["drop", "clear"]) {
        const orig = inp[name];
        inp[name] = function () {
          for (const c of rt.clicks) if (c.regAt === undefined) c.dropped = true;
          return orig.call(this);
        };
      }
    };
    window.addEventListener(
      "pointerdown",
      (e) => {
        if (!recording) return;
        hookInput();
        rt.clicks.push({ ts: e.timeStamp, at: realNow(), tick: liveSim()?.tick ?? -1 });
      },
      true,
    );
    try {
      // The browser's own figure: from the event's timestamp to the next picture presented after its handlers.
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.name === "pointerdown") rt.events.push([e.startTime, e.processingStart, e.processingEnd, e.duration]);
      }).observe({ type: "event", durationThreshold: 16, buffered: true });
    } catch {
      // no Event Timing here
    }
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (recording) rt.longTasks.push([e.startTime, e.duration]);
      }).observe({ type: "longtask" });
    } catch {
      // no Long Tasks here
    }
    try {
      // What a long frame was made of: the scripts that ran in it, by the function that started each.
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!recording || e.duration <= 50) continue;
          rt.loaf.push({ at: +(e.startTime - rt.started).toFixed(0), ms: +e.duration.toFixed(0), blocking: +e.blockingDuration.toFixed(0), toRender: +(e.renderStart - e.startTime).toFixed(0), scripts: e.scripts.map((s) => `${s.invokerType}:${s.invoker}:${s.sourceFunctionName}@${(s.sourceURL || "").split("/").pop()}:${s.duration.toFixed(0)}ms`) });
        }
      }).observe({ type: "long-animation-frame" });
    } catch {
      // no Long Animation Frames here
    }
    window.requestAnimationFrame = (cb) =>
      nativeRaf((t) => {
        if (!recording) return cb(t);
        instrument();
        hookInput();
        hookPacer();
        pollFences();
        abSwitch(realNow());
        for (const k in acc) acc[k] = 0;
        const sim0 = liveSim();
        const tick0 = sim0 ? sim0.tick : 0;
        if (frameJs) frameJs();
        heldNow = false;
        const t0 = realNow();
        cb(t);
        const t1 = realNow();
        if (CFG.rtSync) sync();
        const t2 = realNow();
        const sim1 = liveSim();
        const drew = (acc.uiDraw ?? 0) > 0 || (acc.sceneDraw ?? 0) > 0;
        const loop = window.gd?.loop;
        const pacer = loop?.pacing ? loop.pacer : null;
        const row = [t, t1 - t0, t2 - t1, sim1 && sim1 === sim0 ? sim1.tick - tick0 : 0, drew ? 1 : 0, sim1 ? sim1.tick : -1, acc.sim ?? 0, window.gd?.budget?.scale ?? 1, glCanvas()?.height ?? 0, -1, fences.length, t0, window.gd?.budget?.drawFps ?? 0,
          abNow, heldNow ? 1 : 0, pacer && Number.isFinite(pacer.gpuMs) ? pacer.gpuMs : -1, pacer?.depth ?? 0, pacer?.unfinished ?? 0, pacer ? 1 : 0];
        rt.rows.push(row);
        if (drew) {
          const gl = (glCtx ??= glCanvas()?.getContext("webgl2") ?? null);
          const sync = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          const shown = [];
          for (const c of rt.clicks) {
            if (c.regAt === undefined || c.submitAt !== undefined) continue;
            c.submitAt = t2;
            c.frameJs = t1 - t0;
            c.inFlight = fences.length;
            shown.push(c);
          }
          if (sync) {
            gl.flush();
            fences.push({ sync, at: t2, row, clicks: shown });
          }
        }
        pollFences();
        if (CFG.kind !== "menu" && sim1?.state?.finished && !finishedAt) finishedAt = t2;
        const over = t2 - rt.started > CFG.realtime * 1000;
        if (over || (finishedAt && t2 - finishedAt > 1000)) {
          recording = false;
          rt.ended = t2;
          rt.endedBy = over ? "time" : "level finished";
          rt.fencesLeft = fences.length;
          // Whatever a --setup-js or --ab script left for the results (window.__benchExtra).
          try {
            rt.extra = window.__benchExtra ? JSON.parse(JSON.stringify(window.__benchExtra)) : null;
          } catch (e) {
            rt.extra = String(e);
          }
          // The last fences get a moment to land before the page is read.
          setTimeout(() => {
            pollFences();
            rt.fencesLeft = fences.length;
            B.done = true;
          }, 500);
        }
      });
  }

  const poll = setInterval(() => {
    try {
      if (!isReady()) return;
      clearInterval(poll);
      // (The menu's wait for the news feed is the network's time, not the page's loading.)
      B.readyAt = newsAsked || realNow();
      if (CFG.kind === "level") {
        const hb = document.getElementById("hitboxes");
        if (hb) hb.checked = false;
      }
      instrument();
      // Pacing on the GPU (GameLoop.pacing) holds a frame's picture back
      // while earlier frames are unfinished. Frames pumped back to back on
      // the virtual clock would be held most of the time, and a held frame
      // leaves the picture before it on the canvas: in a reference capture,
      // and under a gpu column that then waited for nothing. So it is off
      // there, always; a real-time pass keeps it unless --no-pacing.
      const loop = (window.gd ?? window.__gd)?.loop;
      B.pacing = loop && "pacing" in loop ? { was: !!loop.pacing, on: !!loop.pacing && !CFG.pacingOff } : null;
      if (B.pacing && CFG.pacingOff) loop.pacing = false;
      if (CFG.gpuBurn && !(window.__benchBurn?.patched > 0)) throw new Error("--gpu-burn: the page compiled no sprite fragment shader to put the loop in");
      if (CFG.setupJs) new Function(CFG.setupJs)();
      B.released = true;
      if (CFG.realtime) {
        rt.started = realNow();
        abSwitch(rt.started);
        // Where Performance Mode's budget already stands when the level comes up.
        rt.budgetAtStart = window.gd?.budget ? { scale: window.gd.budget.scale, drawFps: window.gd.budget.drawFps } : null;
        recording = true;
        return;
      }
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

/**
 * What the browser's processes hold in memory, in MB, by kind (Linux: the
 * Pss of /proc/<pid>/smaps_rollup, shared pages split between their users).
 * On SwiftShader the textures live in the GPU process's own memory, as they
 * would in the system memory an integrated GPU shares; on a real GPU they
 * are in its own memory and do not show here.
 */
export function processMemory(browser, detail = true) {
  const out = { totalMB: 0, byKind: {}, largestRendererMB: 0, top: {} };
  // The largest mappings of a process, by the name the kernel gives them.
  const mappings = (pid) => {
    const by = {};
    let name = "";
    for (const line of readFileSync(`/proc/${pid}/smaps`, "utf8").split("\n")) {
      const head = /^[0-9a-f]+-[0-9a-f]+ \S+ \S+ \S+ \S+\s*(.*)$/.exec(line);
      if (head) name = head[1].replace(/^\/.*\//, "").replace(/\s*\(deleted\)$/, "") || "(anonymous)";
      else if (line.startsWith("Pss:")) by[name] = (by[name] ?? 0) + Number(/(\d+)/.exec(line)[1]) / 1024;
    }
    return Object.fromEntries(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, +v.toFixed(1)]));
  };
  let largest = 0;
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
      const sub = /--utility-sub-type=([\w.]+)/.exec(cmd)?.[1];
      const kind = sub ? `${type} ${sub.split(".").slice(-2, -1)[0] ?? sub}` : type;
      let pss = 0;
      try {
        pss = Number(/^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0) / 1024;
      } catch {
        continue;
      }
      out.byKind[kind] = +((out.byKind[kind] ?? 0) + pss).toFixed(1);
      out.totalMB += pss;
      if (type === "renderer" && pss > out.largestRendererMB) {
        out.largestRendererMB = +pss.toFixed(1);
        largest = pid;
      }
      if (type === "gpu-process" && detail) {
        try {
          out.top["gpu-process"] = mappings(pid);
        } catch {
          // not readable: the total stands
        }
      }
    }
  } catch {
    return null;
  }
  try {
    if (largest && detail) out.top.renderer = mappings(largest);
  } catch {
    // as above
  }
  out.totalMB = +out.totalMB.toFixed(1);
  return out.totalMB > 0 ? out : null;
}

async function runPass(browser, sc, dpr, opts) {
  const page = await newPage(browser);
  try {
    await page.send("Page.enable");
    // --shell: the game is the host page's child frame, and everything asked
    // of "the page" below is asked of that frame.
    const stopWatching = opts.shell ? await page.watchFrames() : null;
    await page.send("Runtime.enable");
    const ask = opts.shell ? (expression) => page.frameEval(expression) : (expression) => page.eval(expression);
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: dpr, mobile: false });
    const rate = opts.count && COUNT_CPU ? COUNT_CPU : CPU;
    if (rate !== 1) await page.send("Emulation.setCPUThrottlingRate", { rate });
    // The save the page boots with: the defaults, plus --settings. Real play
    // also turns the sound down, since the music's beat pulses the picture by
    // what the sound card happens to have played, which no two runs share.
    // It has no other effect: the simulation never reads the sound.
    // (A real-time pass keeps the sound as a player has it: decoding and
    // mixing it is part of what the machine has to do. The browser is muted.)
    const settings = sc.kind === "play" && !opts.realtime ? { musicVolume: 0, sfxVolume: 0, ...(SETTINGS ?? {}) } : SETTINGS;
    const cfg = {
      kind: sc.kind, play: sc.play ?? null, frames: sc.frames, captures: sc.captures, seed: 12345, countGL: !!opts.count, marks: !!opts.count, settleMs: 300,
      save: benchSave(settings, OFFER), setupJs: SETUP_JS, frameJs: FRAME_JS,
      // --gpu-burn goes in first, so an --init-js that patches shaders too sees the page's own source.
      initJs: [GPU_BURN ? gpuBurnInit(GPU_BURN) : null, INIT_JS].filter(Boolean).join("\n;\n") || null, gpuBurn: GPU_BURN,
      sync: SYNC, realtime: opts.realtime ?? 0, rtSync: REALTIME_SYNC,
      // Pacing on the GPU: never on the virtual clock (see the page's ready step).
      pacingOff: !opts.realtime || NO_PACING,
      ab: opts.realtime ? AB : [], abMs: AB_MS,
    };
    // (--shell: in the game's frame only; the host page runs as it ships.)
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `${opts.shell ? "if (window.top !== window) " : ""}(${pageHarness.toString()})(${JSON.stringify(cfg)});` });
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
    await page.send("Page.navigate", { url: opts.origin + (opts.shell ? opts.shell.page(sc.url) : sc.url) });
    const limit = t0 + Number(arg("timeout", PROFILES[PROFILE].timeoutMs)) + (opts.realtime ?? 0) * 1000;
    let st;
    // --clicks: a press and, 50 ms later, its release, left of the middle of
    // the screen, from 1.5 s after the level is up (past the first attempt's
    // hold). `at` is this side's clock when the press was sent, `ack` when
    // the browser answered, which it does once the page has handled it.
    const sent = [];
    let clicking = false;
    let loadSampledAt = 0;
    let loadPeakMB = 0;
    const clicker = opts.realtime && CLICKS && sc.kind === "play"
      ? (async () => {
          while (!st?.released && !st?.done) await sleep(50);
          await sleep(1500);
          clicking = true;
          // Left of the middle of the game's picture: of the screen, or of the window's frame in the host page.
          const box = opts.shell ? await page.eval(`(() => { const r = document.querySelector("iframe.games-frame").getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`) : [0, 0, W, H];
          const at = { x: Math.round(box[0] + box[2] * 0.3), y: Math.round(box[1] + box[3] * 0.55), button: "left", clickCount: 1 };
          while (clicking) {
            const row = { at: Date.now(), ack: 0 };
            sent.push(row);
            await page.send("Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...at });
            row.ack = Date.now();
            await sleep(50);
            await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", buttons: 0, ...at });
            await sleep(Math.max(0, CLICKS - 50) + Math.random() * 200);
          }
        })().catch(() => undefined)
      : null;
    // What the browser's processes spent between the pass being let go and its end.
    let cpuFrom = null;
    for (;;) {
      st = await ask(`({ released: !!window.__bench?.released, done: !!window.__bench?.done, frame: window.__bench?.frame ?? -1, error: window.__bench?.error ?? null })`).catch(() => null);
      if (st?.error) throw new Error(st.error);
      if (st?.released && !cpuFrom) cpuFrom = { at: Date.now(), cpu: processCpu(browser) };
      if (st?.done) break;
      if (Date.now() > limit) throw new Error(`${sc.name}: timed out (frame ${st?.frame}, released ${st?.released}); page errors: ${errors.slice(0, 3).join(" | ")}`);
      // While the page loads (and only then: nothing is being timed yet), the
      // most its processes held at once: decoded images wait there for their upload.
      if (!st?.released && Date.now() - loadSampledAt >= 250) {
        loadSampledAt = Date.now();
        const m = processMemory(browser, false);
        if (m && m.totalMB > loadPeakMB) loadPeakMB = m.totalMB;
      }
      await sleep(st?.released ? 200 : 50);
    }
    clicking = false;
    const wallMs = Date.now() - t0;
    // Cores kept busy, by kind of process: CPU time over wall time.
    let coresBusy = null;
    if (cpuFrom && Date.now() - cpuFrom.at > 500) {
      const cpu = processCpu(browser);
      coresBusy = Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, +((v - (cpuFrom.cpu[k] ?? 0)) / (Date.now() - cpuFrom.at)).toFixed(3)]).filter(([, v]) => v >= 0.005));
    }
    const heap = await page.send("Runtime.getHeapUsage").catch(() => null);
    const memory = processMemory(browser);
    if (memory) memory.loadPeakMB = Math.max(loadPeakMB, 0);
    const result = await ask(`(() => {
      const B = window.__bench;
      const g = window.__gd ?? window.gd;
      const list = g?.scene?.list;
      const A = B.area;
      return { frames: B.frames, gl: B.gl, captures: B.captures, readyAt: B.readyAt, firstFrameAt: B.firstFrameMs, isolated: self.crossOriginIsolated, physicsHash: B.hash ?? null,
        textures: B.textures(), heapSamples: B.heap, rt: B.rt, audio: B.audio, pacing: B.pacing ?? null, burn: window.__benchBurn ?? null, news: B.news ?? null,
        budget: window.gd?.budget ? { scale: window.gd.budget.scale, drawFps: window.gd.budget.drawFps } : null,
        area: A ? { total: A.total, ui: A.ui, sum: Array.from(A.sum), sumSheet: Array.from(A.sumSheet), submitted: A.submitted, visible: A.visible, instances: A.instances, alphaPass: A.alphaPass, peak: A.peak } : null,
        endTick: g?.sim?.tick ?? null, dead: g?.sim?.state?.dead ?? null, finished: g?.sim?.state?.finished ?? null,
        attempt: window.gd?.run?.attempt ?? null,
        drawList: list?.stats ? { ...list.stats, dynamicRun: list.dynamic?.length ?? null, hasLive: !!g.scene.live } : null,
        canvas: (() => { const c = document.getElementById('gl'); return c ? [c.width, c.height] : null; })(),
        frameSize: [innerWidth, innerHeight], reloads: B.reloads };
    })()`);
    stopWatching?.();
    // --shell: what the host page did (whether its background rested, what the game told it).
    const shellState = opts.shell ? await page.eval("window.__shell ?? null").catch(() => null) : null;
    let gc = null;
    if (opts.count) {
      await browser.send("Tracing.end");
      await traceDone;
      gc = countGc(traceEvents);
    }
    off();
    return { ...result, wallMs, errors, gc, heapEnd: heap, memory, sent, strayThreads: strayThreads(browser), coresBusy, shell: shellState };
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
  // Render-target passes and full-screen draws, a frame; and how many frames had any.
  const passes = count?.gl?.length
    ? {
        perFrame: stats(count.gl.map((g) => g["@pass"] ?? 0)),
        framesWithPass: count.gl.filter((g) => (g["@pass"] ?? 0) > 0).length,
        fullscreenPerFrame: stats(count.gl.map((g) => g["@fullscreen"] ?? 0)),
        clearsPerFrame: stats(count.gl.map((g) => g.clear ?? 0)),
      }
    : null;
  const overdraw = count?.area ? summarizeArea(count.area, sc.warm ?? 0) : null;
  // One row per second of the level (60 frames): where in it the time goes.
  const timeline = [];
  for (let i = 0; i < fr.length; i += 60) {
    const part = fr.slice(i, i + 60);
    const mean = (k) => part.reduce((a, r) => a + (r[k] ?? 0), 0) / part.length;
    const od = count?.area ? count.area.total.slice(fr[i].f, fr[i].f + part.length) : null;
    timeline.push({ f: fr[i].f, js: +mean("js").toFixed(3), gpu: +mean("gpu").toFixed(3), frame: +mean("frame").toFixed(3), overdraw: od?.length ? +(od.reduce((a, b) => a + b, 0) / od.length).toFixed(3) : null });
  }
  return {
    name: sc.name,
    passes,
    overdraw,
    timeline,
    textures: timing.textures ?? null,
    audio: timing.audio ?? null,
    memory: timing.memory ?? null,
    frames: fr.length,
    loadMs: timing.readyAt,
    firstFrameMs: timing.firstFrameAt,
    wallMs: timing.wallMs,
    endTick: timing.endTick,
    physicsHash: timing.physicsHash,
    physicsDeterministic: count ? timing.physicsHash === count.physicsHash : null,
    // Pacing on the GPU as the game had it (`was`) and as the run left it (`on`: never, on the virtual clock); null: none in this game.
    pacing: timing.pacing ?? null,
    // The menu scenario: whether the news feed had landed before the first frame (its "!" on the News button), in each pass.
    news: timing.news ? { landed: !!timing.news.landed && (count?.news ? !!count.news.landed : true), waitedMs: timing.news.waitedMs } : null,
    reloads: (timing.reloads ?? 0) + (count?.reloads ?? 0),
    strayThreads: [...new Set([...(timing.strayThreads ?? []), ...(count?.strayThreads ?? [])])],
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
    heap: {
      endUsedMB: timing.heapEnd ? timing.heapEnd.usedSize / 1048576 : null,
      endTotalMB: timing.heapEnd ? timing.heapEnd.totalSize / 1048576 : null,
      peakUsedMB: timing.heapSamples?.length ? Math.max(...timing.heapSamples) / 1048576 : null,
      garbageKBPerFrame: gcFreed === null ? null : gcFreed / Math.max(1, fr.length),
    },
    timerIsolated: timing.isolated,
    gc: count?.gc ?? null,
    gl: count?.gl?.length ? { callsPerFrame: stats(calls), drawsPerFrame: stats(draws), byName: top } : null,
    errors: [...new Set([...(timing.errors ?? []), ...(count?.errors ?? [])])].slice(0, 10),
  };
}

const PART_NAMES = ["background", "middleground", "B5", "B4", "B3", "B2", "B1", "streak + B1 particles", "player particles under", "player", "player particles over", "T1", "T2", "T3", "T4", "ground", "after the layers (circles, fireworks)", "interface", "other"];
const BLEND_NAMES = ["normal", "add", "add-sprite", "add-particle", "straight", "cover-straight", "multiply", "invert"];
// Texture units (spriteBatch.ts): the eight sheets in the atlas file's order, then the rest.
const SHEET_NAMES = ["FireSheet_01", "GJ_GameSheet", "GJ_GameSheet02", "GJ_GameSheet03", "GJ_GameSheet04", "GJ_GameSheetGlow", "GJ_ParticleSheet", "PixelSheet_01", "background image", "ground image", "ground detail", "icons", "icons 2", "interface page (and flat colour)", "font", "font 2 / middleground / scratch"];

/** The counting pass's area sums as screens per frame (1 = the whole canvas shaded once). */
function summarizeArea(a, warm) {
  const n = Math.max(1, a.total.length);
  const perFrame = (v) => +(v / n).toFixed(4);
  const table = (cells) => {
    const byPart = {}, byBlend = {}, byPartBlend = {};
    for (let p = 0; p < PART_NAMES.length; p++) {
      for (let b = 0; b < 8; b++) {
        const v = cells[p * 8 + b];
        if (!(v > 0)) continue;
        byPart[PART_NAMES[p]] = (byPart[PART_NAMES[p]] ?? 0) + v;
        byBlend[BLEND_NAMES[b]] = (byBlend[BLEND_NAMES[b]] ?? 0) + v;
        byPartBlend[`${PART_NAMES[p]} / ${BLEND_NAMES[b]}`] = v;
      }
    }
    return { byPart, byBlend, byPartBlend };
  };
  const sorted = (o, f) => Object.fromEntries(Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, v]) => [k, f(v)]));
  const sheets = (cells, f) => sorted(Object.fromEntries(cells.map((v, i) => [SHEET_NAMES[i], v]).filter(([, v]) => v > 0)), f);
  const t = table(a.sum);
  const level = a.total.map((v, i) => v - a.ui[i]).slice(warm);
  const peak = a.peak ? table(a.peak.parts) : null;
  const r4 = (v) => +v.toFixed(4);
  return {
    // Whole frame, and without the interface's own sprites.
    screens: stats(a.total.slice(warm)),
    levelScreens: stats(level),
    interfaceScreens: stats(a.ui.slice(warm)),
    instancesPerFrame: perFrame(a.instances),
    // Of the area handed to the GPU, the share that falls outside the canvas.
    offscreenShare: a.submitted > 0 ? +(1 - a.visible / a.submitted).toFixed(4) : 0,
    bandAlphaPassScreens: perFrame(a.alphaPass),
    byPart: sorted(t.byPart, perFrame),
    byBlend: sorted(t.byBlend, perFrame),
    byPartBlend: sorted(t.byPartBlend, perFrame),
    bySheet: sheets(a.sumSheet, perFrame),
    peak: a.peak ? { frame: a.peak.frame, screens: r4(a.peak.total), byPart: sorted(peak.byPart, r4), byBlend: sorted(peak.byBlend, r4), bySheet: sheets(a.peak.sheets, r4) } : null,
  };
}

/** A --realtime pass: what the page's own loop managed against the real clock. */
function summarizeRealtime(sc, pass) {
  // One entry per frame: callbacks sharing a timestamp are the same frame.
  const frames = [];
  for (const r of pass.rt.rows) {
    const last = frames[frames.length - 1];
    if (last && last.t === r[0]) {
      last.js += r[1];
      last.gpu += r[2];
      last.ticks += r[3];
      last.drew ||= r[4] === 1;
      last.tick = Math.max(last.tick, r[5]);
      last.sim += r[6];
      last.held ||= r[14] === 1;
    } else frames.push({ t: r[0], js: r[1], gpu: r[2], ticks: r[3], drew: r[4] === 1, tick: r[5], sim: r[6], scale: r[7], height: r[8], drawFps: r[12] ?? 0, held: r[14] === 1 });
  }
  // Pacing on the GPU: the frames the game's pacer held, and its own figures.
  const pacedRows = pass.rt.rows.filter((r) => r[18] === 1);
  const paced = pacedRows.length > 0;
  const heldFrames = frames.filter((f) => f.held).length;
  const depths = {};
  for (const r of pacedRows) depths[r[16]] = (depths[r[16]] ?? 0) + 1;
  // The GPU behind the page: per drawn frame, from its end to its fence.
  const fenced = pass.rt.rows.filter((r) => r[4] === 1);
  const lag = fenced.map((r) => r[9]).filter((v) => v >= 0);
  const inFlight = fenced.map((r) => r[10]);
  // Clicks: each pointerdown against the browser's own Event Timing entry for it.
  const events = pass.rt.events ?? [];
  const clicks = (pass.rt.clicks ?? []).map((c, i) => {
    const e = events.find((x) => Math.abs(x[0] - c.ts) < 1.5);
    const sent = pass.sent?.[i];
    return {
      tick: c.tick,
      dropped: !!c.dropped,
      // from this side's send to the page's handler, by the wall clock (a check on `handler`)
      sendToHandler: sent ? c.at - (sent.at - pass.rt.origin) : null,
      ack: sent?.ack ? sent.ack - sent.at : null,
      handler: c.at - c.ts,
      registered: c.regAt === undefined ? null : c.regAt - c.ts,
      registeredTick: c.regTick ?? null,
      submitted: c.submitAt === undefined ? null : c.submitAt - c.ts,
      drawn: c.doneAt === undefined ? null : c.doneAt - c.ts,
      presented: e ? e[3] : null,
      frameJs: c.frameJs ?? null,
      inFlight: c.inFlight ?? null,
      // by the page's clock, as the --ab switches are
      ts: c.ts,
    };
  });
  const taken = clicks.filter((c) => !c.dropped && c.registered !== null);
  const col = (k, list = taken) => stats(list.map((c) => c[k]).filter((v) => v !== null));
  const picture = clickPicture(taken, paced);
  const ab = pass.rt.abSwitches?.length
    ? summarizeAb(
        { states: AB.map((s) => s.name), switches: pass.rt.abSwitches, end: pass.rt.ended },
        pass.rt.rows.map((r) => ({ at: r[11], drew: r[4] === 1, held: r[14] === 1, ticks: r[3], lag: r[9], gpuMs: r[15] })),
        clicks,
      )
    : null;
  const long = pass.rt.longTasks ?? [];
  const drawn = frames.filter((f) => f.drew);
  const gaps = (list) => list.slice(1).map((f, i) => f.t - list[i].t);
  const seconds = frames.length > 1 ? (frames[frames.length - 1].t - frames[0].t) / 1000 : 0;
  const drawnSeconds = drawn.length > 1 ? (drawn[drawn.length - 1].t - drawn[0].t) / 1000 : 0;
  // The level's own speed: from the first frame that stepped it to the last.
  const moving = frames.filter((f) => f.ticks > 0);
  const first = frames.indexOf(moving[0]);
  const lastMoving = moving[moving.length - 1];
  const span = moving.length > 1 ? (lastMoving.t - frames[Math.max(0, first - 1)].t) / 1000 : 0;
  const ticks = moving.reduce((a, f) => a + f.ticks, 0);
  const rafGaps = gaps(frames);
  // Steps per drawn frame: every step since the drawn frame before.
  const perDrawn = [];
  let since = 0;
  for (const f of frames) {
    since += f.ticks;
    if (f.drew) {
      perDrawn.push(since);
      since = 0;
    }
  }
  const stepping = perDrawn.filter((n) => n > 0);
  const histogram = {};
  for (const n of stepping) histogram[n] = (histogram[n] ?? 0) + 1;
  // A second at a time: frames drawn, steps a drawn frame, JS time.
  const perSecond = [];
  if (frames.length) {
    const t0 = frames[0].t;
    for (const f of frames) {
      const s = Math.floor((f.t - t0) / 1000);
      const row = (perSecond[s] ??= { s, drawn: 0, ticks: 0, js: 0, n: 0, scale: f.scale, height: f.height, drawFps: f.drawFps });
      row.drawFps = f.drawFps;
      row.n++;
      row.ticks += f.ticks;
      row.js += f.js;
      if (f.drew) row.drawn++;
      row.scale = f.scale;
      row.height = f.height;
    }
  }
  return {
    name: sc.name,
    seconds,
    frames: frames.length,
    endedBy: pass.rt.endedBy,
    rafFps: seconds > 0 ? (frames.length - 1) / seconds : 0,
    drawnFps: drawnSeconds > 0 ? (drawn.length - 1) / drawnSeconds : 0,
    drawnIntervalMs: stats(gaps(drawn)),
    rafIntervalMs: stats(rafGaps),
    jsMs: stats(drawn.map((f) => f.js)),
    gpuSyncMs: REALTIME_SYNC ? stats(drawn.map((f) => f.gpu)) : null,
    simMsPerFrame: stats(moving.map((f) => f.sim)),
    simMsPerStep: ticks > 0 ? moving.reduce((a, f) => a + f.sim, 0) / ticks : 0,
    stepsPerDrawnFrame: stats(stepping),
    stepsHistogram: histogram,
    // 1: the level runs at its own speed. Under 1: slow motion (the loop's 0.25 s clamp dropped time).
    gameSpeed: span > 0 ? ticks / 240 / span : null,
    clampedFrames: rafGaps.filter((g) => g > 250).length,
    longestGapMs: rafGaps.length ? Math.max(...rafGaps) : 0,
    endTick: pass.endTick,
    finished: pass.finished,
    dead: pass.dead,
    attempt: pass.attempt ?? null,
    budget: pass.budget,
    budgetAtStart: pass.rt.budgetAtStart ?? null,
    budgetSteps: budgetSteps(frames),
    canvas: pass.canvas,
    textures: pass.textures ?? null,
    audio: pass.audio ?? null,
    memory: pass.memory ?? null,
    heapEndMB: pass.heapEnd ? pass.heapEnd.usedSize / 1048576 : null,
    gpuLagMs: stats(lag),
    gpuFramesInFlight: stats(inFlight),
    fencesNeverSeen: fenced.length - lag.length,
    // null: this game has no pacing. `on` false: switched off (--no-pacing, or an --ab state for the whole pass).
    pacing: pass.pacing
      ? {
          on: paced,
          frames: pacedRows.length,
          heldFrames,
          heldShare: frames.length ? heldFrames / frames.length : 0,
          // As the pacer has it: a frame's GPU time (its running average), read at each drawn frame.
          gpuMs: stats(pacedRows.filter((r) => r[4] === 1 && r[15] >= 0).map((r) => r[15])),
          // Frames it allowed unfinished (2, or 1 while the GPU is slow), by how many frames ran under each.
          depth: depths,
          unfinished: stats(pacedRows.map((r) => r[17])),
        }
      : null,
    ab,
    extra: pass.rt.extra ?? null,
    // Cores kept busy over the pass by each kind of the browser's processes (the GPU process is where a software renderer works).
    coresBusy: pass.coresBusy ?? null,
    // The game's own window in CSS pixels (--shell: the frame inside the catalog's window).
    frameSize: pass.frameSize ?? null,
    shell: pass.shell ?? null,
    reloads: pass.reloads ?? 0,
    burn: pass.burn ?? null,
    strayThreads: pass.strayThreads ?? [],
    longTasks: { count: long.length, totalMs: long.reduce((a, r) => a + r[1], 0), maxMs: long.reduce((a, r) => Math.max(a, r[1]), 0) },
    // Each long task as [ms into the pass, ms], and what the long frames were made of.
    longTaskList: long.map((r) => [+(r[0] - (pass.rt.started ?? 0)).toFixed(0), +r[1].toFixed(0)]),
    loaf: pass.rt.loaf ?? [],
    // Per drawn frame: [ms into the pass, ms until its fence was seen, frames unfinished before it].
    lagByFrame: fenced.map((r) => [+(r[11] - (pass.rt.started ?? 0)).toFixed(1), +r[9].toFixed(1), r[10]]),
    clicks: clicks.length
      ? {
          sent: pass.sent?.length ?? 0,
          seen: clicks.length,
          taken: taken.length,
          dropped: clicks.filter((c) => c.dropped).length,
          ackMs: col("ack", clicks),
          handlerMs: col("handler", clicks),
          sendToHandlerMs: col("sendToHandler", clicks),
          registeredMs: col("registered"),
          submittedMs: col("submitted"),
          drawnMs: col("drawn"),
          presentedMs: col("presented", clicks),
          // The figure to quote for "press to picture", and which of the two above it is.
          pictureMs: picture.ms,
          pictureBy: picture.by,
          presentAfterGpuMs: picture.afterGpu,
          list: clicks,
        }
      : null,
    perSecond: perSecond.filter(Boolean).map((r) => ({ s: r.s, drawn: r.drawn, stepsPerDrawn: r.drawn ? +(r.ticks / r.drawn).toFixed(2) : null, jsMs: +(r.js / r.n).toFixed(2), scale: r.scale, height: r.height, capFps: +r.drawFps.toFixed(1) })),
    errors: [...new Set(pass.errors ?? [])].slice(0, 10),
  };
}

/** Each change of Performance Mode's budget during a real-time pass: the second it happened, and what to. */
function budgetSteps(frames) {
  const out = [];
  let last = "";
  for (const f of frames) {
    const now = `${f.scale}@${f.drawFps.toFixed(0)}`;
    if (now !== last && last) out.push({ s: +((f.t - frames[0].t) / 1000).toFixed(1), scale: f.scale, fps: +f.drawFps.toFixed(1) });
    last = now;
  }
  return out;
}

/**
 * The figure for "a press to its picture". The browser's Event Timing gives
 * the next picture presented after the press's handler ran: that is the frame
 * showing the press only while every frame draws. Once a frame can be held
 * (pacing on the GPU) the next picture may be the one from before the press,
 * so the figure is then the press's own frame seen finished by the GPU (its
 * fence), which is the earliest its picture can be shown. What presenting it
 * adds on top is measured where both are known to be the same frame: the
 * presses whose registering frame also drew.
 */
export function clickPicture(taken, canHold) {
  const own = taken.filter((c) => c.submitted !== null && c.drawn !== null && c.presented !== null && c.submitted - c.registered <= (c.frameJs ?? 0) + 1.5);
  return {
    by: canHold ? "gpu" : "presented",
    ms: stats(taken.map((c) => (canHold ? c.drawn : c.presented)).filter((v) => v !== null && v !== undefined)),
    afterGpu: stats(own.map((c) => c.presented - c.drawn)),
  };
}

/**
 * An in-run A/B (--ab), by state. The states take turns every --ab-ms through
 * one pass, so whatever drifts over a run (the level's own load, the
 * machine's other work) falls on all of them alike: separate runs of one
 * setup differed by up to 3x here, states within a run by about 15%.
 *   ab      { states: [name], switches: [[at, state]], end }
 *   rows    one per requestAnimationFrame callback: { at, drew, held, ticks, lag, gpuMs }
 *   clicks  as summarizeRealtime lists them ({ ts, dropped, registered, submitted, drawn, presented })
 * all on the page's clock. A click counts for the state it was made in,
 * unless it came within `settleMs` of the switch (the frames queued on the
 * GPU are still the last state's) or its picture was only drawn after the
 * next switch.
 */
export function summarizeAb(ab, rows, clicks, settleMs = AB_SETTLE_MS) {
  const sw = ab.switches;
  const blockAt = (t) => {
    let k = -1;
    for (let i = 0; i < sw.length && sw[i][0] <= t; i++) k = i;
    return k;
  };
  const by = ab.states.map((name) => ({ name, ms: 0, blocks: 0, frames: 0, drawn: 0, held: 0, ticks: 0, lag: [], gpu: [], fps: [], clicks: [], leftOut: 0 }));
  const blocks = sw.map(([at, state], i) => ({ at, end: i + 1 < sw.length ? sw[i + 1][0] : Math.max(at, ab.end ?? at), s: by[state], drawn: 0 }));
  for (const r of rows) {
    const b = blocks[blockAt(r.at)];
    if (!b) continue;
    b.s.frames++;
    b.s.ticks += r.ticks;
    if (r.held) b.s.held++;
    if (!r.drew) continue;
    b.drawn++;
    b.s.drawn++;
    if (r.lag >= 0) b.s.lag.push(r.lag);
    if (r.gpuMs >= 0) b.s.gpu.push(r.gpuMs);
  }
  for (const b of blocks) {
    b.s.ms += b.end - b.at;
    b.s.blocks++;
    // Only a whole turn says what the state draws a second (the last one is cut short by the pass ending).
    if (b.end - b.at >= 500) b.s.fps.push((b.drawn / (b.end - b.at)) * 1000);
  }
  for (const c of clicks) {
    const k = blockAt(c.ts);
    if (k < 0 || c.dropped || c.registered === null) continue;
    const b = blocks[k];
    if (c.drawn === null || c.ts - b.at < settleMs || blockAt(c.ts + c.drawn) !== k) b.s.leftOut++;
    else b.s.clicks.push(c);
  }
  const col = (list, k) => stats(list.map((c) => c[k]).filter((v) => v !== null && v !== undefined));
  return by.map((s) => ({
    name: s.name,
    seconds: s.ms / 1000,
    turns: s.blocks,
    rafFps: s.ms > 0 ? (s.frames / s.ms) * 1000 : 0,
    drawnFps: s.ms > 0 ? (s.drawn / s.ms) * 1000 : 0,
    drawnFpsByTurn: stats(s.fps),
    heldShare: s.frames ? s.held / s.frames : 0,
    stepsPerDrawnFrame: s.drawn ? s.ticks / s.drawn : 0,
    gpuLagMs: stats(s.lag),
    pacerGpuMs: stats(s.gpu),
    clicks: { n: s.clicks.length, leftOut: s.leftOut, registeredMs: col(s.clicks, "registered"), submittedMs: col(s.clicks, "submitted"), drawnMs: col(s.clicks, "drawn"), presentedMs: col(s.clicks, "presented") },
  }));
}

function printRealtime(results) {
  log("");
  log(`real time (the page's own clock and requestAnimationFrame${REALTIME_SYNC ? ", the GPU waited for inside each frame" : ""})`);
  log("scenario               seconds  rAF fps  drawn fps  interval avg   p95    max  | js avg   p95  | sim ms/frame  steps/frame avg  p95  max | speed  clamped  canvas      budget");
  for (const r of results) {
    log(
      `${`${r.name}@${r.dpr}x`.padEnd(22)} ${f2(r.seconds).padStart(7)} ${f2(r.rafFps).padStart(8)} ${f2(r.drawnFps).padStart(10)} ${f2(r.drawnIntervalMs.avg).padStart(13)} ${f2(r.drawnIntervalMs.p95).padStart(6)} ${f2(r.drawnIntervalMs.max).padStart(6)} | ${f2(r.jsMs.avg).padStart(6)} ${f2(r.jsMs.p95).padStart(6)} | ${f2(r.simMsPerFrame.avg).padStart(12)} ${f2(r.stepsPerDrawnFrame.avg).padStart(16)} ${f2(r.stepsPerDrawnFrame.p95).padStart(4)} ${f2(r.stepsPerDrawnFrame.max).padStart(4)} | ${f2(r.gameSpeed).padStart(5)} ${String(r.clampedFrames).padStart(8)}  ${(r.canvas ?? []).join("x").padEnd(10)}  ${r.budget ? `scale ${r.budget.scale}, ${f2(r.budget.drawFps)} fps` : "-"}`,
    );
    if (r.budgetAtStart && SETTINGS?.performanceMode) log(`  ${"".padEnd(22)} Performance Mode's budget: scale ${r.budgetAtStart.scale} at ${f2(r.budgetAtStart.drawFps)} fps when the level came up${r.budgetSteps.length ? `; then ${r.budgetSteps.map((b) => `${b.s} s: ${b.scale} at ${b.fps}`).join(", ")}` : "; no change after"}`);
    log(`  ${"".padEnd(22)} ended by ${r.endedBy}; end tick ${r.endTick}, finished ${r.finished}, dead ${r.dead}; sim ${f2(r.simMsPerStep)} ms a step; steps a drawn frame: ${Object.entries(r.stepsHistogram).map(([k, v]) => `${k}x${v}`).join(" ")}`);
    if (r.strayThreads?.length) log(`  ${"".padEnd(22)} NOT HELD to CPU ${CORE_SET?.list}: ${r.strayThreads.slice(0, 6).join("; ")}${r.strayThreads.length > 6 ? ` and ${r.strayThreads.length - 6} more` : ""}`);
    const p = r.pacing;
    if (p) log(`  ${"".padEnd(22)} pacing on the GPU: ${p.on ? `on; ${p.heldFrames} of ${r.frames} frames held (${(p.heldShare * 100).toFixed(1)}%); a frame's GPU time as the pacer has it avg ${f2(p.gpuMs.avg)} ms (p95 ${f2(p.gpuMs.p95)}, max ${f2(p.gpuMs.max)}); unfinished frames allowed: ${Object.entries(p.depth).map(([k, v]) => `${k} on ${v} frames`).join(", ") || "-"}` : NO_PACING ? "off (--no-pacing)" : "off"}`);
    else log(`  ${"".padEnd(22)} pacing on the GPU: this game has none`);
    if (r.reloads) log(`  ${"".padEnd(22)} THE PAGE WAS RELOADED ${r.reloads} time${r.reloads === 1 ? "" : "s"} during this pass (a source file changed under the dev server?): these figures are the last load's`);
    if (r.coresBusy) log(`  ${"".padEnd(22)} cores busy: ${Object.entries(r.coresBusy).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(", ")}${r.frameSize ? `; the game's window ${r.frameSize.join("x")}` : ""}`);
    if (r.shell) log(`  ${"".padEnd(22)} the catalog's window (${r.shell.variant}${r.shell.explorer === false ? ", no File Explorer window behind it" : r.shell.explorer ? ", the File Explorer window behind it" : ""}): background ${r.shell.background === "none" ? "left out" : r.shell.resting ? "resting" : "moving"}${r.shell.background === "rule" ? ` by the desktop's rule${r.shell.rule ? "" : " (this catalog has none: it never rests)"}` : ""}; the game ${r.shell.messages ? `reported Performance Mode ${r.shell.performanceMode ? "on" : "off"}` : "reported nothing to its window"}`);
    if (r.burn) log(`  ${"".padEnd(22)} --gpu-burn: ${r.burn.n} turns a pixel in ${r.burn.patched} sprite shader${r.burn.patched === 1 ? "" : "s"}`);
    log(`  ${"".padEnd(22)} GPU behind the page: a drawn frame's fence is seen ${f2(r.gpuLagMs.avg)} ms after the frame ends (p50 ${f2(r.gpuLagMs.p50)}, p95 ${f2(r.gpuLagMs.p95)}, max ${f2(r.gpuLagMs.max)}); frames still on the GPU when the next is handed over: avg ${f2(r.gpuFramesInFlight.avg)}, p95 ${r.gpuFramesInFlight.p95}, max ${r.gpuFramesInFlight.max}${r.fencesNeverSeen ? `; ${r.fencesNeverSeen} fences never seen` : ""}; long tasks (>50 ms): ${r.longTasks.count}, ${f2(r.longTasks.totalMs)} ms in all, longest ${f2(r.longTasks.maxMs)}`);
    const t = r.textures;
    const m = r.memory;
    if (t) log(`  ${"".padEnd(22)} textures: ${t.count}, ${(t.bytes / 1048576).toFixed(0)} MB as RGBA8, ${t.at4096} of 4096x4096; decoded sound ${((r.audio?.bytes ?? 0) / 1048576).toFixed(0)} MB (${r.audio?.buffers ?? 0} buffers, ${f2(r.audio?.seconds ?? 0)} s); JS heap ${f2(r.heapEndMB)} MB${m ? `; processes ${m.totalMB.toFixed(0)} MB (${Object.entries(m.byKind).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", ")}; ${m.loadPeakMB.toFixed(0)} at most while loading)` : ""}`);
    const c = r.clicks;
    if (c) {
      const line = (name, s) => `${name} avg ${f2(s.avg)}, p50 ${f2(s.p50)}, p95 ${f2(s.p95)}, max ${f2(s.max)}`;
      log(`  ${"".padEnd(22)} clicks: ${c.sent} sent, ${c.seen} reached the page, ${c.taken} taken by a step, ${c.dropped} thrown away (level not stepping). ms from the event's timestamp:`);
      log(`  ${"".padEnd(22)}   ${line("to its handler", c.handlerMs)}`);
      log(`  ${"".padEnd(22)}   ${line("to the step that takes it", c.registeredMs)}`);
      log(`  ${"".padEnd(22)}   ${line("to the end of the frame that shows it", c.submittedMs)}`);
      log(`  ${"".padEnd(22)}   ${line("to that frame drawn by the GPU (fence)", c.drawnMs)} (n ${c.drawnMs.n})`);
      log(`  ${"".padEnd(22)}   ${line("to the next picture presented (the browser's Event Timing)", c.presentedMs)} (n ${c.presentedMs.n})`);
      log(`  ${"".padEnd(22)}   ${line("DevTools' own answer to the press", c.ackMs)}`);
      log(`  ${"".padEnd(22)}   A PRESS TO ITS PICTURE: ${line("", c.pictureMs).trim()} — ${c.pictureBy === "gpu" ? `its frame drawn by the GPU (frames can be held, so the browser's next picture is not always the one showing the press); where the press's own frame drew at once, the browser's figure is ${f2(c.presentAfterGpuMs.avg)} ms after that (n ${c.presentAfterGpuMs.n}; it comes in steps of 8 ms)` : "the browser's Event Timing"}`);
    }
    if (r.ab) {
      log(`  ${"".padEnd(22)} in-run A/B, a turn of ${AB_MS} ms each (ms as p50/avg/p95; a click within ${AB_SETTLE_MS} ms of a switch, or drawn after the next, is left out):`);
      log(`  ${"".padEnd(22)}   ${"state".padEnd(12)} seconds  drawn fps (by turn min-max)  rAF fps   held  steps/drawn  GPU lag ms      pacer GPU ms    | clicks  to step        to frame end   to GPU done    presented`);
      const tri = (s) => (s.n ? `${s.p50.toFixed(0)}/${s.avg.toFixed(0)}/${s.p95.toFixed(0)}` : "-");
      for (const s of r.ab) {
        log(
          `  ${"".padEnd(22)}   ${s.name.padEnd(12)} ${s.seconds.toFixed(1).padStart(7)}  ${`${s.drawnFps.toFixed(1)} (${s.drawnFpsByTurn.n ? `${s.drawnFpsByTurn.min.toFixed(1)}-${s.drawnFpsByTurn.max.toFixed(1)}` : "-"})`.padEnd(27)} ${s.rafFps.toFixed(1).padStart(8)} ${`${(s.heldShare * 100).toFixed(0)}%`.padStart(6)} ${s.stepsPerDrawnFrame.toFixed(1).padStart(12)}  ${tri(s.gpuLagMs).padEnd(15)} ${tri(s.pacerGpuMs).padEnd(15)} | ${String(s.clicks.n).padStart(6)}  ${tri(s.clicks.registeredMs).padEnd(14)} ${tri(s.clicks.submittedMs).padEnd(14)} ${tri(s.clicks.drawnMs).padEnd(14)} ${tri(s.clicks.presentedMs)}`,
        );
      }
    }
  }
  log("(interval: between drawn frames, by requestAnimationFrame's timestamps; steps/frame: 240 Hz sim steps run per drawn frame, 4 at 60 fps; speed: level time over real time, under 1 is slow motion; clamped: frames over the loop's 0.25 s limit)");
}

/** The counting pass's diagnostics, a block per scenario. */
function printDiagnostics(results) {
  const top = (o, n = 6) => Object.entries(o ?? {}).slice(0, n).map(([k, v]) => `${k} ${f2(v)}`).join(", ");
  for (const r of results) {
    const tag = `${r.name}@${r.dpr}x`;
    const t = r.textures;
    const m = r.memory;
    if (t) log(`  ${tag.padEnd(22)} textures: ${t.count}, ${(t.bytes / 1048576).toFixed(0)} MB as RGBA8 (peak ${(t.peakBytes / 1048576).toFixed(0)} MB), ${t.at4096} of 4096x4096; decoded sound ${((r.audio?.bytes ?? 0) / 1048576).toFixed(0)} MB; JS heap ${f2(r.heap.endUsedMB)} MB used at the end (peak sample ${f2(r.heap.peakUsedMB)})${m ? `; processes ${m.totalMB.toFixed(0)} MB (${Object.entries(m.byKind).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", ")}; ${m.loadPeakMB.toFixed(0)} at most while loading)` : ""}`);
    const o = r.overdraw;
    if (!o) continue;
    log(`  ${"".padEnd(22)} overdraw: ${f2(o.screens.avg)} screens a frame (p95 ${f2(o.screens.p95)}, max ${f2(o.screens.max)}); level ${f2(o.levelScreens.avg)}, interface ${f2(o.interfaceScreens.avg)}; ${(o.offscreenShare * 100).toFixed(0)}% of the submitted area is off screen; ${f2(o.instancesPerFrame)} instances a frame`);
    log(`  ${"".padEnd(22)}   by part: ${top(o.byPart, 8)}`);
    log(`  ${"".padEnd(22)}   by blend: ${top(o.byBlend, 8)}`);
    log(`  ${"".padEnd(22)}   by texture: ${top(o.bySheet, 8)}`);
    if (o.peak) log(`  ${"".padEnd(22)}   heaviest frame ${o.peak.frame}: ${f2(o.peak.screens)} screens — ${top(o.peak.byPart, 5)}`);
    const p = r.passes;
    if (p) log(`  ${"".padEnd(22)} render-target passes: ${f2(p.perFrame.avg)} a frame (max ${p.perFrame.max}, in ${p.framesWithPass} of ${p.perFrame.n} frames); full-screen draws ${f2(p.fullscreenPerFrame.avg)} a frame (max ${p.fullscreenPerFrame.max}); clears ${f2(p.clearsPerFrame.avg)}`);
  }
}

function savePng(dir, dataUrl) {
  writeFileSync(dir, Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
}

async function runRealtime(browser, sc, dpr, origin, shell = null) {
  process.stdout.write(`  ${sc.name}@${dpr}x: real time, up to ${REALTIME} s… `);
  const pass = await runPass(browser, sc, dpr, { origin, realtime: REALTIME, shell });
  const sum = summarizeRealtime(sc, pass);
  sum.dpr = dpr;
  log(`${sum.seconds.toFixed(1)} s, ${sum.drawnFps.toFixed(1)} fps drawn`);
  return sum;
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
  log(`(ms per frame; sim = sim.step, tick = scene.tick, upd = scene.update (menu: ui.draw), draw = scene.draw; gpu = ${SYNC === "readpixels" ? "gl.finish + a 1-pixel readPixels after the frame" : "NOT MEASURED: gl.finish alone, which in Chrome returns before the frame is drawn (--sync readpixels waits)"}; frame = js + gpu, >33ms counts whole frames over 33.3 ms)`);
  const unpaced = results.filter((r) => r.pacing?.was);
  if (unpaced.length) log("(pacing on the GPU is off in these runs: frames here come back to back, and every one has to draw; --realtime measures with it)");
  const reloaded = results.filter((r) => r.reloads).map((r) => `${r.name}@${r.dpr}x`);
  if (reloaded.length) log(`THE PAGE WAS RELOADED during a pass of ${reloaded.join(", ")} (a source file changed under the dev server?): its figures are the last load's`);
  const noNews = results.filter((r) => r.news && !r.news.landed).map((r) => `${r.name}@${r.dpr}x`);
  if (noNews.length) log(`THE NEWS FEED DID NOT LAND before the first frame of ${noNews.join(", ")} (the network): the "!" on the menu's News button may come and go between captures, which is no change of the game's`);
  const stray = [...new Set(results.flatMap((r) => r.strayThreads ?? []))];
  if (stray.length) log(`NOT HELD to CPU ${CORE_SET?.list}: ${stray.slice(0, 6).join("; ")}${stray.length > 6 ? ` and ${stray.length - 6} more` : ""}`);
  for (const r of results) {
    const d = r.drawList;
    if (d) log(`  ${`${r.name}@${r.dpr}x`.padEnd(22)} draw list: ${d.sprites} sprites, ${d.dynamic} dynamic (culled where they are, not where they were built), live scene ${d.hasLive ? "yes" : "no"}${r.attempt !== null ? `; attempt ${r.attempt}` : ""}; end tick ${r.endTick}, finished ${r.finished}, dead ${r.dead}`);
  }
  const physNondet = results.filter((r) => r.physicsHash !== null && r.physicsHash !== undefined && r.physicsDeterministic === false).map((r) => `${r.name}@${r.dpr}x`);
  if (physNondet.length) log(`Physics hash differed between the two loads: ${physNondet.join(", ")}`);
  printDiagnostics(results);
  if (!COUNT) log("(no counting pass: no GL call counts, overdraw, GC trace or second-load determinism check; --count adds it)");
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
  // gl.finish alone does not wait in Chrome: a baseline taken that way has
  // no GPU time, and nothing of this run's is set against it.
  const baseUnmeasured = base.config.sync !== "readpixels";
  const unmeasured = baseUnmeasured || cur.config.sync !== "readpixels";
  if (unmeasured) log(`(gpu and frame are left out: ${baseUnmeasured ? "the baseline's" : "this run's"} GPU wait was gl.finish alone, which measures nothing in Chrome.${baseUnmeasured ? " Take the baseline again for those." : ""})`);
  for (const c of cur.results) {
    const b = base.results.find((x) => x.name === c.name && x.dpr === c.dpr);
    if (!b) continue;
    for (const [label, get] of rows) {
      if (unmeasured && (label.startsWith("gpu") || label.startsWith("frame"))) continue;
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
  // Frames within the 2 levels that count as a match, yet not the baseline's to the bit.
  let near = 0;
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
      const exact = ok && d.maxDiff === 0;
      if (ok && !exact && !flaky) near++;
      log(
        `${cap.file.padEnd(40)} max ${String(d.maxDiff).padStart(3)}  >2: ${String(d.over2).padStart(7)}  any: ${String(d.anyDiff ?? "-").padStart(7)}  ${bc.tick !== cap.tick ? `tick ${bc.tick}->${cap.tick} ` : ""}${exact ? "same" : ok ? "within 2 levels, NOT IDENTICAL" : flaky ? "DIFFERS (frame not deterministic in one of the runs; ignore)" : `DIFFERS -> ${join(diffDir, cap.file)}`}`,
      );
    }
  }
  log(
    bad
      ? `${bad} reference frame(s) changed.${near ? ` ${near} more differ by 2 levels or less.` : ""}`
      : near
        ? `No deterministic reference frame differs from the baseline by more than 2 levels, but ${near} are NOT IDENTICAL to it (the "any" column counts the pixels): not a pixel-identical picture.`
        : "Every deterministic reference frame is identical to the baseline's, to the bit.",
  );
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
  if (!prof) throw new Error(`--profile is ${Object.keys(PROFILES).join(", ")}, not ${PROFILE}`);
  const size = String(arg("size", `${prof.width}x${prof.height}`)).split("x").map(Number);
  W = size[0];
  H = size[1];
  CPU = Number(arg("cpu", prof.cpu)) || 1;
  COUNT_CPU = prof.countCpu ?? 0;
  SYNC = String(arg("sync", prof.sync));
  COUNT = arg("no-count", false) ? false : arg("count", false) ? true : prof.count;
  let scenarios = SCENARIOS;
  let dprs = arg("dpr", null) ? String(arg("dpr")).split(",").map(Number).filter((x) => x > 0) : prof.dprs;
  let dpr2Only = ["menu", "grief", "play-grief"]; // the 2x run covers these; the rest at 1x only
  if (prof.own) {
    // Its own runs, every one at its devicePixelRatio. --only may name a
    // scenario outside the profile's list; it then runs at its full length.
    const named = arg("only", null) ? String(arg("only")).split(",") : [];
    scenarios = SCENARIOS.filter((s) => OWN_SCENARIOS[prof.own].includes(s.name) || named.includes(s.name)).map(({ at2x, lowend, laptop, ...s }) => ({ ...s, ...(prof.own === "lowend" ? lowend : laptop) }));
    dpr2Only = scenarios.map((s) => s.name);
  } else {
    scenarios = SCENARIOS.map(({ lowend, laptop, ...s }) => s);
  }
  if (COMPARE) {
    // Same scenarios, frames, captures, sizes and machine as the baseline.
    scenarios = base.config.scenarios;
    dprs = [...new Set(base.results.map((r) => r.dpr))];
    dpr2Only = base.config.dpr2Only;
    if (base.config.width) [W, H] = [base.config.width, base.config.height];
    if (base.config.cpu) CPU = base.config.cpu;
    COUNT_CPU = base.config.countCpu ?? 0;
    // The baseline's wait, so like is set against like, unless --sync says
    // otherwise (a gl.finish baseline's gpu column is then left out: printCompare).
    if (base.config.sync && !arg("sync", null)) SYNC = base.config.sync;
    if (base.config.count !== undefined && !arg("count", false) && !arg("no-count", false)) COUNT = base.config.count;
    if (!arg("chrome", null) && base.config.chrome && existsSync(base.config.chrome)) CHROME = base.config.chrome;
    if (arg("repeat", null) === null && base.config.repeat) REPEAT = base.config.repeat;
    const theirs = JSON.stringify({ settings: base.config.settings ?? null, setupJs: base.config.setupJs ?? null, frameJs: base.config.frameJs ?? null, initJs: base.config.initJs ?? null });
    const ours = JSON.stringify({ settings: SETTINGS, setupJs: SETUP_JS, frameJs: FRAME_JS, initJs: INIT_JS });
    if (theirs !== ours) log(`Baseline ran with ${theirs}; this run with ${ours}.`);
  }
  if (SYNC !== "readpixels" && SYNC !== "finish") throw new Error(`--sync is readpixels or finish, not ${SYNC}`);
  if (AB.length && !REALTIME) throw new Error("--ab switches states through a real-time pass: add --realtime");
  if (SHELL && !REALTIME) throw new Error("--shell puts the game in the catalog's window for a real-time pass: add --realtime");
  if (SHELL && arg("no-isolate", false)) throw new Error("--shell serves its page through the isolating proxy: drop --no-isolate");
  if (NO_PACING && !REALTIME) log("(--no-pacing changes nothing here: pacing on the GPU is always off on the virtual clock)");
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
  // --shell: the host page is served from the game's own origin, as the
  // catalog serves both, so the game's message to its window arrives.
  let shell = null;
  if (SHELL) {
    if (scenarios.some((s) => s.kind === "level")) throw new Error("--shell runs the game's own page (menu, play-*), not debug.html's scenarios: name them with --only");
    const { startShell } = await import("./shell.mjs");
    shell = await startShell({ variant: SHELL, catalog: arg("catalog", null) === null ? undefined : String(arg("catalog")), height: H });
    for (const w of shell.warnings) log(`Note: ${w}`);
  }
  const proxy = arg("no-isolate", false) ? null : await startProxy(BASE_URL, shell?.routes);
  const origin = proxy?.origin ?? BASE_URL;
  let launched;
  try {
    launched = await launchWithBackend(arg("backend", null), !!prof.software);
  } catch (e) {
    proxy?.close();
    throw e;
  }
  const { browser, backend, renderer, flags } = launched;
  log(`Chromium backend: ${backend} — ${renderer}`);
  log(`Profile ${PROFILE}: ${W}x${H} at devicePixelRatio ${dprs.join(", ")}, CPU ${CPU}x slower${CORE_SET ? `, the browser held to CPU ${CORE_SET.list}${keepCpusLibrary() ? "" : " (no C compiler here: a software renderer's threads may leave the set)"}` : ""}, GPU wait by ${SYNC}${GPU_BURN ? `, ${GPU_BURN} turns of a loop in every sprite pixel` : ""}${SHELL ? `; in the catalog's window (${SHELL}: ${shell.about})` : ""}${OFFER ? "; the offer of Performance Mode left to appear" : ""}${REALTIME && NO_PACING ? "; pacing on the GPU off" : ""}${AB.length ? `; A/B ${AB.map((s) => s.name).join(" / ")}, ${AB_MS} ms a turn` : ""}${SETTINGS ? `; settings ${JSON.stringify(SETTINGS)}` : ""}${INIT_JS ? `; init-js ${INIT_JS}` : ""}${SETUP_JS ? `; setup-js ${SETUP_JS}` : ""}${FRAME_JS ? `; frame-js ${FRAME_JS}` : ""}`);
  log(`Writing to ${OUT}`);
  const results = [];
  const realtime = [];
  try {
    for (const dpr of dprs) {
      for (const sc of scenarios) {
        if (dpr !== 1 && !dpr2Only.includes(sc.name)) continue;
        const one = dpr !== 1 && sc.at2x ? { ...sc, ...sc.at2x } : sc;
        if (REALTIME) realtime.push(await runRealtime(browser, one, dpr, origin, shell));
        else results.push(await runScenario(browser, one, dpr, OUT, origin));
      }
    }
  } finally {
    await browser.close();
    proxy?.close();
  }
  const out = {
    when: new Date().toISOString(),
    totalSeconds: (Date.now() - started) / 1000,
    config: { url: BASE_URL, profile: PROFILE, width: W, height: H, cpu: CPU, countCpu: COUNT_CPU, cores: CORES, cpus: CORE_SET?.list ?? null, keepCpus: CORE_SET ? !!keepCpusLibrary() : null, sync: SYNC, offer: OFFER, shell: SHELL, pacing: REALTIME ? !NO_PACING : false, gpuBurn: GPU_BURN, ab: AB, abMs: AB.length ? AB_MS : null, count: COUNT, dprs, dpr2Only, repeat: REPEAT, backend, renderer, flags, chrome: CHROME, settings: SETTINGS, setupJs: SETUP_JS, frameJs: FRAME_JS, initJs: INIT_JS, realtime: REALTIME, realtimeSync: REALTIME_SYNC, clicks: CLICKS, scenarios },
    results,
    realtime,
  };
  writeFileSync(join(OUT, REALTIME ? "realtime.json" : "results.json"), JSON.stringify(out, null, 1));
  if (REALTIME) {
    printRealtime(realtime);
    log(`\nTook ${out.totalSeconds.toFixed(0)} s. Results: ${join(OUT, "realtime.json")}`);
    return;
  }
  printSummary(results);
  log(`\nTook ${out.totalSeconds.toFixed(0)} s. Results: ${join(OUT, "results.json")}`);
  if (base) {
    if (base.config.renderer !== renderer) log(`Note: baseline ran on "${base.config.renderer}", this run on "${renderer}".`);
    const { bad, gameplayChanged } = printCompare(base, out, OUT, resolve(COMPARE));
    if (gameplayChanged) process.exitCode = 3;
    else if (bad) process.exitCode = 2;
  }
}

if (IS_MAIN) {
  main().catch((e) => {
    console.error(e);
    killBrowsers();
    process.exit(1);
  });
}
