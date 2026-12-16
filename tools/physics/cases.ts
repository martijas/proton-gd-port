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
  /** A real level (official or online, as the autoplayer loads it), for compare.ts to load the same way. */
  levelId?: number;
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

/**
 * The header GD 2.209's editor gives a new level (its default colours in
 * kS38, the 2.2 fix flags it turns on for new levels), read from a level
 * freshly made in the game. A header with only the start settings crashes
 * the editor's playtest, which expects the colour channels to exist.
 */
export const NEW_LEVEL_HEADER = "kS38,1_40_2_125_3_255_11_255_12_255_13_255_4_-1_6_1000_7_1_15_1_18_0_8_1|1_0_2_102_3_255_11_255_12_255_13_255_4_-1_6_1001_7_1_15_1_18_0_8_1|1_0_2_102_3_255_11_255_12_255_13_255_4_-1_6_1009_7_1_15_1_18_0_8_1|1_255_2_255_3_255_11_255_12_255_13_255_4_-1_6_1002_5_1_7_1_15_1_18_0_8_1|1_40_2_125_3_255_11_255_12_255_13_255_4_-1_6_1013_7_1_15_1_18_0_8_1|1_40_2_125_3_255_11_255_12_255_13_255_4_-1_6_1014_7_1_15_1_18_0_8_1|1_125_2_255_3_0_11_255_12_255_13_255_4_-1_6_1005_5_1_7_1_15_1_18_0_8_1|1_0_2_255_3_255_11_255_12_255_13_255_4_-1_6_1006_5_1_7_1_15_1_18_0_8_1|1_255_2_255_3_255_11_255_12_255_13_255_4_-1_6_1004_7_1_15_1_18_0_8_1|,kA13,0,kA15,0,kA16,0,kA14,,kA6,0,kA7,0,kA25,0,kA17,0,kA18,0,kS39,0,kA2,0,kA3,0,kA8,0,kA4,0,kA9,0,kA10,0,kA22,0,kA23,0,kA24,0,kA27,1,kA40,1,kA48,1,kA41,1,kA42,1,kA28,0,kA29,0,kA31,1,kA32,1,kA36,0,kA43,0,kA44,0,kA45,1,kA46,0,kA47,0,kA33,1,kA34,1,kA35,0,kA37,1,kA38,1,kA39,1,kA19,0,kA26,0,kA20,0,kA21,0,kA11,0";

/** NEW_LEVEL_HEADER with the start settings set. */
export function header(s: StartSettings): string {
  const set: Record<string, string | number> = {
    kA2: MODES.indexOf(s.mode),
    kA3: s.mini ? 1 : 0,
    kA4: s.speed,
    kA8: s.dual ? 1 : 0,
    kA11: s.flipped ? 1 : 0,
    kA22: s.platformer ? 1 : 0,
  };
  const parts = NEW_LEVEL_HEADER.split(",");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const key = parts[i];
    if (key in set) parts[i + 1] = String(set[key]);
  }
  return parts.join(",");
}

/** An object as the level string writes it: id 1, x 2, y 3, then any extra keys. */
export function object(id: number, x: number, y: number, extra: Record<number, string | number> = {}): string {
  const keys: [number, string | number][] = [[1, id], [2, x], [3, y], ...Object.entries(extra).map(([k, v]) => [Number(k), v] as [number, string | number])];
  return keys.map(([k, v]) => `${k},${v}`).join(",");
}

/**
 * A block far out of reach. The editor's playtest never ends, but the port
 * ends a level after its last object, so without this the port stops the
 * player early in an empty case.
 */
export const FAR_BLOCK = object(1, 9000, 2000);

export function level(s: StartSettings, objects: string[] = []): string {
  return [header(s), ...objects, FAR_BLOCK].join(";") + ";";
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
/** A small set that checks the pipeline end to end: every mode at 1x, tapped once, held, and tapped every 40 steps. */
/** A small set that checks the pipeline end to end: every mode at 1x, tapped and held. */
export function smoke(): PhysicsCase[] {
  return modeMatrix().filter((c) => c.name.includes("-1x-big-up-") && /-(tap|hold|taps)$/.test(c.name));
}

/**
 * Cases the player cannot survive, to check the probe records deaths: a
 * cube into a spike and into a wall; and a cube into a hazard slope, with a
 * plain slope beside it as the control. The port and the game must die (or
 * live) on the same step.
 */
export function deaths(): PhysicsCase[] {
  const at = (x: number) => [object(8, x, 15)];
  const wall = (x: number) => [object(1, x, 15), object(1, x, 45), object(1, x, 75)];
  return [
    { name: "death-cube-spike", level: level({ mode: "cube", speed: 0 }, at(300)), ticks: 360, inputs: [] },
    { name: "death-cube-wall", level: level({ mode: "cube", speed: 0 }, wall(300)), ticks: 360, inputs: [] },
    // The disputed one: a hazard slope (363), which the port kills on and
    // treated as a floor before. [gdp customSetup :179710-179716]
    { name: "death-cube-hazard-slope", level: level({ mode: "cube", speed: 0 }, [object(363, 300, 15)]), ticks: 360, inputs: [] },
    { name: "death-cube-plain-slope", level: level({ mode: "cube", speed: 0 }, [object(289, 300, 15)]), ticks: 360, inputs: [] },
  ];
}

/**
 * A platformer cube walking up a slope and letting go partway, to check
 * whether it slides back down: a 45 degree slope (289) and, as the control,
 * a 22.5 degree one (291), each with a block at the top. Right is held from
 * step 30 to a different step in each case, then nothing is pressed.
 * [gdp PlayerObject::performSlideCheck]
 */
export function platformerSlopes(): PhysicsCase[] {
  const out: PhysicsCase[] = [];
  const slopes = [
    { name: "45", objs: [object(289, 165, 15), object(1, 195, 15)] },
    { name: "22", objs: [object(291, 180, 15), object(1, 225, 15)] },
  ];
  for (const sl of slopes)
    for (const release of [90, 120, 150, 180, 240])
      out.push({
        name: `plat-slope${sl.name}-release${release}`,
        level: level({ mode: "cube", speed: 0, platformer: true }, sl.objs),
        ticks: 600,
        inputs: press(30, release, 3),
      });
  return out;
}

export const SUITES: Record<string, () => PhysicsCase[]> = {
  deaths,
  slopes: platformerSlopes,
  smoke,
  modes: modeMatrix,
};

/**
 * A real level played with a macro's inputs: the autoplayer's saved run or
 * furthest attempt, to see whether the game does what the port does with
 * the same presses. Runs to the macro's last input and `extra` steps on.
 */
export async function macroCase(levelId: number, macroPath: string, extra = 240, maxTicks = Infinity): Promise<PhysicsCase> {
  const { readFileSync, existsSync } = await import("node:fs");
  const { decodeLevelString } = await import("../../src/level/decode");
  const { LEVELS_DIR } = await import("../paths");
  const online = `test/levels/${levelId}.txt`;
  const raw = readFileSync(existsSync(online) ? online : `${LEVELS_DIR}/${levelId}.txt`, "latin1");
  const macro = JSON.parse(readFileSync(macroPath, "utf8")) as { inputs: { frame: number; button: number; player2: boolean; down: boolean }[] };
  const inputs: CaseInput[] = macro.inputs.map((e) => ({ tick: e.frame, down: e.down, button: e.button, p1: !e.player2 }));
  const last = inputs.length ? inputs[inputs.length - 1].tick : 0;
  const ticks = Math.min(last + extra, maxTicks);
  return { name: `level-${levelId}`, level: await decodeLevelString(raw), ticks, inputs: inputs.filter((i) => i.tick < ticks), levelId };
}
