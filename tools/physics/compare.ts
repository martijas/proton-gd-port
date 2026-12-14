// Replays a Physics Probe run's cases in the port's sim and compares the
// player, step by step, with what the real game recorded.
//
//   npm run physics:compare -- [--run=<runId>] [--offset=N] [--case=substring] [--tol=0.001]
//
// --run defaults to the newest run in data/physics-gd. --offset shifts the
// port's inputs by N steps (to line up when the mod's press lands relative to
// the step). Writes compare.json next to the run and prints a table: per case,
// the first step that drifts past the tolerance and the largest error in x, y,
// y velocity and rotation.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLevel } from "../../src/level/decode";
import type { PlayerInput, PlayerState } from "../../src/physics/types";
import type { Level } from "../../src/level/types";
import { loadBotLevel, makeSim, projectPath } from "../../test/helpers";
import type { CaseInput, PhysicsCase } from "./cases";
import { MODES } from "./cases";

/** The port's y is the game's less 90 (physics/player.ts floatY). */
const Y_OFFSET = 90;

/** [x, y, yVelocity, rotation, onGround, upsideDown, mode, size, speed, dead, platformerXVelocity] */
type GameRow = [number, number, number, number, number, number, number, number, number, number, number];
interface GameResult {
  /** The recording has the editor's first damage as deathTick (older ones never record a death). */
  deaths?: boolean;
  name: string;
  ticks: number;
  deathTick: number;
  stepsPerUpdate: Record<string, number>;
  rows: [number, number, GameRow, GameRow | null][];
}

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

/** The button state each step: held at the end of it, and whether it went down and up inside it. */
export function inputsByTick(inputs: readonly CaseInput[], ticks: number, offset = 0, player2 = false): PlayerInput[] {
  // One player's presses (player 2's for a 2-player level's own button),
  // grouped by step.
  const mine = inputs.filter((i) => i.p1 !== player2);
  const byTick = new Map<number, CaseInput[]>();
  for (const i of mine) {
    const t = i.tick + offset;
    let list = byTick.get(t);
    if (!list) byTick.set(t, (list = []));
    list.push(i);
  }
  const out: PlayerInput[] = [];
  const held = { 1: false, 2: false, 3: false } as Record<number, boolean>;
  for (let t = 0; t < ticks; t++) {
    let tap = false;
    const here = byTick.get(t) ?? [];
    for (const i of here) {
      if (i.button === 1 && !i.down && !held[1]) tap = true;
      held[i.button] = i.down;
      if (i.button === 1 && i.down && here.some((j) => j.button === 1 && !j.down)) tap = true;
    }
    out.push({ jump: held[1], tap, left: held[2], right: held[3] });
  }
  return out;
}

export interface Drift {
  name: string;
  steps: number;
  firstDrift: number | null;
  firstDriftField: string | null;
  maxErr: { x: number; y: number; yVel: number; rot: number };
  groundMismatches: number;
  deathGame: number;
  deathPort: number;
  stepsPerUpdate: Record<string, number>;
}

function angleDiff(a: number, b: number): number {
  const d = (((a - b) % 360) + 540) % 360 - 180;
  return Math.abs(d);
}

export function compareCase(c: PhysicsCase, game: GameResult, offset = 0, tol = 0.001, level?: Level): Drift {
  // The mod records the game playtesting in the editor. There every death
  // marks the player (m_maybeIsColliding) instead of killing it, and the mod
  // records the step of the first one as deathTick and ends the case after
  // it. Runs recorded before the mod switched the editor's "Ignore damage"
  // off for the run, and read the mark, saw only some deaths or none. The
  // port plays noclip, which makes its die() do nothing, and deathPort is
  // the step where it would have died in a real run. Older recordings never
  // have a death: their deathTick is -1 and they have no "deaths" flag.
  // [2209 LevelEditorLayer::playerTookDamage @00881530, postUpdate @00895810;
  //  tools/physics-probe/src/main.cpp noteDeath]
  const sim = makeSim(level ?? parseLevel(c.level), undefined, { noclip: true });
  const inputs = inputsByTick(c.inputs, game.rows.length, offset);
  // Player 2's own presses, which a 2-player level gives player 2 alone.
  const inputs2 = inputsByTick(c.inputs, game.rows.length, offset, true);
  const drift: Drift = {
    name: c.name,
    steps: game.rows.length,
    firstDrift: null,
    firstDriftField: null,
    maxErr: { x: 0, y: 0, yVel: 0, rot: 0 },
    groundMismatches: 0,
    deathGame: game.deathTick,
    deathPort: -1,
    stepsPerUpdate: game.stepsPerUpdate,
  };
  // The mod records each step after the game has taken that step's presses
  // but before it moves the player, so row i + 1 holds the player as the
  // port has it after i + 1 steps... i.e. after step i.
  for (let i = 0; i + 1 < game.rows.length; i++) {
    const [, , g] = game.rows[i + 1];
    sim.step(inputs[i], inputs2[i]);
    const p: PlayerState = sim.state;
    if (drift.deathPort < 0 && (p.dead || sim.noclipHits > 0)) drift.deathPort = i;
    const errs = {
      x: Math.abs(p.x - g[0]),
      y: Math.abs(p.y + Y_OFFSET - g[1]),
      yVel: Math.abs(p.yVel - g[2]),
      rot: angleDiff(p.rotation, g[3]),
    };
    for (const k of Object.keys(errs) as (keyof typeof errs)[]) {
      if (errs[k] > drift.maxErr[k]) drift.maxErr[k] = errs[k];
      if (drift.firstDrift === null && errs[k] > (k === "rot" ? 0.01 : tol)) {
        drift.firstDrift = i;
        drift.firstDriftField = k;
      }
    }
    if (p.onGround !== (g[4] === 1)) drift.groundMismatches++;
    if (p.dead) break;
  }
  // A recording that knows the game's deaths (the editor's first damage)
  // matches only if the port dies on the same step.
  if (game.deaths && game.deathTick !== drift.deathPort) {
    const at = [game.deathTick, drift.deathPort].filter((t) => t >= 0);
    const step = Math.min(...at);
    if (drift.firstDrift === null || step < drift.firstDrift) {
      drift.firstDrift = step;
      drift.firstDriftField = "death";
    }
  }
  return drift;
}

function newestRun(): string {
  const dir = projectPath("data/physics-gd");
  const runs = readdirSync(dir).filter((d) => existsSync(join(dir, d, "done.json")));
  runs.sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs);
  if (!runs[0]) throw new Error("No finished runs in data/physics-gd; run npm run physics:probe first.");
  return runs[0];
}

async function main(): Promise<void> {
  const runId = arg("run") ?? newestRun();
  const offset = Number(arg("offset") ?? 0);
  const tol = Number(arg("tol") ?? 0.001);
  const only = arg("case");
  const dir = projectPath(`data/physics-gd/${runId}`);
  const { cases } = JSON.parse(readFileSync(join(dir, "cases.json"), "utf8")) as { cases: PhysicsCase[] };
  const done = JSON.parse(readFileSync(join(dir, "done.json"), "utf8")) as { cases: { name: string; file: string }[] };
  const byName = new Map(cases.map((c) => [c.name, c]));
  const results: Drift[] = [];
  for (const entry of done.cases) {
    if (only && !entry.name.includes(only)) continue;
    const c = byName.get(entry.name);
    if (!c) continue;
    const game = JSON.parse(readFileSync(join(dir, entry.file), "utf8")) as GameResult;
    // A real level loads as the autoplayer loads it (its object capacity
    // and the rest), so the comparison plays the level the bot played.
    const level = c.levelId !== undefined ? await loadBotLevel(c.levelId) : undefined;
    results.push(compareCase(c, game, offset, tol, level));
  }
  writeFileSync(join(dir, "compare.json"), JSON.stringify({ runId, offset, tol, results }, null, 1));

  const pad = (s: string | number, n: number) => String(s).padEnd(n);
  console.log(pad("case", 34), pad("drift@", 12), pad("x", 9), pad("y", 9), pad("yVel", 9), pad("rot", 8), pad("ground≠", 8), "death g/p");
  for (const r of results) {
    const at = r.firstDrift === null ? "-" : `${r.firstDrift}:${r.firstDriftField}`;
    const f = (n: number) => n.toFixed(4);
    console.log(pad(r.name, 34), pad(at, 12), pad(f(r.maxErr.x), 9), pad(f(r.maxErr.y), 9), pad(f(r.maxErr.yVel), 9), pad(r.maxErr.rot.toFixed(2), 8), pad(r.groundMismatches, 8), `${r.deathGame}/${r.deathPort}`);
  }
  const exact = results.filter((r) => r.firstDrift === null).length;
  console.log(`\n${exact}/${results.length} cases match within ${tol} (offset ${offset}).`);
  for (const mode of MODES) {
    const mine = results.filter((r) => r.name.startsWith(`${mode}-`));
    if (mine.length) console.log(`  ${mode}: ${mine.filter((r) => r.firstDrift === null).length}/${mine.length}`);
  }
}

if (process.argv[1]?.endsWith("compare.ts")) void main();
