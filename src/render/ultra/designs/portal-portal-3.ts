import type { Design, DesignSet } from "../style";

// Portals 13-18: wave (660), robot (745), teleport in/out (747/749), spider
// (1331) and swing (1933). Each portal is a key-coloured ring with a dark
// frame behind it, a key-coloured half-disc in front, and a small dark mode
// glyph on the half-disc.

const WAVE = "#14c8ff";
const ROBOT = "#dcdcdc";
const SPIDER = "#7a2cff";
const SWING = "#ffe81e";
const TELE_IN = "#3cc4ff";
const TELE_OUT = "#ff9a1a";

/** The half-disc in front of a portal (86x132 region). */
function halfDisc(fill: `#${string}`): Design {
  return [{ t: "path", fill, d: "M 5 14 L 28 14 C 62 14 74 40 74 67 C 74 94 62 120 28 120 L 5 120 Z" }];
}

/** A side-on portal frame: dark curved body behind a key-coloured ring (134 wide, centre y 169). */
function frontRing(fill: `#${string}`, dy: number): Design {
  const y = (v: number) => Math.round((v + dy) * 10) / 10;
  return [
    { t: "path", d: `M 34 ${y(36)} L 106 ${y(36)} Q 154 ${y(168)} 106 ${y(300)} L 34 ${y(300)} Q 114 ${y(168)} 34 ${y(36)} Z` },
    { t: "path", fill, d: `M 6 ${y(34)} Q 86 ${y(168)} 6 ${y(302)} L 34 ${y(302)} Q 114 ${y(168)} 34 ${y(34)} Z` },
    { t: "circle", fill, x: 60, y: y(16), r: 9 },
    { t: "circle", fill, x: 60, y: y(320), r: 9 },
  ];
}

/** The teleport portal's side view (154x360): dark crescent behind a key-coloured ring. */
function teleRing(fill: `#${string}`): Design {
  return [
    { t: "path", d: "M 34 44 Q 76 40 104 64 Q 150 104 150 180 Q 150 256 104 296 Q 76 320 36 316 Q 118 180 34 44 Z" },
    { t: "path", fill, d: "M 6 44 Q 92 180 8 316 L 36 316 Q 118 180 34 44 Z" },
    { t: "circle", fill, x: 24, y: 18, r: 10 },
    { t: "circle", fill, x: 24, y: 342, r: 10 },
  ];
}

export const designs: DesignSet = {
  // Wave
  "portal_13_extra_001.png": halfDisc(WAVE),
  "portal_13_extra_2_001.png": [{ t: "poly", p: [6, 5, 50, 22, 6, 39, 18, 22] }],
  "portal_13_front_001.png": frontRing(WAVE, 0),
  // Robot
  "portal_14_extra_001.png": halfDisc(ROBOT),
  "portal_14_extra_2_001.png": [
    { t: "poly", p: [15, 31, 27, 31, 40, 47, 15, 47] },
    { t: "rect", x: 5, y: 5, w: 38, h: 27, r: 2 },
  ],
  "portal_14_front_001.png": frontRing(ROBOT, 0),
  // Teleport in / out
  "portal_15_front_001.png": teleRing(TELE_IN),
  "portal_16_front_001.png": teleRing(TELE_OUT),
  // Spider
  "portal_17_extra_001.png": halfDisc(SPIDER),
  "portal_17_extra_2_001.png": [
    { t: "poly", p: [4, 37, 12, 22, 20, 22, 14, 37] },
    { t: "poly", p: [22, 37, 26, 22, 34, 22, 32, 37] },
    { t: "poly", p: [44, 37, 40, 22, 48, 22, 54, 37] },
    { t: "rect", x: 7, y: 4, w: 46, h: 22, r: 6 },
  ],
  "portal_17_front_001.png": frontRing(SPIDER, 0),
  // Swing
  "portal_18_extra_001.png": halfDisc(SWING),
};
