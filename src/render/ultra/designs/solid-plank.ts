import type { DesignSet } from "../style";

// Plank: a thin white-rimmed slab whose inside is its second colour. The base
// frames are the rim only (the middle and end pieces leave open the sides
// where planks join); the colour layer behind fills the inside.
export const designs: DesignSet = {
  "plank_01_001.png": [{ t: "rect", x: 3, y: 3, w: 114, h: 48, fill: "none" }],
  "plank_01_02_001.png": [
    { t: "line", p: [0, 3, 120, 3] },
    { t: "line", p: [0, 51, 120, 51] },
  ],
  "plank_01_03_001.png": [{ t: "line", p: [0, 3, 117, 3, 117, 51, 0, 51] }],
  "plank_01_color_001.png": [{ t: "rect", x: 0, y: 0, w: 116, h: 48, fill: "mid", line: false }],
  "plank_01_small_001.png": [{ t: "rect", x: 3, y: 3, w: 54, h: 24, fill: "none" }],
  "plank_01_small_color_001.png": [{ t: "rect", x: 0, y: 0, w: 58, h: 28, fill: "mid", line: false }],
};
