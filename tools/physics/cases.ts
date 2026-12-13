// The physics cases the Physics Probe mod plays in the real game and
// tools/physics/compare.ts replays in the port's sim.
//
// A case is a level (a header with the start settings, and any objects), the
// button presses at exact physics steps (240 a second, the port's TICK_RATE),
// and how many steps to record. Everything here is plain data, so the mod
// stays a generic runner and new cases need no rebuild.

export interface CaseInput {
  /** The physics step the press or release lands on, from 0. */
  tick: number;
  down: boolean;
  /** 1 jump, 2 left, 3 right (GJBaseGameLayer::handleButton). */
  button: number;
  /** Player 1 (false for player 2 in dual). */
  p1: boolean;
}

export interface PhysicsCase {
  name: string;
  /** The level, uncompressed: header;object;object;... */
  level: string;
  ticks: number;
  inputs: CaseInput[];
}

/** kA2: the start game mode, as the level header stores it. */
export const MODES = ["cube", "ship", "ball", "ufo", "wave", "robot", "spider", "swing"] as const;
export type Mode = (typeof MODES)[number];

/** kA4: the start speed, as the level header stores it (0 is normal, 1 slow). */
export const SPEEDS = [
  { kA4: 1, name: "0.5x" },
  { kA4: 0, name: "1x" },
  { kA4: 2, name: "2x" },
  { kA4: 3, name: "3x" },
  { kA4: 4, name: "4x" },
] as const;

export interface StartSettings {
  mode: Mode;
  /** kA4 value. */
  speed: number;
  mini?: boolean;
  flipped?: boolean;
  platformer?: boolean;
  dual?: boolean;
}

/** A level header with only the start settings set. */
export function header(s: StartSettings): string {
  const pairs: [string, string | number][] = [
    ["kA2", MODES.indexOf(s.mode)],
    ["kA3", s.mini ? 1 : 0],
    ["kA4", s.speed],
    ["kA8", s.dual ? 1 : 0],
    ["kA11", s.flipped ? 1 : 0],
    ["kA22", s.platformer ? 1 : 0],
  ];
  return pairs.map(([k, v]) => `${k},${v}`).join(",");
}

/** An object as the level string writes it: id 1, x 2, y 3, then any extra keys. */
export function object(id: number, x: number, y: number, extra: Record<number, string | number> = {}): string {
  const keys: [number, string | number][] = [[1, id], [2, x], [3, y], ...Object.entries(extra).map(([k, v]) => [Number(k), v] as [number, string | number])];
  return keys.map(([k, v]) => `${k},${v}`).join(",");
}

export function level(s: StartSettings, objects: string[] = []): string {
  return [header(s), ...objects].join(";") + ";";
}

/** Press-and-release patterns, by name. */
export const PATTERNS: Record<string, (ticks: number) => CaseInput[]> = {
  idle: () => [],
  tap: () => press(30, 31),
  hold: () => press(30, 150),
  taps: (ticks) => {
    const out: CaseInput[] = [];
    for (let t = 30; t + 1 < ticks; t += 40) out.push(...press(t, t + 1));
    return out;
  },
};

function press(down: number, up: number, button = 1, p1 = true): CaseInput[] {
  return [
    { tick: down, down: true, button, p1 },
    { tick: up, down: false, button, p1 },
  ];
}

const TICKS = 360;

/**
 * Every game mode at every speed, normal and mini, gravity normal and
 * flipped, under each press pattern, on an empty level.
 */
export function modeMatrix(): PhysicsCase[] {
  const out: PhysicsCase[] = [];
  for (const mode of MODES)
    for (const speed of SPEEDS)
      for (const mini of [false, true])
        for (const flipped of [false, true])
          for (const [pattern, inputs] of Object.entries(PATTERNS)) {
            const name = [mode, speed.name, mini ? "mini" : "big", flipped ? "flip" : "up", pattern].join("-");
            out.push({ name, level: level({ mode, speed: speed.kA4, mini, flipped }), ticks: TICKS, inputs: inputs(TICKS) });
          }
  return out;
}

/** A small set that checks the pipeline end to end: every mode at 1x, tapped and held. */
export function smoke(): PhysicsCase[] {
  return modeMatrix().filter((c) => c.name.includes("-1x-big-up-") && (c.name.endsWith("-tap") || c.name.endsWith("-hold")));
}

export const SUITES: Record<string, () => PhysicsCase[]> = {
  smoke,
  modes: modeMatrix,
};
