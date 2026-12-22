// The audio visualizer's meter: a black bar 10 wide and 100 tall with three
// coloured bands up it, green to 0.6, yellow to 0.85, red to 1, each shown
// faint all the time and lit up to the bus's level, and a thin line at the
// held peak that fades out over half a second.
// [gdp FMODLevelVisualizer::init :506367-506465; updateVisualizer
//  :506238-506330. Colours from the 2.209 build's data: the bar 0,0,0
//  (DAT_01263740), the peak line red over 0.85 (DAT_01263738), yellow over
//  0.6 (DAT_01263748), else green (DAT_01263750); 2209
//  FMODLevelVisualizer::init's bands]

export interface MeterRect {
  /** From the meter's centre, in points, y up: the rectangle's lower left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  g: number;
  b: number;
  /** 0-1. */
  a: number;
}

/** Where the two meters stand: music 20 points in, sound effects 35, both half way up. [gdp GJBaseGameLayer::toggleAudioVisualizer :434293-434302] */
export const VISUALIZER_MUSIC_X = 20;
export const VISUALIZER_SFX_X = 35;

const BANDS = [
  { lo: 0, hi: 0.6, r: 0, g: 255, b: 0 },
  { lo: 0.6, hi: 0.85, r: 255, g: 255, b: 0 },
  { lo: 0.85, hi: 1, r: 255, g: 0, b: 0 },
] as const;

/** A band's segment spans 96 points of the bar, from 48 under the centre. */
const SPAN = 96;
const FOOT = -48;

/**
 * The meter's rectangles, back to front, for a bus's smoothed level, held
 * peak and the peak's age in seconds.
 */
export function visualizerRects(level: number, peak: number, peakAge: number): MeterRect[] {
  const out: MeterRect[] = [{ x: -5, y: -50, w: 10, h: 100, r: 0, g: 0, b: 0, a: 1 }];
  // Each band's faint copy (opacity 100) under its lit one. [:506400-506438]
  for (const band of BANDS) {
    out.push({ x: -3, y: FOOT + band.lo * SPAN, w: 6, h: (band.hi - band.lo) * SPAN, r: band.r, g: band.g, b: band.b, a: 100 / 255 });
  }
  // Lit only over the band's foot, up to the level. [:506252-506267]
  for (const band of BANDS) {
    if (!(level > band.lo)) continue;
    const top = level <= band.hi ? level : band.hi;
    out.push({ x: -3, y: FOOT + band.lo * SPAN, w: 6, h: (top - band.lo) * SPAN, r: band.r, g: band.g, b: band.b, a: 1 });
  }
  // The peak line, 6 by 1, shown while there is a peak. Its opacity is
  // (0.5 - age) * 255 made a byte, 0 when that is not over 0. [:506303-506329]
  if (peak > 0) {
    const colour = peak > 0.85 ? BANDS[2] : peak > 0.6 ? BANDS[1] : BANDS[0];
    const raw = (0.5 - peakAge) * 255;
    const opacity = raw <= 0 ? 0 : Math.trunc(raw) & 0xff;
    out.push({ x: -3, y: peak * SPAN + FOOT, w: 6, h: 1, r: colour.r, g: colour.g, b: colour.b, a: opacity / 255 });
  }
  return out;
}

/**
 * The option's state in a level: whether the two meters show, and the
 * audio engine's tap, which is set every time and is what makes the
 * engine meter at all. A toggle to what it already is changes nothing
 * else. [gdp GJBaseGameLayer::toggleAudioVisualizer :434284-434309; called
 * as the level is set up with option 0144, :462123-462124, and from the
 * in-level options, :496852-496856]
 */
export class AudioVisualizer {
  /** The meters show. [gdp GJBaseGameLayer +11500] */
  shown = false;

  constructor(private readonly tap: { setOn(on: boolean): void }) {}

  /** Returns whether the meters' state changed. */
  toggle(on: boolean): boolean {
    this.tap.setOn(on);
    if (this.shown === on) return false;
    this.shown = on;
    return true;
  }
}

/** The two meters' rectangles on a screen `height` points tall, each at its own place: music, then sound effects. */
export function visualizerScreenRects(
  height: number,
  music: { level: number; peak: number; age: number },
  sfx: { level: number; peak: number; age: number },
): MeterRect[] {
  const out: MeterRect[] = [];
  for (let k = 0; k < 2; k++) {
    const x = k === 0 ? VISUALIZER_MUSIC_X : VISUALIZER_SFX_X;
    const m = k === 0 ? music : sfx;
    // visualizerRects makes its rectangles afresh, so they are moved in place.
    for (const r of visualizerRects(m.level, m.peak, m.age)) {
      r.x = r.x + x;
      r.y = r.y + height * 0.5;
      out.push(r);
    }
  }
  return out;
}
