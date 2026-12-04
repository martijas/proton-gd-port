import type { DesignSet } from "../style";

// Pixel-art wearable pickups (hats, helmets, masks, armour), redrawn as flat
// silhouettes: a dark body with the white outline, plus one or two openings.
export const designs: DesignSet = {
  // Pointed hat with a curled brim.
  "pixelitem_061_001.png": [
    { t: "path", d: "M14,47 Q20,26 32,18 Q44,10 55,3 Q46,22 49,47 Z", line: 0.75 },
    { t: "path", d: "M4,45 Q32,38 60,45 L57,56 Q32,59 7,56 Z", line: 0.75 },
    { t: "arc", x: 9, y: 39, r: 5, a0: 90, a1: 330, line: 0.75 },
    { t: "arc", x: 55, y: 39, r: 5, a0: 210, a1: 450, line: 0.75 },
  ],
  // Round helmet with a face opening.
  "pixelitem_062_001.png": [
    { t: "path", d: "M5,52 L5,22 Q6,3 24,3 Q42,3 43,22 L43,52 L34,52 L34,30 Q24,22 14,30 L14,52 Z", line: 0.75 },
  ],
  // Round helmet, guards flaring at the bottom.
  "pixelitem_063_001.png": [
    { t: "path", d: "M4,52 L6,22 Q7,3 24,3 Q41,3 42,22 L44,52 L35,52 L34,30 Q24,22 14,30 L13,52 Z", line: 0.75 },
    { t: "line", p: [24, 4, 24, 14], line: 0.6 },
  ],
  // Pointed helmet with long cheek guards.
  "pixelitem_064_001.png": [
    { t: "path", d: "M28,3 L44,20 L46,46 L53,56 L39,56 L38,32 Q28,25 18,32 L17,56 L3,56 L10,46 L12,20 Z", line: 0.75 },
  ],
  // Mask narrowing to a point, slanted eye holes.
  "pixelitem_065_001.png": [
    { t: "path", d: "M5,10 Q24,0 43,10 L44,30 L34,42 L28,53 L20,53 L14,42 L4,30 Z", line: 0.75 },
    { t: "poly", p: [10, 23, 21, 26, 21, 34, 14, 31], line: 0.5 },
    { t: "poly", p: [38, 23, 27, 26, 27, 34, 34, 31], line: 0.5 },
  ],
  // Rounded mask with two eye slots and breathing holes.
  "pixelitem_066_001.png": [
    { t: "path", d: "M6,14 Q24,0 42,14 L43,36 Q42,51 30,57 L18,57 Q6,51 5,36 Z", line: 0.75 },
    { t: "rect", x: 10, y: 21, w: 11, h: 7, line: 0.5 },
    { t: "rect", x: 27, y: 21, w: 11, h: 7, line: 0.5 },
    { t: "circle", x: 14, y: 40, r: 2.5, fill: "light", line: false },
    { t: "circle", x: 24, y: 44, r: 2.5, fill: "light", line: false },
    { t: "circle", x: 34, y: 40, r: 2.5, fill: "light", line: false },
  ],
  // Mask with a flat brow and a small crest on top.
  "pixelitem_067_001.png": [
    { t: "path", d: "M19,4 L29,4 L29,9 L40,9 L44,14 L44,38 Q42,54 30,61 L18,61 Q6,54 4,38 L4,14 L8,9 L19,9 Z", line: 0.75 },
    { t: "rect", x: 10, y: 25, w: 11, h: 7, line: 0.5 },
    { t: "rect", x: 27, y: 25, w: 11, h: 7, line: 0.5 },
    { t: "circle", x: 14, y: 44, r: 2.5, fill: "light", line: false },
    { t: "circle", x: 24, y: 48, r: 2.5, fill: "light", line: false },
    { t: "circle", x: 34, y: 44, r: 2.5, fill: "light", line: false },
  ],
  // Wide crested mask with notched jaw.
  "pixelitem_068_001.png": [
    { t: "path", d: "M10,10 L20,6 L28,3 L36,6 L46,10 L52,22 L52,48 L44,57 L36,57 L34,47 L22,47 L20,57 L12,57 L4,48 L4,22 Z", line: 0.75 },
    { t: "ellipse", x: 17, y: 26, rx: 6, ry: 4, line: 0.5 },
    { t: "ellipse", x: 39, y: 26, rx: 6, ry: 4, line: 0.5 },
  ],
  // Horned mask with a tall crest.
  "pixelitem_069_001.png": [
    { t: "path", d: "M28,3 L36,10 L50,5 L53,12 L46,22 L52,36 L48,56 L40,60 L36,45 L28,41 L20,45 L16,60 L8,56 L4,36 L10,22 L3,12 L6,5 L20,10 Z", line: 0.75 },
    { t: "poly", p: [10, 26, 23, 28, 22, 34, 13, 33], line: 0.5 },
    { t: "poly", p: [46, 26, 33, 28, 34, 34, 43, 33], line: 0.5 },
  ],
  // Robe with shoulders and a centre panel.
  "pixelitem_070_001.png": [
    { t: "path", d: "M18,3 L38,3 L48,10 L52,20 L46,30 L48,48 L40,56 L34,56 L32,50 L24,50 L22,56 L16,56 L8,48 L10,30 L4,20 L8,10 Z", line: 0.75 },
    { t: "rect", x: 22, y: 12, w: 12, h: 34, fill: "mid", line: 0.6 },
  ],
  // Armour with big layered shoulder plates.
  "pixelitem_071_001.png": [
    { t: "path", d: "M22,3 L42,3 L52,10 L61,14 L58,26 L50,30 L52,34 L61,40 L58,52 L48,52 L44,61 L20,61 L16,52 L6,52 L3,40 L12,34 L14,30 L6,26 L3,14 L12,10 Z", line: 0.75 },
    { t: "rect", x: 26, y: 12, w: 12, h: 40, fill: "mid", line: 0.6 },
  ],
  // Breastplate with horned shoulders and a belt.
  "pixelitem_072_001.png": [
    { t: "path", d: "M8,5 L22,10 L42,10 L56,5 L61,18 L50,26 L46,44 L50,57 L14,57 L18,44 L14,26 L3,18 Z", line: 0.75 },
    { t: "rect", x: 27, y: 12, w: 10, h: 8, line: 0.5 },
    { t: "line", p: [18, 47, 46, 47], line: 0.6 },
  ],
};
