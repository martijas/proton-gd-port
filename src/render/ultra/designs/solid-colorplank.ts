import type { DesignSet } from "../style";

// Colour plank: a white-rimmed slab whose inside is its second colour. The
// base is the outline only; the colour layer behind fills the inside.
export const designs: DesignSet = {
  "colorPlank_01_001.png": [{ t: "rect", x: 3, y: 3, w: 114, h: 48, fill: "none" }],
  "colorPlank_01_color_001.png": [{ t: "rect", x: 0, y: 0, w: 110, h: 44, fill: "mid", line: false }],
  "colorPlank_01_small_001.png": [{ t: "rect", x: 3, y: 3, w: 54, h: 24, fill: "none" }],
  "colorPlank_01_small_color_001.png": [{ t: "rect", x: 0, y: 0, w: 50, h: 20, fill: "mid", line: false }],
};
