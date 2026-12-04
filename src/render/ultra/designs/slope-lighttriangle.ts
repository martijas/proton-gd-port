import type { DesignSet } from "../style";

// Slope colour layers: the detail-colour fill that sits BEHIND the slope's
// blockOutline frame (which carries the white stroke). Flat light/mid fills
// only, no stroke of their own; every edge follows the original's slope line
// so the fill meets the outline exactly.
//
//   01  plain fill of the slope
//   02  tile grid (gaps left open, as in the original)
//   03  pyramid facets: a mid lower facet on a light face
//   04  light frame bars around a mid slope face
//   05  bricks: light bricks on mid mortar

export const designs: DesignSet = {
  // 01 — the slope, filled.
  "lighttriangle_01_02_color_001.png": [
    { t: "poly", p: [0, 120, 120, 0, 120, 120], fill: "light", line: false },
  ],
  "lighttriangle_01_04_color_001.png": [
    { t: "poly", p: [0, 120, 240, 0, 240, 120], fill: "light", line: false },
  ],

  // 02 — 3x3 tile grid (36 px tiles, 6 px gaps), cut by the slope.
  "lighttriangle_02_02_color_001.png": [
    { t: "poly", p: [84, 36, 120, 0, 120, 36], fill: "light", line: false },
    { t: "poly", p: [42, 78, 78, 42, 78, 78], fill: "light", line: false },
    { t: "rect", x: 84, y: 42, w: 36, h: 36, fill: "light", line: false },
    { t: "poly", p: [0, 120, 36, 84, 36, 120], fill: "light", line: false },
    { t: "rect", x: 42, y: 84, w: 36, h: 36, fill: "light", line: false },
    { t: "rect", x: 84, y: 84, w: 36, h: 36, fill: "light", line: false },
  ],
  "lighttriangle_02_04_color_001.png": [
    { t: "poly", p: [168, 36, 198, 21, 198, 36], fill: "light", line: false },
    { t: "poly", p: [204, 18, 240, 0, 240, 36, 204, 36], fill: "light", line: false },
    { t: "poly", p: [84, 78, 156, 42, 156, 78], fill: "light", line: false },
    { t: "rect", x: 162, y: 42, w: 36, h: 36, fill: "light", line: false },
    { t: "rect", x: 204, y: 42, w: 36, h: 36, fill: "light", line: false },
    { t: "poly", p: [0, 120, 36, 102, 36, 120], fill: "light", line: false },
    { t: "poly", p: [42, 99, 72, 84, 78, 84, 78, 120, 42, 120], fill: "light", line: false },
    { t: "rect", x: 84, y: 84, w: 72, h: 36, fill: "light", line: false },
    { t: "rect", x: 162, y: 84, w: 36, h: 36, fill: "light", line: false },
    { t: "rect", x: 204, y: 84, w: 36, h: 36, fill: "light", line: false },
  ],

  // 03 — pyramid facets.
  "lighttriangle_03_02_color_001.png": [
    { t: "poly", p: [0, 120, 120, 0, 120, 120], fill: "light", line: false },
    { t: "poly", p: [0, 120, 60, 60, 120, 120], fill: "mid", line: false },
  ],
  "lighttriangle_03_04_color_001.png": [
    { t: "poly", p: [0, 120, 240, 0, 240, 120], fill: "light", line: false },
    { t: "poly", p: [0, 120, 80, 80, 120, 120], fill: "mid", line: false },
    { t: "poly", p: [120, 120, 180, 60, 240, 120], fill: "mid", line: false },
  ],

  // 04 — light frame bars (right and bottom) around a mid slope face.
  "lighttriangle_04_02_color_001.png": [
    { t: "poly", p: [2, 82, 82, 2, 82, 82], fill: "mid", line: false },
    { t: "rect", x: 82, y: 2, w: 20, h: 80, fill: "light", line: false },
    { t: "rect", x: 2, y: 82, w: 80, h: 20, fill: "light", line: false },
  ],
  "lighttriangle_04_04_color_001.png": [
    // Slope edge y = 103.5 - x/2: 2.6 px inside blockOutline_17's band
    // (centre x + 2y = 212.8 here), so no sliver shows above the stroke.
    { t: "poly", p: [23, 92, 82, 62.5, 82, 92], fill: "mid", line: false },
    { t: "poly", p: [122, 42.5, 202, 2.5, 202, 92, 122, 92], fill: "mid", line: false },
    { t: "poly", p: [82, 62.5, 122, 42.5, 122, 92, 82, 92], fill: "light", line: false },
    { t: "rect", x: 202, y: 12, w: 20, h: 80, fill: "light", line: false },
    { t: "poly", p: [23, 92, 82, 92, 82, 112, 2, 112, 2, 102.5], fill: "light", line: false },
    { t: "rect", x: 122, y: 92, w: 80, h: 20, fill: "light", line: false },
  ],

  // 05 — light bricks on mid mortar.
  "lighttriangle_05_02_color_001.png": [
    { t: "poly", p: [0, 120, 120, 0, 120, 120], fill: "mid", line: false },
    { t: "poly", p: [70, 50, 110, 10, 110, 50], fill: "light", line: false },
    { t: "poly", p: [10, 110, 60, 60, 70, 60, 70, 110], fill: "light", line: false },
    { t: "rect", x: 87, y: 60, w: 33, h: 50, fill: "light", line: false },
  ],
  "lighttriangle_05_04_color_001.png": [
    { t: "poly", p: [0, 120, 240, 0, 240, 120], fill: "mid", line: false },
    { t: "poly", p: [140, 50, 230, 5, 230, 50], fill: "light", line: false },
    { t: "poly", p: [20, 110, 70, 85, 70, 110], fill: "light", line: false },
    { t: "poly", p: [87, 76.5, 120, 60, 190, 60, 190, 110, 87, 110], fill: "light", line: false },
    { t: "rect", x: 207, y: 60, w: 33, h: 50, fill: "light", line: false },
  ],
};
