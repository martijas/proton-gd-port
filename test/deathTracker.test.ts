// The death tracker: RobTop's string formats, sessions, the gates on what a
// death records, and when the markers show.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendOrder,
  bumpBucket,
  bumpCell,
  bumpRun,
  cellFor,
  clearMarkerData,
  clearTrackerData,
  countDeathsNear,
  clearDeathsNear,
  emptyDeathData,
  expandOrder,
  mergeDeathData,
  MAX_CELLS,
  parseSessions,
  recordCompletion,
  recordDeath,
  rollSession,
  sessionBest,
  type DeathCell,
} from "../src/deathTracker/data";
import { decideMarkers, deathIsBarren, freshMemory, layoutMarkers, MARKER_TABLES, type MarkerDeath } from "../src/deathTracker/markers";
import { defaultDeathOptions, mergeDeathOptions, sliderToFrequency, sliderToTimescale, timescaleToSlider, frequencyToSlider } from "../src/deathTracker/options";
import { DeathTrackerRun, trackerOf } from "../src/deathTracker/run";
import { distribution, formatPlaytime, axisStep, attemptAxisMax } from "../src/deathTracker/stats";
import { migrate, SaveStore, type KeyValueStore } from "../src/save/store";

class Memory implements KeyValueStore {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

test("buckets stay sorted and clamp to 0..99", () => {
  let s = "";
  s = bumpBucket(s, 5);
  s = bumpBucket(s, 1);
  s = bumpBucket(s, 5);
  s = bumpBucket(s, 150);
  s = bumpBucket(s, -3);
  assert.equal(s, "0,1,1,1,5,2,99,1");
});

test("start-pos runs are start,end,count triples", () => {
  let s = "";
  s = bumpRun(s, 40, 52);
  s = bumpRun(s, 10, 12);
  s = bumpRun(s, 40, 52);
  assert.equal(s, "40,52,2,10,12,1");
});

test("the order run-length codes repeats of the last death", () => {
  let s = "";
  for (const p of [1, 1, 1, 5, 5, 1]) s = appendOrder(s, p, true);
  assert.equal(s, "1x3,5x2,1");
  assert.deepEqual(expandOrder(s), [1, 1, 1, 5, 5, 1]);
  assert.equal(appendOrder("3", 3, false), "3,3");
  assert.equal(appendOrder("", 140, true), "100");
});

test("a death goes to buckets and order, a start-pos death to runs", () => {
  const d = emptyDeathData();
  recordDeath(d, 0, 12, false);
  recordDeath(d, 0, 12, false);
  recordDeath(d, 30, 44, true);
  assert.equal(d.buckets, "12,2");
  assert.equal(d.order, "12x2");
  assert.equal(d.runs, "30,44,1");
  assert.equal(d.spOrder, "30,44");
  assert.equal(d.dirty, true);
  recordCompletion(d, true);
  assert.equal(d.completions, 1);
  assert.equal(d.order, "12x2,100");
  assert.equal(sessionBest(d), 100);
});

test("a session ends after 30 minutes away and goes to the front of the log", () => {
  const d = emptyDeathData();
  rollSession(d, 1000);
  assert.equal(d.sessionStart, 1000);
  recordDeath(d, 0, 7, false);
  d.sessionTime = 42;
  d.lastActivity = 1100;
  rollSession(d, 1100 + 1800); // exactly the gap: same session
  assert.equal(d.log, "");
  d.lastActivity = 2000;
  rollSession(d, 2000 + 1801);
  assert.equal(d.log, "1000:7::42:7");
  assert.equal(d.order, "");
  assert.equal(d.sessionTime, 0);
  assert.equal(d.sessionStart, 3801);
  recordDeath(d, 0, 9, false);
  d.lastActivity = 4000;
  rollSession(d, 9000);
  assert.equal(d.log, "3801:9::0:9|1000:7::42:7");
  recordDeath(d, 0, 3, false);
  const sessions = parseSessions(d);
  assert.deepEqual(
    sessions.map((s) => [s.start, s.best, s.order]),
    [
      [9000, 3, [3]],
      [3801, 9, [9]],
      [1000, 7, [7]],
    ],
  );
});

test("clearing the stats keeps the markers and the other way round", () => {
  const d = emptyDeathData();
  recordDeath(d, 0, 4, false);
  d.cells = "1,2,3,4";
  d.totalTime = 9;
  clearTrackerData(d);
  assert.equal(d.buckets, "");
  assert.equal(d.totalTime, 0);
  assert.equal(d.cells, "1,2,3,4");
  clearMarkerData(d);
  assert.equal(d.cells, "");
});

test("cells are 10 units, clamped, and capped at 8000", () => {
  assert.deepEqual(cellFor(155, 105), [15, 10]);
  const cells: DeathCell[] = [];
  bumpCell(cells, 3, 4, 150);
  bumpCell(cells, 3, 4, 2);
  assert.deepEqual(cells, [{ cx: 3, cy: 4, count: 2, pct: 100 }]);
  for (let i = 0; i < MAX_CELLS + 10; i++) bumpCell(cells, 100 + i, 0, 1);
  assert.equal(cells.length, MAX_CELLS);
});

test("near counts and clears pairs within the radius", () => {
  const pairs = [0, 0, 5, 5, 9, 0, 20, 20];
  assert.equal(countDeathsNear(pairs, 0, 0, 8), 2);
  clearDeathsNear(pairs, 0, 0, 8);
  assert.deepEqual(pairs, [9, 0, 20, 20]);
});

test("old saves load without a tracker; a saved one survives a round trip", () => {
  const old = migrate({ version: 2, levels: { "1": { best: 10, attempts: 3 } } });
  assert.equal(old.levels["1"].deathTracker, undefined);
  assert.deepEqual(old.deathOptions, defaultDeathOptions());
  const d = emptyDeathData();
  recordDeath(d, 0, 4, false);
  const back = migrate(JSON.parse(JSON.stringify({ version: 2, levels: { "1": { best: 4, deathTracker: d } } })));
  assert.deepEqual(back.levels["1"].deathTracker, d);
  assert.equal(mergeDeathData({ order: "1;drop table" })?.order, "");
  assert.equal(mergeDeathOptions({ timescale: 900, frequency: -2 }).timescale, 200);
  assert.equal(mergeDeathOptions({ frequency: -2 }).frequency, 0);
});

test("the sliders step as the game's do", () => {
  assert.equal(sliderToFrequency(frequencyToSlider(2)), 2);
  assert.equal(sliderToFrequency(1), 5);
  assert.equal(sliderToTimescale(timescaleToSlider(100)), 100);
  assert.equal(sliderToTimescale(0), 50);
  assert.equal(sliderToTimescale(1), 200);
});

function death(over: Partial<MarkerDeath> = {}): MarkerDeath {
  return {
    cx: 50,
    cy: 10,
    pct: 1,
    newBest: false,
    best: 0,
    platformer: false,
    frequency: 2,
    local: true,
    global: false,
    now: 1000,
    cells: [{ cx: 50, cy: 10, count: 1, pct: 1 }],
    globalCells: [],
    globalMax: 0,
    view: { x0: 0, y0: 0, x1: 1000, y1: 400 },
    ...over,
  };
}

test("a lone first death shows nothing on Normal, everything on Always", () => {
  assert.equal(decideMarkers(freshMemory(), death()).show, false);
  assert.equal(decideMarkers(freshMemory(), death({ frequency: 5 })).show, true);
  assert.equal(decideMarkers(freshMemory(), death({ frequency: 0 })).show, false);
});

test("reaching the threshold with another pin in view shows, and moves the threshold past the death", () => {
  const mem = freshMemory();
  const cells = [
    { cx: 50, cy: 10, count: 1, pct: 20 },
    { cx: 40, cy: 10, count: 1, pct: 18 },
  ];
  const d = decideMarkers(mem, death({ pct: 20, best: 18, cells }));
  assert.equal(d.show, true);
  assert.equal(mem.threshold, 20 + MARKER_TABLES.bump[2]);
  // Short of it now: nothing, and the threshold decays toward 0.75 of the best.
  const again = decideMarkers(mem, death({ pct: 10, best: 20, cells, cx: 30 }));
  assert.equal(again.show, false);
  assert.ok(Math.abs(mem.threshold - Math.max(23 * 0.92, 15)) < 1e-4);
});

test("dying again and again near one spot shows on the fourth (Normal)", () => {
  const mem = freshMemory();
  mem.threshold = 50;
  const cells = [
    { cx: 50, cy: 10, count: 4, pct: 5 },
    { cx: 40, cy: 10, count: 1, pct: 4 },
  ];
  const shown = [1, 2, 3, 4].map(() => decideMarkers(mem, death({ pct: 5, best: 60, cells })).show);
  assert.deepEqual(shown, [false, false, false, true]);
});

test("barren: nothing else in view and fewer than three deaths here", () => {
  const view = { x0: 0, y0: 0, x1: 100, y1: 100 };
  assert.equal(deathIsBarren({ cx: 1, cy: 1, cells: [{ cx: 1, cy: 1, count: 2, pct: 0 }], globalCells: [], view }, true, false), true);
  assert.equal(deathIsBarren({ cx: 1, cy: 1, cells: [{ cx: 1, cy: 1, count: 3, pct: 0 }], globalCells: [], view }, true, false), false);
  assert.equal(
    deathIsBarren({ cx: 1, cy: 1, cells: [{ cx: 1, cy: 1, count: 1, pct: 0 }, { cx: 5, cy: 5, count: 1, pct: 0 }], globalCells: [], view }, true, false),
    false,
  );
});

test("the pins pop in before the one just died at, and the hold covers them", () => {
  const cells = [
    { cx: 10, cy: 10, count: 4, pct: 1 },
    { cx: 20, cy: 10, count: 1, pct: 2 },
  ];
  const { markers, hold } = layoutMarkers(cells, { x0: 0, y0: 0, x1: 500, y1: 500 }, { cx: 10, cy: 10 }, 1, { animate: true, labels: true });
  assert.equal(markers.length, 2);
  const current = markers.find((m) => m.current)!;
  assert.equal(current.scale, 1);
  assert.equal(markers.find((m) => !m.current)!.scale, 0.625);
  assert.ok(current.delay > 0.5 && current.delay < 0.6);
  assert.equal(current.label, 4);
  assert.ok(Math.abs(hold - (current.delay + 1)) < 1e-9);
});

test("the counts gather cells within two of the most died at, over the whole level", () => {
  const cells = [
    { cx: 10, cy: 10, count: 2, pct: 1 },
    { cx: 12, cy: 10, count: 1, pct: 1 }, // dx 2: in
    { cx: 12, cy: 11, count: 5, pct: 1 }, // the most: heads its own gathering
    { cx: 30, cy: 10, count: 1, pct: 2 },
  ];
  // Only the first cell is in view; the gathering still counts the ones past it.
  const { markers } = layoutMarkers(cells, { x0: 0, y0: 0, x1: 110, y1: 500 }, null, 1, { animate: false, labels: true });
  assert.equal(markers.length, 1);
  // (12,11) takes (10,10)? dx 2, dy 1: 4 + 1 = 5, not < 5, so no; it takes (12,10).
  // (10,10) then has only itself: 2, no count.
  assert.equal(markers[0].label, 0);
  const all = layoutMarkers(cells, { x0: 0, y0: 0, x1: 500, y1: 500 }, null, 1, { animate: false, labels: true }).markers;
  const head = all.find((m) => m.x === 125 && m.y === 115)!;
  assert.equal(head.label, 6);
  assert.equal(head.labelX, 125);
});

test("a run records only what the game would", () => {
  const store = new SaveStore(new Memory());
  const run = new DeathTrackerRun(store, { id: 1, online: false }, true);
  const facts = { x: 300, y: 105, pct: 3, steps: 100, practice: false, fromStartPos: false, cheated: false, platformer: false, newBest: true, best: 0, attemptSeconds: 2, view: { x0: 0, y0: 0, x1: 600, y1: 400 } };
  run.attemptStarted(0, false);
  run.pressed();
  run.died(facts);
  // Idle deaths at the same known spot do not count again.
  run.attemptStarted(0, false);
  run.died(facts);
  run.attemptStarted(0, false);
  run.died({ ...facts, steps: 10 }); // too short
  run.attemptStarted(0, false);
  run.died({ ...facts, practice: true }); // practice
  run.attemptStarted(0, false);
  run.pressed();
  run.died({ ...facts, cheated: true }); // a cheat run
  run.attemptStarted(0, false);
  run.pressed();
  run.died({ ...facts, pct: 7, x: 900 });
  const d = trackerOf(store.get(), { id: 1, online: false })!;
  assert.equal(d.order, "3,7");
  assert.equal(d.buckets, "3,1,7,1");
  assert.equal(d.cells, "30,10,1,3,90,10,1,7");
  assert.ok(d.totalTime >= 4);
  run.completed(false, false, false, 5);
  assert.equal(trackerOf(store.get(), { id: 1, online: false })!.order, "3,7,100");
  assert.equal(trackerOf(store.get(), { id: 1, online: false })!.completions, 1);
});

test("an online level keeps its tracker with the online levels", () => {
  const store = new SaveStore(new Memory());
  const run = new DeathTrackerRun(store, { id: 1, online: true }, true);
  run.attemptStarted(0, true);
  run.died({ x: 300, y: 105, pct: 3, steps: 100, practice: false, fromStartPos: false, cheated: false, platformer: false, newBest: true, best: 0, attemptSeconds: 2, view: { x0: 0, y0: 0, x1: 600, y1: 400 } });
  assert.equal(store.get().online["1"].deathTracker?.order, "3");
  assert.equal(store.get().levels["1"], undefined);
});

test("distribution: rate is deaths over runs that reached the percent", () => {
  const dist = distribution(new Map([[1, 2], [5, 1]]), 1);
  // 4 runs reached 0..1 (3 deaths + 1 completion), 2 died at 1: 50 %.
  assert.equal(dist.reached[1], 4);
  assert.equal(dist.deaths[1], 2);
  assert.equal(Math.round(dist.rate[1]), 50);
  assert.equal(dist.reached[5], 2);
  assert.equal(Math.round(dist.rate[5]), 50);
  assert.equal(dist.reached[100], 1);
});

test("play time and axis numbers read as the game's", () => {
  assert.equal(formatPlaytime(0), "0s");
  assert.equal(formatPlaytime(9), "9s");
  assert.equal(formatPlaytime(75), "1m 15s");
  assert.equal(formatPlaytime(3 * 3600 + 120), "3h 2m");
  assert.equal(axisStep(1), 1);
  assert.equal(axisStep(10), 2);
  assert.equal(axisStep(20), 5);
  assert.equal(axisStep(100), 25);
  assert.equal(attemptAxisMax(1), 10);
  assert.equal(attemptAxisMax(30), 40);
  assert.equal(attemptAxisMax(100), 100);
});

test("the tracker's rate colour runs green to yellow to red [2209 FUN_00d9d64c]", async () => {
  const { rateColour } = await import("../src/ui/screens/deathTracker");
  assert.deepEqual(rateColour(0), { r: 25, g: 235, b: 45 });
  assert.deepEqual(rateColour(0.5), { r: 255, g: 205, b: 0 });
  assert.deepEqual(rateColour(1), { r: 255, g: 25, b: 15 });
});

test("the tracker's layout and its first buttons' views [2209 DeathTrackerPopup::init]", async () => {
  const { TRACKER, VIEW_BUTTONS } = await import("../src/ui/screens/deathTracker");
  assert.equal(TRACKER.w, 380);
  assert.equal(TRACKER.h, 280);
  assert.equal(TRACKER.panelTop - TRACKER.panelBottom, 148);
  assert.equal(TRACKER.bar, -110);
  assert.deepEqual(
    VIEW_BUTTONS.map((b) => b.view),
    ["history", "distribution", "list", "progression"],
  );
});

test("the markers popup has nine switches, Live Markers alone on the last row", async () => {
  const { MARKER_TOGGLES } = await import("../src/ui/screens/deathMarkerSettings");
  assert.equal(MARKER_TOGGLES.length, 9);
  const last = MARKER_TOGGLES.filter((t) => t.row === 4);
  assert.deepEqual(last.map((t) => t.flag), ["live"]);
});

test("a session's view counts its full runs and its start-pos runs apart", async () => {
  const { sessionView } = await import("../src/deathTracker/stats");
  const v = sessionView({ start: 1, order: [1, 5, 5, 100], spOrder: [40, 52, 40, 45], playtime: 30, best: 100 });
  assert.equal(v.attempts, 6);
  assert.equal(v.full.deaths[5], 2);
  assert.equal(v.full.deaths[100], 1);
  assert.equal(v.full.reached[5], 3);
  assert.equal(v.starts.length, 1);
  assert.equal(v.starts[0].runs, 2);
  assert.equal(v.spDeaths[52], 1);
});

test("a long gap with nothing recorded still starts a new session, logging nothing", () => {
  const d = emptyDeathData();
  d.sessionStart = 1000;
  d.lastActivity = 1000;
  d.sessionTime = 40;
  rollSession(d, 1000 + 1801);
  assert.equal(d.log, "");
  assert.equal(d.sessionStart, 2801);
  assert.equal(d.sessionTime, 0);
});
