import type { Design, DesignSet } from "../style";

// Gravity (01 down / 02 up) and mode (03 cube / 04 ship) portals: a flat
// key-colour crescent on a dark frame, a key-colour half-disc behind it and a
// small white sign (arrow, square, ship) that says what the portal does. The
// sign sits on a dark backing so it still reads on yellow and green.

const BLUE = "#22c0ff";
const YELLOW = "#ffe030";
const GREEN = "#28ff3c";
const PINK = "#ff44ff";

/** The half-disc that fills the portal's mouth (86x132). */
function mouth(key: `#${string}`): Design {
  return [{ t: "path", d: "M6 12 L22 12 C52 12 76 36 76 66 C76 96 52 120 22 120 L6 120 Z", fill: key }];
}

/** The slim gravity-portal ring (96x302): a dark toothless frame and a key-colour crescent. */
function slimFront(key: `#${string}`): Design {
  return [
    { t: "path", d: "M10 8 L34 12 Q142 151 34 290 L10 294 Q100 151 10 8 Z" },
    { t: "path", d: "M10 8 Q100 151 10 294 L5 282 Q70 151 5 20 Z", fill: key },
  ];
}

/** The wide mode-portal ring (134x340): a dark drum, a key-colour crescent and four key-colour studs. */
function wideFront(key: `#${string}`): Design {
  return [
    { t: "path", d: "M20 30 L108 34 Q140 170 108 304 L20 308 Q106 169 20 30 Z" },
    { t: "path", d: "M20 30 Q106 169 20 308 L9 294 Q66 169 9 44 Z", fill: key },
    { t: "circle", x: 57, y: 17, r: 11, fill: key },
    { t: "circle", x: 103, y: 103, r: 11, fill: key },
    { t: "circle", x: 103, y: 233, r: 11, fill: key },
    { t: "circle", x: 58, y: 321, r: 11, fill: key },
  ];
}

export const designs: DesignSet = {
  // Gravity down: blue, arrow pointing down.
  "portal_01_extra_001.png": mouth(BLUE),
  "portal_01_extra_2_001.png": [
    { t: "poly", p: [0.5, 2, 26, 11.5, 51.5, 2, 26, 43.5], line: false },
    { t: "poly", p: [5, 6, 26, 16, 47, 6, 26, 39], fill: "light", line: false },
  ],
  "portal_01_front_001.png": slimFront(BLUE),

  // Gravity up: yellow, arrow pointing up.
  "portal_02_extra_001.png": mouth(YELLOW),
  "portal_02_extra_2_001.png": [
    { t: "poly", p: [26, 0.5, 51.5, 42, 26, 32.5, 0.5, 42], line: false },
    { t: "poly", p: [26, 5, 47, 38, 26, 28, 5, 38], fill: "light", line: false },
  ],
  "portal_02_front_001.png": slimFront(YELLOW),

  // Cube mode: green, a square.
  "portal_03_extra_001.png": mouth(GREEN),
  "portal_03_extra_2_001.png": [
    { t: "rect", x: 1, y: 1, w: 40, h: 40, r: 5, line: false },
    { t: "rect", x: 6, y: 6, w: 30, h: 30, fill: "light", line: false },
  ],
  "portal_03_front_001.png": wideFront(GREEN),

  // Ship mode: pink, a simple ship side view.
  "portal_04_extra_001.png": mouth(PINK),
  "portal_04_extra_2_001.png": [
    { t: "poly", p: [1, 12, 10, 12, 12, 1, 27, 1, 29, 12, 43, 12, 55, 19, 55, 29, 43, 36, 1, 36], line: false },
    { t: "poly", p: [5, 16, 14, 16, 16, 5, 23, 5, 25, 16, 42, 16, 51, 21, 51, 27, 42, 32, 5, 32], fill: "light", line: false },
  ],
  "portal_04_front_001.png": wideFront(PINK),
};
