import type { Design, DesignSet } from "../style";

// Light-square blocks: hollow solids, so only the white edge is drawn (no
// fill, so the colour layer behind shows through), matching the other
// lightsquare families. Each edge is a flat white band one stroke (6 px) wide,
// drawn as a filled shape rather than a stroked line so outer corners stay
// square and flush with the block bounds (round stroke joins would nick the
// corners and leave gaps where tiles meet). Edges that join a neighbouring
// tile run to the region's edge on purpose.
//
// Colour layers (channel D, behind the edges) are flat light panels, as in
// the original's near-white art; the brick mortar is a mid-grey gap at the
// original's positions, so tiles line up with their neighbours.

const topLeft: Design = [
  { t: "poly", p: [0, 0, 120, 0, 120, 6, 6, 6, 6, 120, 0, 120], fill: "light", line: false },
];

const bricks: Design = [
  // Mortar everywhere, then the three bricks on top: one long brick in the
  // top row, and a staggered row below whose bricks wrap into the next tile.
  { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "mid", line: false },
  { t: "rect", x: 10, y: 0, w: 100, h: 50, fill: "light", line: false },
  { t: "rect", x: 0, y: 60, w: 71, h: 50, fill: "light", line: false },
  { t: "rect", x: 87, y: 60, w: 33, h: 50, fill: "light", line: false },
];

export const designs: DesignSet = {
  // Top and left edges.
  "lightsquare_03_03_001.png": topLeft,
  // Corner dot that fills an inside corner.
  "lightsquare_03_04_001.png": [{ t: "rect", x: 0, y: 0, w: 6, h: 6, fill: "light", line: false }],
  // Top, left and right edges (open bottom).
  "lightsquare_03_06_001.png": [
    { t: "poly", p: [0, 0, 120, 0, 120, 120, 114, 120, 114, 6, 6, 6, 6, 120, 0, 120], fill: "light", line: false },
  ],
  // Left and right edges.
  "lightsquare_03_07_001.png": [
    { t: "rect", x: 0, y: 0, w: 6, h: 120, fill: "light", line: false },
    { t: "rect", x: 114, y: 0, w: 6, h: 120, fill: "light", line: false },
  ],
  // Short top edge strip.
  "lightsquare_04_02_001.png": [{ t: "rect", x: 0, y: 0, w: 80, h: 6, fill: "light", line: false }],
  // Colour layer: a plus-shaped light panel (corners cut away) with a mid
  // inset square in the middle.
  "lightsquare_04_05_color_001.png": [
    {
      t: "poly",
      p: [20, 0, 100, 0, 100, 20, 120, 20, 120, 100, 100, 100, 100, 120, 20, 120, 20, 100, 0, 100, 0, 20, 20, 20],
      fill: "light",
      line: false,
    },
    { t: "rect", x: 35, y: 35, w: 50, h: 50, fill: "mid", line: false },
  ],
  // Short left edge strip.
  "lightsquare_04_sideLine_001.png": [{ t: "rect", x: 0, y: 0, w: 6, h: 80, fill: "light", line: false }],
  // Full square outline.
  "lightsquare_05_01_001.png": [
    { t: "path", d: "M0 0H120V120H0Z M6 6V114H114V6Z", rule: "evenodd", fill: "light", line: false },
  ],
  "lightsquare_05_01_color_001.png": bricks,
  // Top edge strip.
  "lightsquare_05_02_001.png": [{ t: "rect", x: 0, y: 0, w: 120, h: 6, fill: "light", line: false }],
  "lightsquare_05_02_color_001.png": bricks,
  // Top and left edges.
  "lightsquare_05_03_001.png": topLeft,
};
