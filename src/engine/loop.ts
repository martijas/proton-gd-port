import { TICK_DT, type PlayerInput } from "../physics/types";
import { ACTION, actionDown } from "../input/keybinds";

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
   * A skipped frame is not lost time: the next one simulates the ticks it
   * owes, so the game runs at the same speed, only drawn less often.
   */
  maxFps = 0;

  constructor(
    private readonly tick: () => void,
    private readonly render: (alpha: number, dtSeconds: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const frame = (now: number) => {
      if (!this.running) return;
      this.rafFrames++;
      // Half a millisecond of slack, so a 60 Hz cap on a 60 Hz screen never
      // skips a frame for timer jitter.
      if (this.maxFps <= 0 || now - this.last >= 1000 / this.maxFps - 0.5) this.advance(now);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  /**
   * One frame of real time. Public so an external driver (setInterval when
   * the embedding pane starves rAF) can keep the sim moving.
   */
  advance(now: number): void {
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
    this.render(this.accumulator / TICK_DT, dt);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Runs exactly n ticks now (frame-step debugging). */
  stepTicks(n: number): void {
    for (let i = 0; i < n; i++) this.tick();
    this.render(0, 0);
  }
}

/**
 * Keyboard/mouse/touch → a "held" boolean per player, plus whether the button
 * made a round trip between two steps, so a click shorter than a step is a
 * tap rather than lost or stretched into a one-step hold.
 */
export class InputState {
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
   * Otherwise they are another set of player 1's, as in the game, where
   * handleButton sends player 2's button to player 1 unless the level is
   * 2-player. [gdp GJBaseGameLayer::handleButton, gd-ida-decomp.cpp:463902,
   *  463926-463937]
   */
  twoPlayer = false;
  /** "Flip 2-Player Controls" (game option 0010): the two players' keys swap. [:463903-463907] */
  flipControls = false;
  /** Jump-button edges since the last step, and where the button stood then, per player. */
  private readonly edges = [0, 0];
  private readonly stepHeld = [false, false];
  private readonly keys = new Set<string>();
  /** Called each time player 1's button goes down, for a click counter. */
  onPress: (() => void) | null = null;

  attach(target: HTMLElement | Window): void {
    const down = (e: KeyboardEvent) => {
      // Typing in a text box is not playing.
      if (e.repeat || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      this.keys.add(e.code);
      this.sync();
    };
    const up = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.sync();
    };
    const press = () => {
      this.keys.add("Pointer");
      this.sync();
    };
    const release = () => {
      this.keys.delete("Pointer");
      this.sync();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.sync();
    });
    target.addEventListener("pointerdown", press as EventListener);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  }

  /** Sets the level's player split; the held state follows at once. */
  setPlayers(twoPlayer: boolean, flipControls: boolean): void {
    this.twoPlayer = twoPlayer;
    this.flipControls = flipControls;
    this.sync();
  }

  private sync(): void {
    const k = this.keys;
    const down = (action: number) => actionDown(this.binds, k, action);
    // Each player's own keys, from the bindings: by default Space and W (and
    // the mouse or a touch) for player 1, Up for player 2; A/D and Left/Right
    // to move. [2209 GJKeybindManager::loadDefaults]
    let jump1 = down(ACTION.jumpP1) || k.has("Pointer");
    let jump2 = down(ACTION.jumpP2);
    let left1 = down(ACTION.leftP1);
    let right1 = down(ACTION.rightP1);
    let left2 = down(ACTION.leftP2);
    let right2 = down(ACTION.rightP2);
    if (this.flipControls) {
      [jump1, jump2] = [jump2, jump1];
      [left1, left2] = [left2, left1];
      [right1, right2] = [right2, right1];
    }
    if (!this.twoPlayer) {
      jump1 ||= jump2;
      left1 ||= left2;
      right1 ||= right2;
    }
    const p1 = jump1;
    const p2 = this.twoPlayer ? jump2 : jump1;
    if (p1 !== this.held) this.edges[0]++;
    if (p2 !== this.held2) this.edges[1]++;
    if (p1 && !this.held) this.onPress?.();
    this.held = p1;
    this.held2 = p2;
    this.left = left1;
    this.right = right1;
    this.left2 = this.twoPlayer ? left2 : left1;
    this.right2 = this.twoPlayer ? right2 : right1;
  }

  /**
   * Drops every held key. Called when a menu opens over gameplay, so a jump
   * held at that moment does not survive into the pause screen and fire again
   * the instant it closes. A tap the menu caught is dropped too; the release
   * itself still reaches the sim.
   */
  clear(): void {
    this.keys.clear();
    this.sync();
    this.edges[0] = this.held !== this.stepHeld[0] ? 1 : 0;
    this.edges[1] = this.held2 !== this.stepHeld[1] ? 1 : 0;
  }

  /** The button for this step, and whether it made a round trip since the last one. */
  private take(k: 0 | 1): { jump: boolean; tap: boolean } {
    const jump = k === 0 ? this.held : this.held2;
    const tap = this.edges[k] - (jump !== this.stepHeld[k] ? 1 : 0) >= 2;
    this.edges[k] = 0;
    this.stepHeld[k] = jump;
    return { jump, tap };
  }

  /** Player 1's button for this step; drops what either button did since the last one (the debug page calls it while a macro drives). */
  consume(): boolean {
    this.take(1);
    return this.take(0).jump;
  }

  /**
   * Full per-step input for the sim. Ask for both players every step, even
   * outside a dual, or player 2's taps pile up until the next one starts.
   */
  input(player: 1 | 2 = 1): PlayerInput {
    const b = this.take(player === 1 ? 0 : 1);
    const left = player === 1 ? this.left : this.left2;
    const right = player === 1 ? this.right : this.right2;
    return b.tap ? { jump: b.jump, tap: true, left, right } : { jump: b.jump, left, right };
  }
}
