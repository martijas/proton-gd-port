// What the death tracker's views show, worked out from its record.
// [2209 DeathTrackerPopup::refreshView, buildList, buildHistory,
//  countsForScope; DeathHistogram::setData, setAttemptLine, rebuildAxis]

import { expandOrder, parseBuckets, parseRuns, type DeathTrackerData, type DTSession } from "./data";

/**
 * Play time as the stat row writes it: "0s", "9s", "1m 15s", "3h 2m".
 * [2209 FUN_00da3130, from DeathTrackerPopup::refreshView]
 */
export function formatPlaytime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 1) return "0s";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** A count on an axis or a bar: 999, "1.2k", "12k". [2209 DeathHistogram::rebuildAxis, setData] */
export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n % 1000 === 0 || n >= 10000) return `${Math.round(n / 1000)}k`;
  return `${Math.floor(n / 1000)}.${Math.floor((n % 1000) / 100)}k`;
}

/**
 * The step between an axis's numbers for a top value. [2209
 * DeathHistogram::rebuildAxis]
 */
export function axisStep(max: number): number {
  if (max < 8) return 1;
  const q = max >> 2;
  if (q === 2) return 2;
  const tiers: Array<[number, number]> = [
    [6, 5],
    [11, 10],
    [26, 25],
    [51, 50],
    [101, 100],
    [251, 250],
    [501, 500],
    [1001, 1000],
    [2501, 2500],
    [5001, 5000],
  ];
  for (const [below, step] of tiers) if (q < below) return step;
  return 10000;
}

/**
 * The attempt line's top: the best plus a quarter, rounded up to the next of
 * 10, 15, 20, 25, 30, 40, 50, 60, 75 and 100. [2209 DeathHistogram::setAttemptLine]
 */
export function attemptAxisMax(best: number): number {
  if (best >= 100) return 100;
  const v = best + ((best + 3) >> 2);
  const tiers: Array<[number, number]> = [
    [11, 10],
    [16, 15],
    [21, 20],
    [26, 25],
    [31, 30],
    [41, 40],
    [51, 50],
    [61, 60],
  ];
  for (const [below, top] of tiers) if (v < below) return top;
  return v > 75 ? 100 : 75;
}

export interface Distribution {
  /** Deaths at each percent 0..99, and completions at 100. */
  deaths: number[];
  /** Runs that got at least that far. */
  reached: number[];
  /** Of the runs that reached it, the percent that died there. */
  rate: number[];
}

/**
 * Deaths per percent, how many runs reached each, and the rate.
 * [2209 DeathTrackerPopup::buildList: "Reached", "Rate"]
 */
export function distribution(deathsAt: ReadonlyMap<number, number>, completions: number): Distribution {
  const deaths = new Array<number>(101).fill(0);
  for (const [p, n] of deathsAt) if (p >= 0 && p <= 99) deaths[p] += n;
  deaths[100] = completions;
  const reached = new Array<number>(101).fill(0);
  let run = 0;
  for (let p = 100; p >= 0; p--) {
    run += deaths[p];
    reached[p] = run;
  }
  const rate = deaths.map((d, p) => (reached[p] > 0 ? (d / reached[p]) * 100 : 0));
  return { deaths, reached, rate };
}

/** A list of full-run percents (100 a completion) as deaths per percent. */
export function countOrder(order: readonly number[]): { deaths: Map<number, number>; completions: number } {
  const deaths = new Map<number, number>();
  let completions = 0;
  for (const p of order) {
    if (p >= 100) completions++;
    else deaths.set(p, (deaths.get(p) ?? 0) + 1);
  }
  return { deaths, completions };
}

/** Start-pos runs as start,end pairs, counted. */
export function countPairs(pairs: readonly number[]): Map<string, { start: number; end: number; count: number }> {
  const out = new Map<string, { start: number; end: number; count: number }>();
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const k = `${pairs[i]},${pairs[i + 1]}`;
    const e = out.get(k) ?? { start: pairs[i], end: pairs[i + 1], count: 0 };
    e.count++;
    out.set(k, e);
  }
  return out;
}

/** Which runs a view counts. [2209 DeathTrackerPopup tags 10..12] */
export type Scope = "full" | "sp" | "both";

/** Everything the views need from one session, or from all of them. */
export interface ViewData {
  /** Full runs: deaths per percent and completions. */
  full: Distribution;
  /** Start-pos runs, by their start. */
  starts: Array<{ start: number; runs: number; deaths: Map<number, number> }>;
  /** Start-pos deaths per percent, all starts together. */
  spDeaths: number[];
  /** Full runs in order, for the attempt line and the history. */
  order: number[];
  /** Start-pos runs in order, start,end pairs. */
  spOrder: number[];
  attempts: number;
  best: number;
  playtime: number;
}

function startsOf(pairs: Iterable<{ start: number; end: number; count: number }>): ViewData["starts"] {
  const byStart = new Map<number, { start: number; runs: number; deaths: Map<number, number> }>();
  for (const r of pairs) {
    const e = byStart.get(r.start) ?? { start: r.start, runs: 0, deaths: new Map<number, number>() };
    e.runs += r.count;
    e.deaths.set(r.end, (e.deaths.get(r.end) ?? 0) + r.count);
    byStart.set(r.start, e);
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

function spDeathsOf(starts: ViewData["starts"]): number[] {
  const out = new Array<number>(101).fill(0);
  for (const s of starts) for (const [p, n] of s.deaths) if (p >= 0 && p <= 100) out[p] += n;
  return out;
}

/** One session's view. */
export function sessionView(s: DTSession): ViewData {
  const { deaths, completions } = countOrder(s.order);
  const starts = startsOf(countPairs(s.spOrder).values());
  return {
    full: distribution(deaths, completions),
    starts,
    spDeaths: spDeathsOf(starts),
    order: s.order,
    spOrder: s.spOrder,
    attempts: s.order.length + s.spOrder.length / 2,
    best: s.best,
    playtime: s.playtime,
  };
}

/**
 * All sessions together: the buckets and runs, which outlive the session log,
 * the completions the tracker counted, and the level's own best and attempts.
 * [2209 DeathTrackerPopup::refreshView, summary page]
 */
export function summaryView(d: DeathTrackerData, sessions: readonly DTSession[], levelAttempts: number, levelBest: number): ViewData {
  const starts = startsOf(parseRuns(d.runs));
  const order: number[] = [];
  const spOrder: number[] = [];
  for (let i = sessions.length - 1; i >= 0; i--) {
    order.push(...sessions[i].order);
    spOrder.push(...sessions[i].spOrder);
  }
  return {
    full: distribution(parseBuckets(d.buckets), d.completions),
    starts,
    spDeaths: spDeathsOf(starts),
    order,
    spOrder,
    attempts: levelAttempts,
    best: levelBest,
    playtime: d.totalTime,
  };
}

/** The running best along a list of attempts. */
export function runningBest(order: readonly number[]): number[] {
  let best = 0;
  return order.map((p) => (best = Math.max(best, p)));
}

/** A session's date, "%m/%d/%y". */
export function sessionDate(unix: number, withYear = true): string {
  const d = new Date(unix * 1000);
  const two = (n: number): string => String(n).padStart(2, "0");
  return withYear ? `${two(d.getMonth() + 1)}/${two(d.getDate())}/${two(d.getFullYear() % 100)}` : `${two(d.getMonth() + 1)}/${two(d.getDate())}`;
}

export { expandOrder };
