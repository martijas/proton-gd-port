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
// With --route=<file> (a JSON list of {x, y} points along the old run, in
// order) a try is scored by how far along that route it gets before it dies
// or stands still for --stall steps (default 1200), not by how long it lives.
// A platformer run can live for ever without moving, so a platformer needs
// this: record the route by replaying the old macro on the code it was
// solved with.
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
const ROUTE = flags.get("route");
const route: { x: number; y: number }[] = ROUTE ? JSON.parse(readFileSync(ROUTE, "utf8")) : [];
const STALL = Number(flags.get("stall") ?? 1200);
/** How near a route point counts as reaching it. */
const ROUTE_REACH = 45;
/** How many points ahead a run may jump to (a short cut, or a teleport). */
const ROUTE_LOOKAHEAD = 30;

const macroFile = projectPath(`test/macros/${id}.json`);
if (!existsSync(macroFile)) throw new Error(`no saved macro for ${id}`);
const text = readFileSync(macroFile, "utf8");
const meta = JSON.parse(text) as { seed?: number; levelName?: string };
// --from=<file>: start from another run of the same level (say a .best.json
// an earlier repair saved) instead of the saved macro.
const FROM = flags.get("from");
const macro = parseMacro(FROM ? readFileSync(FROM, "utf8") : text);
const level = await loadBotLevel(id);
const sim: Sim = makeSim(level, undefined, meta.seed !== undefined ? { seed: meta.seed } : undefined);
const start = sim.snapshot();

interface Outcome {
  /** The tick the run died on (or stood still from, with a route), or Infinity for a finish. */
  end: number;
  /** With a route: how many of its points the run reached, in order. */
  progress: number;
  /** With a route, for a run that stood still: when it last got further. */
  stalledAt?: number;
  snaps: Map<number, SimSnapshot>;
}

/** Plays `inputs` from the snapshot at `from` until a death, a finish or `limit`. */
function play(inputs: MacroInput[], from: number, fromSnap: SimSnapshot, limit: number, keepSnaps: boolean): Outcome {
  sim.restore(fromSnap);
  const player = new MacroPlayer({ framerate: 240, inputs });
  if (from > 0) player.at(from - 1);
  const snaps = new Map<number, SimSnapshot>();
  // Replays from a snapshot pick the route up where the snapshot's run had it.
  let progress = from > 0 ? (progressAt.get(from)?.[0] ?? 0) : 0;
  let moved = from > 0 ? (progressAt.get(from)?.[1] ?? from) : 0;
  for (let t = from; t < limit; t++) {
    if (keepSnaps && t % SNAP_EVERY === 0) {
      snaps.set(t, sim.snapshot());
      progressAt.set(t, [progress, moved]);
    }
    const m = player.at(t);
    sim.step(m.p1, m.p2);
    if (sim.state.finished) return { end: Infinity, progress: route.length, snaps };
    if (sim.state.dead) return { end: t, progress, snaps };
    if (route.length) {
      const { x, y } = sim.state;
      for (let k = progress; k < Math.min(route.length, progress + ROUTE_LOOKAHEAD); k++) {
        const p = route[k];
        if (Math.abs(p.x - x) < ROUTE_REACH && Math.abs(p.y - y) < ROUTE_REACH) {
          progress = k + 1;
          moved = t;
        }
      }
      if (t - moved > STALL) return { end: t, progress, snaps, stalledAt: moved };
    }
  }
  return { end: limit, progress, snaps };
}

/** How far along the route the best run was at each snapshot, and when it last got further. */
const progressAt = new Map<number, [number, number]>();

/** Whether outcome `a` is better than `b`: further along the route, then longer. */
function better(a: { end: number; progress: number }, b: { end: number; progress: number }): boolean {
  if (a.progress !== b.progress) return a.progress > b.progress;
  return a.end > b.end;
}

const LIMIT = 400_000;
let inputs = macro.inputs.map((i) => ({ ...i })).sort((a, b) => a.frame - b.frame);
let best = play(inputs, 0, start, LIMIT, true);

best.snaps.set(0, start);
console.log(`start: ${best.end === Infinity ? "finishes" : `dies at tick ${best.end}`}${route.length ? `, route ${best.progress}/${route.length}` : ""}`);

/** The candidate input lists one round tries, around a death at `death`. */
function* candidates(list: MacroInput[], death: number, window: number, maxShift: number): Generator<MacroInput[]> {
  // A run that got somewhere early and stood waiting for inputs timed for the
  // old run: every later input moved back together, so the next one comes
  // just before the wait ran out (or a little before that).
  const next = list.findIndex((e) => e.frame > death);
  if (next >= 0) {
    for (const back of [0, 30, 60, 120, 240, 480, 960, 1920]) {
      const d = death - back - list[next].frame;
      if (d >= 0) continue;
      const prevFrame = next > 0 ? list[next - 1].frame : -1;
      if (list[next].frame + d <= prevFrame) continue;
      yield list.map((x, j) => (j >= next ? { ...x, frame: x.frame + d } : { ...x }));
    }
  }
  // A run behind or ahead of the old one's schedule: every input from one
  // in the window on moved by the same amount, so the rest keep their
  // spacing.
  const tail = [30, 60, 120, 240, 480, 960, 1920];
  for (let k = 0; k < list.length; k++) {
    if (list[k].frame < death - window || list[k].frame > death) continue;
    for (const t of tail)
      for (const d of [t, -t]) {
        if (k > 0 && list[k].frame + d <= list[k - 1].frame) continue;
        if (list[k].frame + d < 0) continue;
        yield list.map((x, j) => (j >= k ? { ...x, frame: x.frame + d } : { ...x }));
      }
  }
  // A run that ran out of inputs: the last release, or the last press held
  // on, moved later.
  const last = list.length - 1;
  if (last >= 0 && list[last].frame <= death)
    for (const t of tail) yield list.map((x, j) => (j === last ? { ...x, frame: x.frame + t } : { ...x }));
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
  let found: { list: MacroInput[]; end: number; progress: number } | null = null;
  for (const [window, maxShift] of [
    [BASE_WINDOW, BASE_SHIFT],
    [BASE_WINDOW * 2, BASE_SHIFT * 3],
    [BASE_WINDOW * 4, BASE_SHIFT * 6],
  ]) {
    let tries = 0;
    // A run that stood still is looked at where it stopped getting further.
    for (const c of candidates(inputs, best.stalledAt ?? death, window, maxShift)) {
      tries++;
      // Replay from the last snapshot before the first input that changed.
      let first = 0;
      while (first < c.length && c[first].frame === inputs[first]?.frame && c[first].button === inputs[first]?.button && c[first].down === inputs[first]?.down) first++;
      const changed = Math.min(c[first]?.frame ?? death, inputs[first]?.frame ?? death);
      const from = Math.max(0, Math.floor((changed - 1) / SNAP_EVERY) * SNAP_EVERY);
      const snap = best.snaps.get(from) ?? start;
      const r = play(c, snap === start ? 0 : from, snap, found ? Math.max(found.end + 1, death + 1) + 4000 : death + 6000, false);
      if (better(r, best) && (!found || better(r, found))) found = { list: c, end: r.end, progress: r.progress };
      if (r.end === Infinity) break;
    }
    if (found) {
      console.log(`round ${++rounds}: death at ${death} → ${found.end === Infinity ? "finishes" : found.end}${route.length ? `, route ${best.progress} → ${found.progress}/${route.length}` : ""} (window ${window}, shift ≤${maxShift}, ${tries} tries)`);
      break;
    }
    console.log(`round ${rounds + 1}: nothing in window ${window}, shift ≤${maxShift} (${tries} tries)`);
  }
  if (!found) {
    console.log(`stuck: dies at tick ${death}`);
    break;
  }
  inputs = found.list;
  progressAt.clear();
  const was = best;
  best = play(inputs, 0, start, LIMIT, true);
  if (!better(best, was)) {
    console.log(`stuck: the replay of round ${rounds}'s change does not get further (route ${best.progress}, tick ${best.end})`);
    break;
  }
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
