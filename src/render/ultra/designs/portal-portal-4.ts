import type { DesignSet } from "../style";

// Swing portal (18) and gravity-toggle portal (19): a dark rim band with a
// key-coloured crescent on its open side, plus their small front pieces.
// Same yellow as the swing portal's half-disc (portal-portal-3 SWING).
const YELLOW = "#ffe81e";
const GREEN = "#1fee2a";

export const designs: DesignSet = {
  // Swing glyph: a dark disc with the standard stroke, like the other
  // portals' glyphs (portal-portal-3) sit on their half-discs.
  "portal_18_extra_2_001.png": [{ t: "circle", x: 29, y: 25, r: 19.5 }],
  // Swing portal: dark band bowing right, yellow crescent along its inner
  // edge, four yellow studs. No ribbing, as on the other portals' rings.
  "portal_18_front_001.png": [
    {
      t: "path",
      d: "M36,40 L104,40 Q156,169 96,302 L22,302 Q96,170 36,40 Z",
    },
    {
      t: "path",
      d: "M6,38 Q78,170 12,302 L22,302 Q96,170 36,40 Z",
      fill: YELLOW,
    },
    { t: "circle", x: 59, y: 16, r: 10, fill: YELLOW },
    { t: "circle", x: 108, y: 104, r: 11, fill: YELLOW },
    { t: "circle", x: 108, y: 232, r: 11, fill: YELLOW },
    { t: "circle", x: 59, y: 324, r: 10, fill: YELLOW },
  ],
  // Gravity-toggle portal: green half-disc in front of the ring.
  "portal_19_extra_001.png": [
    {
      t: "path",
      d: "M4,14 L20,14 C48.7,14 72,37.3 72,66 C72,94.7 48.7,118 20,118 L4,118 Z",
      fill: GREEN,
    },
  ],
  // Up-and-down arrows: two dark triangles with the standard stroke, like
  // the other portals' glyphs.
  "portal_19_extra_2_001.png": [
    { t: "poly", p: [25, 7, 44, 26, 6, 26] },
    { t: "poly", p: [6, 36, 44, 36, 25, 55] },
  ],
  // Gravity-toggle portal: dark stepped band, green crescent on its inner edge.
  "portal_19_front_001.png": [
    {
      t: "path",
      d:
        "M16,10 L36,10 L36,18 L52,18 L52,30 L66,30 L66,47 L75,47 L75,72 L84,72 L84,104 L89,104 " +
        "L89,134 L91.5,134 L91.5,197 L84,197 L84,226 L76,226 L76,252 L67,252 L67,270 L52,270 " +
        "L52,281 L36,281 L36,290 L14,290 Q99,151 16,10 Z",
    },
    {
      t: "path",
      d: "M3,12 L3,28 Q79,150 3,272 L3,288 L14,290 Q99,151 16,10 Z",
      fill: GREEN,
    },
  ],
};
