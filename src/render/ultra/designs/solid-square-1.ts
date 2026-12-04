import type { DesignSet, Shape } from "../style";

// Grid blocks (square_02..08): a dark 120x120 body split into a 3x3 grid by
// 6 px gaps at 36..42 and 78..84, with white edges on the sides that face out.
const BODY: Shape = { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "dark", line: false };
const GRID: Shape[] = [
  { t: "rect", x: 36, y: 0, w: 6, h: 120, fill: "mid", line: false },
  { t: "rect", x: 78, y: 0, w: 6, h: 120, fill: "mid", line: false },
  { t: "rect", x: 0, y: 36, w: 120, h: 6, fill: "mid", line: false },
  { t: "rect", x: 0, y: 78, w: 120, h: 6, fill: "mid", line: false },
];
const grid = (...edges: Shape[]): Shape[] => [BODY, ...GRID, ...edges];

// The wave blocks: a white top, a grey band along a wave, open below.
// square_b_01: one sine period every 60 px, crests at x = 15, 75. All three
// meet their region edges at the same heights (about 31 and 54) so they join.
const WAVE_UP = "M-15,40 C-4,40 4,23 15,23 C26,23 34,40 45,40 C56,40 64,23 75,23 C86,23 94,40 105,40 C116,40 124,23 135,23";
const WAVE_LO = "M-15,64 C-4,64 4,47 15,47 C26,47 34,64 45,64 C56,64 64,47 75,47 C86,47 94,64 105,64 C116,64 124,47 135,47";
const close = (d: string) => `${d} L135,-5 L-15,-5 Z`;

export const designs: DesignSet = {
  "square_01_001.png": [{ t: "rect", x: 3, y: 3, w: 114, h: 114 }],
  "square_01_small_001.png": [{ t: "rect", x: 3, y: 3, w: 54, h: 54, fill: "none" }],
  "square_01_small_color_001.png": [{ t: "rect", x: 0, y: 0, w: 58, h: 58, fill: "mid", line: false }],
  "square_02_001.png": grid({ t: "line", p: [0, 3, 120, 3] }),
  "square_03_001.png": grid({ t: "line", p: [3, 120, 3, 3, 120, 3] }),
  "square_04_001.png": grid({ t: "rect", x: 0, y: 0, w: 6, h: 6, fill: "light", line: false }),
  "square_06_001.png": grid({ t: "line", p: [3, 120, 3, 3, 117, 3, 117, 120] }),
  "square_07_001.png": grid({ t: "line", p: [3, 0, 3, 120] }, { t: "line", p: [117, 0, 117, 120] }),
  "square_08_001.png": grid({ t: "rect", x: 3, y: 3, w: 114, h: 114, fill: "none" }),
  "square_b_01_001.png": [
    { t: "path", d: close(WAVE_LO), fill: "mid", line: false },
    { t: "path", d: close(WAVE_UP), fill: "light", line: false },
  ],
  "square_b_02_001.png": [
    { t: "path", d: "M120,54 C95,64 62,76 52,92 C48,99 46,110 53,120 L0,120 L0,0 L120,0 Z", fill: "mid", line: false },
    { t: "path", d: "M120,31 C90,43 50,56 30,78 C21,88 19,104 30,120 L0,120 L0,0 L120,0 Z", fill: "light", line: false },
  ],
  "square_b_03_001.png": [
    { t: "path", d: "M53,0 C56,2 58,5 58,8 L58,16 C54,26 46,34 34,40 C24,45 12,49 0,54 L0,0 Z", fill: "mid", line: false },
    { t: "path", d: "M31,0 C33,12 31,18 20,22 C12,25 5,28 0,30 L0,0 Z", fill: "light", line: false },
  ],
};
