import type { DesignSet } from "../style";

// Collectible pickups (ct B): dark bodies with the white stroke the channel
// tints, plus one or two simple marks that say what each pickup is.
export const designs: DesignSet = {
  // Pixel heart: two lobes with a notch, stepping down to a point.
  "d_heart01_001.png": [
    {
      t: "poly",
      p: [3, 3, 43, 3, 43, 19, 51, 19, 51, 3, 91, 3, 91, 57, 74, 57, 74, 76, 58, 76, 58, 91, 36, 91, 36, 76, 20, 76, 20, 57, 3, 57],
    },
  ],

  // Key: shaft with one tooth, an eight-sided bow with an oval hole.
  "d_key01_001.png": [
    { t: "poly", p: [50, 27, 117, 27, 117, 53, 102, 53, 102, 69, 80, 69, 80, 53, 50, 53] },
    { t: "poly", p: [20, 3, 38, 3, 55, 12, 60, 26, 60, 58, 52, 72, 36, 81, 20, 81, 7, 70, 3, 56, 3, 28, 8, 14] },
    { t: "ellipse", x: 35, y: 40, rx: 9, ry: 16, fill: "none" },
  ],

  // Flask: rim, neck, flared body; the liquid is a grey fill inside.
  "d_potion01_001.png": [
    {
      t: "poly",
      p: [27, 7, 66, 7, 66, 17, 61, 18, 61, 30, 89, 70, 86, 91, 8, 91, 5, 70, 32, 30, 32, 18, 27, 17],
    },
    { t: "poly", p: [24, 50, 69, 50, 81, 68, 79, 84, 15, 84, 13, 68], fill: "mid", line: false },
  ],

  // Skull: cranium and jaw outline, two angled eye sockets, nose, tooth gaps.
  "d_skull01_001.png": [
    {
      t: "poly",
      p: [24, 12, 50, 4, 84, 10, 92, 28, 100, 32, 100, 60, 92, 78, 72, 84, 70, 104, 36, 104, 34, 86, 16, 84, 10, 74, 16, 64, 4, 44, 10, 30, 20, 24],
    },
    { t: "poly", p: [22, 49, 47, 62, 25, 66], fill: "mid", line: 0.8 },
    { t: "poly", p: [82, 49, 57, 62, 79, 66], fill: "mid", line: 0.8 },
    { t: "poly", p: [48, 74, 56, 74, 52, 80], fill: "none", line: 0.8 },
    { t: "line", p: [45, 92, 45, 104] },
    { t: "line", p: [54, 92, 54, 104] },
    { t: "line", p: [63, 92, 63, 104] },
  ],

  // Clock: round face, four hour marks, hands at four o'clock.
  "d_time01_001.png": [
    { t: "circle", x: 52, y: 52, r: 49 },
    { t: "circle", x: 52, y: 13, r: 3, fill: "light", line: false },
    { t: "circle", x: 52, y: 91, r: 3, fill: "light", line: false },
    { t: "circle", x: 13, y: 52, r: 3, fill: "light", line: false },
    { t: "circle", x: 91, y: 52, r: 3, fill: "light", line: false },
    { t: "line", p: [52, 24, 52, 52, 69, 69] },
  ],
};
