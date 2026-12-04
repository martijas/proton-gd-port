import type { DesignSet } from "../style";

// The "H" block set: a white-framed cap whose lower half is a dark bucket,
// sometimes standing on a dark stem. Each is drawn as a dark stroked body, a
// thin line tracing the bucket, and a small grey slot on the stem.

/** The bucket line inside a cap that spans x0..x1 with a notch at n0..n1. */
function bucket(x0: number, x1: number, y: number, n0: number, n1: number, ny: number): number[] {
  return [x0, y, n0, y, n0, ny, n1, ny, n1, y, x1, y];
}

export const designs: DesignSet = {
  "square_h_06_001.png": [
    { t: "rect", x: 3, y: 3, w: 114, h: 114 },
    { t: "line", p: bucket(6, 114, 60, 18, 102, 102), line: 0.5 },
  ],
  "square_h_07_001.png": [
    { t: "rect", x: 3, y: 48, w: 48, h: 35, line: 0.5 },
    { t: "rect", x: 20, y: 65, w: 14, h: 11, fill: "mid", line: false },
    { t: "rect", x: 3, y: 3, w: 48, h: 48 },
    { t: "line", p: bucket(6, 48, 28, 20, 34, 37), line: 0.5 },
  ],
  "square_h_08_001.png": [
    { t: "rect", x: 33, y: 48, w: 54, h: 35, line: 0.5 },
    { t: "rect", x: 51, y: 65, w: 18, h: 11, fill: "mid", line: false },
    { t: "rect", x: 3, y: 3, w: 114, h: 48 },
    { t: "line", p: bucket(6, 114, 28, 19, 101, 37), line: 0.5 },
  ],
  "square_h_09_001.png": [
    { t: "rect", x: 3, y: 3, w: 80, h: 80, line: false },
    { t: "poly", p: [64, 3, 76, 3, 76, 76, 42, 76, 42, 65, 64, 65], fill: "mid", line: false },
    { t: "rect", x: 3, y: 65, w: 11, h: 11, fill: "mid", line: false },
    { t: "rect", x: 3, y: 3, w: 80, h: 80, fill: "none", line: 0.5 },
    { t: "rect", x: 22, y: 48, w: 10, h: 35, line: 0.5 },
    { t: "rect", x: 3, y: 3, w: 48, h: 48 },
    { t: "line", p: bucket(6, 48, 28, 20, 34, 37), line: 0.5 },
  ],
  "square_h_10_001.png": [
    { t: "rect", x: 3, y: 48, w: 82, h: 35, line: 0.5 },
    { t: "rect", x: 19, y: 65, w: 50, h: 11, fill: "mid", line: false },
    { t: "rect", x: 3, y: 3, w: 82, h: 48 },
    { t: "line", p: bucket(6, 82, 28, 19, 69, 37), line: 0.5 },
  ],
};
