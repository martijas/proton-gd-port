// Repairs a saved macro that a small physics change has broken, by nudging
// the timing of a few inputs before each place the run now dies, instead of
// solving the level again from nothing.
//
//   node --import tsx tools/macroRepair.ts <levelId> [--save] [--window=480] [--maxShift=24]
//
// Hill climbing on how long the run lives: replay the macro; where it dies,
// try moving each input in the steps before the death (alone, or a press
// with its release), keep whichever move lets it live longest, and go again
// until it finishes. A bigger window and bigger moves are tried when the
// small ones find nothing. Replays start from snapshots taken along the
// current best run, so a try only re-plays the steps it can change.
//
// Use it when a macro still gets close (e.g. a fix that moves the player a
// few units on moving platforms); a run that needs a new route is the
// autoplayer's job (test/run-bot.ts).

import { writeFileSync } from "node:fs";
import { MacroPlayer, parseMacro, type MacroInput } from "../src/debug/macro";
import type { Sim, SimSnapshot } from "../src/physics/types";
import { recordMacro } from "../test/bot";
import { readFileSync, existsSync } from "node:fs";
import { loadBotLevel, makeSim, projectPath } from "../test/helpers";

const SNAP_EVERY = 200;
const id = Number(process.argv[2]);
const flags = new Map(
  process.argv
    .slice(3)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, v] = a.slice(2).split("=");
      return [k, v ?? "1"] as const;
    }),
);
const SAVE = flags.has("save");
const BASE_WINDOW = Number(flags.get("window") ?? 480);
const BASE_SHIFT = Number(flags.get("maxShift") ?? 24);

const macroFile = projectPath(`test/macros/${id}.json`);
if (!existsSync(macroFile)) throw new Error(`no saved macro for ${id}`);
const text = readFileSync(macroFile, "utf8");
const meta = JSON.parse(text) as { seed?: number; levelName?: string };
const macro = parseMacro(text);
const level = await loadBotLevel(id);
const sim: Sim = makeSim(level, undefined, meta.seed !== undefined ? { seed: meta.seed } : undefined);
const start = sim.snapshot();

interface Outcome {
  /** The tick the run died on, or Infinity for a finish. */
  end: number;
  snaps: Map<number, SimSnapshot>;
}

/** Plays `inputs` from the snapshot at `from` until a death, a finish or `limit`. */
function play(inputs: MacroInput[], from: number, fromSnap: SimSnapshot, limit: number, keepSnaps: boolean): Outcome {
  sim.restore(fromSnap);
  const player = new MacroPlayer({ framerate: 240, inputs });
  if (from > 0) player.at(from - 1);
  const snaps = new Map<number, SimSnapshot>();
  for (let t = from; t < limit; t++) {
    if (keepSnaps && t % SNAP_EVERY === 0) snaps.set(t, sim.snapshot());
    const m = player.at(t);
    sim.step(m.p1, m.p2);
    if (sim.state.finished) return { end: Infinity, snaps };
    if (sim.state.dead) return { end: t, snaps };
  }
  return { end: limit, snaps };
}

const LIMIT = 400_000;
let inputs = macro.inputs.map((i) => ({ ...i })).sort((a, b) => a.frame - b.frame);
let best = play(inputs, 0, start, LIMIT, true);
best.snaps.set(0, start);
console.log(`start: ${best.end === Infinity ? "finishes" : `dies at tick ${best.end}`}`);

/** The candidate input lists one round tries, around a death at `death`. */
function* candidates(list: MacroInput[], death: number, window: number, maxShift: number): Generator<MacroInput[]> {
  const shifts: number[] = [];
  for (let d = 1; d <= maxShift; d = d < 4 ? d + 1 : Math.ceil(d * 1.5)) shifts.push(d, -d);
  for (let k = 0; k < list.length; k++) {
    const e = list[k];
    if (e.frame < death - window || e.frame > death) continue;
    // The same button's events either side bound how far this one may move.
    let prev = -Infinity;
    let next = Infinity;
    let partner = -1;
    for (let j = k - 1; j >= 0; j--)
      if (list[j].button === e.button && list[j].player2 === e.player2) {
        prev = list[j].frame;
        break;
      }
    for (let j = k + 1; j < list.length; j++)
      if (list[j].button === e.button && list[j].player2 === e.player2) {
        next = list[j].frame;
        if (e.down && !list[j].down) partner = j;
        break;
      }
    for (const d of shifts) {
      const f = e.frame + d;
      if (f < 0) continue;
      // The event alone.
      if (f > prev && f < next) {
        const c = list.map((x) => ({ ...x }));
        c[k].frame = f;
        yield c.sort((a, b) => a.frame - b.frame);
      }
      // A press moved with its release.
      if (partner >= 0) {
        let after = Infinity;
        for (let j = partner + 1; j < list.length; j++)
          if (list[j].button === e.button && list[j].player2 === e.player2) {
            after = list[j].frame;
            break;
          }
        const g = list[partner].frame + d;
        if (f > prev && g < after && g >= f) {
          const c = list.map((x) => ({ ...x }));
          c[k].frame = f;
          c[partner].frame = g;
          yield c.sort((a, b) => a.frame - b.frame);
        }
      }
    }
  }
}

let rounds = 0;
while (best.end !== Infinity) {
  const death = best.end;
  let found: { list: MacroInput[]; end: number } | null = null;
  for (const [window, maxShift] of [
    [BASE_WINDOW, BASE_SHIFT],
    [BASE_WINDOW * 2, BASE_SHIFT * 3],
    [BASE_WINDOW * 4, BASE_SHIFT * 6],
  ]) {
    let tries = 0;
    for (const c of candidates(inputs, death, window, maxShift)) {
      tries++;
      // Replay from the last snapshot before the first input that changed.
      let first = 0;
      while (first < c.length && c[first].frame === inputs[first]?.frame && c[first].button === inputs[first]?.button && c[first].down === inputs[first]?.down) first++;
      const changed = Math.min(c[first]?.frame ?? death, inputs[first]?.frame ?? death);
      const from = Math.max(0, Math.floor((changed - 1) / SNAP_EVERY) * SNAP_EVERY);
      const snap = best.snaps.get(from) ?? start;
      const r = play(c, snap === start ? 0 : from, snap, found ? Math.max(found.end + 1, death + 1) + 4000 : death + 6000, false);
      if (r.end > death && (!found || r.end > found.end)) found = { list: c, end: r.end };
      if (r.end === Infinity) break;
    }
    if (found) {
      console.log(`round ${++rounds}: death at ${death} → ${found.end === Infinity ? "finishes" : found.end} (window ${window}, shift ≤${maxShift}, ${tries} tries)`);
      break;
    }
    console.log(`round ${rounds + 1}: nothing in window ${window}, shift ≤${maxShift} (${tries} tries)`);
  }
  if (!found) {
    console.log(`stuck: dies at tick ${death}`);
    break;
  }
  inputs = found.list;
  best = play(inputs, 0, start, LIMIT, true);
  best.snaps.set(0, start);
}

if (best.end === Infinity) {
  sim.restore(start);
  const out = recordMacro(sim, inputs, id, meta.levelName ?? String(id), meta.seed);
  console.log(`finishes at tick ${out.completedFrame}`);
  if (SAVE) {
    writeFileSync(projectPath(`test/macros/${id}.json`), JSON.stringify(out, null, 1) + "\n");
    console.log(`saved test/macros/${id}.json`);
  }
} else if (SAVE) {
  writeFileSync(projectPath(`test/macros/${id}.best.json`), JSON.stringify({ framerate: 240, seed: meta.seed, inputs }, null, 1) + "\n");
  console.log(`saved the furthest run to test/macros/${id}.best.json`);
}
