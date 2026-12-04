import type { DesignSet } from "../style";

// Coins: flat key-coloured discs with a white rim and one simple mark.
export const designs: DesignSet = {
  // Secret coin: gold disc, inner ring, five-pointed star.
  "secretCoin_01_001.png": [
    { t: "circle", x: 80, y: 80, r: 76, fill: "#ffc400" },
    { t: "circle", x: 80, y: 80, r: 57, fill: "none", line: 0.6 },
    {
      t: "poly",
      p: [80, 42, 90, 68.2, 118, 69.6, 96.2, 87.3, 103.5, 114.4, 80, 99, 56.5, 114.4, 63.8, 87.3, 42, 69.6, 70, 68.2],
      fill: "#c06a00",
    },
  ],

  // User coin: silver disc, inner ring, an angular "C".
  "secretCoin_2_01_001.png": [
    { t: "circle", x: 80, y: 80, r: 76, fill: "#b8b8b8" },
    { t: "circle", x: 80, y: 80, r: 57, fill: "none", line: 0.6 },
    { t: "poly", p: [108, 50, 64, 50, 50, 64, 50, 96, 64, 110, 108, 110, 108, 90, 72, 90, 72, 70, 108, 70], fill: "#6a6a6a" },
  ],

  // Small coin: dark disc with the white rim (channel B).
  "smallCoin_01_001.png": [{ t: "circle", x: 42, y: 42, r: 38 }],

  // Its colour layer (channel D, in front): a light face inset inside the
  // base's rim, with a ring marking the face.
  "smallCoin_01_color_001.png": [
    { t: "circle", x: 38, y: 38, r: 28, fill: "light", line: false },
    { t: "circle", x: 38, y: 38, r: 18, fill: "mid", line: false },
  ],

  // Shine: left out.
  "smallCoin_01_highlight_001.png": [],
};
