import type { DesignSet } from "../style";

// Plank slopes: a strip hung along the slope's surface (turned to the slope's
// angle), its top edge on the surface and its sloped sides on the slope's
// legs. The base layer is the strip's two long edges (the sides join the next
// block, so the original leaves them open); the colour layer is a flat grey
// fill between those edges.
export const designs: DesignSet = {
  // 1x1 slope: sides at 45 degrees (x = y - 1 and x = 170 - y).
  "plank_01_slope_01_001.png": [
    { t: "line", p: [2, 4.5, 168, 4.5] },
    { t: "line", p: [36, 37, 133, 37] },
  ],
  "plank_01_slope_01_color_001.png": [
    { t: "poly", p: [6.5, 7.5, 162.5, 7.5, 136, 34, 33, 34], fill: "mid", line: false },
  ],
  // 2x1 slope: left side x = 2y - 4, right side x = 268 - y/2.
  "plank_01_slope_02_001.png": [
    { t: "line", p: [2, 4.5, 267, 4.5] },
    { t: "line", p: [91, 46.5, 245, 46.5] },
  ],
  "plank_01_slope_02_color_001.png": [
    { t: "poly", p: [11, 7.5, 264.3, 7.5, 246.3, 43.5, 83, 43.5], fill: "mid", line: false },
  ],
};
