import type { DesignSet } from "../style";

// Invisible slopes' dashed edges: flat white dashes (tinted by the channel),
// no stroke, at the original dash positions so they meet the slope's
// outline corners exactly.
const dash = (x0: number, x1: number, y: number, h: number) =>
  ({ t: "rect", x: x0, y, w: x1 - x0, h, fill: "light", line: false }) as const;

export const designs: DesignSet = {
  "invisibleOutline_02_001.png": [
    dash(0, 26, 1, 7),
    dash(42, 69, 1, 7),
    dash(86, 112, 1, 7),
    dash(128, 154, 1, 7),
  ],
  "invisibleOutline_03_001.png": [
    dash(1, 25, 1, 6),
    dash(39, 63, 1, 6),
    dash(78, 101, 1, 6),
    dash(116, 140, 1, 6),
    dash(154, 178, 1, 6),
    dash(192, 216, 1, 6),
    dash(231, 254, 1, 6),
  ],
  "invisibleOutline_b_02_001.png": [
    dash(0, 35, 2, 12),
    dash(57, 92, 2, 12),
    dash(115, 150, 2, 12),
  ],
  "invisibleOutline_b_03_001.png": [
    dash(0, 41, 2, 12),
    dash(67, 107, 2, 12),
    dash(133, 174, 2, 12),
    dash(200, 240, 2, 12),
  ],
};
