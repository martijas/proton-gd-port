// The death tracker's charts: the attempt line, the death bars, the
// progression bars and the world survival bars, drawn into the tracker's
// panel with flat fills and labels.
// [2209 DeathHistogram::rebuildAxis, setAttemptLine, setData,
//  setProgression, setSurvival]

import { attemptAxisMax, axisStep, formatCount } from "../deathTracker/stats";
import { FRAMES } from "./art";
import { label, type ArtLookup } from "./chrome";
import type { Tint } from "./draw";
import { rect, type Rect } from "./viewport";
import type { Widget } from "./widgets";

/** The axes' and titles' colour. [2209 DeathHistogram::rebuildAxis: (255, 200, 120)] */
export const AXIS: Tint = { r: 255, g: 200, b: 120 };
/** The plot's floor, from the panel's bottom. */
export const PLOT_BASE = 32;
/** The plot's left edge, from the panel's left. */
export const PLOT_LEFT = 22;
/** Each bar's column. [2209 DeathHistogram::setData] */
export const COLUMN = 18;

/** The plot's height in a panel this tall. */
export function plotHeight(panelH: number): number {
  return Math.max(10, panelH - PLOT_BASE - 36);
}

/** A flat rectangle. */
export function box(x: number, y: number, w: number, h: number, tint: Tint, alpha = 1): Widget {
  return { kind: "fill", rect: rect(x, y, w, h), tint, alpha };
}

/** A sloped line made of short flat steps, so it needs nothing but fills. */
function segment(x0: number, y0: number, x1: number, y1: number, width: number, tint: Tint, alpha: number): Widget[] {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len / 1.5));
  const out: Widget[] = [];
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    const ax = x0 + (x1 - x0) * t0;
    const bx = x0 + (x1 - x0) * t1;
    const ay = y0 + (y1 - y0) * t0;
    const by = y0 + (y1 - y0) * t1;
    out.push(box(Math.min(ax, bx), Math.min(ay, by) - width / 2, Math.max(Math.abs(bx - ax), width), Math.abs(by - ay) + width, tint, alpha));
  }
  return out;
}

interface Axis {
  /** The panel, in screen units. */
  panel: Rect;
  yTitle: string;
  xTitle: string;
  yMax: number;
  /** Labels the y axis in steps of this; by default from axisStep. */
  step?: number;
}

/**
 * The axes: the y title over the plot, the numbers and dashed gridlines up
 * the left, the floor, and the x title under it between two faint arrows.
 * [2209 DeathHistogram::rebuildAxis]
 */
export function axes(art: ArtLookup, a: Axis): Widget[] {
  const { x, y, w, h } = a.panel;
  const plotH = plotHeight(h);
  const base = y + PLOT_BASE;
  const out: Widget[] = [];
  out.push(label(art, a.yTitle, x + 12, base + plotH + 19, { scale: 0.2, anchorX: 0, tint: AXIS }));
  const xt = x + (w - PLOT_LEFT) / 2 + PLOT_LEFT;
  out.push(label(art, a.xTitle, xt, y + 12, { scale: 0.26, tint: AXIS }));
  const half = (art.measure?.("bigFont", a.xTitle, { scale: 0.26 }).width ?? 60) / 2 + 16;
  out.push({ kind: "sprite", x: xt - half, y: y + 12, frame: FRAMES.stepLeft, scale: 0.45, alpha: 100 / 255 });
  out.push({ kind: "sprite", x: xt + half, y: y + 12, frame: FRAMES.stepRight, scale: 0.45, alpha: 100 / 255 });
  // The left axis and the floor.
  out.push(box(x + PLOT_LEFT - 0.25, base, 0.5, plotH + 6, AXIS, 0.5));
  out.push(box(x + PLOT_LEFT, base - 0.25, w - PLOT_LEFT - 4, 0.5, AXIS, 0.5));
  const max = Math.max(1, a.yMax);
  const step = a.step ?? axisStep(max);
  for (let v = 0; v <= max + 1e-6; v += step) {
    const ly = base + (plotH * v) / max;
    out.push(label(art, formatCount(v), x + 18, ly, { font: "chatFont", scale: 0.55, anchorX: 1, tint: AXIS }));
    if (v === 0) continue;
    for (let dx = x + 25; dx < x + w - 4; dx += 5) out.push(box(dx, ly - 0.25, Math.min(2, x + w - 4 - dx), 0.5, AXIS, 0.15 * 2));
  }
  return out;
}

const GREY: Tint = { r: 158, g: 158, b: 158 };
const GOLD: Tint = { r: 255, g: 205, b: 0 };
export const GREEN: Tint = { r: 45, g: 235, b: 25 };
const MUTED: Tint = { r: 150, g: 150, b: 150 };

/**
 * Each attempt's percent in order, a grey line through them, the best so far
 * as a dashed line, and a green square where the best went up past the older
 * sessions' best. [2209 DeathHistogram::setAttemptLine]
 */
export function attemptLine(art: ArtLookup, panel: Rect, order: readonly number[], olderBest: number, bestTint: "session" | "summary", scroll: number): Widget[] {
  const best = order.reduce((a, b) => Math.max(a, b), 0);
  const top = attemptAxisMax(best);
  const out = axes(art, { panel, yTitle: "REACHED %", xTitle: "ATTEMPTS", yMax: top, step: top <= 10 ? 2 : undefined });
  const { x, y, w, h } = panel;
  const plotH = plotHeight(h);
  const base = y + PLOT_BASE;
  if (order.length === 0) {
    out.push(label(art, "No attempts yet.", x + PLOT_LEFT + (w - PLOT_LEFT) / 2, base + plotH / 2, { font: "chatFont", scale: 0.6, tint: MUTED }));
    return out;
  }
  // Long sessions fold into groups of up to 400, each its best.
  const group = Math.max(1, Math.ceil(order.length / 400));
  const pts: number[] = [];
  for (let i = 0; i < order.length; i += group) pts.push(Math.max(...order.slice(i, i + group)));
  const plotW = w - PLOT_LEFT - 4;
  const sp = Math.max(4, Math.min(30, plotW / pts.length));
  const left = x + PLOT_LEFT - scroll;
  const yOf = (v: number): number => base + (plotH * Math.min(v, top)) / top;
  const inView = (px: number): boolean => px >= x + PLOT_LEFT - 2 && px <= x + w - 2;
  for (let i = 1; i < pts.length; i++) {
    const ax = left + sp / 2 + sp * (i - 1);
    const bx = left + sp / 2 + sp * i;
    if (!inView(ax) || !inView(bx)) continue;
    out.push(...segment(ax, yOf(pts[i - 1]), bx, yOf(pts[i]), 0.75, GREY, 0.5));
  }
  let run = 0;
  const lineTint = bestTint === "summary" ? GREEN : GOLD;
  if (pts.length > 1) {
    const by = yOf(best);
    for (let dx = x + 25; dx < x + w - 4; dx += 5) out.push(box(dx, by - 0.4, Math.min(2, x + w - 4 - dx), 0.8, lineTint, 0.6));
  }
  pts.forEach((v, i) => {
    const px = left + sp / 2 + sp * i;
    const raised = v > run;
    if (raised) run = v;
    if (!inView(px)) return;
    if (raised && v > olderBest) out.push(box(px - 2, yOf(v) - 2, 4, 4, GREEN));
    else out.push(box(px - 1, yOf(v) - 1, 2, 2, GREY, 0.5));
  });
  const lastBest = pts.findIndex((v) => v === best);
  const bx = left + sp / 2 + sp * lastBest;
  if (inView(bx)) out.push(label(art, `${best}%`, bx, yOf(best) + 9, { scale: 0.32, tint: best > olderBest ? GREEN : { r: 255, g: 255, b: 255 } }));
  return out;
}

/** How far the attempt line can scroll. */
export function attemptLineWidth(panel: Rect, count: number): number {
  const plotW = panel.w - PLOT_LEFT - 4;
  const groups = Math.ceil(count / Math.max(1, Math.ceil(count / 400)));
  return groups * Math.max(4, Math.min(30, plotW / Math.max(1, groups)));
}

const RED: Tint = { r: 255, g: 30, b: 20 };
const SLOT: Tint = { r: 0x3a, g: 0x22, b: 0x16 };
const SLOT_EDGE: Tint = { r: 0x26, g: 0x14, b: 0x0c };
const ORANGE: Tint = { r: 255, g: 110, b: 20 };

/** The bars' x tick labels: 1, then every 5. */
function distributionTick(i: number): boolean {
  return i === 1 || (i > 0 && i % 5 === 0);
}

/**
 * Deaths at each percent as red bars, completions at 100 in green, with the
 * empty percents' slots on the floor and a count over each bar.
 * [2209 DeathHistogram::setData]
 */
export function distributionBars(art: ArtLookup, panel: Rect, values: readonly number[], rate: boolean, scroll: number): Widget[] {
  const yMax = rate ? 100 : Math.max(1, ...values);
  const out = axes(art, { panel, yTitle: rate ? "RATE %" : "DEATHS", xTitle: "PROGRESS (%)", yMax, step: rate ? 25 : undefined });
  const { x, y, w, h } = panel;
  const plotH = plotHeight(h);
  const base = y + PLOT_BASE;
  const left = x + PLOT_LEFT - scroll;
  for (let i = 0; i < values.length; i++) {
    const cx = left + i * COLUMN + 10;
    if (cx < x + PLOT_LEFT + 4 || cx > x + w - 6) continue;
    const v = values[i];
    if (distributionTick(i)) out.push(label(art, String(i), cx, y + 25, { font: "chatFont", scale: 0.5, tint: AXIS }));
    if (v <= 0) {
      out.push(box(cx - 7.5, base + 1, 15, 6, SLOT_EDGE));
      out.push(box(cx - 6.5, base + 2, 13, 4, SLOT));
      continue;
    }
    const bh = Math.max(3, (plotH * Math.min(v, yMax)) / yMax - 0.5);
    out.push(box(cx - 7.5, base + 0.5, 15, bh + 1, { r: 0, g: 0, b: 0 }));
    out.push(box(cx - 6.5, base + 1.5, 13, bh - 1, i === 100 ? GREEN : RED));
    const text = rate ? `${Math.round(v)}%` : formatCount(v);
    out.push(label(art, text, cx, base + bh + 7, { scale: 0.3 }));
  }
  return out;
}

/** How wide the bars are, for scrolling. */
export function distributionWidth(count: number): number {
  return count * COLUMN + 14;
}

/**
 * One bar per session, oldest first: the session's best, dated.
 * [2209 DeathHistogram::setProgression]
 */
export function progressionBars(art: ArtLookup, panel: Rect, bests: ReadonlyArray<{ best: number; date: string }>, scroll: number): Widget[] {
  const top = attemptAxisMax(bests.reduce((a, b) => Math.max(a, b.best), 0));
  const out = axes(art, { panel, yTitle: "BEST %", xTitle: "SESSIONS", yMax: top, step: top <= 10 ? 2 : undefined });
  const { x, y, w, h } = panel;
  const plotH = plotHeight(h);
  const base = y + PLOT_BASE;
  if (bests.length === 0) {
    out.push(label(art, "No sessions yet.", x + PLOT_LEFT + (w - PLOT_LEFT) / 2, base + plotH / 2, { font: "chatFont", scale: 0.6, tint: MUTED }));
    return out;
  }
  const left = x + PLOT_LEFT - scroll;
  bests.forEach((s, i) => {
    const cx = left + 16 + i * 30;
    if (cx < x + PLOT_LEFT + 4 || cx > x + w - 10) return;
    const bh = Math.max(3, (plotH * Math.min(s.best, top)) / top);
    out.push(box(cx - 12.5, base + 0.5, 25, bh + 1, { r: 0, g: 0, b: 0 }));
    out.push(box(cx - 11, base + 2, 22, bh - 2, ORANGE));
    out.push(label(art, `${s.best}%`, cx, base + bh + 8, { scale: 0.3 }));
    out.push(label(art, s.date, cx, y + 23, { font: "chatFont", scale: 0.5, tint: AXIS }));
  });
  return out;
}

export function progressionWidth(count: number): number {
  return count * 30 + 6;
}

/**
 * The world survival chart: of all players, how many reached each tenth.
 * With no data its slots stand empty. [2209 DeathHistogram::setSurvival]
 */
export function survivalBars(art: ArtLookup, panel: Rect, reached: readonly number[] | null): Widget[] {
  const out = axes(art, { panel, yTitle: "REACHED %", xTitle: "PROGRESS (%)", yMax: 100, step: 25 });
  const { x, y, w, h } = panel;
  const plotH = plotHeight(h);
  const base = y + PLOT_BASE;
  const slots = 11;
  const pitch = (w - PLOT_LEFT - 6) / slots;
  for (let i = 0; i < slots; i++) {
    const cx = x + PLOT_LEFT + 3 + pitch * (i + 0.5);
    if (i > 0) out.push(label(art, String(i * 10), cx, y + 25, { font: "chatFont", scale: 0.5, tint: AXIS }));
    const v = reached?.[i] ?? 0;
    if (v <= 0) {
      out.push(box(cx - pitch / 2 + 1.5, base + 1, pitch - 3, 6, SLOT_EDGE));
      out.push(box(cx - pitch / 2 + 2.5, base + 2, pitch - 5, 4, SLOT));
      continue;
    }
    const bh = Math.max(3, (plotH * Math.min(v, 100)) / 100);
    out.push(box(cx - pitch / 2 + 1.5, base + 0.5, pitch - 3, bh + 1, { r: 0, g: 0, b: 0 }));
    out.push(box(cx - pitch / 2 + 2.5, base + 1.5, pitch - 5, bh - 1, i === 10 ? GREEN : RED));
  }
  return out;
}
