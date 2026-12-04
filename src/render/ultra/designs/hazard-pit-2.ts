import type { DesignSet } from "../style";

// Pit pieces, second set.
//
// pit_07_*: the battlement pit's filler pieces (a square, a staircase corner
// and a half-square wedge). Each white stroke sits just inside the original's
// silhouette, so the piece reads exactly as big. The square keeps its full
// outline (it is often used on its own); the corner and wedge stroke only
// their exposed edge so they join their neighbours without seams.
//
// pit_b_*: the shattered pits. A dark base with a jagged crown of spikes,
// running off the bottom edge where the original fades into the ground, with
// a handful of flat triangular shards flying above it. The shards are solid
// slivers (light, no stroke) so overlapping ones merge into one clean shape
// instead of a tangle of outlines; they paint first so the base's outline
// stays whole where they meet it.
export const designs: DesignSet = {
  "pit_07_2_001.png": [{ t: "rect", x: 3, y: 3, w: 25, h: 24 }],

  // Staircase corner: joins the low pit strip on the left and a full column
  // on the top right, so only the exposed stepped edge is stroked and the
  // body runs off the joining edges (as pit_07 does in hazard-pit-1).
  "pit_07_3_001.png": [
    {
      t: "poly",
      p: [93.5, -10, 131, -10, 131, 130, -10, 130, -10, 92.5, 31.7, 92.5, 53.6, 70.6, 38.1, 53.1, 54.1, 37.2, 71, 53.1, 93.5, 31.8],
      line: false,
    },
    { t: "line", p: [0, 92.5, 31.7, 92.5, 53.6, 70.6, 38.1, 53.1, 54.1, 37.2, 71, 53.1, 93.5, 31.8, 93.5, 0] },
  ],

  // Half-square wedge: a slope tile, so only the hypotenuse is stroked.
  "pit_07_4_001.png": [
    { t: "poly", p: [-10, 44.2, 44.2, -10, 40, 40], line: false },
    { t: "line", p: [2, 32.2, 32.2, 2] },
  ],

  "pit_b_01_001.png": [
    { t: "poly", p: [30, 24, 71, 3, 73, 15], fill: "light", line: false },
    { t: "poly", p: [71, 3, 84, 41, 96, 38], fill: "light", line: false },
    { t: "poly", p: [4, 33, 8, 87, 23, 86], fill: "light", line: false },
    { t: "poly", p: [3, 89, 58, 88, 58, 108], fill: "light", line: false },
    { t: "poly", p: [61, 51, 127, 29, 68, 74], fill: "light", line: false },
    { t: "poly", p: [164, 43, 155, 89, 168, 88], fill: "light", line: false },
    { t: "poly", p: [115, 94, 173, 89, 118, 112], fill: "light", line: false },
    { t: "poly", p: [155, 104, 163, 139, 173, 137], fill: "light", line: false },
    {
      t: "poly",
      p: [39, 203, 39, 139, 49, 120, 57, 133, 59, 56, 86, 129, 109, 60, 116, 126, 122, 113, 138, 133, 144, 113, 159, 143, 159, 203],
    },
  ],

  "pit_b_02_001.png": [
    { t: "poly", p: [40, 77, 83, 41, 93, 53], fill: "light", line: false },
    { t: "poly", p: [87, 41, 150, 79, 135, 104], fill: "light", line: false },
    { t: "poly", p: [38, 82, 52, 74, 58, 122], fill: "light", line: false },
    { t: "poly", p: [75, 94, 120, 83, 78, 107], fill: "light", line: false },
    { t: "poly", p: [18, 127, 55, 136, 53, 145], fill: "light", line: false },
    {
      t: "poly",
      p: [
        36, 225, 36, 162, 45, 143, 57, 156, 56, 134, 66, 146, 72, 100, 78, 144, 85, 138, 94, 100, 97, 138, 101, 96,
        112, 141, 149, 84, 139, 128, 147, 128, 137, 145, 151, 148, 174, 154, 153, 155, 155, 162, 155, 225,
      ],
    },
  ],

  "pit_b_03_001.png": [
    { t: "poly", p: [24, 22, 86, 51, 75, 71], fill: "light", line: false },
    { t: "poly", p: [4, 60, 16, 54, 39, 89], fill: "light", line: false },
    { t: "poly", p: [80, 3, 54, 33, 65, 38], fill: "light", line: false },
    { t: "poly", p: [80, 4, 119, 27, 78, 15], fill: "light", line: false },
    { t: "poly", p: [93, 54, 129, 51, 129, 62], fill: "light", line: false },
    { t: "poly", p: [130, 51, 146, 92, 134, 97], fill: "light", line: false },
    { t: "poly", p: [98, 111, 151, 93, 104, 131], fill: "light", line: false },
    {
      t: "poly",
      p: [24, 203, 24, 139, 31, 122, 38, 133, 38, 52, 56, 114, 85, 56, 81, 110, 91, 89, 103, 134, 112, 126, 120, 132, 125, 121, 130, 133, 136, 120, 144, 139, 144, 203],
    },
  ],

  "pit_b_04_001.png": [
    { t: "poly", p: [3, 46, 40, 3, 16, 58], fill: "light", line: false },
    { t: "poly", p: [43, 3, 85, 20, 38, 12], fill: "light", line: false },
    { t: "poly", p: [77, 19, 87, 21, 80, 57], fill: "light", line: false },
    { t: "poly", p: [54, 60, 80, 51, 82, 59], fill: "light", line: false },
    { t: "poly", p: [84, 61, 90, 42, 94, 59, 107, 64, 107, 72], fill: "light", line: false },
    { t: "poly", p: [134, 58, 123, 85, 133, 86], fill: "light", line: false },
    { t: "poly", p: [3, 48, 50, 90, 24, 91], fill: "light", line: false },
    {
      t: "poly",
      p: [20, 165, 20, 100, 24, 91, 50, 91, 51, 73, 63, 96, 74, 67, 81, 95, 99, 80, 103, 88, 107, 72, 114, 88, 132, 88, 146, 86, 132, 94, 139, 102, 139, 165],
    },
  ],
};
