import type { DesignSet, Shape } from "../style";

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** A gear outline: `teeth` square-ish teeth between radius `ri` and `ro`. */
function gear(cx: number, cy: number, ri: number, ro: number, teeth: number, half: number): Shape {
  const p: number[] = [];
  const step = 360 / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step - 90;
    for (const [da, r] of [[-step / 2 + half, ri], [-half, ro], [half, ro], [step / 2 - half, ri]] as const) {
      const rad = ((a + da) * Math.PI) / 180;
      p.push(r1(cx + r * Math.cos(rad)), r1(cy + r * Math.sin(rad)));
    }
  }
  return { t: "poly", p };
}

/** A plus sign centred on (cx, cy): arms reach `len` out, `w` half-width. */
function plus(cx: number, cy: number, len: number, w: number): number[] {
  return [
    cx - w, cy - len, cx + w, cy - len, cx + w, cy - w, cx + len, cy - w,
    cx + len, cy + w, cx + w, cy + w, cx + w, cy + len, cx - w, cy + len,
    cx - w, cy + w, cx - len, cy + w, cx - len, cy - w, cx - w, cy - w,
  ];
}

export const designs: DesignSet = {
  // Curled shell: a coiled disc on a low body.
  "pixelitem_037_001.png": [
    { t: "path", d: "M18,6 Q4,20 6,42 L8,56 L46,54 L52,44 L30,42 Q20,30 24,12 Z" },
    { t: "circle", x: 45, y: 20, r: 16 },
    { t: "circle", x: 45, y: 20, r: 7, fill: "none", line: 0.7 },
  ],
  // Up arrow.
  "pixelitem_038_001.png": [
    { t: "poly", p: [28, 4, 53, 26, 53, 31, 44, 31, 44, 60, 12, 60, 12, 31, 3, 31, 3, 26] },
    { t: "line", p: [12, 50, 44, 50], line: 0.6 },
  ],
  // Down arrow.
  "pixelitem_039_001.png": [
    { t: "poly", p: [10, 4, 38, 4, 38, 34, 45, 34, 45, 40, 24, 61, 3, 40, 3, 34, 10, 34] },
  ],
  // Lightning bolt.
  "pixelitem_040_001.png": [
    { t: "poly", p: [8, 4, 53, 4, 30, 27, 52, 30, 27, 61, 24, 47, 5, 46] },
  ],
  // No-entry sign: ring with a diagonal bar.
  "pixelitem_041_001.png": [
    { t: "circle", x: 32, y: 32, r: 28.5 },
    { t: "circle", x: 32, y: 32, r: 18 },
    { t: "poly", p: [16.4, 21.6, 21.6, 16.4, 47.6, 42.4, 42.4, 47.6], fill: "light", line: false },
  ],
  // Gear with a square hole.
  "pixelitem_042_001.png": [
    gear(32, 32, 23, 29, 8, 8),
    { t: "rect", x: 23, y: 23, w: 18, h: 18 },
  ],
  // Plus.
  "pixelitem_043_001.png": [
    { t: "poly", p: plus(32, 32, 29, 10) },
  ],
  // Plus with four small sparkle pluses.
  "pixelitem_044_001.png": [
    { t: "poly", p: plus(32, 32, 17, 6) },
    { t: "poly", p: plus(10, 10, 7, 2.5), fill: "light", line: false },
    { t: "poly", p: plus(54, 10, 7, 2.5), fill: "light", line: false },
    { t: "poly", p: plus(10, 54, 7, 2.5), fill: "light", line: false },
    { t: "poly", p: plus(54, 54, 7, 2.5), fill: "light", line: false },
  ],
  // Three drops: one large, two small.
  "pixelitem_045_001.png": [
    { t: "path", d: "M32,21 C40,24 45,34 44,40 C43,47 38,49 32,49 C26,49 21,47 20,40 C19,34 24,24 32,21 Z" },
    { t: "path", d: "M10,3 C14,5 16,11 16,14 C16,17 13,18 10,18 C7,18 4,17 4,14 C4,11 6,5 10,3 Z", line: 0.6 },
    { t: "path", d: "M54,3 C58,5 60,11 60,14 C60,17 57,18 54,18 C51,18 48,17 48,14 C48,11 50,5 54,3 Z", line: 0.6 },
  ],
  // Gift box: two bow loops, a lid and a box, with a light ribbon down both.
  "pixelitem_046_001.png": [
    { t: "path", d: "M30,14 C24,4 14,0 11,6 C9,11 18,14 30,14 Z" },
    { t: "path", d: "M30,14 C36,4 46,0 49,6 C51,11 42,14 30,14 Z" },
    { t: "rect", x: 7, y: 33, w: 46, h: 27 },
    { t: "rect", x: 3, y: 14, w: 54, h: 19 },
    { t: "rect", x: 26, y: 17, w: 8, h: 13, fill: "light", line: false },
    { t: "rect", x: 26, y: 36, w: 8, h: 21, fill: "light", line: false },
  ],
  // Treasure chest.
  "pixelitem_047_001.png": [
    { t: "rect", x: 3, y: 24, w: 50, h: 21 },
    { t: "rect", x: 3, y: 4, w: 50, h: 20, r: 6 },
    { t: "rect", x: 23, y: 19, w: 10, h: 11, fill: "light", line: 0.5 },
  ],
  // Chest plate: a V neckline, a centre seam and a belt line.
  "pixelitem_048_001.png": [
    { t: "poly", p: [11, 4, 21, 4, 28, 11, 35, 4, 45, 4, 53, 11, 53, 57, 3, 57, 3, 11] },
    { t: "line", p: [28, 11, 28, 57], line: 0.6 },
    { t: "line", p: [3, 42, 53, 42], line: 0.6 },
  ],
};
