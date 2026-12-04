import type { Design, DesignSet } from "../style";

// Light-square blocks: hollow solids, so only the white edge is drawn (no
// fill), matching the outline-block family. Each edge is a flat white band
// one stroke (6 px) wide, drawn as a filled shape rather than a stroked line
// so outer corners stay square and flush with the block bounds (round stroke
// joins would nick every corner and leave a gap where tiles meet). Edges that
// join a neighbouring tile run to the region's edge on purpose. The 02 set
// carries a colour layer behind the outline: a flat 3x3 grid of light tiles
// with see-through 6 px seams, as in the original.

const grid: Design = [
  {
    t: "path",
    d: [0, 42, 84]
      .flatMap((y) => [0, 42, 84].map((x) => `M${x} ${y}h36v36h-36Z`))
      .join(" "),
    fill: "light",
    line: false,
  },
];

const fullOutline: Design = [
  { t: "path", d: "M0 0H120V120H0Z M6 6V114H114V6Z", rule: "evenodd", fill: "light", line: false },
];
const topStrip: Design = [{ t: "rect", x: 0, y: 0, w: 120, h: 6, fill: "light", line: false }];
const topLeft: Design = [
  { t: "poly", p: [0, 0, 120, 0, 120, 6, 6, 6, 6, 120, 0, 120], fill: "light", line: false },
];

export const designs: DesignSet = {
  // Full square outline.
  "lightsquare_01_01_001.png": fullOutline,
  // Top edge strip.
  "lightsquare_01_02_001.png": topStrip,
  // Top and left edges.
  "lightsquare_01_03_001.png": topLeft,
  // Corner dot that fills an inside corner.
  "lightsquare_01_04_001.png": [{ t: "rect", x: 0, y: 0, w: 6, h: 6, fill: "light", line: false }],
  // Solid colour square.
  "lightsquare_01_05_color_001.png": [{ t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "light", line: false }],
  // Top, left and right edges (open bottom).
  "lightsquare_01_06_001.png": [
    { t: "poly", p: [0, 0, 120, 0, 120, 120, 114, 120, 114, 6, 6, 6, 6, 120, 0, 120], fill: "light", line: false },
  ],
  // Left and right edges.
  "lightsquare_01_07_001.png": [
    { t: "rect", x: 0, y: 0, w: 6, h: 120, fill: "light", line: false },
    { t: "rect", x: 114, y: 0, w: 6, h: 120, fill: "light", line: false },
  ],
  // Full square outline over the grid colour layer.
  "lightsquare_02_01_001.png": fullOutline,
  "lightsquare_02_01_color_001.png": grid,
  // Top edge strip over the grid colour layer.
  "lightsquare_02_02_001.png": topStrip,
  "lightsquare_02_02_color_001.png": grid,
  // Top and left edges.
  "lightsquare_02_03_001.png": topLeft,
};
