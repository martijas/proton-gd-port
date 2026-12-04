import type { DesignSet, Design } from "../style";

// Brick-pattern colour layer of the lightsquare_05 tiles: a dark body with
// the bricks drawn as thin outlines (one long brick on top, two below,
// staggered). Sits behind the tile's outline frame, so it fills edge to edge.
const bricks: Design = [
  { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "dark", line: false },
  { t: "rect", x: 12, y: 4, w: 96, h: 47, fill: "none", line: 0.5 },
  { t: "rect", x: -10, y: 62, w: 80, h: 47, fill: "none", line: 0.5 },
  { t: "rect", x: 88, y: 62, w: 42, h: 47, fill: "none", line: 0.5 },
];

export const designs: DesignSet = {
  "lightsquare_05_03_color_001.png": bricks,
  // Corner nub that closes the outline where two edges meet.
  "lightsquare_05_04_001.png": [{ t: "rect", x: 0, y: 0, w: 6, h: 6, fill: "light", line: false }],
  "lightsquare_05_04_color_001.png": bricks,
  // Outline on top, left and right; the bottom stays open to join the tile below.
  "lightsquare_05_06_001.png": [{ t: "line", p: [3, 124, 3, 3, 117, 3, 117, 124] }],
  // Left and right edges only, for a tile joined above and below.
  "lightsquare_05_07_001.png": [
    { t: "line", p: [3, -4, 3, 124] },
    { t: "line", p: [117, -4, 117, 124] },
  ],
};
