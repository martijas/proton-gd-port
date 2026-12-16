// Runs a physics suite in the real game through the Physics Probe mod and
// collects the results into data/physics-gd/<runId>/.
//
//   npm run physics:probe -- --suite=smoke [--play] [--mod=path/to/proton.physics-probe.geode]
//
// It writes the cases where the mod reads them, backs up the game's save
// files, installs the mod if given (keeping any older copy as .geode.bak),
// starts the game through Steam, waits for the mod to finish and quit, and
// copies the results here. The game must not be running when it starts.
//
// Paths are this machine's Steam install of GD (Proton); override with
// GD_STEAM_DIR (the game folder) and GD_PREFIX_SAVE (its AppData/Local/GeometryDash).

import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { SUITES, macroCase } from "./cases";
import { projectPath } from "../../test/helpers";

const MOD_ID = "proton.physics-probe";
const STEAM = join(homedir(), ".local/share/Steam/steamapps");
const GAME_DIR = process.env.GD_STEAM_DIR ?? join(STEAM, "common/Geometry Dash");
const SAVE_DIR = process.env.GD_PREFIX_SAVE ?? join(STEAM, "compatdata/322170/pfx/drive_c/users/steamuser/AppData/Local/GeometryDash");
const MOD_SAVE = join(SAVE_DIR, "geode/mods", MOD_ID);

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

function gameRunning(): boolean {
  try {
    execFileSync("pgrep", ["-f", "GeometryDash.exe"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Closes the game: its Windows process and the Proton wrapper that waits on it. */
function killGame(): void {
  try {
    execFileSync("pkill", ["-9", "-f", "Geometry Dash.GeometryDash.exe"], { stdio: "ignore" });
  } catch {
    // already gone
  }
}

async function main(): Promise<void> {
  // --level=<id> [--macro=<file>]: a real level with the autoplayer's inputs
  // (its saved macro, or else its furthest attempt) instead of a suite.
  // --level=<id>[:<steps>],<id>[:<steps>],...: several real levels in one
  // run, each optionally stopped after that many steps.
  const levelSpecs = (arg("level") ?? "").split(",").filter(Boolean).map((spec) => {
    const [id, steps] = spec.split(":").map(Number);
    return { id, steps: steps || Infinity };
  });
  const levelId = levelSpecs.length ? levelSpecs[0].id : undefined;
  const suiteName = levelId !== undefined ? `level${levelSpecs.map((l) => l.id).join("+")}` : (arg("suite") ?? "smoke");
  const suite = levelId !== undefined ? null : SUITES[suiteName];
  if (levelId === undefined && !suite) throw new Error(`No suite "${suiteName}"; have ${Object.keys(SUITES).join(", ")}`);
  if (gameRunning()) {
    // The mod reads its cases once, at the first main menu, so the game has
    // to start fresh. Its save isn't touched while it's open.
    console.log("Geometry Dash is open: close it and the run starts.");
    while (gameRunning()) await new Promise((r) => setTimeout(r, 2000));
    await new Promise((r) => setTimeout(r, 3000));
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runId = `${suiteName}${process.argv.includes("--play") ? "-play" : ""}-${stamp}`;
  let cases;
  if (levelId !== undefined) {
    const { existsSync } = await import("node:fs");
    cases = [];
    for (const l of levelSpecs) {
      const saved = `test/macros/${l.id}.json`;
      const macro = (levelSpecs.length === 1 ? arg("macro") : undefined) ?? (existsSync(saved) ? saved : `test/macros/${l.id}.best.json`);
      const c = await macroCase(l.id, macro, 240, l.steps);
      // --track=<id>:<x>:<y>,...: objects to record each step too, by object
      // id and starting position (needs the mod from this change on).
      const track = (arg("track") ?? "").split(",").filter(Boolean).map((t) => {
        const [id, x, y] = t.split(":").map(Number);
        return { id, x, y };
      });
      if (track.length) Object.assign(c, { track });
      cases.push(c);
      console.log(`${macro}: ${c.inputs.length} presses over ${c.ticks} steps`);
    }
  } else {
    cases = suite!();
  }

  // The save, before the game opens with the mod in it.
  const backup = join(homedir(), "gd-backup", `physics-${stamp}`);
  mkdirSync(backup, { recursive: true });
  for (const f of readdirSync(SAVE_DIR)) if (/^CC.*\.dat$/.test(f)) copyFileSync(join(SAVE_DIR, f), join(backup, f));
  console.log(`Save backed up to ${backup}`);

  const mod = arg("mod");
  if (mod) {
    const dest = join(GAME_DIR, "geode/mods", `${MOD_ID}.geode`);
    if (existsSync(dest)) copyFileSync(dest, `${dest}.bak`);
    copyFileSync(mod, dest);
    console.log(`Installed ${mod}`);
  }

  // QOLMod's noclip catches every death before the game (and this mod)
  // sees it, so a run would record none and the player would pass through
  // hazards and solids. It is turned off for the run and put back after.
  const qol = join(SAVE_DIR, "geode/mods/thesillydoggo.qolmod/saved.json");
  if (existsSync(qol)) {
    const raw = readFileSync(qol, "utf8");
    const saved = JSON.parse(raw) as Record<string, unknown>;
    if (saved["noclip_enabled"] === true) {
      copyFileSync(qol, join(backup, "qolmod-saved.json"));
      writeFileSync(qol, JSON.stringify({ ...saved, noclip_enabled: false }));
      restoreQol = () => {
        writeFileSync(qol, raw);
        console.log("QOLMod's noclip put back on");
      };
      console.log("QOLMod's noclip turned off for the run");
    }
  }

  mkdirSync(MOD_SAVE, { recursive: true });
  // --play: played as a level, the way a player plays it, instead of
  // playtested in the editor. Deaths are recorded and ignored.
  const mode = process.argv.includes("--play") ? "play" : "editor";
  writeFileSync(join(MOD_SAVE, "cases.json"), JSON.stringify({ runId, quitWhenDone: true, mode, cases }));
  console.log(`${cases.length} cases written as run ${runId}`);

  // GD under Proton now and then hangs while loading, before the main menu.
  // The mod logs "Physics Probe:" once it reaches the menu and reads its
  // cases; a launch that hasn't within --startTimeout seconds (240) is
  // closed and started again, up to twice.
  const startLimitMs = Number(arg("startTimeout") ?? 240) * 1000;
  let launches = 0;
  let launchedAt = 0;
  let modStarted = false;
  const launch = () => {
    launches++;
    launchedAt = Date.now();
    modStarted = false;
    spawn("steam", ["-applaunch", "322170"], { detached: true, stdio: "ignore" }).unref();
  };
  const modHasStarted = (): boolean => {
    const logs = join(GAME_DIR, "geode/logs");
    if (!existsSync(logs)) return false;
    const recent = readdirSync(logs)
      .map((f) => join(logs, f))
      .filter((f) => statSync(f).mtimeMs >= launchedAt - 5000);
    return recent.some((f) => readFileSync(f, "latin1").includes("[Physics Probe]"));
  };
  launch();
  const done = join(MOD_SAVE, "results", runId, "done.json");
  const timeoutMs = Number(arg("timeout") ?? 60 * 60) * 1000;
  const started = Date.now();
  let seenGame = false;
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    if (existsSync(done)) break;
    const running = gameRunning();
    if (running) seenGame = true;
    if (!modStarted && running) modStarted = modHasStarted();
    if (!modStarted && Date.now() - launchedAt > startLimitMs) {
      if (launches > 2) {
        killGame();
        throw new Error("The game hung while loading three times; closed it. See its Geode logs.");
      }
      console.log(`\nThe game hung while loading; closing it and starting it again.`);
      killGame();
      while (gameRunning()) await new Promise((r) => setTimeout(r, 2000));
      await new Promise((r) => setTimeout(r, 5000));
      seenGame = false;
      launch();
      continue;
    }
    if (seenGame && !running) throw new Error("The game closed before the run finished; see its Geode log.");
    if (Date.now() - started > timeoutMs) {
      // Close it, so a hung game doesn't hold up the next run.
      killGame();
      throw new Error("Timed out waiting for the run; closed the game.");
    }
    const files = existsSync(join(MOD_SAVE, "results", runId)) ? readdirSync(join(MOD_SAVE, "results", runId)).length : 0;
    process.stdout.write(`\r${files}/${cases.length} cases recorded`);
  }
  process.stdout.write("\n");

  const out = projectPath(`data/physics-gd/${runId}`);
  mkdirSync(out, { recursive: true });
  cpSync(join(MOD_SAVE, "results", runId), out, { recursive: true });
  writeFileSync(join(out, "cases.json"), JSON.stringify({ runId, cases }));
  const summary = JSON.parse(readFileSync(join(out, "done.json"), "utf8")) as { cases: unknown[] };
  console.log(`${summary.cases.length} results in ${out}`);
}

/** Puts QOLMod's noclip back once the game has closed, if the run turned it off. */
let restoreQol: (() => void) | null = null;

main()
  .then(() => restoreQol?.())
  .catch((e: unknown) => {
    restoreQol?.();
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
