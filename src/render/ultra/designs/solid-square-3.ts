import type { DesignSet } from "../style";

// square_g_*: fill patterns that sit behind a block outline (the outline
// frame draws the white edge). Each is a dark tile with its pattern kept as
// flat grey ("mid") blocks on a 40 px grid; no stroke, edges run to the
// region bounds so neighbouring tiles join.
//
// square_h_*: framed slab pieces. A white-stroked dark panel on top (with
// its recessed bar), and a dark brick course below with grey bricks.

const tile = { t: "rect", x: 0, y: 0, w: 120, h: 120, line: false } as const;
const grey = (x: number, y: number, w: number, h: number) =>
  ({ t: "rect", x, y, w, h, fill: "mid", line: false }) as const;

// Top framed panel of the 120x86 slabs and its recessed bar.
const panel = [
  { t: "rect", x: 3, y: 3, w: 114, h: 49 },
  grey(18, 19, 84, 17),
] as const;

export const designs: DesignSet = {
  // Grey top-left corner.
  "square_g_04_001.png": [tile, grey(0, 0, 40, 40)],
  // Grey top band.
  "square_g_05_001.png": [tile, grey(0, 0, 120, 40)],
  // Grey with a dark notch rising from the bottom middle.
  "square_g_06_001.png": [
    tile,
    { t: "poly", p: [0, 0, 120, 0, 120, 120, 80, 120, 80, 40, 40, 40, 40, 120, 0, 120], fill: "mid", line: false },
  ],
  // Grey sides, dark vertical band in the middle.
  "square_g_07_001.png": [tile, grey(0, 0, 40, 120), grey(80, 0, 40, 120)],
  // Grey top corners.
  "square_g_08_001.png": [tile, grey(0, 0, 40, 40), grey(80, 0, 40, 40)],
  // Grey with a dark centre square.
  "square_g_09_001.png": [
    tile,
    { t: "path", d: "M0 0H120V120H0Z M40 40V80H80V40Z", fill: "mid", line: false, rule: "evenodd" },
  ],
  // 3x3 checker: grey corners and centre.
  "square_g_10_001.png": [
    tile,
    grey(0, 0, 40, 40),
    grey(80, 0, 40, 40),
    grey(40, 40, 40, 40),
    grey(0, 80, 40, 40),
    grey(80, 80, 40, 40),
  ],

  // Slab, middle piece: two long bricks below.
  "square_h_01_001.png": [
    { t: "rect", x: 0, y: 52, w: 120, h: 33, line: false },
    grey(0, 65, 46, 11),
    grey(74, 65, 46, 11),
    ...panel,
  ],
  // Slab, short brick course that stops short of the right edge.
  "square_h_02_001.png": [
    { t: "rect", x: 0, y: 52, w: 86, h: 33, line: false },
    grey(0, 65, 20, 11),
    grey(49, 65, 19, 11),
    ...panel,
  ],
  // Slab, end piece: second brick stops before the right edge.
  "square_h_03_001.png": [
    { t: "rect", x: 0, y: 52, w: 120, h: 33, line: false },
    grey(0, 65, 46, 11),
    grey(74, 65, 28, 11),
    ...panel,
  ],
  // Corner block: framed L panel top-left, nested brick L bottom-right.
  "square_h_04_001.png": [
    { t: "poly", p: [54, 54, 120, 54, 120, 86, 84, 86, 84, 120, 54, 120], line: false },
    { t: "poly", p: [64, 66, 120, 66, 120, 78, 76, 78, 76, 120, 64, 120], fill: "mid", line: false },
    { t: "poly", p: [3, 3, 117, 3, 117, 51, 51, 51, 51, 117, 3, 117] },
    { t: "poly", p: [18, 19, 102, 19, 102, 36, 36, 36, 36, 102, 18, 102], fill: "mid", line: false },
  ],
  // Slab with a right-hand riser: bricks turn up the right edge.
  "square_h_05_001.png": [
    { t: "poly", p: [0, 52, 86, 52, 86, 0, 117, 0, 117, 85, 0, 85], line: false },
    grey(0, 65, 46, 11),
    { t: "poly", p: [74, 65, 96, 65, 96, 0, 108, 0, 108, 76, 74, 76], fill: "mid", line: false },
    { t: "rect", x: 3, y: 3, w: 80, h: 49 },
    grey(18, 19, 50, 17),
  ],
};
