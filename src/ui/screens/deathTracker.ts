// The death tracker: a level's deaths, session by session or all together,
// as an attempt line, death bars, a table, the attempts one by one, or each
// session's best; and its options popup.
// [2209 DeathTrackerPopup::init, refreshView, updatePanel, buildStatRow,
//  buildList, buildHistory, mountVirtualRow, onPanelButton, onClose;
//  DeathTrackerOptionsPopup::init, onClearData]

import { clearTrackerData, parseSessions, type DTSession } from "../../deathTracker/data";
import { deathOptionsOf, editTracker, trackerOf, type TrackedLevel } from "../../deathTracker/run";
import { formatPlaytime, runningBest, sessionDate, sessionView, summaryView, type Scope, type ViewData } from "../../deathTracker/stats";
import type { Game } from "../../game/game";
import type { LevelProgress, SaveV1 } from "../../save/schema";
import { FRAMES } from "../art";
import { label, NO_ART, shade, spriteButton, type ArtLookup } from "../chrome";
import {
  attemptLine,
  attemptLineWidth,
  AXIS,
  distributionBars,
  distributionWidth,
  PLOT_LEFT,
  progressionBars,
  progressionWidth,
  survivalBars,
} from "../deathHistogram";
import type { Tint } from "../draw";
import type { Screen } from "../screen";
import { rect, type Rect, type UiViewport } from "../viewport";
import type { Widget } from "../widgets";
import { ConfirmScreen } from "./alert";
import { MessageAlertScreen } from "./messageAlert";

/** Which level the tracker shows, and its name. */
export interface DeathTrackerTarget {
  level: TrackedLevel;
  name: string;
}

/** The panel's views. [2209 DeathTrackerPopup +0x2d8] */
export type TrackerView = "distribution" | "list" | "history" | "progression";

/**
 * The first group's four buttons, left to right, and the view each opens.
 * [2209 DeathTrackerPopup::init: PTR dtrack_graph, dtrack_pillar, dtrack_list,
 *  dtrack_prog; DAT_01298290 = {2, 0, 1, 3}]
 */
export const VIEW_BUTTONS: ReadonlyArray<{ frame: string; view: TrackerView }> = [
  { frame: FRAMES.dtrackGraph, view: "history" },
  { frame: FRAMES.dtrackPillar, view: "distribution" },
  { frame: FRAMES.dtrackList, view: "list" },
  { frame: FRAMES.dtrackProg, view: "progression" },
];
const SCOPE_BUTTONS: ReadonlyArray<{ frame: string; scope: Scope }> = [
  { frame: FRAMES.dtrackFull, scope: "full" },
  { frame: FRAMES.dtrackSp, scope: "sp" },
  { frame: FRAMES.dtrackFullSp, scope: "both" },
];

/** What the popup remembers for next time. [2209 DeathTrackerPopup::onClose: statics] */
const remembered = {
  view: "history" as TrackerView,
  scope: "full" as Scope,
  rate: false,
  /** In the history view: the list of attempts instead of the line. */
  historyList: false,
};

/** The popup's size and where its pieces sit, from its centre. [2209 DeathTrackerPopup::init] */
export const TRACKER = {
  w: 380,
  h: 280,
  title: 140 - 18,
  session: 140 - 42,
  stats: 140 - 62,
  panelTop: 140 - 74,
  panelBottom: -140 + 58,
  panelW: 350,
  bar: -140 + 30,
};

const BROWN: Tint = { r: 0x68, g: 0x3a, b: 0x23 };
const LIGHT: Tint = { r: 0xff, g: 0xaa, b: 0x55 };
const CHIP: Tint = { r: 0x2d, g: 0x18, b: 0x0e };
const STRIP: Tint = { r: 0x42, g: 0x24, b: 0x16 };
const WHITE: Tint = { r: 255, g: 255, b: 255 };
const OFF: Tint = { r: 110, g: 110, b: 110 };
const DISABLED: Tint = { r: 100, g: 100, b: 100 };

/**
 * A rate's colour: green through yellow to red as it goes from 0 to 1.
 * [2209 FUN_00d9d64c]
 */
export function rateColour(t: number): Tint {
  const v = Math.max(0, Math.min(1, t));
  if (v < 0.5) {
    const k = v * 2;
    return { r: Math.trunc(25 + 230 * k), g: Math.trunc(235 - 30 * k), b: Math.trunc(45 - 45 * k) };
  }
  const k = (v - 0.5) * 2;
  return { r: 255, g: Math.trunc(205 - 180 * k), b: Math.trunc(15 * k) };
}

/** The level's progress record, if any. */
function progressOf(save: SaveV1, level: TrackedLevel): LevelProgress | undefined {
  return (level.online ? save.online : save.levels)[String(level.id)];
}

/** A row in the table or the history. */
interface Row {
  kind: "header" | "section" | "row" | "attempt";
  text?: string;
  cells?: Array<{ x: number; text: string; tint: Tint }>;
  strip?: boolean;
  attempt?: number;
  pct?: number;
  tag?: "New Best!" | "Session Best";
}

const ROW_H = 16;

export class DeathTrackerScreen implements Screen {
  readonly name = "deathTracker";
  readonly opaque = false;
  readonly ticksBelow = false;
  readonly freezesLevel = true;

  private view: TrackerView = remembered.view;
  private scope: Scope = remembered.scope;
  private rate = remembered.rate;
  private historyList = remembered.historyList;
  /** -1 the summary, else the session (0 the newest). */
  private page = 0;
  private global = false;
  private scroll = 0;
  private scrolled = false;
  private toast: { text: string; at: number } | null = null;

  constructor(
    private readonly game: Game,
    private readonly target: DeathTrackerTarget,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  exit(): void {
    remembered.view = this.view;
    remembered.scope = this.scope;
    remembered.rate = this.rate;
    remembered.historyList = this.historyList;
  }

  private sessions(): DTSession[] {
    const d = trackerOf(this.game.save.get(), this.target.level);
    return d ? parseSessions(d) : [];
  }

  /** The data the page shows. */
  private data(sessions: readonly DTSession[]): ViewData | null {
    const save = this.game.save.get();
    const d = trackerOf(save, this.target.level);
    const p = progressOf(save, this.target.level);
    if (this.page < 0) {
      if (!d) return null;
      return summaryView(d, sessions, p?.attempts ?? 0, p?.best ?? 0);
    }
    const s = sessions[this.page];
    return s ? sessionView(s) : null;
  }

  /** The panel, in screen units. */
  private panelRect(view: UiViewport): Rect {
    const cx = view.width / 2;
    const cy = view.height / 2;
    return rect(cx - TRACKER.panelW / 2, cy + TRACKER.panelBottom, TRACKER.panelW, TRACKER.panelTop - TRACKER.panelBottom);
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const sessions = this.sessions();
    if (this.page >= sessions.length) this.page = sessions.length > 0 ? sessions.length - 1 : -1;
    if (sessions.length === 0) this.page = -1;
    const data = this.data(sessions);
    const out: Widget[] = [shade(view, 150 / 255), { kind: "panel", rect: rect(cx - TRACKER.w / 2, cy - TRACKER.h / 2, TRACKER.w, TRACKER.h), frame: FRAMES.panel }];

    // The title, the close and the info.
    const title = this.target.name || "Death Tracker";
    const titleScale = Math.min(0.6, art.fit?.("bigFont", title, 185 / 0.6 * 0.6, 0.6) ?? 0.6);
    out.push(label(art, title, cx, cy + TRACKER.title, { scale: titleScale }));
    out.push(...spriteButton(art, "dt:close", cx - TRACKER.w / 2 + 4, cy + TRACKER.h / 2 - 8, FRAMES.close, { scale: 0.76 }));
    out.push(...spriteButton(art, "dt:info", cx + TRACKER.w / 2 - 8, cy + TRACKER.h / 2 - 8, FRAMES.infoIcon));

    // The session row, or the world's line.
    const rowY = cy + TRACKER.session;
    out.push(...spriteButton(art, "dt:global", cx - 168, rowY, this.global ? FRAMES.dtrackLocal : FRAMES.dtrackGlobal, { scale: 0.8 }));
    if (this.global) {
      out.push(...this.pair(art, "Global:", "No data yet", cx, rowY));
    } else {
      out.push(label(art, this.sessionText(sessions), cx, rowY, { font: "goldFont", scale: 0.5, maxWidth: 180 / 0.5 }));
      out.push(...spriteButton(art, "dt:prev", cx - 106, rowY, FRAMES.arrowGreen, { scale: 0.45 }));
      out.push(...spriteButton(art, "dt:next", cx + 106, rowY, FRAMES.arrowGreen, { scale: 0.45, flipX: true }));
      out.push(...spriteButton(art, "dt:summary", cx - 136, rowY, FRAMES.arrowPink, { scale: 0.45 }));
      out.push(...spriteButton(art, "dt:current", cx + 136, rowY, FRAMES.arrowPink, { scale: 0.45, flipX: true }));
      out.push(...spriteButton(art, "dt:search", cx + 168, rowY, FRAMES.dtrackSearch, { scale: 0.8 }));
      out.push(...this.statRow(art, cx, cy + TRACKER.stats, data));
    }

    // The panel.
    const panel = this.panelRect(view);
    out.push({ kind: "panel", rect: panel, frame: FRAMES.panelGrey, tint: BROWN });
    out.push({ kind: "panel", rect: panel, frame: FRAMES.panelWhite, tint: LIGHT, alpha: 100 / 255 });
    out.push({ kind: "button", id: "dt:pan", rect: panel, label: { text: "", scale: 0 }, tint: { r: 255, g: 255, b: 255, a: 0 } });
    out.push(...this.content(art, panel, data, sessions));

    // The chip naming the view, but over the table.
    const chip = this.chipText();
    if (chip) {
      // Over the history's list the chip is a band the panel's width.
      // [2209 DeathTrackerPopup::setView: W - 4 for the history list, else the label + 22]
      const band = this.view === "history" && this.historyList && !this.global;
      const cw = band ? panel.w - 4 : (art.measure?.("goldFont", chip, { scale: 0.4 }).width ?? 100) + 22;
      out.push({ kind: "panel", rect: rect(cx - cw / 2, panel.y + panel.h - 11 - 9, cw, 18), frame: FRAMES.squareTightSmall, tint: CHIP });
      out.push(label(art, chip, cx, panel.y + panel.h - 11, { font: "goldFont", scale: 0.4 }));
    }

    out.push(...this.buttonBar(art, cx, cy + TRACKER.bar));
    out.push(...spriteButton(art, "dt:options", cx + TRACKER.w / 2 - 20, cy + TRACKER.bar, FRAMES.optionsSmall, { scale: 0.65 }));

    if (this.toast) {
      const t = (performance.now() - this.toast.at) / 1000;
      if (t > 1.6) this.toast = null;
      else out.push(label(art, this.toast.text, cx, cy, { scale: 0.6, alpha: t < 1.2 ? 1 : 1 - (t - 1.2) / 0.4 }));
    }
    return out;
  }

  /** "Session 1 / 3  -  12/12/26", or the summary's line. */
  private sessionText(sessions: readonly DTSession[]): string {
    if (this.page < 0) return "Summary (All-Time)";
    const s = sessions[this.page];
    const n = sessions.length - this.page;
    return `Session ${n} / ${sessions.length}${s && s.start > 0 ? "  -  " : ""}${s && s.start > 0 ? sessionDate(s.start) : ""}`;
  }

  /** A gold key and a white value side by side, centred. */
  private pair(art: ArtLookup, key: string, value: string, cx: number, y: number): Widget[] {
    const kw = art.measure?.("goldFont", key, { scale: 0.5 }).width ?? 60;
    const vw = art.measure?.("bigFont", value, { scale: 0.5 }).width ?? 80;
    const left = cx - (kw + 8 + vw) / 2;
    return [label(art, key, left, y, { font: "goldFont", scale: 0.5, anchorX: 0 }), label(art, value, left + kw + 8, y, { scale: 0.5, anchorX: 0 })];
  }

  /**
   * Icons and figures in a row: attempts, best, play time, and on the
   * summary the completions. [2209 DeathTrackerPopup::buildStatRow]
   */
  private statRow(art: ArtLookup, cx: number, y: number, data: ViewData | null): Widget[] {
    const d = trackerOf(this.game.save.get(), this.target.level);
    const segs: Array<{ icon: string; scale: number; key: string; value: string }> = [
      { icon: FRAMES.attemptsIcon, scale: 0.72, key: "Attempts:", value: String(data?.attempts ?? 0) },
      { icon: FRAMES.trophyIcon, scale: 0.6, key: "Best:", value: `${data?.best ?? 0}%` },
      { icon: FRAMES.length, scale: 0.6, key: "PlayTime:", value: formatPlaytime(data?.playtime ?? 0) },
    ];
    if (this.page < 0) segs.push({ icon: FRAMES.flagIcon, scale: 0.66, key: "Completed:", value: String(d?.completions ?? 0) });
    const widths = segs.map((s) => {
      const iw = (art.quad(s.icon)?.w ?? 20) * s.scale;
      const kw = art.measure?.("goldFont", s.key, { scale: 0.5 }).width ?? 50;
      const vw = art.measure?.("bigFont", s.value, { scale: 0.4 }).width ?? 20;
      return { iw, kw, vw, total: iw + 4 + kw + 4 + vw };
    });
    const total = widths.reduce((a, b) => a + b.total, 0) + 16 * (segs.length - 1);
    const fit = Math.min(1, 340 / total);
    let x = cx - (total * fit) / 2;
    const out: Widget[] = [];
    segs.forEach((s, i) => {
      const m = widths[i];
      out.push({ kind: "sprite", x, y, frame: s.icon, scale: s.scale * fit, originX: 0 });
      x += (m.iw + 4) * fit;
      out.push(label(art, s.key, x, y, { font: "goldFont", scale: 0.5 * fit, anchorX: 0 }));
      x += (m.kw + 4) * fit;
      out.push(label(art, s.value, x, y, { scale: 0.4 * fit, anchorX: 0 }));
      x += (m.vw + 16) * fit;
    });
    return out;
  }

  private chipText(): string | null {
    if (this.global) return "World Survival";
    switch (this.view) {
      case "distribution":
        return "Death Distribution";
      case "list":
        return null;
      case "history":
        return this.historyList ? "Death History" : "Attempt Progress";
      case "progression":
        return "Progression";
    }
  }

  /** How far the panel's content can scroll, sideways for a chart and down for a table. */
  private scrollRange(panel: Rect, data: ViewData | null, sessions: readonly DTSession[]): number {
    if (this.global) return 0;
    const plotW = panel.w - PLOT_LEFT - 4;
    switch (this.view) {
      case "distribution":
        return Math.max(0, distributionWidth(101) - plotW);
      case "progression":
        return Math.max(0, progressionWidth(sessions.length) - plotW);
      case "history":
        if (this.historyList) return Math.max(0, this.rows(data, sessions).length * ROW_H + 40 - panel.h);
        return Math.max(0, attemptLineWidth(panel, data?.order.length ?? 0) - plotW);
      case "list":
        return Math.max(0, this.rows(data, sessions).length * ROW_H + 40 - panel.h);
    }
  }

  private content(art: ArtLookup, panel: Rect, data: ViewData | null, sessions: readonly DTSession[]): Widget[] {
    const range = this.scrollRange(panel, data, sessions);
    if (!this.scrolled) {
      this.scrolled = true;
      this.scroll = this.initialScroll(panel, data, range);
    }
    this.scroll = Math.max(0, Math.min(range, this.scroll));
    if (this.global) return survivalBars(art, panel, null);
    switch (this.view) {
      case "distribution":
        return distributionBars(art, panel, this.barValues(data), this.rate, this.scroll);
      case "progression": {
        const bests = [...sessions].reverse().map((s) => ({ best: s.best, date: s.start > 0 ? sessionDate(s.start, false) : "" }));
        return progressionBars(art, panel, bests, this.scroll);
      }
      case "history":
        if (!this.historyList) return attemptLine(art, panel, data?.order ?? [], this.olderBest(sessions), this.page < 0 ? "summary" : "session", this.scroll);
        return this.table(art, panel, data, sessions, "No attempts recorded.");
      case "list":
        return this.table(art, panel, data, sessions, "No deaths in this view.");
    }
  }

  /**
   * Where a chart starts: at its end for the attempt line and the sessions,
   * and on the worst spot for the bars with Auto-Scroll To Cluster on.
   * [2209 DeathHistogram::setData: gamevar 0199]
   */
  private initialScroll(panel: Rect, data: ViewData | null, range: number): number {
    if (this.view === "distribution" && !this.global) {
      if (!deathOptionsOf(this.game.save.get()).autoScroll) return 0;
      const values = this.barValues(data);
      let at = 0;
      values.forEach((v, i) => {
        if (v > values[at]) at = i;
      });
      return Math.max(0, Math.min(range, at * 18 + 10 - (panel.w - PLOT_LEFT) / 2));
    }
    if (this.view === "list" || (this.view === "history" && this.historyList)) return 0;
    return range;
  }

  /** The best of the sessions before the one shown. */
  private olderBest(sessions: readonly DTSession[]): number {
    if (this.page < 0) return 0;
    let best = 0;
    for (let i = this.page + 1; i < sessions.length; i++) best = Math.max(best, sessions[i].best);
    return best;
  }

  /** The bars' values for the scope: deaths or rate per percent. */
  private barValues(data: ViewData | null): number[] {
    if (!data) return new Array<number>(101).fill(0);
    if (this.rate) {
      if (this.scope === "full") return data.full.rate;
      const deaths = this.scope === "sp" ? data.spDeaths : data.full.deaths.map((d, i) => d + data.spDeaths[i]);
      const reached = new Array<number>(101).fill(0);
      let run = 0;
      for (let p = 100; p >= 0; p--) {
        run += deaths[p];
        reached[p] = run;
      }
      return deaths.map((d, p) => (reached[p] > 0 ? (d / reached[p]) * 100 : 0));
    }
    if (this.scope === "full") return data.full.deaths;
    if (this.scope === "sp") return data.spDeaths;
    return data.full.deaths.map((d, i) => d + data.spDeaths[i]);
  }

  /** The table's or the history's rows. [2209 DeathTrackerPopup::buildList, buildHistory] */
  private rows(data: ViewData | null, sessions: readonly DTSession[]): Row[] {
    if (!data) return [];
    const white = WHITE;
    const pctTint: Tint = { r: 255, g: 200, b: 120 };
    const out: Row[] = [];
    if (this.view === "history") {
      const add = (title: string, order: readonly number[], older: number, sectionHeader?: string): void => {
        if (order.length === 0) return;
        if (sectionHeader) out.push({ kind: "header", text: sectionHeader });
        // "Full Runs" and "Startpos Runs" head their lists only when both
        // are shown. [2209 DeathTrackerPopup::buildHistory: scope == 2]
        if (this.scope === "both") out.push({ kind: "section", text: title });
        let best = 0;
        order.forEach((p, i) => {
          let tag: Row["tag"];
          if (p > best && p > older) tag = "New Best!";
          else if (p > best && i > 0) tag = "Session Best";
          best = Math.max(best, p);
          out.push({ kind: "attempt", attempt: i + 1, pct: p, tag, strip: i % 2 === 0 });
        });
      };
      if (this.page >= 0) {
        const s = sessions[this.page];
        if (this.scope !== "sp") add("Full Runs", s.order, this.olderBest(sessions));
        if (this.scope !== "full") add("Startpos Runs", s.spOrder.filter((_, i) => i % 2 === 1), 101);
      } else {
        let older = 0;
        for (let i = sessions.length - 1; i >= 0; i--) {
          const s = sessions[i];
          const n = sessions.length - i;
          const header = `Session ${n}${s.start > 0 ? "  -  " : ""}${s.start > 0 ? sessionDate(s.start) : ""}`;
          const before = out.length;
          if (this.scope !== "sp") add("Full Runs", s.order, older, header);
          if (this.scope !== "full") add("Startpos Runs", s.spOrder.filter((_, j) => j % 2 === 1), 101, out.length === before ? header : undefined);
          older = Math.max(older, s.best);
        }
      }
      return out;
    }
    // The table: a row per percent with deaths.
    if (this.scope === "full") {
      out.push({ kind: "header", cells: [
        { x: 60, text: "%", tint: white },
        { x: 160, text: "Deaths", tint: white },
        { x: 250, text: "Reached", tint: white },
        { x: 330, text: "Rate", tint: white },
      ] });
      const f = data.full;
      let n = 0;
      for (let p = 0; p <= 100; p++) {
        if (f.deaths[p] <= 0) continue;
        const r = Math.trunc((f.deaths[p] * 100) / f.reached[p]);
        out.push({ kind: "row", strip: n++ % 2 === 0, cells: [
          { x: 60, text: `${p}%`, tint: pctTint },
          { x: 160, text: String(f.deaths[p]), tint: white },
          { x: 250, text: String(f.reached[p]), tint: { r: 200, g: 200, b: 200 } },
          { x: 330, text: `${r}%`, tint: rateColour(r / 100) },
        ] });
      }
    } else if (this.scope === "sp") {
      out.push({ kind: "header", cells: [
        { x: 60, text: "%", tint: white },
        { x: 160, text: "Deaths", tint: white },
        { x: 250, text: "Rate", tint: white },
      ] });
      for (const s of data.starts) {
        out.push({ kind: "section", text: `From ${s.start}%  (${s.runs} runs)` });
        let run = 0;
        const reached = new Map<number, number>();
        const pcts = [...s.deaths.keys()].sort((a, b) => b - a);
        for (const p of pcts) {
          run += s.deaths.get(p) ?? 0;
          reached.set(p, run);
        }
        pcts.reverse().forEach((p, i) => {
          const d = s.deaths.get(p) ?? 0;
          const r = Math.trunc((d * 100) / (reached.get(p) ?? 1));
          out.push({ kind: "row", strip: i % 2 === 0, cells: [
            { x: 60, text: `${p}%`, tint: pctTint },
            { x: 160, text: String(d), tint: white },
            { x: 250, text: `${r}%`, tint: rateColour(r / 100) },
          ] });
        });
      }
    } else {
      out.push({ kind: "header", cells: [
        { x: 60, text: "%", tint: white },
        { x: 160, text: "Full", tint: white },
        { x: 250, text: "SP", tint: white },
        { x: 330, text: "Total", tint: white },
      ] });
      let n = 0;
      for (let p = 0; p <= 100; p++) {
        const a = data.full.deaths[p];
        const b = data.spDeaths[p];
        if (a + b <= 0) continue;
        out.push({ kind: "row", strip: n++ % 2 === 0, cells: [
          { x: 60, text: `${p}%`, tint: pctTint },
          { x: 160, text: String(a), tint: white },
          { x: 250, text: String(b), tint: { r: 255, g: 200, b: 140 } },
          { x: 330, text: String(a + b), tint: white },
        ] });
      }
    }
    return out;
  }

  private table(art: ArtLookup, panel: Rect, data: ViewData | null, sessions: readonly DTSession[], empty: string): Widget[] {
    const rows = this.rows(data, sessions);
    const out: Widget[] = [];
    const top = panel.y + panel.h;
    const W = panel.w;
    const hasRows = rows.some((r) => r.kind === "row" || r.kind === "attempt");
    // The table's header stays put. [2209 DeathTrackerPopup::buildList: square02b_small (W - 4, 18)]
    let y = top - 12;
    const header = rows[0]?.kind === "header" && rows[0].cells ? rows.shift() : undefined;
    if (header?.cells) {
      out.push({ kind: "panel", rect: rect(panel.x + 2, y - 9, W - 4, 18), frame: FRAMES.squareTightSmall, tint: CHIP });
      for (const c of header.cells) out.push(label(art, c.text, panel.x + c.x, y, { font: "goldFont", scale: 0.4, anchorX: 1, tint: c.tint }));
    }
    if (!hasRows) {
      out.push(label(art, empty, panel.x + W / 2, panel.y + panel.h / 2 - 6, { font: "chatFont", scale: 0.6, tint: { r: 150, g: 150, b: 150 } }));
      return out;
    }
    // The history's list sits under its band as the table sits under its header.
    const banded = header !== undefined || this.view === "history";
    y = top - (banded ? 34 : 14) + this.scroll;
    const floor = panel.y + 4;
    const ceiling = top - (banded ? 20 : 4);
    for (const r of rows) {
      const h = r.kind === "header" ? 22 : r.kind === "section" ? 21 : ROW_H;
      const ry = r.kind === "row" || r.kind === "attempt" ? y : y - (h - ROW_H) / 2;
      y -= h;
      if (ry > ceiling || ry < floor) continue;
      // [2209 FUN_00d9dd98: square02b_small ((W - 12) * 1.2, 18) at 0x3f555555 = 5/6]
      if (r.strip) out.push({ kind: "panel", rect: rect(panel.x + W / 2 - ((W - 12) * 1.2 * (5 / 6)) / 2, ry - 7.5, (W - 12) * 1.2 * (5 / 6), 15), frame: FRAMES.squareTightSmall, tint: STRIP });
      if (r.kind === "header") out.push(label(art, r.text ?? "", panel.x + 10, ry, { font: "goldFont", scale: 0.35, anchorX: 0 }));
      else if (r.kind === "section") out.push(label(art, r.text ?? "", panel.x + 10, ry, { font: "goldFont", scale: 0.32, anchorX: 0, tint: AXIS }));
      else if (r.kind === "row") for (const c of r.cells ?? []) out.push(label(art, c.text, panel.x + c.x, ry, { scale: 0.3, anchorX: 1, tint: c.tint }));
      else if (r.kind === "attempt") {
        // [2209 DeathTrackerPopup::mountVirtualRow case 2]
        out.push(label(art, String(r.attempt), panel.x + 34, ry, { font: "chatFont", scale: 0.45, anchorX: 1, tint: { r: 160, g: 140, b: 120 } }));
        out.push(label(art, `${r.pct}%`, panel.x + W / 2, ry, { scale: 0.3, tint: rateColour(1 - (r.pct ?? 0) / 100) }));
        if (r.tag) out.push(label(art, r.tag, panel.x + W - 14, ry, { font: "goldFont", scale: 0.3, anchorX: 1, tint: r.tag === "New Best!" ? WHITE : { r: 180, g: 160, b: 130 } }));
      }
    }
    return out;
  }

  /** Which of the bar's buttons can be pressed in this view. [2209 DeathTrackerPopup::updatePanel] */
  private enabled(group: number, index: number): boolean {
    if (this.global) return group === 0 && index < 2;
    if (group === 0) return true;
    if (group === 1) return !(this.view === "history" && !this.historyList) && this.view !== "progression";
    return this.view === "distribution" || this.view === "history";
  }

  private selected(group: number, index: number): boolean {
    if (this.global) return group === 0 && index === 0;
    if (group === 0) return VIEW_BUTTONS[index].view === this.view;
    if (group === 1) return SCOPE_BUTTONS[index].scope === this.scope;
    if (this.view === "history") return (index === 1) === this.historyList;
    return (index === 1) === this.rate;
  }

  /**
   * Three boxes of icon buttons along the bottom: the view, which runs, and
   * deaths or rate (or line or list).
   * [2209 DeathTrackerPopup::init: groups of 4, 3 and 2, 32 apart, boxes
   *  n * 32 + 10 wide; updatePanel: white when chosen, else 110 grey; off
   *  ones 100 grey at 70, their box at 85 instead of 128]
   */
  private buttonBar(art: ArtLookup, cx: number, y: number): Widget[] {
    const out: Widget[] = [];
    const counts = [4, 3, 2];
    let x = cx - TRACKER.w / 2 + 10;
    const span = cx + TRACKER.w / 2 - 38 - x;
    counts.forEach((n, g) => {
      const bw = n * 32 + 10;
      const groupOn = [...Array(n).keys()].some((i) => this.enabled(g, i));
      out.push({ kind: "panel", rect: rect(x, y - 20, bw, 40), frame: FRAMES.panelGrey, tint: BROWN, alpha: (groupOn ? 128 : 85) / 255 });
      for (let i = 0; i < n; i++) {
        const frame = this.frameFor(g, i);
        const q = art.quad(frame);
        const scale = 30 / (q?.h ?? 30);
        const on = this.enabled(g, i);
        const tint = !on ? DISABLED : this.selected(g, i) ? WHITE : OFF;
        out.push(...spriteButton(art, `dt:panel:${g * 10 + i}`, x + 5 + i * 32 + 16, y, frame, { scale, tint, alpha: on ? 1 : 70 / 255, enabled: on }));
      }
      x += bw + (span - 318) / 2;
    });
    return out;
  }

  private frameFor(group: number, index: number): string {
    if (group === 0) return this.global && index === 0 ? FRAMES.dtrackPillar2 : VIEW_BUTTONS[index].frame;
    if (group === 1) return SCOPE_BUTTONS[index].frame;
    if (this.view === "history") return index === 0 ? FRAMES.dtrackPillar : FRAMES.dtrackList;
    return index === 0 ? FRAMES.dtrackRaw : FRAMES.dtrackRate;
  }

  private setView(view: TrackerView): void {
    this.view = view;
    this.scrolled = false;
  }

  onPress(id: string): boolean {
    const sessions = this.sessions();
    switch (id) {
      case "dt:close":
        this.game.stack.pop();
        return true;
      case "dt:info":
        this.game.stack.push(
          new MessageAlertScreen(this.game, {
            title: "Death Tracker",
            text: "Deaths are grouped into <cy>sessions</c>.\nA new session starts after 30+ minutes away.\n<cy>Rate</c> shows how deadly a spot is.\n<cl>Of the runs that reached it, the percent that died there.</c>\nThe <cg>100</c> column counts completions.\n<cy>Startpos</c> runs are tracked separately from full runs.\nPractice attempts and runs using cheats are not tracked.",
            width: 360,
          }),
        );
        return true;
      case "dt:global":
        this.global = !this.global;
        this.scrolled = false;
        return true;
      case "dt:prev":
        // Older. [2209 DeathTrackerPopup::onPrevSession]
        if (this.page >= 0 && this.page < sessions.length - 1) this.page++;
        else if (this.page >= 0) this.page = -1;
        this.scrolled = false;
        return true;
      case "dt:next":
        if (this.page < 0) this.page = sessions.length - 1;
        else if (this.page > 0) this.page--;
        this.scrolled = false;
        return true;
      case "dt:summary":
        this.page = -1;
        this.scrolled = false;
        return true;
      case "dt:current":
        this.page = sessions.length > 0 ? 0 : -1;
        this.scrolled = false;
        return true;
      case "dt:search":
        if (sessions.length > 0) {
          this.game.stack.push(
            new GoToSessionScreen(this.game, sessions.length, this.page < 0 ? sessions.length : sessions.length - this.page, (n) => {
              this.page = sessions.length - n;
              this.scrolled = false;
            }),
          );
        }
        return true;
      case "dt:options":
        this.game.stack.push(new DeathTrackerOptionsScreen(this.game, this.target.level, () => {
          this.page = 0;
          this.scrolled = false;
          this.toast = { text: "Death data cleared", at: performance.now() };
        }));
        return true;
      case "dt:pan":
        return true;
    }
    if (id.startsWith("dt:panel:")) {
      const tag = Number(id.slice(9));
      const g = Math.floor(tag / 10);
      const i = tag % 10;
      if (g === 0) {
        if (this.global) return true;
        this.setView(VIEW_BUTTONS[i].view);
      } else if (g === 1) {
        this.scope = SCOPE_BUTTONS[i].scope;
        this.scrolled = false;
      } else if (this.view === "history") {
        this.historyList = i === 1;
        this.scrolled = false;
      } else {
        this.rate = i === 1;
      }
      return true;
    }
    return false;
  }

  onDrag(id: string, dx: number, dy: number): boolean {
    if (id !== "dt:pan") return false;
    const vertical = this.view === "list" || (this.view === "history" && this.historyList);
    this.scroll += vertical ? dy : -dx;
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return true;
    if (code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    // [2209 DeathTrackerPopup::keyDown: arrows page through the sessions]
    if (code === "ArrowLeft") return this.onPress("dt:prev");
    if (code === "ArrowRight") return this.onPress("dt:next");
    return true;
  }
}

/**
 * Pick a session by number: arrows either side and an OK.
 * [2209 DeathTrackerPopup::init: SetIDPopup "Go To Session", 1..N, "OK"]
 */
export class GoToSessionScreen implements Screen {
  readonly name = "goToSession";
  readonly opaque = false;
  readonly ticksBelow = false;
  private typed = "";

  constructor(
    private readonly game: Game,
    private readonly count: number,
    private value: number,
    private readonly onGo: (n: number) => void,
  ) {}

  build(view: UiViewport): Widget[] {
    const art = this.game.ui?.art ?? NO_ART;
    const cx = view.width / 2;
    const cy = view.height / 2;
    return [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - 120, cy - 70, 240, 140), frame: FRAMES.panel },
      label(art, "Go To Session", cx, cy + 50, { font: "goldFont", scale: 0.8 }),
      { kind: "panel", rect: rect(cx - 40, cy - 15, 80, 30), frame: FRAMES.squareTightSmall, tint: { r: 0, g: 0, b: 0 }, alpha: 100 / 255 },
      label(art, this.typed !== "" ? this.typed : String(this.value), cx, cy, { scale: 0.6 }),
      ...spriteButton(art, "go:down", cx - 70, cy, FRAMES.arrowGreen, { scale: 0.6 }),
      ...spriteButton(art, "go:up", cx + 70, cy, FRAMES.arrowGreen, { scale: 0.6, flipX: true }),
      ...spriteButton(art, "go:close", cx - 120 + 4, cy + 70 - 4, FRAMES.close, { scale: 0.7 }),
      { kind: "button", id: "go:ok", rect: rect(cx - 30, cy - 57, 60, 30), frame: FRAMES.button, label: { text: "OK", font: "goldFont", scale: 0.8 } },
    ];
  }

  private commit(): number {
    const n = this.typed !== "" ? Number(this.typed) : this.value;
    this.typed = "";
    this.value = Math.max(1, Math.min(this.count, Number.isFinite(n) ? n : 1));
    return this.value;
  }

  onPress(id: string): boolean {
    if (id === "go:down") this.value = this.commit() > 1 ? this.value - 1 : this.count;
    else if (id === "go:up") this.value = this.commit() < this.count ? this.value + 1 : 1;
    else if (id === "go:close") this.game.stack.pop();
    else if (id === "go:ok") {
      const n = this.commit();
      this.game.stack.pop();
      this.onGo(n);
    }
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return true;
    if (code === "Escape") this.game.stack.pop();
    else if (code === "Enter") this.onPress("go:ok");
    else if (code === "Backspace") this.typed = this.typed.slice(0, -1);
    else if (/^Digit\d$/.test(code) && this.typed.length < 4) this.typed += code.slice(5);
    return true;
  }
}

/**
 * The tracker's options: Auto-Scroll To Cluster, and clearing the level's
 * death stats. [2209 DeathTrackerOptionsPopup::init, onClearData]
 */
export class DeathTrackerOptionsScreen implements Screen {
  readonly name = "deathTrackerOptions";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(
    private readonly game: Game,
    private readonly level: TrackedLevel,
    private readonly onCleared: () => void,
  ) {}

  build(view: UiViewport): Widget[] {
    const art = this.game.ui?.art ?? NO_ART;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const on = deathOptionsOf(this.game.save.get()).autoScroll;
    const natural = art.measure?.("bigFont", "Clear Data", { scale: 0.6 }).width ?? 90;
    const fit = Math.min(1, 100 / natural);
    const clearW = natural * fit + 14;
    return [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - 160, cy - 75, 320, 150), frame: FRAMES.panel },
      // [2209 SetupTriggerPopup::addTitle: bigFont at 0.5, 14 under the top]
      label(art, "Death Tracker", cx, cy + 75 - 14, { scale: 0.5 }),
      ...spriteButton(art, "dto:close", cx - 160 + 8, cy + 75 - 12, FRAMES.close, { scale: 0.8, sizeMult: 1.5 }),
      ...spriteButton(art, "dto:autoScroll", cx - 120, cy + 75 - 56, on ? FRAMES.checkOn : FRAMES.checkOff, { scale: 0.7 }),
      label(art, "Auto-Scroll To Cluster", cx - 120 + 18, cy + 75 - 56, { scale: 0.5, anchorX: 0 }),
      // [2209 DeathTrackerOptionsPopup::init: ButtonSprite("Clear Data", 100, 0.6, bigFont, GJ_button_06, 30)]
      {
        kind: "button",
        id: "dto:clear",
        rect: rect(cx - clearW / 2, cy - 75 + 26 - 15, clearW, 30),
        frame: FRAMES.buttonPink,
        label: { text: "Clear Data", font: "bigFont", scale: 0.6 * fit },
      },
    ];
  }

  onPress(id: string): boolean {
    if (id === "dto:close") {
      this.game.stack.pop();
      return true;
    }
    if (id === "dto:autoScroll") {
      this.game.save.set((s) => {
        const o = deathOptionsOf(s);
        s.deathOptions = { ...o, autoScroll: !o.autoScroll };
      });
      return true;
    }
    if (id === "dto:clear") {
      this.game.stack.push(
        new ConfirmScreen(this.game, {
          title: "Clear Data",
          text: "Clear your death stats for this level? <cb>Death markers</c> are not affected. This cannot be undone.",
          cancel: "Cancel",
          ok: "Clear",
          width: 320,
          onOk: () => {
            if (trackerOf(this.game.save.get(), this.level)) editTracker(this.game.save, this.level, clearTrackerData);
            this.game.save.flush();
            this.game.stack.pop();
            this.onCleared();
          },
        }),
      );
      return true;
    }
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") this.game.stack.pop();
    return true;
  }
}

/** Opens the tracker for a level. */
export function openDeathTracker(game: Game, target: DeathTrackerTarget): void {
  game.stack.push(new DeathTrackerScreen(game, target));
}

