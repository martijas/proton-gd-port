// The death tracker during a visit to a level: what the play screen tells it
// and what it writes to the save.
//
// [2209 PlayLayer::resetLevel (the session roll on a visit's first reset, the
//  start percent of every attempt, the button already held), destroyPlayer
//  (the gates), levelComplete, dtCommitPlaytime, dtBumpCell, dtFlushCells,
//  dtLoadCells, tryShowDeathMarkers]

import type { SaveStore } from "../save/store";
import type { LevelProgress, SaveV1 } from "../save/schema";
import { emptyProgress } from "../save/schema";
import {
  addPlaytime,
  bumpCell,
  cellFor,
  cellKnown,
  emptyDeathData,
  formatCells,
  parseCells,
  recordCompletion,
  recordDeath,
  rollSession,
  sessionBest,
  touch,
  type DeathCell,
  type DeathTrackerData,
} from "./data";
import { decideMarkers, freshMemory, layoutMarkers, type GlobalCell, type MarkerMemory, type PlacedMarker, type WorldRect } from "./markers";
import { defaultDeathOptions, timescaleOf, type DeathOptions } from "./options";

/** An attempt must run this many steps before its death counts. [2209 PlayLayer::destroyPlayer: +0x3b0 < 0x1e] */
export const MIN_ATTEMPT_STEPS = 30;

/** Where a level's progress is kept: official levels apart from online ones. */
export interface TrackedLevel {
  id: number;
  online: boolean;
}

function table(save: SaveV1, level: TrackedLevel): Record<string, LevelProgress> {
  return level.online ? save.online : save.levels;
}

/** A level's tracker record, if it has one. */
export function trackerOf(save: SaveV1, level: TrackedLevel): DeathTrackerData | undefined {
  return table(save, level)[String(level.id)]?.deathTracker;
}

/** Changes a level's tracker record, making it (and the level's progress) if needed. */
export function editTracker(store: SaveStore, level: TrackedLevel, edit: (d: DeathTrackerData) => void): void {
  store.set((save) => {
    const t = table(save, level);
    const key = String(level.id);
    const progress = t[key] ?? emptyProgress();
    progress.deathTracker ??= emptyDeathData();
    edit(progress.deathTracker);
    t[key] = progress;
  });
}

/** The death and marker settings, with defaults for a save from before they were kept. */
export function deathOptionsOf(save: SaveV1): DeathOptions {
  return save.deathOptions ?? defaultDeathOptions();
}

/** Unix seconds. */
export function unixNow(): number {
  return Math.floor(Date.now() / 1000);
}

/** What a death shows: the pins, when they started, and how long the respawn waits. */
export interface MarkerShowing {
  markers: PlacedMarker[];
  /** Seconds the respawn waits for them. */
  hold: number;
  /** performance.now() when they started. */
  startedAt: number;
}

export interface DeathFacts {
  /** Where player 1 died, in the game's own world (the ground at y = 90). */
  x: number;
  y: number;
  /** The whole percentage, 0..99. */
  pct: number;
  /** Steps the attempt ran. */
  steps: number;
  practice: boolean;
  /** Started from a start position (the port's start positions and spoofed ones). */
  fromStartPos: boolean;
  /** Nothing in this attempt may save (a cheat or safe mode). */
  cheated: boolean;
  platformer: boolean;
  newBest: boolean;
  /** The normal-mode best before this death. */
  best: number;
  /** Seconds this attempt has run. */
  attemptSeconds: number;
  /** The camera's world rectangle, in the game's own world. */
  view: WorldRect;
}

/**
 * One visit's tracker. The play screen calls `attemptStarted` on every
 * reset, `pressed` when a button goes down, `died` and `completed` as they
 * happen, and `commit` on pause and on leaving.
 */
export class DeathTrackerRun {
  /** The visit's first reset has rolled the session. [2209 PlayLayer +0x3798] */
  private rolled = false;
  /** The furthest a full run got this session. [2209 PlayLayer +0x38ac] */
  sessionBest = 0;
  /** The simulation's step when this attempt began. */
  startTick = 0;
  /** The percent this attempt started at. [2209 PlayLayer +0x3794] */
  private startPct = 0;
  /** A button went down in this attempt, or was held as it began. [2209 GJBaseGameLayer +0x7b0] */
  private buttonPressed = false;
  /** The last cell a death without a press was counted in. [2209 PlayLayer +0x38b8] */
  private lastCell: [number, number] | null = null;
  /** The marker cells, loaded once a visit. [2209 PlayLayer +0x3890, dtLoadCells] */
  private cells: DeathCell[];
  private cellsDirty = false;
  /** Seconds of the attempt already counted as play time. [2209 PlayLayer +0x38b0] */
  private committed = 0;
  readonly memory: MarkerMemory = freshMemory();
  /** The spots all players die at, when there are any. [2209 PlayLayer +0x3878, +0x38c0] */
  globalCells: GlobalCell[] = [];
  globalMax = 0;
  /** The pins up now, if a death brought them up. */
  showing: MarkerShowing | null = null;

  constructor(
    private readonly store: SaveStore,
    readonly level: TrackedLevel,
    /** Only a classic level keeps percentages. [2209 PlayLayer::tracksPercent] */
    private readonly classic: boolean,
  ) {
    this.cells = parseCells(trackerOf(store.get(), level)?.cells ?? "");
  }

  private options(): DeathOptions {
    return deathOptionsOf(this.store.get());
  }

  /** The cells as they stand, for Live Markers and the markers popup. */
  liveCells(): readonly DeathCell[] {
    return this.cells;
  }

  /**
   * A fresh attempt or a respawn. The visit's first rolls the session over
   * when the level was left long enough ago.
   * [2209 PlayLayer::resetLevel]
   */
  attemptStarted(percent: number, buttonHeld: boolean, cheated = false, tick = 0): void {
    this.startTick = tick;
    if (!this.rolled && this.classic) {
      this.rolled = true;
      if (!cheated && trackerOf(this.store.get(), this.level)) {
        const now = unixNow();
        editTracker(this.store, this.level, (d) => rollSession(d, now));
        this.sessionBest = sessionBest(trackerOf(this.store.get(), this.level)!);
      }
    }
    this.startPct = percent;
    this.buttonPressed = buttonHeld;
    this.committed = 0;
    this.showing = null;
  }

  /** A button went down. [2209 GJBaseGameLayer::handleButton +0x7b0] */
  pressed(): void {
    this.buttonPressed = true;
  }

  /**
   * Play time since the last commit, outside practice; the session's last
   * activity is now. Also writes the marker cells if they changed.
   * [2209 PlayLayer::dtCommitPlaytime, dtFlushCells]
   */
  commit(attemptSeconds: number, practice: boolean, cheated: boolean): void {
    if (cheated) return;
    if (this.classic) {
      const secs = Math.round(attemptSeconds - this.committed);
      this.committed = attemptSeconds;
      const now = unixNow();
      editTracker(this.store, this.level, (d) => {
        if (!practice) addPlaytime(d, secs);
        touch(d, now);
      });
    }
    this.flushCells();
  }

  private flushCells(): void {
    if (!this.cellsDirty) return;
    this.cellsDirty = false;
    const text = formatCells(this.cells);
    editTracker(this.store, this.level, (d) => {
      d.cells = text;
    });
  }

  /**
   * A death. Records it when the game would, bumps its marker cell, and
   * decides whether the markers show; returns how long the respawn should
   * wait for them (0 when they do not show).
   * [2209 PlayLayer::destroyPlayer]
   */
  died(f: DeathFacts): number {
    const [cx, cy] = cellFor(f.x, f.y);
    // A death with no button pressed this attempt, in a cell already known or
    // the same as the last such death, is not counted: an idle player dying
    // at the same spike over and over. [2209 PlayLayer::destroyPlayer +0x7b0]
    let idleRepeat = false;
    if (this.buttonPressed) {
      this.lastCell = null;
    } else if (!f.practice) {
      idleRepeat = true;
      const same = this.lastCell !== null && this.lastCell[0] === cx && this.lastCell[1] === cy;
      if (!cellKnown(this.cells, cx, cy) && !same) {
        this.lastCell = [cx, cy];
        idleRepeat = false;
      }
    }
    if (f.cheated) return 0;
    const pct = Math.max(0, Math.min(99, f.pct));
    const counts = !f.practice && f.steps >= MIN_ATTEMPT_STEPS;
    if (this.classic) {
      if (counts && !idleRepeat) {
        editTracker(this.store, this.level, (d) => recordDeath(d, this.startPct, pct, f.fromStartPos));
        if (!f.fromStartPos && pct > this.sessionBest) this.sessionBest = pct;
      }
      this.commit(f.attemptSeconds, f.practice, false);
    }
    // The markers: their cell and their showing, for a counted death from
    // the start, classic or platformer.
    if (!counts || f.fromStartPos) return 0;
    if (!idleRepeat && bumpCell(this.cells, cx, cy, pct)) this.cellsDirty = true;
    this.flushCells();
    return this.tryShowMarkers(cx, cy, pct, f);
  }

  /** [2209 PlayLayer::tryShowDeathMarkers] */
  private tryShowMarkers(cx: number, cy: number, pct: number, f: DeathFacts): number {
    const o = this.options();
    if (o.disabled || o.live) return 0;
    const local = o.local;
    const global = o.global && this.globalCells.length > 0;
    const decision = decideMarkers(this.memory, {
      cx,
      cy,
      pct,
      newBest: f.newBest,
      best: f.best,
      platformer: !this.classic,
      frequency: o.frequency,
      local,
      global,
      now: unixNow(),
      cells: this.cells,
      globalCells: this.globalCells,
      globalMax: this.globalMax,
      view: f.view,
    });
    if (!decision.show || !local) return 0;
    const ts = timescaleOf(o);
    const { markers, hold } = layoutMarkers(this.cells, f.view, { cx, cy }, ts, { animate: !o.noAnim, labels: !o.hideLabels });
    if (markers.length === 0) return 0;
    this.showing = { markers, hold, startedAt: performance.now() };
    return hold;
  }

  /**
   * A completion outside practice: counted, and a full run's goes into the
   * session as 100. [2209 PlayLayer::levelComplete]
   */
  completed(practice: boolean, fromStartPos: boolean, cheated: boolean, attemptSeconds: number): void {
    if (cheated) return;
    if (!practice && !fromStartPos) {
      editTracker(this.store, this.level, (d) => recordCompletion(d, this.classic));
      if (this.classic) this.sessionBest = 100;
    }
    this.commit(attemptSeconds, practice, false);
  }

  /** The markers were cleared from the settings popup. */
  clearCells(): void {
    this.cells = [];
    this.cellsDirty = false;
    this.showing = null;
  }
}
