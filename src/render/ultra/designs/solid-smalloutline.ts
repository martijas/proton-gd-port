import type { DesignSet } from "../style";
// Small (half-block) outline pieces: hollow solids, so only the white edge is
// drawn, as a stroke-wide light band (square outer corners, no round-join
// nicks); edges that join a neighbouring tile run off the region on purpose.
export const designs: DesignSet = {
  // Top edge strip.
  "smallOutline_01_001.png": [{ t: "rect", x: 0, y: 0, w: 60, h: 6, fill: "light", line: false }],
  // Top and left edges.
  "smallOutline_02_001.png": [
    { t: "poly", p: [0, 0, 60, 0, 60, 6, 6, 6, 6, 60, 0, 60], fill: "light", line: false },
  ],
  // Top, left and right edges (open bottom).
  "smallOutline_03_001.png": [
    { t: "poly", p: [0, 0, 60, 0, 60, 60, 54, 60, 54, 6, 6, 6, 6, 60, 0, 60], fill: "light", line: false },
  ],
  // Left edge strip.
  "smallOutline_04_001.png": [{ t: "rect", x: 0, y: 0, w: 6, h: 60, fill: "light", line: false }],
};
