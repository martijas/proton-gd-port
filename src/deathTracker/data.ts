// The death tracker's record of one level, kept the way 2.209 keeps it.
//
// 2.209 saves its tracker with the level as a handful of comma lists and
// counters (keys k133 to k146 of GJGameLevel::encodeWithCoder). The port
// keeps the same strings in the same formats, so a level's tracker reads the
// same here as it would in the game:
//   - buckets (k134): "pct,count,..." sorted by pct, each pct 0..99;
//   - runs (k135): start-pos runs as "start,end,count" triples;
//   - order (k136): this session's full-run deaths in order, a repeat of the
//     last one written "PxN";
//   - spOrder (k137): this session's start-pos runs, "start,end" pairs;
//   - cells (k140): where the player died, "cx,cy,count,pct" quads in cells
//     of 10 units of the game's own world;
//   - log (k146): the sessions before this one, newest first, each
//     "start:order:spOrder:playtime:best", separated by "|". The game zips
//     and base64s it; the port keeps it plain.
// [2209 GJGameLevel::encodeWithCoder, recordDeath, dtBumpBucket, dtBumpRun,
//  dtAppendOrder, dtExpandOrder, rollSession, parseSessions]

export interface DeathTrackerData {
  /** k134: full-run deaths per percent. */
  buckets: string;
  /** k135: start-pos runs, start,end,count. */
  runs: string;
  /** k136: this session's full-run deaths, in order. */
  order: string;
  /** k137: this session's start-pos runs, start,end pairs. */
  spOrder: string;
  /** k138: when this session started, unix seconds (0: none yet). */
  sessionStart: number;
  /** k139: the last time anything was recorded, unix seconds. */
  lastActivity: number;
  /** k140: the death marker cells, cx,cy,count,pct quads. */
  cells: string;
  /** k141: the markers changed since they were last sent. */
  dirty: boolean;
  /** k142: this session's play time, seconds. */
  sessionTime: number;
  /** k143: all play time, seconds. */
  totalTime: number;
  /** k145: completions the tracker has seen. */
  completions: number;
  /** k146: the earlier sessions, newest first. */
  log: string;
}

export function emptyDeathData(): DeathTrackerData {
  return { buckets: "", runs: "", order: "", spOrder: "", sessionStart: 0, lastActivity: 0, cells: "", dirty: false, sessionTime: 0, totalTime: 0, completions: 0, log: "" };
}

/** How many marker cells a level keeps. [2209 PlayLayer::dtBumpCell: < 8000] */
export const MAX_CELLS = 8000;

/** How long away starts a new session, unless gamevar 0198 says otherwise. [2209 PlayLayer::resetLevel: 0x708] */
export const SESSION_GAP_SECONDS = 1800;

/** The longest a stored list may be, so a broken save cannot balloon. */
const MAX_TEXT = 200_000;

function text(v: unknown, pattern: RegExp, max = MAX_TEXT): string {
  return typeof v === "string" && v.length <= max && pattern.test(v) ? v : "";
}

function int(v: unknown, min = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.trunc(v)) : 0;
}

/** A saved tracker record, or undefined when there is none worth keeping. */
export function mergeDeathData(raw: unknown): DeathTrackerData | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const list = /^[0-9,]*$/;
  return {
    buckets: text(r.buckets, list),
    runs: text(r.runs, list),
    order: text(r.order, /^[0-9,x]*$/),
    spOrder: text(r.spOrder, list),
    sessionStart: int(r.sessionStart),
    lastActivity: int(r.lastActivity),
    cells: text(r.cells, list, 400_000),
    dirty: r.dirty === true,
    sessionTime: int(r.sessionTime),
    totalTime: int(r.totalTime),
    completions: int(r.completions),
    log: text(r.log, /^[0-9,x:|]*$/, 2_000_000),
  };
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.trunc(v)));

function ints(s: string): number[] {
  if (s === "") return [];
  return s.split(",").map((p) => parseInt(p, 10) || 0);
}

/** Full-run deaths by percent, as a map. */
export function parseBuckets(s: string): Map<number, number> {
  const out = new Map<number, number>();
  const v = ints(s);
  for (let i = 0; i + 1 < v.length; i += 2) out.set(v[i], (out.get(v[i]) ?? 0) + v[i + 1]);
  return out;
}

/** One more death at `pct` (0..99), kept sorted. [2209 GJGameLevel::dtBumpBucket] */
export function bumpBucket(s: string, pct: number): string {
  const p = clamp(pct, 0, 99);
  const map = parseBuckets(s);
  map.set(p, (map.get(p) ?? 0) + 1);
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, n]) => `${k},${n}`)
    .join(",");
}

export interface StartRun {
  start: number;
  end: number;
  count: number;
}

export function parseRuns(s: string): StartRun[] {
  const v = ints(s);
  const out: StartRun[] = [];
  for (let i = 0; i + 2 < v.length; i += 3) out.push({ start: v[i], end: v[i + 1], count: v[i + 2] });
  return out;
}

/** One more start-pos run from `start` dying at `end`, each 0..99. [2209 GJGameLevel::dtBumpRun] */
export function bumpRun(s: string, start: number, end: number): string {
  const a = clamp(start, 0, 99);
  const b = clamp(end, 0, 99);
  const runs = parseRuns(s);
  const hit = runs.find((r) => r.start === a && r.end === b);
  if (hit) hit.count++;
  else runs.push({ start: a, end: b, count: 1 });
  return runs.map((r) => `${r.start},${r.end},${r.count}`).join(",");
}

/**
 * Adds a percent (0..100) to an order list. With `rle`, a repeat of the last
 * entry becomes "PxN". [2209 GJGameLevel::dtAppendOrder]
 */
export function appendOrder(s: string, pct: number, rle: boolean): string {
  const p = clamp(pct, 0, 100);
  if (rle && s !== "") {
    const comma = s.lastIndexOf(",");
    const last = s.slice(comma + 1);
    if ((parseInt(last, 10) || 0) === p) {
      const x = last.indexOf("x");
      const n = x >= 0 ? (parseInt(last.slice(x + 1), 10) || 0) + 1 : 2;
      return `${s.slice(0, comma + 1)}${p}x${n}`;
    }
  }
  return s === "" ? String(p) : `${s},${p}`;
}

/** An order list with its "PxN" runs written out. [2209 GJGameLevel::dtExpandOrder] */
export function expandOrder(s: string): number[] {
  const out: number[] = [];
  if (s === "") return out;
  for (const part of s.split(",")) {
    const p = parseInt(part, 10) || 0;
    const x = part.indexOf("x");
    const n = x >= 0 ? Math.min(100_000, parseInt(part.slice(x + 1), 10) || 0) : 1;
    for (let i = 0; i < n; i++) out.push(p);
  }
  return out;
}

/**
 * A tracked death: a full run's goes into the buckets and the session's
 * order, a start-pos run's into the runs and the start-pos order.
 * [2209 GJGameLevel::recordDeath]
 */
export function recordDeath(d: DeathTrackerData, startPct: number, pct: number, fromStartPos: boolean): void {
  if (fromStartPos) {
    d.runs = bumpRun(d.runs, startPct, pct);
    d.spOrder = appendOrder(d.spOrder, startPct, false);
    d.spOrder = appendOrder(d.spOrder, pct, false);
    return;
  }
  d.buckets = bumpBucket(d.buckets, pct);
  d.order = appendOrder(d.order, pct, true);
  d.dirty = true;
}

/** A completion: counted, and a full run's goes into the order as 100. [2209 GJGameLevel::recordCompletion; PlayLayer::levelComplete] */
export function recordCompletion(d: DeathTrackerData, fullRun: boolean): void {
  d.completions++;
  d.dirty = true;
  if (fullRun) d.order = appendOrder(d.order, 100, true);
}

/** Play time, in whole seconds. [2209 GJGameLevel::addPlaytime] */
export function addPlaytime(d: DeathTrackerData, seconds: number): void {
  if (seconds > 0) {
    d.sessionTime += seconds;
    d.totalTime += seconds;
  }
}

/** Something was recorded now: the session starts if it had not. [2209 PlayLayer::dtCommitPlaytime] */
export function touch(d: DeathTrackerData, now: number): void {
  d.lastActivity = now;
  if (d.sessionStart === 0) d.sessionStart = d.lastActivity;
}

/** The furthest a full run got this session. [2209 GJGameLevel::getSessionBest] */
export function sessionBest(d: DeathTrackerData): number {
  let best = 0;
  for (const p of expandOrder(d.order)) if (p > best) best = p;
  return best;
}

/**
 * At the first attempt of a visit: a session the player left more than `gap`
 * seconds ago goes into the log, newest first, and a new one starts.
 * [2209 GJGameLevel::rollSession]
 */
export function rollSession(d: DeathTrackerData, now: number, gap = SESSION_GAP_SECONDS): void {
  if (d.lastActivity > 0 && now - d.lastActivity > gap) {
    if (d.order !== "" || d.spOrder !== "") {
      const entry = `${d.sessionStart}:${d.order}:${d.spOrder}:${d.sessionTime}:${sessionBest(d)}`;
      d.log = d.log === "" ? entry : `${entry}|${d.log}`;
    }
    // An empty session is dropped rather than logged, but still restarts.
    d.order = "";
    d.spOrder = "";
    d.sessionTime = 0;
    d.sessionStart = now;
  }
  if (d.sessionStart === 0) d.sessionStart = now;
  d.lastActivity = now;
}

/** The tracker's stats gone; the markers stay. [2209 GJGameLevel::clearDeathTrackerData] */
export function clearTrackerData(d: DeathTrackerData): void {
  d.buckets = "";
  d.runs = "";
  d.order = "";
  d.spOrder = "";
  d.log = "";
  d.sessionStart = 0;
  d.lastActivity = 0;
  d.sessionTime = 0;
  d.totalTime = 0;
  d.completions = 0;
  d.dirty = false;
}

/** The markers gone; the stats stay. [2209 GJGameLevel::clearDeathMarkerData] */
export function clearMarkerData(d: DeathTrackerData): void {
  d.cells = "";
  d.dirty = false;
}

// --- sessions ---------------------------------------------------------------

export interface DTSession {
  /** When it started, unix seconds. */
  start: number;
  /** Full-run deaths in order (100 for a completion). */
  order: number[];
  /** Start-pos runs as start,end pairs. */
  spOrder: number[];
  /** Play time, seconds. */
  playtime: number;
  /** The furthest a full run got. */
  best: number;
}

/**
 * Every session, the current one first and then the log's, newest to oldest.
 * The current one is there only when it has something in it.
 * [2209 DeathTrackerPopup::parseSessions]
 */
export function parseSessions(d: DeathTrackerData): DTSession[] {
  const out: DTSession[] = [];
  if (d.order !== "" || d.spOrder !== "") {
    const order = expandOrder(d.order);
    out.push({ start: d.sessionStart, order, spOrder: ints(d.spOrder), playtime: d.sessionTime, best: order.reduce((a, b) => (b > a ? b : a), 0) });
  }
  if (d.log !== "") {
    for (const entry of d.log.split("|")) {
      const f = entry.split(":");
      if (f.length < 5) continue;
      out.push({ start: parseInt(f[0], 10) || 0, order: expandOrder(f[1]), spOrder: ints(f[2]), playtime: parseInt(f[3], 10) || 0, best: parseInt(f[4], 10) || 0 });
    }
  }
  return out;
}

// --- marker cells -------------------------------------------------------------

export interface DeathCell {
  cx: number;
  cy: number;
  count: number;
  pct: number;
}

/** The cell a point of the game's world falls in. [2209 GJGameLevel::cellForPosition] */
export function cellFor(x: number, y: number): [number, number] {
  return [Math.trunc(x / 10), Math.trunc(y / 10)];
}

export function parseCells(s: string): DeathCell[] {
  const v = ints(s);
  const out: DeathCell[] = [];
  for (let i = 0; i + 3 < v.length; i += 4) out.push({ cx: v[i], cy: v[i + 1], count: v[i + 2], pct: v[i + 3] });
  return out;
}

export function formatCells(cells: readonly DeathCell[]): string {
  return cells.map((c) => `${c.cx},${c.cy},${c.count},${c.pct}`).join(",");
}

/**
 * One more death in a cell, the cell clamped to 0..65535 and the percent to
 * 0..100. A new cell is added only while there are fewer than 8000; returns
 * whether anything changed. [2209 PlayLayer::dtBumpCell]
 */
export function bumpCell(cells: DeathCell[], cx: number, cy: number, pct: number): boolean {
  const x = clamp(cx, 0, 0xffff);
  const y = clamp(cy, 0, 0xffff);
  const p = clamp(pct, 0, 100);
  const hit = cells.find((c) => c.cx === x && c.cy === y);
  if (hit) {
    hit.count++;
    return true;
  }
  if (cells.length >= MAX_CELLS) return false;
  cells.push({ cx: x, cy: y, count: 1, pct: p });
  return true;
}

/** Whether a cell is in the list. [2209 PlayLayer::dtCellKnown] */
export function cellKnown(cells: readonly DeathCell[], cx: number, cy: number): boolean {
  const x = clamp(cx, 0, 0xffff);
  const y = clamp(cy, 0, 0xffff);
  return cells.some((c) => c.cx === x && c.cy === y);
}

/** How many of a list of cell pairs are within `r` cells. [2209 GJGameLevel::countDeathsNear] */
export function countDeathsNear(pairs: readonly number[], cx: number, cy: number, r: number): number {
  let n = 0;
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const dx = pairs[i] - cx;
    const dy = pairs[i + 1] - cy;
    if (dx * dx + dy * dy <= r * r) n++;
  }
  return n;
}

/** The pairs within `r` cells taken out. [2209 GJGameLevel::clearDeathsNear] */
export function clearDeathsNear(pairs: number[], cx: number, cy: number, r: number): void {
  const keep: number[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const dx = pairs[i] - cx;
    const dy = pairs[i + 1] - cy;
    if (dx * dx + dy * dy > r * r) keep.push(pairs[i], pairs[i + 1]);
  }
  pairs.length = 0;
  pairs.push(...keep);
}
