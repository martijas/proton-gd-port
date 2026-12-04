import type { DesignSet } from "../style";

// Spin blades (ids 1619, 1620): one curved arm of the spinning blade — a
// scythe-like crescent on a shaft, with a ring hub at the object's centre and
// round holes through the blade. The base is a dark body with the white stroke
// and the holes cut through it; the colour layer sits behind and fills those
// holes with the object's second colour.
//
// Sizes: the outline is the original silhouette inset by half the stroke, so
// the outer edge of the white stroke lies on the original's edge (the blade
// looks exactly as big as before), and each hole is the original hole grown by
// half the stroke, so the hole that shows is the original's size. The hub ring
// is thin enough that its two strokes meet into one solid white ring.
export const designs: DesignSet = {
  // Centre (147,152); hub ring (outer r 29, hole r 17 at the stroke's edges)
  // runs off the bottom edge where the other arms complete it.
  "spinBlade01_001.png": [
    {
      t: "path",
      rule: "evenodd",
      d:
        "M 7.7,91.4 C 55,13.4 113.8,3 141,3 L 159,3 L 159,12.5 L 186.9,31.7 L 159,50.4 L 159,128.9 " +
        "C 169.5,134.4 175,146.3 172.3,157.9 C 169.6,169.5 159.5,177.7 147.6,178 " +
        "C 135.7,178.3 125.2,170.4 122,159 C 118.8,147.6 123.7,135.4 134,129.5 " +
        "L 134,59 L 100,59 C 94.1,59 48.2,62.2 7.7,91.4 Z " +
        "M 153.3,30.9 C 153.3,39.8 146,47.1 137.1,47.1 C 128.2,47.1 120.9,39.8 120.9,30.9 C 120.9,22 128.2,14.7 137.1,14.7 C 146,14.7 153.3,22 153.3,30.9 Z " +
        "M 106.7,37 C 106.7,43.8 101.2,49.3 94.4,49.3 C 87.6,49.3 82.1,43.8 82.1,37 C 82.1,30.2 87.6,24.7 94.4,24.7 C 101.2,24.7 106.7,30.2 106.7,37 Z " +
        "M 70.1,49.9 C 70.1,55.1 65.8,59.4 60.6,59.4 C 55.4,59.4 51.1,55.1 51.1,49.9 C 51.1,44.7 55.4,40.4 60.6,40.4 C 65.8,40.4 70.1,44.7 70.1,49.9 Z " +
        "M 167,152 C 167,163 158,172 147,172 C 136,172 127,163 127,152 C 127,141 136,132 147,132 C 158,132 167,141 167,152 Z",
    },
  ],
  // Behind the base; centre (94,136), i.e. base coords minus (53,16). Each
  // disc is the base's hole (as it shows) plus 2 px, so no gap opens under
  // the hole's stroke.
  "spinBlade01_color_001.png": [
    { t: "circle", x: 84.1, y: 14.9, r: 15.2, fill: "light", line: false },
    { t: "circle", x: 41.4, y: 21, r: 11.3, fill: "light", line: false },
    { t: "circle", x: 7.6, y: 33.9, r: 8.5, fill: "light", line: false },
    { t: "circle", x: 94, y: 136, r: 19, fill: "light", line: false },
  ],
  // Centre (98,100); hub ring (outer r 24, hole r 13.3) is whole here.
  "spinBlade02_001.png": [
    {
      t: "path",
      rule: "evenodd",
      d:
        "M 4.2,68.4 C 4.7,67.4 31.2,3 93,3 L 105,3 L 105,9.4 L 115.9,18.5 L 105,27.6 L 105,80.2 " +
        "C 114.6,83.6 120.4,93.5 118.7,103.6 C 117,113.6 108.2,121 98,121 " +
        "C 87.8,121 79,113.6 77.3,103.6 C 75.6,93.5 81.4,83.6 91,80.2 " +
        "L 91,35 L 72,35 C 62.9,35.5 35.2,34.3 4.2,68.4 Z " +
        "M 103.2,18.3 C 103.2,25 97.8,30.4 91.1,30.4 C 84.4,30.4 79,25 79,18.3 C 79,11.6 84.4,6.2 91.1,6.2 C 97.8,6.2 103.2,11.6 103.2,18.3 Z " +
        "M 72.2,23 C 72.2,28 68.1,32.1 63.1,32.1 C 58.1,32.1 54,28 54,23 C 54,18 58.1,13.9 63.1,13.9 C 68.1,13.9 72.2,18 72.2,23 Z " +
        "M 114.3,100 C 114.3,109 107,116.3 98,116.3 C 89,116.3 81.7,109 81.7,100 C 81.7,91 89,83.7 98,83.7 C 107,83.7 114.3,91 114.3,100 Z",
    },
  ],
  // Behind the base; centre (42,92), i.e. base coords minus (56,8).
  "spinBlade02_color_001.png": [
    { t: "circle", x: 35.1, y: 10.3, r: 11.1, fill: "light", line: false },
    { t: "circle", x: 7.1, y: 15, r: 8.1, fill: "light", line: false },
    { t: "circle", x: 42, y: 92, r: 15.3, fill: "light", line: false },
  ],
};
