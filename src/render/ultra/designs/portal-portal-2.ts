import type { Design, DesignSet } from "../style";

// Portals drawn as flat key-colour crescents, chevrons and dots, each with a
// plain dark backing where the original has its dark rear frame.

const dot = (x: number, y: number, fill: `#${string}`): Design[number] => ({ t: "circle", x, y, r: 11, fill });

// Mirror portals (45, 46): three nested crescents with a dot at each tip.
function mirror(key: `#${string}`): Design {
  return [
    { t: "path", d: "M 120 94 Q 222 181 120 268 Q 174 181 120 94 Z" },
    { t: "path", d: "M 10 48 L 23 40 Q 112 181 23 322 L 10 314 Q 84 181 10 48 Z", fill: key },
    { t: "path", d: "M 65 74 L 77 68 Q 146 181 77 294 L 65 288 Q 126 181 65 74 Z", fill: key },
    { t: "path", d: "M 110 96 L 120 90 Q 174 181 120 272 L 110 266 Q 156 181 110 96 Z", fill: key },
    dot(20, 18, key), dot(70, 43, key), dot(120, 68, key),
    dot(120, 298, key), dot(70, 322, key), dot(20, 347, key),
  ];
}

// Ball / UFO portals (47, 111): a crescent in front of a dark rounded frame.
function gamemode(key: `#${string}`): Design {
  return [
    { t: "path", d: "M 30 34 L 88 34 Q 172 170 88 306 L 30 306 Q 90 170 30 34 Z" },
        { t: "path", d: "M 8 44 L 22 34 Q 112 170 26 306 L 12 300 Q 74 170 8 44 Z", fill: key },
    dot(58, 15, key), dot(104, 103, key), dot(104, 236, key), dot(58, 322, key),
  ];
}

// The half disc that sits in the middle of the ball / UFO portal.
function halfDisc(key: `#${string}`): Design {
  return [{ t: "path", d: "M 6 14 L 24 14 C 52.7 14 76 37.3 76 66 C 76 94.7 52.7 118 24 118 L 6 118 Z", fill: key }];
}

// Size portals (99, 101): one slim crescent over a dark backing.
function size(key: `#${string}`): Design {
  return [
    { t: "path", d: "M 34 36 Q 196 180 32 322 Q 150 180 34 36 Z" },
    { t: "path", d: "M 20 44 L 34 36 Q 150 180 32 322 L 18 314 Q 90 180 20 44 Z", fill: key },
    dot(25, 18, key), dot(25, 340, key),
  ];
}

// Dual portals (286, 287): a chevron over a dark backing chevron.
function dual(key: `#${string}`): Design {
  return [
    { t: "poly", p: [44, 40, 72, 40, 156, 183, 72, 326, 44, 326, 128, 183] },
    { t: "poly", p: [12, 50, 38, 36, 138, 183, 38, 330, 12, 316, 106, 183], fill: key },
    dot(52, 18, key), dot(52, 342, key),
  ];
}

const ball: Design = (() => {
  const p: number[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI / 2;
    const r = i % 2 ? 14 : 21;
    p.push(Math.round((26 + r * Math.cos(a)) * 10) / 10, Math.round((26 + r * Math.sin(a)) * 10) / 10);
  }
  return [{ t: "poly", p, fill: "light" }];
})();

const ufo: Design = [
  { t: "path", d: "M 9 30 C 9 2 43 2 43 30 Z", fill: "mid" },
  { t: "ellipse", x: 26, y: 34, rx: 22, ry: 8, fill: "light" },
];

export const designs: DesignSet = {
  "portal_05_front_001.png": mirror("#ff9900"),
  "portal_06_front_001.png": mirror("#00e5ff"),
  "portal_07_extra_001.png": halfDisc("#ff3300"),
  "portal_07_extra_2_001.png": ball,
  "portal_07_front_001.png": gamemode("#ff3300"),
  "portal_08_front_001.png": size("#00e000"),
  "portal_09_front_001.png": size("#ff40ff"),
  "portal_10_extra_001.png": halfDisc("#ffbb00"),
  "portal_10_extra_2_001.png": ufo,
  "portal_10_front_001.png": gamemode("#ffbb00"),
  "portal_11_front_001.png": dual("#ff9900"),
  "portal_12_front_001.png": dual("#00aaff"),
};
