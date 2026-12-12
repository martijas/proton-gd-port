// When a death shows the death markers, and what they show.
//
// A death can bring up a pin at every spot in view the player has died at,
// with the spot just died at popping in last. Whether it does is decided by
// the frequency setting: a new furthest point, dying again and again near one
// spot, or a spot deadly to everyone, each with its own threshold per
// frequency, and never for a lone first death with nothing else in view.
// [2209 PlayLayer::tryShowDeathMarkers, dtDeathIsBarren, dtMarkerVisibleRect;
//  DeathMarkerLayer::init, buildCell, labeled]

import { clearDeathsNear, countDeathsNear, type DeathCell } from "./data";

/**
 * The per-frequency tables, indexed 0 Never .. 5 Always, read from the
 * game's data. [2209 PlayLayer::tryShowDeathMarkers: UNK_012920f0 ..
 *  UNK_012921d0]
 */
export const MARKER_TABLES = {
  /** How far the threshold may fall below the best, as a fraction of it. */
  newBestFrac: [0, 1, 0.75, 0.5, 0, 0],
  /** How much the threshold falls after a death that showed nothing. */
  decay: [1, 0.95, 0.92, 0.88, 0.84, 1],
  /** Deaths near one spot this visit that show the markers (0: never). */
  repeat: [0, 6, 4, 3, 2, 0],
  /** How deadly to everyone a spot must be, against the deadliest. */
  globalFrac: [0, 0.6, 0.45, 0.3, 0.2, 0],
  /** A platformer's cooldown: radius in cells, and seconds. */
  cooldownRadius: [0, 150, 100, 75, 50, 0],
  cooldownTime: [0, 900, 600, 300, 180, 0],
  /** How far past the death the threshold moves after the markers show. */
  bump: [1, 5, 3, 2, 1, 1],
  /** Seconds that must pass between two showings, a new best aside. */
  minGap: [0, 60, 30, 0, 0, 0],
} as const;

/** The radius, in cells, for "near". [2209 PlayLayer::tryShowDeathMarkers: 8] */
export const NEAR_CELLS = 8;

/** The visit's memory between deaths. [2209 PlayLayer +0x38c4 .. +0x3910] */
export interface MarkerMemory {
  /** The percent a death must reach to show the markers. */
  threshold: number;
  /** This visit's deaths, as cell pairs. */
  session: number[];
  /** Spots already shown for being deadly to everyone, as cell pairs. */
  flagged: number[];
  /** When the markers last showed, unix seconds. */
  lastShow: number;
  /** A platformer's recent showings, as cx,cy,time triples. */
  cooldowns: number[];
}

export function freshMemory(): MarkerMemory {
  return { threshold: 0, session: [], flagged: [], lastShow: 0, cooldowns: [] };
}

/** A rectangle of the game's world. */
export interface WorldRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One spot all players die at: its cell and how many died there. */
export interface GlobalCell {
  cx: number;
  cy: number;
  count: number;
  /** Of the players that reached it, the percent that died here, and the percent that never got past it. */
  skull: number;
  wall: number;
}

export interface MarkerDeath {
  /** The cell died in. */
  cx: number;
  cy: number;
  /** The percent died at. */
  pct: number;
  newBest: boolean;
  /** The level's normal-mode best. */
  best: number;
  platformer: boolean;
  /** 0 Never .. 5 Always. */
  frequency: number;
  local: boolean;
  global: boolean;
  now: number;
  /** The level's own death cells, with this death already counted. */
  cells: readonly DeathCell[];
  globalCells: readonly GlobalCell[];
  /** The deadliest global spot's count. */
  globalMax: number;
  /** What the camera sees, grown by 20 each way. */
  view: WorldRect;
}

const centreIn = (cx: number, cy: number, r: WorldRect): boolean => {
  const x = cx * 10 + 5;
  const y = cy * 10 + 5;
  return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
};

/**
 * True when there is nothing worth showing: no global spot in view, no other
 * local spot in view, and this one died at fewer than three times.
 * [2209 PlayLayer::dtDeathIsBarren]
 */
export function deathIsBarren(d: Pick<MarkerDeath, "cx" | "cy" | "cells" | "globalCells" | "view">, local: boolean, global: boolean): boolean {
  if (global && d.globalCells.some((g) => centreIn(g.cx, g.cy, d.view))) return false;
  if (local) {
    for (const c of d.cells) {
      if (c.cx === d.cx && c.cy === d.cy) {
        if (c.count > 2) return false;
      } else if (centreIn(c.cx, c.cy, d.view)) return false;
    }
  }
  return true;
}

/** The deaths within `r` cells of a spot in the global data: the sum of their roots, and the biggest. [2209 GJGameLevel::accumulateDeathsInRadius] */
export function accumulateDeathsInRadius(cells: readonly GlobalCell[], cx: number, cy: number, r: number): { sum: number; max: number } {
  let sum = 0;
  let max = 0;
  for (const c of cells) {
    const dx = c.cx - cx;
    const dy = c.cy - cy;
    if (dx * dx + dy * dy > r * r) continue;
    sum += Math.sqrt(c.count);
    if (c.count > max) max = c.count;
  }
  return { sum, max };
}

export interface MarkerDecision {
  show: boolean;
  /** The spot is deadly to everyone: its global badge glows. */
  hot: boolean;
}

/**
 * Whether this death shows the markers, updating the visit's memory as the
 * game does. Live Markers is handled by the caller.
 * [2209 PlayLayer::tryShowDeathMarkers]
 */
export function decideMarkers(mem: MarkerMemory, d: MarkerDeath): MarkerDecision {
  const none = { show: false, hot: false };
  const f = Math.max(0, Math.min(5, Math.trunc(d.frequency)));
  if (f === 0 || (!d.local && !d.global)) return none;
  const T = MARKER_TABLES;
  const classic = !d.platformer;
  const floor = Math.fround(T.newBestFrac[f] * d.best);
  const threshold = Math.max(mem.threshold, floor);
  const reached = threshold <= d.pct;
  mem.session.push(d.cx, d.cy);
  const repeat = T.repeat[f];
  const near = countDeathsNear(mem.session, d.cx, d.cy, NEAR_CELLS);
  let hot = false;
  if (d.global && T.globalFrac[f] > 0 && d.globalMax > 0) {
    const { max } = accumulateDeathsInRadius(d.globalCells, d.cx, d.cy, NEAR_CELLS);
    hot = max > 4 && d.globalMax * T.globalFrac[f] <= max;
    hot = hot && countDeathsNear(mem.flagged, d.cx, d.cy, NEAR_CELLS) < 1;
  }
  const decay = (): void => {
    mem.threshold = Math.max(threshold * T.decay[f], floor);
  };
  const quiet = (): MarkerDecision => {
    if (classic && !reached) decay();
    return { show: false, hot };
  };

  // Which way the game's branches go: `normal` asks the usual questions, and
  // a platformer with no recent showing near here skips straight to the
  // barren check.
  let skipToShow = false;
  if (!classic && T.cooldownRadius[f] >= 1) {
    const r = T.cooldownRadius[f];
    let recent = false;
    for (let i = 0; i + 2 < mem.cooldowns.length; i += 3) {
      const dx = mem.cooldowns[i] - d.cx;
      const dy = mem.cooldowns[i + 1] - d.cy;
      if (dx * dx + dy * dy <= r * r && d.now - mem.cooldowns[i + 2] < T.cooldownTime[f]) {
        recent = true;
        break;
      }
    }
    skipToShow = !recent;
  }
  let checkBarren = true;
  if (!skipToShow) {
    if ((classic && reached) || f > 4) {
      checkBarren = f !== 5;
    } else if (!(hot || (repeat > 0 && near >= repeat))) {
      return quiet();
    }
  } else {
    checkBarren = f !== 5;
  }
  if (checkBarren && deathIsBarren(d, d.local, d.global)) return quiet();
  const gap = T.minGap[f];
  if (!(gap < 1 || d.newBest || d.now - mem.lastShow >= gap)) return quiet();
  if (classic) {
    if (!reached) decay();
    else mem.threshold = d.pct + T.bump[f];
  }
  mem.lastShow = d.now;
  clearDeathsNear(mem.session, d.cx, d.cy, NEAR_CELLS);
  if (hot) mem.flagged.push(d.cx, d.cy);
  if (d.platformer) mem.cooldowns.push(d.cx, d.cy, d.now);
  return { show: true, hot };
}

// --- what a showing draws -----------------------------------------------------

/** One local pin, laid out. [2209 DeathMarkerLayer::init] */
export interface PlacedMarker {
  /** The cell's centre in the game's world. */
  x: number;
  y: number;
  /** 0.5 to 1 by how many died here against the most anywhere. */
  scale: number;
  /** The spot just died at. */
  current: boolean;
  /** Seconds after the death that it pops in. */
  delay: number;
  /** The count over it, or 0 for none: the deaths gathered round it, shown past 2. */
  label: number;
  labelX: number;
  labelY: number;
  labelDelay: number;
}

/** The pin's art is this tall, in units. [deathMarker_bg_001.png at hd] */
export const MARKER_ART_HEIGHT = 29;

/**
 * Where each pin in view goes and when it pops in, and how long the respawn
 * waits for them. The pins scale with how often the player died there; the
 * one just died at pops in last, the rest before it in quick steps; a count
 * shows over a spot that gathered more than two deaths.
 * [2209 DeathMarkerLayer::init (scale = count / most * 0.5 + 0.5; the reveal
 *  between ts * 0.5 and ts * 1.5 by how many pins, a fortieth each; steps of
 *  ts * 0.1 at most; the gathering by count within dx² + dy² < 5), labeled
 *  (> 2); PlayLayer::tryShowDeathMarkers (the hold is the reveal plus ts)]
 */
export function layoutMarkers(
  cells: readonly DeathCell[],
  view: WorldRect,
  death: { cx: number; cy: number } | null,
  ts: number,
  opts: { animate: boolean; labels: boolean },
): { markers: PlacedMarker[]; hold: number } {
  const inView = cells.filter((c) => centreIn(c.cx, c.cy, view));
  let most = 1;
  for (const c of cells) if (c.count > most) most = c.count;
  const n = inView.length;
  const d0 = ts * 0.5;
  const d1 = ts * 1.5;
  const reveal = n > 0 ? d0 + Math.min(1, n / 40) * (d1 - d0) : 0;
  const others = inView.filter((c) => !(death && c.cx === death.cx && c.cy === death.cy));
  // Nearest the death last, so the pins close in on it.
  if (death) {
    const dist = (c: DeathCell): number => (c.cx - death.cx) ** 2 + (c.cy - death.cy) ** 2;
    others.sort((a, b) => dist(b) - dist(a));
  }
  const step = others.length > 0 ? Math.min(ts * 0.1, reveal / Math.max(1, others.length)) : 0;
  const markers: PlacedMarker[] = [];
  const place = (c: DeathCell, delay: number, current: boolean): void => {
    const scale = (c.count / most) * 0.5 + 0.5;
    const x = c.cx * 10 + 5;
    const y = c.cy * 10 + 5;
    markers.push({ x, y, scale, current, delay: opts.animate ? delay : 0, label: 0, labelX: x, labelY: y - 5 + scale * MARKER_ART_HEIGHT + 4, labelDelay: 0 });
  };
  others.forEach((c, i) => place(c, i * step, false));
  const here = death ? inView.find((c) => c.cx === death.cx && c.cy === death.cy) : undefined;
  if (here) place(here, reveal, true);
  // The counts: every cell, the most died at first, gathers the cells within
  // two of it (dx² + dy² < 5) not yet taken; a gathering of more than two
  // deaths shows its sum, at the middle of its pins and over the tallest.
  // The game gathers over all the level's cells, not only those in view.
  if (opts.labels) {
    const order = cells.map((_, i) => i).sort((a, b) => cells[b].count - cells[a].count);
    const index = new Map<number, number>();
    cells.forEach((c, i) => index.set(c.cx * 0x10000 + c.cy, i));
    const taken = new Uint8Array(cells.length);
    const pinY = (c: DeathCell): number => c.cy * 10 + 5 - 5 + ((c.count / most) * 0.5 + 0.5) * MARKER_ART_HEIGHT + 4;
    const byCell = new Map<number, PlacedMarker>();
    for (const m of markers) byCell.set(Math.trunc((m.x - 5) / 10) * 0x10000 + Math.trunc((m.y - 5) / 10), m);
    for (const i of order) {
      if (taken[i]) continue;
      const head = cells[i];
      let sum = 0;
      let xs = 0;
      let members = 0;
      let top = -Infinity;
      for (let dx = -2; dx <= 2; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
          if (dx * dx + dy * dy >= 5) continue;
          const cx = head.cx + dx;
          const cy = head.cy + dy;
          if (cx < 0 || cy < 0) continue;
          const j = index.get(cx * 0x10000 + cy);
          if (j === undefined || (taken[j] && j !== i)) continue;
          taken[j] = 1;
          const c = cells[j];
          sum += c.count;
          xs += c.cx * 10 + 5;
          members++;
          top = Math.max(top, pinY(c));
        }
      }
      const m = byCell.get(head.cx * 0x10000 + head.cy);
      if (m && sum > 2) {
        m.label = sum;
        m.labelX = xs / members;
        m.labelY = top;
        m.labelDelay = opts.animate ? Math.max(m.delay, reveal) + ts * 0.3 : 0;
      }
    }
  }
  // The local pins hold the respawn for their reveal and one timescale more;
  // only the global layer adds time for its label.
  // [2209 PlayLayer::tryShowDeathMarkers: the label time reads +0x7a0 only]
  const hold = n > 0 ? reveal + ts : 0;
  return { markers, hold };
}

/** The pop-in: a scale to full size over 0.4 s, elastic. [2209 DeathMarkerLayer::init: CCScaleTo 0.4 in CCEaseElasticOut 0.5] */
export function popScale(t: number): number {
  if (t <= 0) return 0;
  const u = t / 0.4;
  if (u >= 1) return 1;
  const p = 0.5;
  return Math.pow(2, -10 * u) * Math.sin(((u - p / 4) * Math.PI * 2) / p) + 1;
}
