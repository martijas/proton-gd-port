import type { DesignSet } from "../style";

// Blade traps are drawn as left halves; the game mirrors each frame about the
// object's centre (the region's right edge), so shapes run past that edge and
// are clipped there — no stroke on the seam.
export const designs: DesignSet = {
  // Bracket with an arrowhead, round a centre block. Centre at (78,56).
  "bladeTrap01_001.png": [
    {
      t: "poly",
      p: [78, 3, 64, 18, 40, 18, 40, 32.5, 3.5, 56, 40, 79.5, 40, 94, 64, 94, 78, 109, 92, 94, 92, 84, 51, 84, 51, 28, 92, 28, 92, 18],
    },
    { t: "rect", x: 62, y: 39, w: 32, h: 34 },
  ],
  // The ring between bracket and block (behind), in the detail colour.
  "bladeTrap01_color_001.png": [
    { t: "poly", p: [0, 0, 34, 0, 34, 13, 14, 13, 14, 45, 34, 45, 34, 58, 0, 58], fill: "mid", line: false },
  ],
  // Eight-point star (narrow spikes on a round body) with a round hole and a core disc. Centre at (57,57).
  "bladeTrap02_001.png": [
    {
      t: "path",
      rule: "evenodd",
      d:
        "M 57 3 L 66.1 20.6 L 76.3 24.9 L 95.2 18.8 L 89.1 37.7 L 93.4 47.9 L 111 57 L 93.4 66.1 L 89.1 76.3 " +
        "L 95.2 95.2 L 76.3 89.1 L 66.1 93.4 L 57 111 L 47.9 93.4 L 37.7 89.1 L 18.8 95.2 L 24.9 76.3 L 20.6 66.1 " +
        "L 3 57 L 20.6 47.9 L 24.9 37.7 L 18.8 18.8 L 37.7 24.9 L 47.9 20.6 Z " +
        "M 84 57 C 84 71.9 71.9 84 57 84 C 42.1 84 30 71.9 30 57 C 30 42.1 42.1 30 57 30 C 71.9 30 84 42.1 84 57 Z",
    },
    { t: "circle", x: 57, y: 57, r: 15 },
  ],
  "bladeTrap02_color_001.png": [
    {
      t: "path",
      rule: "evenodd",
      fill: "mid",
      line: false,
      d:
        "M 58 29 C 58 45 45 58 29 58 C 13 58 0 45 0 29 C 0 13 13 0 29 0 C 45 0 58 13 58 29 Z " +
        "M 43 29 C 43 36.7 36.7 43 29 43 C 21.3 43 15 36.7 15 29 C 15 21.3 21.3 15 29 15 C 36.7 15 43 21.3 43 29 Z",
    },
  ],
  // Hollow triangle round a small solid one. Centre at (49,49).
  "bladeTrap03_001.png": [
    { t: "path", rule: "evenodd", d: "M 49 4 L 5 82.5 L 93 82.5 Z M 49 23 L 20.8 72 L 77.2 72 Z" },
    { t: "poly", p: [49, 43, 38.7, 61, 59.3, 61] },
  ],
  "bladeTrap03_color_001.png": [
    { t: "poly", p: [31, 1, 1.5, 52, 60.5, 52], fill: "mid", line: false },
  ],
};
