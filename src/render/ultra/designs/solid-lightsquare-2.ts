import type { Design, DesignSet } from "../style";

// Light-square blocks: a white edge band (main, channel B) over a colour
// layer behind it (channel D). The main frames are only the edges that show
// (they join with neighbouring blocks), drawn as the standard stroke running
// along the block bounds; fill "none" so the colour layer shows through.

/** The 3x3 tiled colour layer: dark grout with nine flat light tiles. */
const TILES: Design = [
  { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "dark", line: false },
  ...[0, 43, 83].flatMap((x, i) =>
    [0, 43, 83].map((y, j) => ({
      t: "rect" as const,
      x,
      y,
      w: i === 1 ? 34 : 37,
      h: j === 1 ? 34 : 37,
      fill: "light" as const,
      line: false,
    })),
  ),
];

/** A corner nub the width of the edge band. */
const NUB = (x: number): Design[number] => ({ t: "rect", x, y: 0, w: 6, h: 6, fill: "light", line: false });

export const designs: DesignSet = {
  "lightsquare_02_03_color_001.png": TILES,
  // Inner-corner nub at the top-left.
  "lightsquare_02_04_001.png": [NUB(0)],
  "lightsquare_02_04_color_001.png": TILES,
  // Top, left and right edges.
  // Drawn as a flat 6px band (the stroke's width) so the outer corners stay
  // square and meet neighbouring blocks without a notch.
  "lightsquare_02_06_001.png": [{ t: "path", d: "M0 120 V0 H120 V120 H114 V6 H6 V120 Z", fill: "light", line: false }],
  "lightsquare_02_06_color_001.png": TILES,
  // Left and right edges.
  "lightsquare_02_07_001.png": [
    { t: "line", p: [3, 0, 3, 120] },
    { t: "line", p: [117, 0, 117, 120] },
  ],
  "lightsquare_02_07_color_001.png": TILES,
  // Inner-corner nubs at both top corners.
  "lightsquare_02_08_001.png": [NUB(0), NUB(114)],
  "lightsquare_02_08_color_001.png": TILES,
  // All four edges.
  "lightsquare_03_01_001.png": [
    { t: "path", d: "M0 0 H120 V120 H0 Z M6 6 V114 H114 V6 Z", fill: "light", line: false, rule: "evenodd" },
  ],
  // Pyramid face: the lit top-left half over a mid base.
  "lightsquare_03_01_color_001.png": [
    { t: "rect", x: 0, y: 0, w: 120, h: 120, fill: "mid", line: false },
    { t: "poly", p: [0, 0, 120, 0, 60, 60, 0, 120], fill: "light", line: false },
  ],
  // Top edge.
  "lightsquare_03_02_001.png": [{ t: "line", p: [0, 3, 120, 3] }],
};
