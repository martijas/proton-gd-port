import type { DesignSet } from "../style";

// Plain slopes (block004): one triangle, rise on the right, flush with the
// slope's bounds. 01 keeps the original's lighter tint ("mid"); b, c and d
// are the dark versions (their bevels and shading are dropped).
const tri1 = [3, 117, 117, 3, 117, 117];
const tri2 = [3, 117, 237, 3, 237, 117];

export const designs: DesignSet = {
  "block004_slope_01_001.png": [{ t: "poly", p: tri1, fill: "mid" }],
  "block004_slope_01b_001.png": [{ t: "poly", p: tri1 }],
  "block004_slope_01c_001.png": [{ t: "poly", p: tri1 }],
  "block004_slope_01d_001.png": [{ t: "poly", p: tri1 }],
  "block004_slope_02_001.png": [{ t: "poly", p: tri2, fill: "mid" }],
  "block004_slope_02b_001.png": [{ t: "poly", p: tri2 }],
  "block004_slope_02c_001.png": [{ t: "poly", p: tri2 }],
  "block004_slope_02d_001.png": [{ t: "poly", p: tri2 }],
  // Brick slopes (block009b): the body carries the mortar lines, on the
  // original's rows (y 32.5, 62.5, 92.5) and joints, so the bricks carry on
  // into the brick blocks beside them; slivers at the right edge are left
  // out. The colour layer fills each brick face in its own colour, set back
  // inside the white lines (shifted by the colour frame's region offset).
  "block009b_slope_01_001.png": [
    { t: "poly", p: [3, 117, 117, 3, 117, 117] },
    { t: "path", fill: "none", d: "M87.5 32.5H117M57.5 62.5H117M27.5 92.5H117M82.5 37.5V62.5M59.5 62.5V92.5M36.5 92.5V117M82.5 92.5V117" },
  ],
  "block009b_slope_01_color_001.png": [
    { t: "poly", p: [52, 32.5, 73, 32.5, 73, 50.5, 50.5, 50.5, 50.5, 34], fill: "mid", line: false },
    { t: "poly", p: [27.5, 62.5, 73, 62.5, 73, 80.5, 27.5, 80.5], fill: "mid", line: false },
    { t: "poly", p: [4.5, 92.5, 38.5, 92.5, 38.5, 105, 4.5, 105], fill: "mid", line: false },
    { t: "poly", p: [50.5, 92.5, 73, 92.5, 73, 105, 50.5, 105], fill: "mid", line: false },
  ],
  "block009b_slope_02_001.png": [
    { t: "poly", p: [3, 117, 237, 3, 237, 117] },
    { t: "path", fill: "none", d: "M176.4 32.5H237M114.9 62.5H237M53.3 92.5H237M156.5 42.2V62.5M202.5 32.5V62.5M105.5 67.1V92.5M133.5 62.5V92.5M179.5 62.5V92.5M36.5 100.7V117M82.5 92.5V117M156.5 92.5V117M202.5 92.5V117" },
  ],
  "block009b_slope_02_color_001.png": [
    { t: "poly", p: [193, 8.6, 193, 22.5, 164.5, 22.5], fill: "mid", line: false },
    { t: "poly", p: [139.8, 34.5, 158.5, 34.5, 158.5, 52.5, 124.5, 52.5, 124.5, 42], fill: "mid", line: false },
    { t: "poly", p: [170.5, 34.5, 193, 34.5, 193, 52.5, 170.5, 52.5], fill: "mid", line: false },
    { t: "poly", p: [61.5, 72.7, 61.5, 82.5, 41.3, 82.5], fill: "mid", line: false },
    { t: "poly", p: [78.3, 64.5, 89.5, 64.5, 89.5, 82.5, 73.5, 82.5, 73.5, 66.8], fill: "mid", line: false },
    { t: "poly", p: [101.5, 64.5, 135.5, 64.5, 135.5, 82.5, 101.5, 82.5], fill: "mid", line: false },
    { t: "poly", p: [147.5, 64.5, 193, 64.5, 193, 82.5, 147.5, 82.5], fill: "mid", line: false },
    { t: "poly", p: [16.7, 94.5, 38.5, 94.5, 38.5, 107, 4.5, 107, 4.5, 100.4], fill: "mid", line: false },
    { t: "poly", p: [50.5, 94.5, 112.5, 94.5, 112.5, 107, 50.5, 107], fill: "mid", line: false },
    { t: "poly", p: [124.5, 94.5, 158.5, 94.5, 158.5, 107, 124.5, 107], fill: "mid", line: false },
    { t: "poly", p: [170.5, 94.5, 193, 94.5, 193, 107, 170.5, 107], fill: "mid", line: false },
  ],
};
