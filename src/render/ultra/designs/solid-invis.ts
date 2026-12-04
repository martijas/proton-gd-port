import type { DesignSet } from "../style";

// Invisible blocks and planks: the original is only an outline (the level
// fades it in and out), so the redraw is the bare block outline with no body
// fill, traced along the block's bounds.
export const designs: DesignSet = {
  "invis_plank_01_001.png": [{ t: "rect", x: 3, y: 3, w: 115, h: 48, fill: "none" }],
  "invis_plank_01_small_001.png": [{ t: "rect", x: 3, y: 3, w: 55, h: 24, fill: "none" }],
  "invis_square_01_001.png": [{ t: "rect", x: 3, y: 3, w: 115, h: 114, fill: "none" }],
  "invis_square_01_small_001.png": [{ t: "rect", x: 3, y: 3, w: 55, h: 54, fill: "none" }],
};
