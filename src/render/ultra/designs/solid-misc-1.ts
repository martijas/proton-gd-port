import type { DesignSet } from "../style";

// Odd solids: a fill layer, a brick block, a colour square, invisible-block
// dashes and two corner triangles.

/** A flat dash of the invisible blocks' edge: tinted by the channel, no stroke. */
const dash = (x0: number, x1: number, h: number) =>
  ({ t: "rect", x: x0, y: 0, w: x1 - x0, h, fill: "light", line: false }) as const;

export const designs: DesignSet = {
  // The fill behind an outline block: a flat square in the block's colour.
  "block005b_05_001.png": [{ t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "light", line: false }],

  // Brick block: the block outline with three courses of mortar as hairlines.
  "brick_02_001.png": [
    { t: "rect", x: 3, y: 3, w: 114, h: 114 },
    { t: "line", p: [3, 37.5, 117, 37.5], line: 0.5 },
    { t: "line", p: [3, 82.5, 117, 82.5], line: 0.5 },
    { t: "line", p: [60, 3, 60, 37.5], line: 0.5 },
    { t: "line", p: [60, 82.5, 60, 117], line: 0.5 },
    { t: "line", p: [28, 37.5, 28, 82.5], line: 0.5 },
    { t: "line", p: [92, 37.5, 92, 82.5], line: 0.5 },
  ],

  // Small colour square: a white rim; the colour layer behind fills it.
  "colorSquare_01_small_001.png": [{ t: "rect", x: 3, y: 3, w: 54, h: 54, fill: "none" }],
  "colorSquare_01_small_color_001.png": [{ t: "rect", x: 0, y: 0, w: 50, h: 50, fill: "light", line: false }],

  // Invisible blocks' edge dashes, at the original dash positions.
  "invisibleOutline_01_001.png": [dash(0, 25, 6), dash(40, 65, 6), dash(80, 105, 6)],
  "invisibleOutline_b_01_001.png": [dash(0, 37, 12), dash(60, 97, 12)],

  // Corner triangles: the right triangle in the region's top-left half, with a
  // band line parallel to the long edge and the small square in the corner.
  "triangle_h_square_01_001.png": [
    { t: "poly", p: [3, 3, 78.8, 3, 3, 78.8] },
    { t: "rect", x: 3, y: 3, w: 21, h: 21, fill: "mid", line: 0.5 },
    { t: "line", p: [47, 3, 3, 47], line: 0.5 },
  ],
  "triangle_h_square_02_001.png": [
    { t: "poly", p: [3, 3, 157.4, 3, 3, 81.1] },
    { t: "rect", x: 3, y: 3, w: 45, h: 23, fill: "mid", line: 0.5 },
    { t: "line", p: [100.1, 3, 3, 52.1], line: 0.5 },
  ],
};
