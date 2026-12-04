import type { DesignSet } from "../style";

// Ground-spike and ground-wave strips laid along slopes. They tile end to end
// and sit on the slope's surface, so the body is a dark fill with no outline
// on its joining ends or base; only the jagged (or wavy) top edge carries the
// white stroke. As with the flat pits, that stroke runs INSET below the
// original edge so the strip looks exactly as tall as the original art.

const P01_1_TOP = [
  0, 33, 19, 14, 20, 26, 44, 9, 45, 28, 61, 20, 67, 26, 96, 4, 97, 26, 122, 10,
  123, 28, 140, 17, 146, 27, 165, 18, 170, 30,
];
const P01_2_TOP = [
  0, 39, 13, 20, 20, 33, 44.5, 4, 48, 33, 62, 21, 68, 32, 78, 24, 83, 34, 105,
  9, 106.5, 36, 122, 22, 125, 40, 139, 31, 147, 41, 166, 24, 170, 44, 183, 30,
  189, 43, 215, 16, 220, 44, 232, 31, 237, 42, 249, 37, 252, 48, 266, 31, 269,
  49,
];
const P04_1_TOP =
  "M0,6 C5,4 8,4 14.5,4 C24,4 34,14 43,14 C52,14 62,4 71,4 C80,4 90,14 100,14 " +
  "C109,14 118,4 127.5,4 C137,4 147,14 156,14 C163,14 167,11.5 171,8.5";
const P04_2_TOP =
  "M2,7 C6,4 9,4 15,4 C25,4 35,15 44,15 C53,15 60,7 69,7 C79,7 89,18 98,18 " +
  "C107,18 115,10 124,10 C133,10 143,21 152,21 C161,21 168,13 177,13 C186,13 196,24 205,24 " +
  "C214,24 221,16 230,16 C239,16 249,27 259,27 C264,27 267,25 270,23";

export const designs: DesignSet = {
  "pit_01_slope_01_001.png": [
    { t: "poly", p: [...P01_1_TOP, 170, 39.5, 0, 39.5], line: false },
    { t: "line", p: P01_1_TOP },
  ],
  "pit_01_slope_02_001.png": [
    { t: "poly", p: [...P01_2_TOP, 269, 60.5, 0, 45.5], line: false },
    { t: "line", p: P01_2_TOP },
  ],
  "pit_04_slope_01_001.png": [
    { t: "path", d: P04_1_TOP + " L171,36.5 L0,36.5 Z", line: false },
    { t: "path", d: P04_1_TOP, fill: "none" },
  ],
  "pit_04_slope_02_001.png": [
    { t: "path", d: P04_2_TOP + " L270,50.5 L2,35.5 Z", line: false },
    { t: "path", d: P04_2_TOP, fill: "none" },
  ],
};
