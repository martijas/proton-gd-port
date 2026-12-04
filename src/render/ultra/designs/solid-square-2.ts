import type { Design, DesignSet } from "../style";

// Square family, part 2.
//   - b_04..06: wavy "drip" slabs that tile side by side (b_04's right end
//     meets b_05/b_06's left end). A dark body hanging from a top edge, with
//     the white stroke along the top and the wavy lower edge.
//   - c_05 / d_05 / g_03: fills that sit behind an outline block, so they draw
//     no outer edge of their own: a dark square with its pyramid seams, a dark
//     cross with an inset panel, and a grey corner band around a dark square.
//   - f_*: brick blocks. A dark square with thin brick seams; the white edge
//     (a flat 6 px band) is drawn only on the sides the original frames.

const drip = (wave: string): Design => [
  { t: "path", d: `M0,0 L${wave.slice(1)} L120,0 Z`, fill: "dark", line: false },
  { t: "path", d: wave, fill: "none" },
  { t: "line", p: [0, 3, 120, 3] },
];

// The right half of b_04 and b_06 is the same ripple rising to the top corner.
const RIGHT_RISE = "C52,59 58,49 66,44 C72,39 78,37 84,38 C88,39 92,41 96,39 C104,35 112,22 120,3";

// Brick edges are flat white bands one stroke (6 px) wide, as in the outline
// blocks, so corners stay square and flush where tiles meet.
type Side = "top" | "left" | "right" | "bottom";
const BAND: Record<Side, Design[number]> = {
  top: { t: "rect", x: 0, y: 0, w: 120, h: 6, fill: "light", line: false },
  left: { t: "rect", x: 0, y: 0, w: 6, h: 120, fill: "light", line: false },
  right: { t: "rect", x: 114, y: 0, w: 6, h: 120, fill: "light", line: false },
  bottom: { t: "rect", x: 0, y: 114, w: 120, h: 6, fill: "light", line: false },
};

// Two courses: one long brick on top, two below split at x 78. The seams on
// the tile's right and bottom edges keep tiled bricks apart (the original
// puts half a seam on each side of every tile boundary).
const bricks = (edges: Side[]): Design => [
  { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "dark", line: false },
  { t: "line", p: [0, 54.5, 120, 54.5], line: 0.5 },
  { t: "line", p: [78, 54.5, 78, 120], line: 0.5 },
  { t: "line", p: [118.5, 0, 118.5, 54.5], line: 0.5 },
  { t: "line", p: [0, 118.5, 120, 118.5], line: 0.5 },
  ...edges.map((e) => BAND[e]),
];

export const designs: DesignSet = {
  "square_b_04_001.png": drip(`M0,49 C8,42 16,42 24,46 C32,51 38,59 45,59 ${RIGHT_RISE}`),
  "square_b_05_001.png": drip(
    "M0,3 C10,18 24,34 42,38 C52,40 58,33 66,33 C76,34 84,46 94,54 C100,59 106,59 111,57 C115,55 118,52 120,49",
  ),
  "square_b_06_001.png": drip(`M0,3 C6,22 14,42 24,50 C30,55 36,57 42,57 ${RIGHT_RISE.replace("C52,59", "C50,57")}`),

  // Behind a full outline: dark square with the two diagonal seams of its
  // pyramid faces.
  "square_c_05_001.png": [
    { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "dark", line: false },
    { t: "line", p: [0, 0, 120, 120], line: 0.5 },
    { t: "line", p: [120, 0, 0, 120], line: 0.5 },
  ],
  // Behind a light-square frame: dark cross (corners cut away) with an inset
  // panel.
  "square_d_05_001.png": [
    { t: "poly", p: [20, 0, 100, 0, 100, 20, 120, 20, 120, 100, 100, 100, 100, 120, 20, 120, 20, 100, 0, 100, 0, 20, 20, 20], fill: "dark", line: false },
    { t: "rect", x: 34, y: 34, w: 52, h: 52, fill: "none", line: 0.5 },
  ],

  "square_f_01_001.png": bricks(["top", "left", "right", "bottom"]),
  "square_f_02_001.png": bricks(["top"]),
  "square_f_03_001.png": bricks(["top", "left"]),
  "square_f_05_001.png": bricks([]),
  "square_f_06_001.png": bricks(["top", "left", "right"]),
  "square_f_07_001.png": bricks(["left", "right"]),

  // Behind a top-left outline: a grey band along the top and left around a
  // dark square.
  "square_g_03_001.png": [
    { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "mid", line: false },
    { t: "rect", x: 40, y: 40, w: 80, h: 80, fill: "dark", line: false },
  ],
};
