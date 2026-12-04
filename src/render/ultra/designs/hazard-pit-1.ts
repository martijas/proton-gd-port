import type { Design, DesignSet } from "../style";

// Pit fills: hazard strips that sit in a gap and tile side by side. Each is a
// dark body whose top edge carries the white stroke; the body runs off the
// left, right and bottom edges so neighbouring tiles join without seams.
// The stroke sits INSET below the original edge so the hazard looks exactly
// as tall as the original art.

/** A pit whose top edge is a polyline (left to right). */
function pitPoly(p: number[], w: number, h: number): Design {
  return [
    { t: "poly", p: [...p, w + 10, h + 10, -10, h + 10], line: false },
    { t: "line", p },
  ];
}

/** A pit whose top edge is an open SVG path (left to right, ending at x = endX). */
function pitPath(d: string, endX: number, w: number, h: number): Design {
  const x = Math.max(endX, w) + 10;
  return [
    { t: "path", d: `${d} L${x},${h + 10} L-20,${h + 10} Z`, line: false },
    { t: "path", d, fill: "none" },
  ];
}

// Jagged crags (pit_01 and its low version share the same skyline).
const CRAGS = [
  0, 51, 5.3, 45.8, 11, 33.4, 19.8, 48.1, 34.5, 5, 47.4, 43.8, 56.5, 29.6, 64.7, 42.5, 73.6, 32.7, 80.6, 40.5,
  88.5, 15.3, 100.2, 50.6, 107.5, 27.2, 115.7, 45.4, 121, 50,
];

/** A rolling wave, period 60, crest at y = c and trough at y = c + 10. */
function wave(c: number): string {
  const t = c + 10;
  return (
    `M-14,${t} C-2,${t} 4,${c} 16,${c} C28,${c} 34,${t} 46,${t} ` +
    `C58,${t} 64,${c} 76,${c} C88,${c} 94,${t} 106,${t} C118,${t} 124,${c} 136,${c}`
  );
}

export const designs: DesignSet = {
  "pit_01_001.png": pitPoly(CRAGS, 121, 106),
  "pit_01_low_001.png": pitPoly(CRAGS, 121, 60),

  "pit_04_001.png": pitPath(wave(5.5), 136, 121, 72),
  "pit_04_low_001.png": pitPath(wave(4.5), 136, 121, 38),
  // Right end of the wave: one crest, a shelf, then down into the floor.
  "pit_04_02_001.png": pitPath(
    "M-14,13.5 C-2,13.5 2,4 12,4 C22,4 28,10 36,18.5 C44,27 48,31.5 60,31.8 " +
      "C70,32 78,30.5 86,33 C98,37 108,50 116,70",
    116,
    121,
    70,
  ),
  // Left end of the wave: up out of the floor, two shelves, into the wave.
  "pit_04_03_001.png": pitPath(
    "M4,68 C4,52 10,38.5 25,38 L38,37.8 C46,37 50,28 56,23.5 C62,18.5 66,16.8 76,16.8 " +
      "C86,16.8 92,18.8 100,18.4 C108,17.8 114,10.5 121,6.4 L125,5",
    125,
    121,
    68,
  ),

  // Zigzag.
  "pit_05_001.png": pitPoly([0, 15.7, 31, 24, 60.5, 4.2, 90, 24, 121, 15.7], 121, 52),
  "pit_05_02_001.png": pitPoly([0, 6.4, 30.3, 25.3, 66.2, 8.7, 115.8, 42], 121, 42),
  "pit_05_03_001.png": pitPoly([0, 4.3, 30, 24, 60, 15.6], 60, 52),

  // Bowls.
  "pit_06_001.png": pitPath("M0,6 C10,30 30,47 60.5,47 C91,47 111,30 121,6", 121, 121, 72),
  "pit_06_2_001.png": pitPath("M0,6 C9,28 24,41 42,46.5 C54,50 62,49.5 72,54 C82,59 90,65 98,72", 98, 101, 72),

  // Battlements.
  "pit_07_001.png": pitPoly([0, 33, 19, 33, 19, 3, 43, 3, 43, 33, 79, 33, 79, 3, 103, 3, 103, 33, 121, 33], 121, 60),
};
