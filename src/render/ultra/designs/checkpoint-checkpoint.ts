import type { DesignSet } from "../style";

// Checkpoint (2063): a tall diamond with a green heart, and the three shards
// it breaks into. Shards keep the dark body + white edge with a grey facet.
export const designs: DesignSet = {
  "checkpoint_01_001.png": [
    { t: "poly", p: [34, 3, 65, 63, 34, 123, 3, 63] },
    { t: "poly", p: [34, 21, 54, 63, 34, 105, 14, 63], fill: "#00ff00", line: false },
  ],
  "checkpoint_d_01_001.png": [
    { t: "poly", p: [30.5, 3.5, 25.5, 50, 34.5, 66, 30, 108.5, 3.5, 56] },
    { t: "poly", p: [25.5, 22, 20.5, 52, 28.5, 65, 27.5, 90, 10.5, 56], fill: "mid", line: false },
  ],
  "checkpoint_d_02_001.png": [
    { t: "poly", p: [7.5, 3.5, 13, 4.5, 37, 60, 28.5, 72.5, 5, 43] },
    { t: "poly", p: [11, 14, 31, 59, 26, 65, 9, 41], fill: "mid", line: false },
  ],
  "checkpoint_d_03_001.png": [
    { t: "poly", p: [9, 3.5, 13, 3.5, 24.5, 20, 7, 56.5, 5, 54] },
    { t: "poly", p: [11.5, 12, 19.5, 20.5, 9, 45], fill: "mid", line: false },
  ],
};
