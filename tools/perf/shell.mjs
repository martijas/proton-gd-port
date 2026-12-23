#!/usr/bin/env node
// The game measured where players run it: inside a window of the Proton
// Catalog desktop, not alone on a page.
//
// The catalog's window costs the game frames it never spends on a bare page:
// a blur behind the window is worked out again for every frame the game
// draws, and the desktop's moving background is redrawn beside it, by the
// same graphics chip and on the same main thread. On a 2-core stand-in the
// game drew 3.5-4.2 fps in the window as it then shipped, against 18-25
// alone; every figure taken on the bare page had missed that.
//
// This file is two things.
//
// 1. Imported by bench.mjs for `--shell <variant>` (with --realtime): it
//    serves a copy of the desktop with one game window, on the game's own
//    origin as the catalog serves both, and bench.mjs measures the game in
//    the window's frame exactly as it measures the bare page.
//      node tools/perf/bench.mjs --profile laptop --cores 2 --only play-fingerdash \
//        --realtime 30 --clicks --shell shipped --settings '{"performanceMode":true}' --out <dir>
//
// 2. Run by itself, it does that for a list of variants and both modes, one
//    bench.mjs after another, and prints them side by side:
//      node tools/perf/shell.mjs [--variants shipped,maximized,alone | all] [--mode on|off|both]
//        [--secs 30] [--profile laptop] [--cores 2 | <CPU list>] [--core-base N]
//        [--scenario play-fingerdash] [--tries 2] [--out <dir>] [-- <more bench.mjs flags>]
//    Each run's own report is <out>/<mode>-<variant>.log and its figures
//    <out>/<mode>-<variant>/realtime.json. It starts no browser itself:
//    bench.mjs does (headless, --mute-audio, killed on every way out), and a
//    run still going when this script is stopped is told to stop with it.
//
// Nothing of the catalog is copied into this repository. Its style sheet,
// theme code and background are read from its source folder when a run
// starts (--catalog <dir>, or PROTON_CATALOG_SRC; default: the folder
// "Proton Catalog/client/src" beside this repository) and bundled in memory. The
// one thing written out here by hand is the window's markup and the few
// lines that decide when the background rests and which windows give up
// their blur, both from the catalog's desktop.ts (openWindow, syncDesktop
// and its message handler); a run says so when desktop.ts no longer holds
// what was copied (shell.warnings).
//
// The desktop opens its File Explorer window first and leaves it open, so a
// game's window always has that one behind it, 25 px up and to the left: a
// window with the glass and its blur behind all of it. The copy has it too
// (without the Explorer's own page, so it is the least that window costs),
// because the blur of a covered window is still worked out for every frame
// the game draws: on the 2-core stand-in, Performance Mode on, the game drew
// 7.1 fps with it and 19.8 without (a press's picture 190 ms and 81 ms
// late), and maximized 10.5 against 20.2. The desktop has since taken that
// blur away behind a maximized game and behind one in Performance Mode
// (windowsWithoutBlur, the "is-plain" class), and the copy does the same.
// `no-explorer` leaves the window out.
//
// Variants (VARIANTS below):
//   shipped           the window desktop.ts opens for a game, and the
//                     background resting by the desktop's own rule (a
//                     maximized window; a game in Performance Mode in front).
//   maximized         the same, maximized.
//   no-explorer       the File Explorer window closed or minimized: the
//                     game's window alone on the desktop.
//   plain-behind      the File Explorer window (every window behind the
//                     game's) without its blur, as the desktop leaves it
//                     behind a game in Performance Mode, whatever the mode.
//   plain-behind-still  that, and the background never moving.
//   no-blur           no blur anywhere in the window (the title bar's too).
//   no-background     the background not there at all.
//   still             the background there, and never moving.
//   moving            the background never resting, whatever the game says.
//   bare              no blur, no background, no rounded corners or shadow.
//   before            the window as it shipped before games had one of their
//                     own: glass and blur behind the whole window, and the
//                     background always moving.
//   before-maximized  that, maximized.
//   alone             (this script only) no window: the bare page at the
//                     size of the window's frame.

import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const IS_MAIN = (() => {
  try {
    // Through whatever link it was started by.
    return Boolean(process.argv[1]) && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

/** Where the catalog's client source is, unless a run says otherwise. */
export const CATALOG_SRC = process.env.PROTON_CATALOG_SRC || resolve(fileURLToPath(new URL("../../..", import.meta.url)), "Proton Catalog", "client", "src");

const NO_BLUR = ".desktop-window, .desktop-window *, .desktop-window::before, .desktop-window *::before, .desktop-window *::after { backdrop-filter:none !important; -webkit-backdrop-filter:none !important; }";

/** What the desktop's "is-plain" class does, on every window that is not the game's. */
const PLAIN_BEHIND = ".desktop-window:not(.desktop-window--game) { backdrop-filter:none !important; -webkit-backdrop-filter:none !important; }";

/**
 * window: "game" is desktop.ts's game window (desktop-window--game); "plain"
 * the window every other app gets, which games had too before.
 * explorer: false leaves out the File Explorer window the desktop opens
 * first and keeps behind the game's.
 * background: "rule" rests it as the desktop does; "moving" and "still" fix
 * it; "none" leaves it out.
 */
export const VARIANTS = {
  shipped: { about: "as it ships", window: "game", background: "rule" },
  maximized: { about: "as it ships, maximized", window: "game", maximized: true, background: "rule" },
  "no-explorer": { about: "as it ships, the File Explorer window closed", window: "game", background: "rule", explorer: false },
  "plain-behind": { about: "the windows behind the game without their blur, whatever the game's mode", window: "game", background: "rule", css: PLAIN_BEHIND },
  "plain-behind-still": { about: "the windows behind the game without their blur, and the background never moving", window: "game", background: "still", css: PLAIN_BEHIND },
  "no-blur": { about: "no blur in the window", window: "game", background: "rule", css: NO_BLUR },
  "no-background": { about: "no desktop background", window: "game", background: "none" },
  still: { about: "the background never moving", window: "game", background: "still" },
  moving: { about: "the background never resting", window: "game", background: "moving" },
  bare: { about: "no blur, no background, no corners or shadow", window: "game", background: "none", css: `${NO_BLUR} .desktop-window { border-radius:0 !important; box-shadow:none !important; }` },
  before: { about: "as it shipped before: blur behind the whole window, the background always moving", window: "plain", background: "moving" },
  "before-maximized": { about: "as it shipped before, maximized", window: "plain", maximized: true, background: "moving" },
};

/** What the page copies from desktop.ts: a run warns when one of these is no longer in it. */
const COPIED_FROM_DESKTOP = [
  "desktop-window--game",
  "desktop-window-titlebar",
  "desktop-window-frame",
  "games-frame",
  "autoplay; gamepad; pointer-lock; accelerometer; gyroscope; clipboard-write; fullscreen 'none'",
  "proton-game-performance",
  "backgroundShouldRest(",
  "windowsWithoutBlur(",
  '"is-plain"',
  "calc(50% - min(570px, 45vw)",
  // The File Explorer window, opened before any other and left behind it.
  "desktop-window--explorer",
  'openWindow(initialIsFolder ? initialPath : "/", true)',
];

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * The desktop with a game's window, as desktop.ts builds it (its page markup,
 * then openWindow for the File Explorer and for a game): each window's place,
 * the title bar and its three buttons, the frame with a game's permissions.
 * `game` is the frame's address, `height` the screen's (a window's top
 * depends on it).
 *
 * The File Explorer's window has no frame of its own here, only the box one
 * would fill: its page is the catalog server's, and bench.mjs takes the
 * page's one frame for the game.
 */
export function shellHtml(variant, game, height = 768) {
  const v = VARIANTS[variant];
  if (!v) throw new Error(`--shell is one of ${Object.keys(VARIANTS).join(", ")}, not ${variant}`);
  if (!game.startsWith("/") || game.startsWith("//")) throw new Error(`the game's address must be a path on this origin, not ${game}`);
  // desktop.ts openWindow: the n-th window opened sits 25 px further right and down (`step`).
  const place = (n) => `left:calc(50% - min(570px, 45vw) + ${n * 25}px);top:${Math.max(0, Math.min(55 + n * 25, height - 56 - Math.min(790, height - 115)))}px;z-index:${n + 1}`;
  const explorer = v.explorer !== false;
  const controls = '<div class="desktop-window-controls"><button type="button" data-action="close" aria-label="Close window" title="Close"></button><button type="button" data-action="minimize" aria-label="Minimize window" title="Minimize"></button><button type="button" data-action="maximize" aria-label="Maximize window" title="Maximize"></button></div>';
  const explorerWindow = explorer
    ? `<section class="desktop-window desktop-window--explorer" aria-label="File explorer" style="${place(0)}"><header class="desktop-window-titlebar">${controls}<span class="desktop-window-title">File Explorer</span><span class="desktop-window-spacer"></span></header><div class="desktop-window-frame"></div></section>`
    : "";
  const at = place(explorer ? 1 : 0).replace(/z-index:\d+$/, "z-index:2");
  const classes = ["desktop-window", v.window === "game" ? "desktop-window--game" : "", v.maximized ? "is-maximized" : ""].filter(Boolean).join(" ");
  return `<!doctype html>
<html lang="en" data-shell-variant="${escapeHtml(variant)}" data-shell-background="${v.background}">
<head><meta charset="utf-8"><title>Proton Catalog window (benchmark copy)</title>
<link rel="stylesheet" href="/__shell/style.css">
<style>${v.css ?? ""}</style></head>
<body><div id="app"><canvas class="grid-canvas" aria-hidden="true"></canvas><main class="desktop-workspace" aria-label="Desktop">${explorerWindow}<section class="${classes}" aria-label="Application window" style="${at}"><header class="desktop-window-titlebar">${controls}<span class="desktop-window-title">Geometry Dash</span><span class="desktop-window-spacer"></span></header><iframe name="proton-desktop-app" class="desktop-window-frame games-frame" title="Geometry Dash" allow="autoplay; gamepad; pointer-lock; accelerometer; gyroscope; clipboard-write; fullscreen 'none'" src="${escapeHtml(game)}"></iframe></section></main><nav class="desktop-taskbar" aria-label="Open windows"><button type="button" class="desktop-taskbar-handle" data-role="taskbar-handle" aria-label="Show the bottom bar"></button><button type="button" class="desktop-taskbar-brand" data-role="explorer-toggle" aria-label="Toggle File Explorer" title="File Explorer" aria-pressed="false"></button><div class="desktop-taskbar-items">${explorer ? '<button type="button" class="desktop-task is-active">File Explorer</button>' : ""}<button type="button" class="desktop-task is-active">Geometry Dash</button></div><div class="workspace-utility-dock desktop-utility-dock" role="group" aria-label="Quick access" hidden></div></nav></div>
<script src="/__shell/shell.js"></script></body></html>
`;
}

/**
 * The host page's script, as TypeScript importing the catalog's own modules:
 * the theme (the glass and its blur are theme variables) and the background.
 * The middle is desktop.ts's syncDesktop (the background resting, and the
 * windows behind a game giving up their blur) and its message handler, for
 * the two windows there are. window.__shell says what happened, for the results.
 */
function shellEntry(catalog) {
  const from = (name) => JSON.stringify(join(catalog, name));
  return `import { initTheme } from ${from("themes")};
import * as grid from ${from("gridBackground")};
const mode = document.documentElement.dataset.shellBackground;
const canvas = document.querySelector<HTMLCanvasElement>(".grid-canvas")!;
const win = document.querySelector<HTMLElement>("iframe.games-frame")!.closest<HTMLElement>(".desktop-window")!;
const explorer = document.querySelector<HTMLElement>(".desktop-window--explorer");
const state = ((window as any).__shell = { variant: document.documentElement.dataset.shellVariant, background: mode, explorer: !!explorer, performanceMode: null as boolean | null, messages: 0, resting: false, plain: 0, rule: typeof (grid as any).backgroundShouldRest === "function" });
initTheme();
const isGame = win.classList.contains("desktop-window--game");
const background = mode === "none" ? null : grid.mountGridBackground(canvas);
if (!background) canvas.style.display = "none";
// desktop.ts syncDesktop, for the two windows there are.
const sync = () => {
  const els = [...(explorer ? [explorer] : []), win];
  const states = [...(explorer ? [{ hidden: false, maximized: false, z: 1, game: false, quiet: false }] : []), { hidden: false, maximized: win.classList.contains("is-maximized"), z: 2, game: isGame, quiet: isGame && state.performanceMode === true }];
  const rest = mode === "still" ? true : mode === "moving" || !state.rule ? false : (grid as any).backgroundShouldRest(states);
  state.resting = background ? rest : false;
  if (background) { if (rest) background.pause(); else background.resume(); }
  // Windows behind a game that covers them, or that is in Performance Mode, give up their blur.
  const plain: boolean[] = isGame && typeof (grid as any).windowsWithoutBlur === "function" ? (grid as any).windowsWithoutBlur(states) : states.map(() => false);
  els.forEach((el, i) => el.classList.toggle("is-plain", plain[i]));
  state.plain = plain.filter(Boolean).length;
};
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || !e.data || e.data.type !== "proton-game-performance" || typeof e.data.on !== "boolean") return;
  state.performanceMode = e.data.on;
  state.messages++;
  sync();
});
sync();
`;
}

/**
 * The host page, ready to be served: `routes` answers its three addresses
 * (bench.mjs's proxy asks it first and passes everything else to the dev
 * server), `page(game)` is the address to open for a game path.
 */
export async function startShell({ variant = "shipped", catalog = CATALOG_SRC, height = 768 } = {}) {
  const v = VARIANTS[variant];
  if (!v) throw new Error(`--shell is one of ${Object.keys(VARIANTS).join(", ")}, not ${variant}`);
  for (const f of ["style.css", "themes.ts", "gridBackground.ts", "desktop.ts"]) {
    if (!existsSync(join(catalog, f))) throw new Error(`The catalog's ${f} is not in ${catalog} (--catalog <its client/src folder>, or PROTON_CATALOG_SRC)`);
  }
  const warnings = [];
  const desktop = readFileSync(join(catalog, "desktop.ts"), "utf8");
  const gone = COPIED_FROM_DESKTOP.filter((s) => !desktop.includes(s));
  if (gone.length && v.window === "game") warnings.push(`the catalog's desktop.ts no longer has ${gone.map((s) => JSON.stringify(s)).join(", ")}: the window this page copies from it (tools/perf/shell.mjs shellHtml, shellEntry) may be out of date`);
  // The catalog's modules, bundled in memory with the dev server's own esbuild.
  const esbuild = await import("esbuild");
  let script;
  try {
    const built = await esbuild.build({ stdin: { contents: shellEntry(catalog), resolveDir: catalog, loader: "ts", sourcefile: "shell-entry.ts" }, bundle: true, write: false, format: "iife", target: "es2022", logLevel: "silent" });
    script = built.outputFiles[0].text;
  } finally {
    await esbuild.stop();
  }
  const send = (res, isolate, type, body) => {
    res.writeHead(200, { ...isolate, "content-type": type, "cache-control": "no-store" });
    res.end(body);
  };
  return {
    variant,
    about: v.about,
    warnings,
    page: (game) => `/__shell/shell.html?game=${encodeURIComponent(game)}`,
    routes(req, res, isolate = {}) {
      const url = new URL(req.url ?? "/", "http://shell");
      if (!url.pathname.startsWith("/__shell/")) return false;
      try {
        if (url.pathname === "/__shell/shell.html") send(res, isolate, "text/html; charset=utf-8", shellHtml(variant, url.searchParams.get("game") ?? "/index.html", height));
        // Read again each time: the style sheet a run measures is the one on disk now.
        else if (url.pathname === "/__shell/style.css") send(res, isolate, "text/css; charset=utf-8", readFileSync(join(catalog, "style.css")));
        else if (url.pathname === "/__shell/shell.js") send(res, isolate, "text/javascript; charset=utf-8", script);
        else {
          res.writeHead(404, isolate);
          res.end();
        }
      } catch (e) {
        res.writeHead(500, { ...isolate, "content-type": "text/plain; charset=utf-8" });
        res.end(String(e?.message ?? e));
      }
      return true;
    },
  };
}

/**
 * The size of a game window's frame on a `width` by `height` screen, from the
 * window's rules in style.css: min(1140px, 90vw) by min(790px, 100vh - 115px),
 * less its 1 px border all round and the 42 px title bar.
 */
export function frameSize(width, height) {
  return [Math.floor(Math.min(1140, width * 0.9)) - 2, Math.floor(Math.min(790, height - 115)) - 42 - 2];
}

/** One line of the table from a run's realtime.json (its first scenario). */
export function shellRow(variant, mode, json) {
  const r = json?.realtime?.[0];
  if (!r) return null;
  const c = r.clicks;
  const ms = (s) => (s?.n ? `${s.avg.toFixed(0)}/${s.p95.toFixed(0)}/${s.max.toFixed(0)}` : "-");
  return {
    variant,
    mode,
    fps: r.drawnFps,
    gapP95: r.drawnIntervalMs?.p95 ?? null,
    speed: r.gameSpeed,
    steps: r.stepsPerDrawnFrame?.avg ?? null,
    toStep: ms(c?.registeredMs),
    picture: ms(c?.pictureMs),
    pictureBy: c?.pictureBy ?? "-",
    held: r.pacing?.on ? `${(r.pacing.heldShare * 100).toFixed(0)}%` : "-",
    gpuBusy: r.coresBusy?.["gpu-process"] ?? null,
    pageBusy: r.coresBusy?.renderer ?? null,
    canvas: (r.canvas ?? []).join("x"),
    budget: r.budget ? `${r.budget.scale}@${Number(r.budget.drawFps).toFixed(0)}` : "-",
    background: r.shell ? (r.shell.background === "none" ? "none" : r.shell.resting ? "resting" : "moving") : "-",
    notes: [r.reloads ? `reloaded ${r.reloads}x` : "", r.strayThreads?.length ? "threads off the CPU set" : "", r.errors?.length ? `page error: ${String(r.errors[0]).slice(0, 60)}` : ""].filter(Boolean).join("; "),
  };
}

const HEAD = "variant           mode  drawn fps  gap p95  speed  steps/frame  press to step  press to picture (avg/p95/max, by)  held  cores busy gpu/page  canvas     budget   background";
export function formatShellRow(row) {
  const n = (v, d = 1) => (v === null || v === undefined ? "-" : Number(v).toFixed(d));
  return `${row.variant.padEnd(17)} ${row.mode.padEnd(5)} ${n(row.fps).padStart(9)} ${n(row.gapP95, 0).padStart(8)} ${n(row.speed, 2).padStart(6)} ${n(row.steps).padStart(12)}  ${row.toStep.padEnd(14)} ${`${row.picture} ${row.pictureBy}`.padEnd(35)} ${row.held.padStart(4)}  ${`${n(row.gpuBusy, 2)}/${n(row.pageBusy, 2)}`.padEnd(19)} ${row.canvas.padEnd(10)} ${row.budget.padEnd(8)} ${row.background}${row.notes ? `  [${row.notes}]` : ""}`;
}

async function main() {
  const all = process.argv.slice(2);
  const cut = all.indexOf("--");
  const argv = cut < 0 ? all : all.slice(0, cut);
  const passOn = cut < 0 ? [] : all.slice(cut + 1);
  const arg = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    if (i < 0) return fallback;
    const v = argv[i + 1];
    return v === undefined || v.startsWith("--") ? true : v;
  };
  const names = String(arg("variants", "shipped,maximized,alone"));
  const variants = names === "all" ? [...Object.keys(VARIANTS), "alone"] : names.split(",").map((s) => s.trim()).filter(Boolean);
  for (const v of variants) if (v !== "alone" && !VARIANTS[v]) throw new Error(`--variants takes ${Object.keys(VARIANTS).join(", ")}, alone (or all), not ${v}`);
  const modeArg = String(arg("mode", "both"));
  if (!["on", "off", "both"].includes(modeArg)) throw new Error(`--mode is on, off or both, not ${modeArg}`);
  const modes = modeArg === "both" ? ["on", "off"] : [modeArg];
  const secs = Number(arg("secs", 30)) || 30;
  const profile = String(arg("profile", "laptop"));
  const scenario = String(arg("scenario", "play-fingerdash"));
  const tries = Math.max(1, Number(arg("tries", 2)) || 2);
  const size = String(arg("size", "1366x768")).split("x").map(Number);
  const out = resolve(String(arg("out", join(process.env.TMPDIR || "/tmp", "gd-perf-shell", new Date().toISOString().replace(/[:.]/g, "-")))));
  mkdirSync(out, { recursive: true });
  const bench = fileURLToPath(new URL("./bench.mjs", import.meta.url));

  // A run in flight goes down with this script.
  let child = null;
  const stop = () => {
    try {
      child?.kill("SIGTERM");
    } catch {
      // already gone
    }
  };
  process.on("exit", stop);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      stop();
      process.exit(sig === "SIGINT" ? 130 : 143);
    });
  }

  /** One bench.mjs to its end; its report goes to `logFile`. */
  const run = (flags, logFile) =>
    new Promise((done) => {
      const fd = openSync(logFile, "w");
      child = spawn(process.execPath, [bench, ...flags], { stdio: ["ignore", fd, fd] });
      child.on("close", (code) => {
        closeSync(fd);
        child = null;
        done(code ?? 1);
      });
    });

  console.log(`The game in the catalog's window: ${scenario}, ${secs} s each, profile ${profile}${arg("cores", null) ? `, CPU set ${arg("cores")}` : ""}. Writing to ${out}`);
  console.log(HEAD);
  const rows = [];
  let frame = frameSize(size[0], size[1]);
  for (const mode of modes) {
    for (const variant of variants) {
      const dir = join(out, `${mode}-${variant}`);
      const flags = ["--profile", profile, "--only", scenario, "--realtime", String(secs), "--clicks", "--out", dir];
      for (const k of ["cores", "core-base", "cpu", "url", "chrome", "gpu-burn"]) if (arg(k, null) !== null && arg(k) !== true) flags.push(`--${k}`, String(arg(k)));
      if (mode === "on") flags.push("--settings", '{"performanceMode":true}');
      // Alone: the bare page, the size the window's frame had (measured by an earlier run, or worked out).
      if (variant === "alone") flags.push("--size", frame.join("x"));
      else {
        flags.push("--shell", variant);
        if (arg("size", null)) flags.push("--size", size.join("x"));
        if (arg("catalog", null) !== null) flags.push("--catalog", String(arg("catalog")));
      }
      flags.push(...passOn);
      let row = null;
      for (let t = 1; t <= tries && !row; t++) {
        const code = await run(flags, `${dir}.log`);
        let json = null;
        try {
          json = JSON.parse(readFileSync(join(dir, "realtime.json"), "utf8"));
        } catch {
          // the run wrote nothing
        }
        const got = code === 0 ? shellRow(variant, mode, json) : null;
        // A page reloaded under the run (a source file changed) is run again, while there are tries left.
        if (got && (!json.realtime[0].reloads || t === tries)) row = got;
        else if (t === tries) console.log(`${variant.padEnd(17)} ${mode.padEnd(5)} failed (exit ${code}): see ${dir}.log`);
        // (A window that is not maximized: that is the size "alone" stands beside.)
        if (got && variant !== "alone" && !VARIANTS[variant].maximized && json.realtime[0].frameSize) frame = json.realtime[0].frameSize;
      }
      if (!row) continue;
      if (variant === "alone") row.variant = `alone ${frame.join("x")}`;
      rows.push(row);
      console.log(formatShellRow(row));
    }
  }
  console.log("(ms; press to picture: the press's own frame drawn by the GPU when frames can be held, else the browser's Event Timing; held: frames the game's pacing held back; cores busy: CPU time over wall time, GPU process / pages)");
  if (!rows.length) process.exitCode = 1;
}

if (IS_MAIN) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
