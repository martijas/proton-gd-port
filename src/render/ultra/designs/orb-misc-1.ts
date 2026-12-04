import type { DesignSet } from "../style";

// Misc orbs: dash orbs (a ring with a big chevron), the drop orb, the green
// gravity-jump orb, the blue gravity orb, the spider orb and the teleport orb.
// Flat key colours, white outlines, one meaningful mark each.
export const designs: DesignSet = {
  // Green dash orb (1704): ring + right-pointing chevron.
  "dashRing_01_001.png": [
    { t: "circle", x: 59.5, y: 69, r: 55, fill: "none", line: 1.2 },
    { t: "poly", p: [8, 4, 32, 4, 133, 69, 32, 134, 8, 134, 8, 110, 74, 69, 8, 28], fill: "#14ff14" },
  ],
  // Pink dash orb (1751).
  "dashRing_02_001.png": [
    { t: "circle", x: 59.5, y: 69, r: 55, fill: "none", line: 1.2 },
    { t: "poly", p: [8, 4, 32, 4, 133, 69, 32, 134, 8, 134, 8, 110, 74, 69, 8, 28], fill: "#ff14dc" },
  ],
  // Black drop orb (1330): dark disc, white rim, dashed outer ring.
  "dropRing_01_001.png": [
    { t: "arc", x: 65, y: 65, r: 59, a0: -10, a1: 10, line: 1.5 },
    { t: "arc", x: 65, y: 65, r: 59, a0: 35, a1: 55, line: 1.5 },
    { t: "arc", x: 65, y: 65, r: 59, a0: 80, a1: 100, line: 1.5 },
    { t: "arc", x: 65, y: 65, r: 59, a0: 125, a1: 145, line: 1.5 },
    { t: "arc", x: 65, y: 65, r: 59, a0: 170, a1: 190, line: 1.5 },
    { t: "arc", x: 65, y: 65, r: 59, a0: 215, a1: 235, line: 1.5 },
    { t: "arc", x: 65, y: 65, r: 59, a0: 260, a1: 280, line: 1.5 },
    { t: "arc", x: 65, y: 65, r: 59, a0: 305, a1: 325, line: 1.5 },
    { t: "circle", x: 65, y: 65, r: 42, fill: "dark", line: 1.2 },
  ],
  "dropRing_01_extra_001.png": [
    { t: "circle", x: 17, y: 17, r: 13, fill: "light" },
  ],
  // Green gravity-jump orb (1022): green disc in a four-part ring.
  "gravJumpRing_01_001.png": [
    { t: "arc", x: 59, y: 59, r: 54, a0: 12, a1: 78, line: 1.4 },
    { t: "arc", x: 59, y: 59, r: 54, a0: 102, a1: 168, line: 1.4 },
    { t: "arc", x: 59, y: 59, r: 54, a0: 192, a1: 258, line: 1.4 },
    { t: "arc", x: 59, y: 59, r: 54, a0: 282, a1: 348, line: 1.4 },
    { t: "circle", x: 59, y: 59, r: 37, fill: "#4cff2a" },
  ],
  "gravJumpRing_01_extra_001.png": [
    { t: "circle", x: 24, y: 24, r: 16, fill: "none", line: 2.2 },
  ],
  // Blue gravity orb (84): cyan disc in a ring, up arrow drawn by the extra.
  "gravring_01_001.png": [
    { t: "circle", x: 60, y: 60, r: 55, fill: "none", line: 1.3 },
    { t: "circle", x: 60, y: 60, r: 42, fill: "#2affff" },
  ],
  "gravring_01_extra_001.png": [
    { t: "poly", p: [26, 3, 49, 41, 26, 32, 3, 41], fill: "light" },
  ],
  // Spider orb (3004): spiked ring, purple double arrow.
  "spiderRing_001.png": [
    { t: "poly", p: [78, 4, 94, 20, 62, 20], fill: "light" },
    { t: "poly", p: [152, 78, 136, 94, 136, 62], fill: "light" },
    { t: "poly", p: [78, 152, 62, 136, 94, 136], fill: "light" },
    { t: "poly", p: [4, 78, 20, 62, 20, 94], fill: "light" },
    { t: "circle", x: 78, y: 78, r: 59, fill: "none", line: 1.2 },
    { t: "poly", p: [78, 33, 111, 79, 97, 79, 114, 108, 42, 108, 59, 79, 45, 79], fill: "#e83cff" },
  ],
  // Teleport orb (3027): broken ring with dots and nubs, kite-shaped diamond in the middle.
  "teleportRing_001.png": [
    { t: "arc", x: 73, y: 73, r: 57, a0: -30, a1: 30, line: 1.7 },
    { t: "arc", x: 73, y: 73, r: 57, a0: 60, a1: 120, line: 1.7 },
    { t: "arc", x: 73, y: 73, r: 57, a0: 150, a1: 210, line: 1.7 },
    { t: "arc", x: 73, y: 73, r: 57, a0: 240, a1: 300, line: 1.7 },
    { t: "circle", x: 133, y: 73, r: 10, fill: "light", line: false },
    { t: "circle", x: 73, y: 133, r: 10, fill: "light", line: false },
    { t: "circle", x: 13, y: 73, r: 10, fill: "light", line: false },
    { t: "circle", x: 73, y: 13, r: 10, fill: "light", line: false },
    { t: "circle", x: 119, y: 27, r: 8, fill: "light", line: false },
    { t: "circle", x: 119, y: 119, r: 8, fill: "light", line: false },
    { t: "circle", x: 27, y: 119, r: 8, fill: "light", line: false },
    { t: "circle", x: 27, y: 27, r: 8, fill: "light", line: false },
    { t: "poly", p: [73, 29, 109, 82, 73, 114, 37, 82], fill: "none" },
  ],
  // Its detail colour, behind: the kite's fill.
  "teleportRing_color_001.png": [
    { t: "poly", p: [35, 1, 69, 50, 35, 80, 1, 50], fill: "light", line: false },
  ],
};
