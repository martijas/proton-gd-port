import type { DesignSet, Shape } from "../style";

// Slope fills. Each is the solid half of a slope block, drawn as a flat dark
// body that runs to the region's edges (neighbouring tiles join there). These
// frames always sit behind a blockOutline_14/15/16/17 (or 14new/15new) frame,
// which draws the white edge along the slope, so the fills carry no stroke of
// their own: a second line here would thicken the edge, spill it onto the air
// side of the hitbox, and show in the fill's colour next to the outline's.
// Texture (facets, bevels, brick shading) is gone; the grid set (a) keeps its
// tile gaps like the grid blocks in solid-square-1.

/** A 1x1 slope, 120x120 region, solid in the bottom-right (x + y >= 120). */
const BODY2: Shape = { t: "poly", p: [0, 120, 120, 0, 120, 120], line: false };
/** A 2x1 slope, 240x120 region, solid in the bottom-right (x + 2y >= 240). */
const BODY4: Shape = { t: "poly", p: [0, 120, 240, 0, 240, 120], line: false };

const gap = (p: number[]): Shape => ({ t: "poly", p, fill: "mid", line: false });

// Grid gaps (6 px, at 36..42 and 78..84 as in square_02..08), cut by the slope.
const GRID2: Shape[] = [
  gap([36, 84, 42, 78, 42, 120, 36, 120]),
  gap([78, 42, 84, 36, 84, 120, 78, 120]),
  gap([84, 36, 120, 36, 120, 42, 78, 42]),
  gap([42, 78, 120, 78, 120, 84, 36, 84]),
];
// The 2x1 grid: columns gap at 36, 78, 156 and 198; rows at 36 and 78.
const vgap4 = (x: number): Shape => gap([x, 120 - x / 2, x + 6, 117 - x / 2, x + 6, 120, x, 120]);
const hgap4 = (y: number): Shape => gap([240 - 2 * y, y, 240, y, 240, y + 6, 228 - 2 * y, y + 6]);
const GRID4: Shape[] = [vgap4(36), vgap4(78), vgap4(156), vgap4(198), hgap4(36), hgap4(78)];

export const designs: DesignSet = {
  "triangle_a_02_001.png": [BODY2, ...GRID2],
  "triangle_a_04_001.png": [BODY4, ...GRID4],
  // A light fringe that hangs under the slope: flat top, two scallops.
  "triangle_b_01_001.png": [
    {
      t: "path",
      fill: "light",
      line: false,
      d: "M0,0 L170,0 L140,30 C133,37 128,47 120,47 C109,47 101,30 90,30 C79,30 75,47 65,47 C54,47 46,30 35,30 L30,30 Z",
    },
  ],
  // The 2x1 fringe: a long 2:1 edge on the left, then two scallops.
  "triangle_b_02_001.png": [
    {
      t: "path",
      fill: "light",
      line: false,
      d: "M0,0 L269,0 L248,43 C244,52 232,63 220,63 C207,63 198,46 186,46 C174,46 165,63 152,63 C139,63 130,46 118,46 C110,46 104,51 100,51 Z",
    },
  ],
  "triangle_c_02_001.png": [BODY2],
  "triangle_c_04_001.png": [BODY4],
  // Region sits 18 px in from the untrimmed box's top-left; the slope is
  // x + y = 84 here. The original leaves a 20 px notch open at bottom-right.
  "triangle_d_02_001.png": [
    { t: "poly", p: [2, 82, 84, 0, 102, 0, 102, 82, 82, 82, 82, 102, 2, 102], line: false },
  ],
  // Region sits at (18, 8) inside the 240x120 box; the slope is x + 2y = 206.
  // Notches stay open as in the original: top-right, and two along the bottom.
  "triangle_d_04_001.png": [
    {
      t: "poly",
      p: [2, 102, 202, 2, 202, 12, 222, 12, 222, 92, 202, 92, 202, 112, 122, 112, 122, 92, 82, 92, 82, 112, 2, 112],
      line: false,
    },
  ],
  "triangle_f_02_001.png": [BODY2],
  "triangle_f_04_001.png": [BODY4],
  // The striped set keeps its one broad band along the slope.
  "triangle_g_02_001.png": [
    BODY2,
    { t: "poly", p: [0, 120, 120, 0, 120, 40, 40, 120], fill: "mid", line: false },
  ],
  "triangle_g_04_001.png": [
    BODY4,
    { t: "poly", p: [0, 120, 240, 0, 240, 40, 80, 120], fill: "mid", line: false },
  ],
};
