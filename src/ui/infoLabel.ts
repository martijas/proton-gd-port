/**
 * The info label: the level's running numbers in small text at the top left,
 * shown with the Show Info Label option (game variable 0109).
 * [gdp PlayLayer::updateInfoLabel :102884-103000; toggleInfoLabel
 *  :103015-103024; setupHasCompleted :106303-106318]
 */

/** The values the label reads, as the game keeps them. */
export interface InfoLabelValues {
  /** The level's id. [gdp :102904-102906 (level +268 - +272)] */
  levelId: number;
  /** The attempt's play time in seconds. [gdp :102908 (roundf); 2209 PlayLayer +0x3998, updateAttemptTime] */
  time: number;
  /** [gdp :102913 (+10708)] */
  attempt: number;
  /** Every button press this visit. [gdp :102915 (+10704), ++ in GJBaseGameLayer::handleButton :464009, zeroed only at creation :98142] */
  taps: number;
  /** [gdp :102917; 2209 GJBaseGameLayer +0x330] */
  timeWarp: number;
  /** Player 1's gravity, and player 2's in a dual. [gdp :102919-102926 (+2356)] */
  gravity: number;
  gravity2: number | null;
  /** Player 1's position in the game's units. [gdp :102927-102934] */
  x: number;
  y: number;
  /** [gdp :102935 (+11032)] */
  active: number;
  /** [gdp :102937 (+10836)] */
  gradients: number;
  /** [gdp :102939 (+10744)] */
  particles: number;
  /** [gdp :102943-102950 (FMODAudioEngine::countActiveMusic, countActiveEffects)] */
  songs: number;
  sfx: number;
}

/** C's roundf: halves go away from zero. */
export function roundf(v: number): number {
  return Math.sign(v) * Math.round(Math.abs(v));
}

/**
 * A float written as fmt writes a double with no format given, that is as
 * printf's "%g": six significant digits, no trailing zeros, an exponent when
 * it is very large or very small.
 */
export function formatG(v: number): string {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? "nan" : v > 0 ? "inf" : "-inf";
  if (v === 0) return Object.is(v, -0) ? "-0" : "0";
  const exp = Number(v.toExponential(5).split("e")[1]);
  if (exp < -4 || exp >= 6) {
    const [m, e] = v.toExponential(5).split("e");
    const mant = m.includes(".") ? m.replace(/0+$/, "").replace(/\.$/, "") : m;
    const n = Number(e);
    return `${mant}e${n < 0 ? "-" : "+"}${String(Math.abs(n)).padStart(2, "0")}`;
  }
  const s = v.toFixed(Math.max(0, 5 - exp));
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/**
 * The label's text, line for line as 2.206 writes it. The Perf and Area
 * counters are the trigger work the game tallies per frame; the port does
 * not tally it and shows 0.
 * [gdp PlayLayer::updateInfoLabel :102903-102985]
 */
export function infoLabelText(v: InfoLabelValues): string {
  let s = `LevelID: ${v.levelId}`;
  s += `\nTime: ${formatG(roundf(v.time * 100) / 100)}`;
  s += `\nAttempt: ${v.attempt}`;
  s += `\nTaps: ${v.taps}`;
  s += `\nTimeWarp: ${formatG(v.timeWarp)}`;
  s += `\nGravity: ${formatG(v.gravity)}`;
  if (v.gravity2 !== null && v.gravity2 !== v.gravity) s += ` / ${formatG(v.gravity2)}`;
  s += `\nX: ${formatG(roundf(v.x))}`;
  s += `\nY: ${formatG(roundf(v.y))}`;
  s += `\nActive: ${v.active}`;
  s += `\nGradients: ${v.gradients}`;
  s += `\nParticles: ${v.particles}`;
  s += "\n";
  s += "-- Audio --\n";
  s += `Songs: ${v.songs}\n`;
  s += `SFX: ${v.sfx}\n`;
  s += "-- Perf --\n";
  s += "Move: 0\nRotate: 0\nScale: 0\nFollow: 0\n";
  s += "-- Area --\n";
  s += "Move: 0 / 0\nRotate: 0 / 0\nScale: 0 / 0\nColOp: 0 / 0\n";
  return s;
}

/**
 * Counts button presses for the label's Taps, from one step's inputs: each
 * press the step was given, or a button going down since the last step, or
 * a tap (down and up inside one step).
 * [gdp GJBaseGameLayer::handleButton :464007-464009 (every press of any button)]
 */
export class PressCounter {
  private held: boolean[] = [false, false, false, false, false, false];

  count(inputs: readonly PressInput[]): number {
    let n = 0;
    for (let i = 0; i < inputs.length; i++) n += this.countOne(inputs[i], i * 3);
    return n;
  }

  /**
   * `count([p1])`, or `count([p1, p2])` with a second player to count, without
   * the array: the game asks this once a step.
   */
  countStep(p1: PressInput, p2: PressInput | null): number {
    let n = this.countOne(p1, 0);
    if (p2) n += this.countOne(p2, 3);
    return n;
  }

  private countOne(p: PressInput, k: number): number {
    let n = 0;
    if (p.buttons && p.buttons.length > 0) {
      for (const b of p.buttons) if (b) n++;
    } else if ((p.jump && !this.held[k]) || p.tap) n++;
    if (p.left && !this.held[k + 1]) n++;
    if (p.right && !this.held[k + 2]) n++;
    this.held[k] = p.jump;
    this.held[k + 1] = p.left;
    this.held[k + 2] = p.right;
    return n;
  }

  reset(): void {
    this.held.fill(false);
  }
}

/** What the press counter reads of a step's input. */
interface PressInput {
  jump: boolean;
  tap?: boolean;
  buttons?: readonly boolean[];
  left: boolean;
  right: boolean;
}
