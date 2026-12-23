import { TICK_DT, type PlayerInput } from "../physics/types";
import { ACTION, actionDown } from "../input/keybinds";
import type { FrameBudget } from "./frameBudget";
import type { FramePacer } from "./gl/framePacer";

/**
 * Fixed-step game loop: the sim always advances in whole 240 Hz ticks, the
 * renderer gets the fraction of the next tick for interpolation. Frame time
 * is clamped so a background tab does not fire thousands of ticks at once.
 */
export class GameLoop {
  private accumulator = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  /** When the next frame may draw, while `drawFps` caps drawing; NaN: the next frame draws and starts the count. */
  private nextDraw = Number.NaN;
  /** The time of the frames that have drawn nothing since the last picture, in seconds: the next frame that draws is given it. */
  private undrawn = 0;
  /** Physics time scale (time warp trigger, slow-mo debug). */
  timeScale = 1;
  /** Never simulate more than this many seconds per frame. */
  maxFrameSeconds = 0.25;
  /** performance.now() of the last `advance`, whoever drove it. */
  lastFrameAt = 0;
  /** Frames delivered by requestAnimationFrame since `start`; a watchdog can tell whether rAF is alive. */
  rafFrames = 0;
  /**
   * The most frames a second requestAnimationFrame draws; 0 draws every one.
   * Only the drawing is capped: every frame still runs its ticks, so a press
   * reaches the sim on the same frame, and at the same tick, as with no cap.
   * A frame that does not draw passes its time on to the next that does
   * (`advance`).
   * The deadline carries over from one drawn frame to the next, so a faster
   * screen gets an even cap (60 on a 75, 90 or 144 Hz screen, not 37.5, 45
   * or 48 as gating on the time since the last drawn frame gave).
   */
  drawFps = 0;
  /** Told about every requestAnimationFrame frame: when, whether it drew, and how long its work took. */
  budget: FrameBudget | null = null;
  /**
   * Holds a frame's picture back while the GPU has not finished the frames
   * before it, so pictures (and with them the result of a press) do not pile
   * up in the browser's queue on a machine whose GPU is behind. A held frame
   * is a capped frame: it runs every tick it owes and draws nothing, so the
   * sim, and the tick a press lands on, are the same with or without it.
   */
  pacer: FramePacer | null = null;
  /** false: no frame is held and no fence is made (the benchmark's own clock, where every frame has to draw). */
  pacing = true;
  /** Called after every requestAnimationFrame frame, as `budget` is: when, whether it drew, and how long its work took. */
  onFrame: ((now: number, drawn: boolean, workMs: number) => void) | null = null;

  constructor(
    private readonly tick: () => void,
    /**
     * `dtSeconds`: the time since the last frame that drew. `draw` false: the
     * frame puts nothing on the screen and is given no time; the next frame
     * that draws gets it.
     */
    private readonly render: (alpha: number, dtSeconds: number, draw: boolean) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.nextDraw = Number.NaN;
    this.undrawn = 0;
    const frame = (now: number) => {
      if (!this.running) return;
      this.rafFrames++;
      const t0 = performance.now();
      const pacer = this.pacing ? this.pacer : null;
      // Pacing switched off with frames in flight: nothing waits on them.
      if (!pacer) this.pacer?.reset();
      else pacer.fine = this.budget?.measuring ?? false;
      // The hold comes before the cap: a held frame must not use up the
      // cap's deadline, or the frame after it would be skipped as well.
      const held = pacer ? pacer.begin(t0) : false;
      const draw = !held && this.drawDue(now);
      this.advance(now, draw);
      // (Not when the frame itself stopped the loop: `stop` has let the fences go.)
      if (draw && pacer && this.running) pacer.drawn(performance.now());
      const work = performance.now() - t0;
      this.budget?.frame(now, draw, work, pacer ? pacer.gpuMs : Number.NaN, held);
      this.onFrame?.(now, draw, work);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  /**
   * Whether the frame at `now` draws under `drawFps`. Half a millisecond of
   * slack, so a 60 cap on a 60 Hz screen never skips a frame for timer
   * jitter. A drawn frame moves the deadline on a period from where it was,
   * so a frame drawn late (as every other one is when 60 Hz falls on a 75 Hz
   * screen) is made up by the next coming sooner: that is what makes the cap
   * even. It never ends up more than a period after the frame, or the slack
   * piles up on a screen a little faster than the cap (60.5 Hz, say) and
   * skips a frame every few; nor before it, so a stall or a hidden tab is
   * made up by one frame, not paid back in a burst.
   */
  private drawDue(now: number): boolean {
    if (this.drawFps <= 0) {
      this.nextDraw = Number.NaN;
      return true;
    }
    const period = 1000 / this.drawFps;
    // The first capped frame draws; so does the first after the cap went up
    // (its deadline was the slower cap's).
    if (!(this.nextDraw <= now + period)) this.nextDraw = now;
    if (now < this.nextDraw - 0.5) return false;
    this.nextDraw = Math.min(Math.max(this.nextDraw + period, now), now + period);
    return true;
  }

  /**
   * One frame of real time. Public so an external driver (setInterval when
   * the embedding pane starves rAF) can keep the sim moving; such a frame
   * always draws.
   *
   * A frame that draws nothing (capped, or held for the GPU) runs its ticks
   * and hands the renderer no time; the time goes to the next frame that
   * draws. The renderer steps what it shows (particles, trails, the menus'
   * motion) by the time it is handed, once for each picture, so time handed
   * to a frame with no picture was lost to all of that: on a machine holding
   * two frames in three, particles ran at a third of their speed. This way
   * each picture is stepped by the whole time since the last, as on a screen
   * that refreshes that much more slowly: up to `maxFrameSeconds`, which is
   * the most the renderer has ever been handed at once.
   */
  advance(now: number, draw = true): void {
    if (!this.running) return;
    let dt = (now - this.last) / 1000;
    this.last = now;
    this.lastFrameAt = now;
    if (dt < 0) dt = 0;
    if (dt > this.maxFrameSeconds) dt = this.maxFrameSeconds;
    this.accumulator += dt * this.timeScale;
    while (this.accumulator >= TICK_DT) {
      this.tick();
      this.accumulator -= TICK_DT;
    }
    const since = Math.min(this.undrawn + dt, this.maxFrameSeconds);
    this.undrawn = draw ? 0 : since;
    this.render(this.accumulator / TICK_DT, draw ? since : 0, draw);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    // The frames in flight belong to a stretch that is over (a hidden tab,
    // a lost context): the next start must not wait on them.
    this.pacer?.reset();
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Runs exactly n ticks now (frame-step debugging). */
  stepTicks(n: number): void {
    for (let i = 0; i < n; i++) this.tick();
    this.render(0, 0, true);
  }
}

/** The things a jump comes from, each with a latch of its own. */
const SRC_P1_KEYS = 0;
const SRC_P2_KEYS = 1;
const SRC_POINTER = 2;

/**
 * Keyboard/mouse/touch → the jump button's presses and releases for each
 * player, in the order they happened, plus where each button stands.
 *
 * The game does not keep one "is anything down" state. Each source — player
 * 1's jump keys, player 2's jump keys, the touch — has its own latch, and
 * queues a command for the next step: a press when its latch was clear, a
 * release on every key going up. The step then runs every command as it
 * comes, with no look at whether the button is already down. So with Space
 * held, a click is a second press (it can take an orb), and letting go of W
 * releases the button although Space is still down.
 * [gdp UILayer::handleKeypress, gd-ida-decomp.cpp:85141-85161 (latch +458),
 *  :85059-85075 (latch +459, queued as player 2); the touch's slot +464
 *  :85690-85715, :85807-85823; GJBaseGameLayer::queueButton :438352-438363;
 *  processQueuedButtons :464029-464045]
 */
export class InputState {
  /** Where each player's button stands: its last command. */
  held = false;
  held2 = false;
  /** Platformer movement, per player. */
  left = false;
  right = false;
  left2 = false;
  right2 = false;
  /** Where the key bindings come from: the save (its own table, or the game's defaults). */
  binds: { keybinds?: Record<string, string[]> } = {};
  /**
   * The level is a 2-player one (kA10): player 2's keys move only player 2.
   * Otherwise they are another source of player 1's button, as in the game,
   * where handleButton sends player 2's button to player 1 unless the level
   * is 2-player. [gdp GJBaseGameLayer::handleButton, gd-ida-decomp.cpp:463902,
   *  463926-463937]
   */
  twoPlayer = false;
  /** "Flip 2-Player Controls" (game option 0010): the two players' keys swap. [:463903-463907] */
  flipControls = false;
  /** Changes of the button since the last step, and where it stood then, per player. */
  private readonly edges = [0, 0];
  private readonly stepHeld = [false, false];
  /** The commands queued since the last step, per player they go to. */
  private readonly queued: boolean[][] = [[], []];
  private readonly latch = [false, false, false];
  /** The pointer that holds the pointer's latch. */
  private pointerId = 0;
  private readonly keys = new Set<string>();
  /** Called each time a press is queued for player 1, for a click counter. */
  onPress: (() => void) | null = null;

  attach(target: HTMLElement | Window): void {
    const down = (e: KeyboardEvent) => {
      // Typing in a text box is not playing.
      if (e.repeat || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      this.keyDown(e.code);
    };
    const up = (e: KeyboardEvent) => this.keyUp(e.code);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", () => this.releaseAll());
    target.addEventListener("pointerdown", ((e: PointerEvent) => this.pointer(true, e.pointerId)) as EventListener);
    window.addEventListener("pointerup", (e) => this.pointer(false, e.pointerId));
    window.addEventListener("pointercancel", (e) => this.pointer(false, e.pointerId));
  }

  /** A key goes down (not a repeat). */
  keyDown(code: string): void {
    this.keys.add(code);
    for (const src of this.sourcesOf(code)) {
      // A second key of a source that is already down is dropped. [:85143-85146]
      if (this.latch[src]) continue;
      this.latch[src] = true;
      this.queue(src, true);
    }
    this.syncMoves();
  }

  /** A key goes up: a release, whether or not another key of its source is still down. [:85154-85161] */
  keyUp(code: string): void {
    // A key that went down somewhere else (a menu, a text box) is not the game's.
    if (!this.keys.delete(code)) return;
    for (const src of this.sourcesOf(code)) {
      this.latch[src] = false;
      this.queue(src, false);
    }
    this.syncMoves();
  }

  /**
   * The mouse button or a touch: one at a time, and only the end of the one
   * that pressed releases — a second finger neither presses nor, lifting,
   * lets go. [gdp UILayer::ccTouchBegan :85690-85715 (the touch's id kept at
   *  +464 while it is −1); ccTouchEnded :85807-85823 (only that id)]
   */
  pointer(down: boolean, id = 0): void {
    if (down === this.latch[SRC_POINTER]) return;
    if (down) this.pointerId = id;
    else if (id !== this.pointerId) return;
    if (down) this.keys.add("Pointer");
    else this.keys.delete("Pointer");
    this.latch[SRC_POINTER] = down;
    this.queue(SRC_POINTER, down);
  }

  private sourcesOf(code: string): number[] {
    const one = new Set([code]);
    const out: number[] = [];
    if (actionDown(this.binds, one, ACTION.jumpP1)) out.push(SRC_P1_KEYS);
    if (actionDown(this.binds, one, ACTION.jumpP2)) out.push(SRC_P2_KEYS);
    return out;
  }

  /** The player a source's commands go to: 0 or 1. [gdp handleButton :463903-463937] */
  private targetOf(src: number): 0 | 1 {
    if (!this.twoPlayer) return 0;
    const second = (src === SRC_P2_KEYS) !== this.flipControls;
    return second ? 1 : 0;
  }

  /** queueButton: one command, with no look at where the button stands. */
  private queue(src: number, down: boolean): void {
    const k = this.targetOf(src);
    this.push(k, down);
    // Outside a 2-player level player 2 answers to player 1's button.
    if (!this.twoPlayer) this.push(1, down);
  }

  private push(k: 0 | 1, down: boolean): void {
    // Nothing takes the commands while no level is stepping; keep the last few.
    if (this.queued[k].length >= 64) this.queued[k].shift();
    this.queued[k].push(down);
    const was = k === 0 ? this.held : this.held2;
    if (was !== down) this.edges[k]++;
    if (k === 0) this.held = down;
    else this.held2 = down;
    if (k === 0 && down) this.onPress?.();
  }

  /** Sets the level's player split; what is down moves to the player it now belongs to. */
  setPlayers(twoPlayer: boolean, flipControls: boolean): void {
    if (twoPlayer !== this.twoPlayer || flipControls !== this.flipControls) {
      for (let src = 0; src < 3; src++) if (this.latch[src]) this.queue(src, false);
      this.twoPlayer = twoPlayer;
      this.flipControls = flipControls;
      for (let src = 0; src < 3; src++) if (this.latch[src]) this.queue(src, true);
    }
    this.syncMoves();
  }

  /** Brings the latches in line with the keys that are down, queueing what changed. */
  private sync(): void {
    const k = this.keys;
    for (let src = 0; src < 3; src++) {
      const want = src === SRC_POINTER ? k.has("Pointer") : actionDown(this.binds, k, src === SRC_P1_KEYS ? ACTION.jumpP1 : ACTION.jumpP2);
      if (want === this.latch[src]) continue;
      this.latch[src] = want;
      this.queue(src, want);
    }
    this.syncMoves();
  }

  /**
   * The move keys have no latch: each is down while any of its keys is.
   * [gdp UILayer::handleKeypress LABEL_56-61]
   */
  private syncMoves(): void {
    const k = this.keys;
    const down = (action: number) => actionDown(this.binds, k, action);
    // Each player's own keys, from the bindings: by default A/D for player 1
    // and Left/Right for player 2. [2209 GJKeybindManager::loadDefaults]
    let left1 = down(ACTION.leftP1);
    let right1 = down(ACTION.rightP1);
    let left2 = down(ACTION.leftP2);
    let right2 = down(ACTION.rightP2);
    if (this.flipControls) {
      [left1, left2] = [left2, left1];
      [right1, right2] = [right2, right1];
    }
    if (!this.twoPlayer) {
      left1 ||= left2;
      right1 ||= right2;
    }
    this.left = left1;
    this.right = right1;
    this.left2 = this.twoPlayer ? left2 : left1;
    this.right2 = this.twoPlayer ? right2 : right1;
  }

  /** Every source that is down lets go: the window lost the keyboard. */
  private releaseAll(): void {
    this.keys.clear();
    for (let src = 0; src < 3; src++) {
      if (!this.latch[src]) continue;
      this.latch[src] = false;
      this.queue(src, false);
    }
    this.syncMoves();
  }

  /**
   * Drops every held key. Called when a menu opens over gameplay, so a jump
   * held at that moment does not survive into the pause screen and fire again
   * the instant it closes. A tap the menu caught is dropped too; the release
   * itself still reaches the sim.
   */
  clear(): void {
    this.releaseAll();
    this.held = false;
    this.held2 = false;
    for (const k of [0, 1] as const) {
      this.queued[k].length = 0;
      if (this.stepHeld[k]) this.queued[k].push(false);
      this.edges[k] = this.stepHeld[k] ? 1 : 0;
    }
  }

  /**
   * Forgets the commands nothing took: a level that is not stepping — the
   * player dead, a menu up, still loading — has no queue, and a restart
   * empties it. Where each button stands is kept, so one still down is
   * pressed again by the first step.
   * [gdp GJBaseGameLayer::resetLevelVariables :462980-462981 (the queue
   *  emptied); PlayLayer::resetLevel :106001-106004 (a held button queued
   *  again)]
   */
  drop(): void {
    for (const k of [0, 1] as const) {
      if (this.queued[k].length === 0) continue;
      this.queued[k].length = 0;
      const now = k === 0 ? this.held : this.held2;
      this.edges[k] = now !== this.stepHeld[k] ? 1 : 0;
    }
  }

  /** The button for this step: where it stands, its commands, and whether it made a round trip since the last step. */
  private take(k: 0 | 1): { jump: boolean; tap: boolean; buttons: boolean[] | null } {
    const jump = k === 0 ? this.held : this.held2;
    const tap = this.edges[k] - (jump !== this.stepHeld[k] ? 1 : 0) >= 2;
    this.edges[k] = 0;
    this.stepHeld[k] = jump;
    const q = this.queued[k];
    const buttons = q.length > 0 ? q.slice() : null;
    q.length = 0;
    return { jump, tap, buttons };
  }

  /** Player 1's button for this step; drops what either button did since the last one (the debug page calls it while a macro drives). */
  consume(): boolean {
    this.take(1);
    return this.take(0).jump;
  }

  /**
   * Full per-step input for the sim. Ask for both players every step, even
   * outside a dual, or player 2's commands pile up until the next one starts.
   */
  input(player: 1 | 2 = 1): PlayerInput {
    const b = this.take(player === 1 ? 0 : 1);
    const left = player === 1 ? this.left : this.left2;
    const right = player === 1 ? this.right : this.right2;
    const out: PlayerInput = b.tap ? { jump: b.jump, tap: true, left, right } : { jump: b.jump, left, right };
    if (b.buttons) out.buttons = b.buttons;
    return out;
  }
}
