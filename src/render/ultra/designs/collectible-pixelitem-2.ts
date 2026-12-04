import type { DesignSet } from "../style";

// Pixel-art pickups (rocks, gems, a log, a fish): channel-tinted, so each is a
// dark body in its silhouette with the white outline, plus at most a facet
// line or two where the original's shading splits the shape.
export const designs: DesignSet = {
  // Round stone: a disc with a shading arc on its lower right.
  "pixelitem_013_001.png": [
    { t: "circle", x: 28, y: 28, r: 23.5 },
    { t: "arc", x: 28, y: 28, r: 15, a0: -10, a1: 110, line: 0.6 },
  ],
  // Slab: a thick slanted bar, square at the top-left and bottom-right.
  "pixelitem_014_001.png": [
    { t: "poly", p: [4.5, 4.5, 29, 4.5, 47.5, 23, 47.5, 35.5, 24.5, 35.5, 4.5, 15.5] },
  ],
  // Octagonal gem with a lower-right facet.
  "pixelitem_015_001.png": [
    { t: "poly", p: [20, 5, 32, 5, 47, 18, 47, 32, 30, 47, 22, 47, 5, 32, 5, 18] },
    { t: "line", p: [26, 46, 28, 30, 46, 27], line: 0.6 },
  ],
  // Tall gem, pointed top and bottom, with a lower-right facet.
  "pixelitem_016_001.png": [
    { t: "poly", p: [20, 4.5, 28, 4.5, 43.5, 20, 43.5, 35, 28, 51.5, 20, 51.5, 4.5, 35, 4.5, 20] },
    { t: "line", p: [43, 32, 27, 32, 24, 51], line: 0.6 },
  ],
  // Rough rock with a split on its right side.
  "pixelitem_017_001.png": [
    { t: "poly", p: [17, 5, 33, 5, 51.5, 17, 51.5, 38, 36, 51.5, 22, 51.5, 4.5, 40, 4.5, 17] },
    { t: "line", p: [37, 13, 40, 27, 51, 27], line: 0.6 },
    { t: "line", p: [40, 27, 33, 43, 14, 43], line: 0.6 },
  ],
  // Block-shaped stone with its right side and base marked.
  "pixelitem_018_001.png": [
    { t: "rect", x: 4.5, y: 4.5, w: 39, h: 47, r: 6 },
    { t: "line", p: [35.5, 10, 35.5, 45, 10, 45], line: 0.6 },
  ],
  // Drop-shaped stone: narrow top, full width below, a facet down the right.
  "pixelitem_019_001.png": [
    { t: "path", d: "M20,4.5 L28,4.5 C36,10 43.5,18 43.5,28 L43.5,43 L36,51.5 L12,51.5 L4.5,43 L4.5,28 C4.5,18 12,10 20,4.5 Z" },
    { t: "line", p: [36.5, 27, 36.5, 43, 32, 50], line: 0.6 },
  ],
  // Cut gem: wide crown, pointed base, a facet down the right.
  "pixelitem_020_001.png": [
    { t: "poly", p: [20.5, 4.5, 43.5, 4.5, 59.5, 20, 59.5, 25, 35, 51.5, 29, 51.5, 4.5, 25, 4.5, 20] },
    { t: "line", p: [59, 24.5, 44, 24.5, 33, 50], line: 0.6 },
  ],
  // Leaping fish (abstract, no face): forked tail and back fin behind a
  // body, with one gill line.
  "pixelitem_021_001.png": [
    { t: "path", d: "M29,36 L4.5,41 Q13,47 9,58.5 L31,45 Z" },
    { t: "poly", p: [9, 6, 26, 6, 26, 27, 14, 29] },
    { t: "path", d: "M21,4.5 L54,4.5 Q59.5,4.5 59.5,10 L59.5,25 L44,41 L17,42.5 Z" },
    { t: "line", p: [47, 10, 43, 18, 47, 26], line: 0.6 },
  ],
  // Rubble: a big rock, a shard leaning on it and a small chip above.
  "pixelitem_022_001.png": [
    { t: "poly", p: [24, 22.5, 41, 22.5, 56.5, 38, 56.5, 54, 51, 60, 24, 60, 16.5, 53, 16.5, 31] },
    { t: "poly", p: [4.5, 12, 12, 4.5, 27.5, 4.5, 27.5, 20, 16, 31.5, 4.5, 31.5] },
    { t: "poly", p: [40, 8, 52.5, 8, 52.5, 20, 44, 20, 40, 15] },
  ],
  // Log: a diagonal cylinder with its cut end showing at the lower left.
  "pixelitem_023_001.png": [
    { t: "ellipse", x: 42.7, y: 15.3, rx: 6, ry: 16.3, rot: -45 },
    { t: "poly", p: [3.8, 31.2, 31.2, 3.8, 54.2, 26.8, 26.8, 54.2], line: false },
    { t: "line", p: [3.8, 31.2, 31.2, 3.8] },
    { t: "line", p: [26.8, 54.2, 54.2, 26.8] },
    { t: "ellipse", x: 15.3, y: 42.7, rx: 6, ry: 16.3, rot: -45, fill: "mid" },
  ],
  // Egg-shaped stone.
  "pixelitem_024_001.png": [
    { t: "path", d: "M16,4.5 L32,4.5 C40,8 43.5,14 43.5,24 L43.5,38 C43.5,44 40,47.5 34,47.5 L14,47.5 C8,47.5 4.5,44 4.5,38 L4.5,24 C4.5,14 8,8 16,4.5 Z" },
  ],
};
