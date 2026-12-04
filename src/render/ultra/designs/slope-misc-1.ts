import type { DesignSet } from "../style";

// Odd slopes. The invisible slopes are bare outlines (the level fades them in
// and out), the 2x1 one keeping its seam where two blocks meet. The "h" slopes
// are a band along the sloped face, closed where the original's white edges
// close it; the original's glassy shading and fading stripes are gone.
export const designs: DesignSet = {
  // A 1x1 px placeholder frame: nothing to draw.
  "emptyFrame.png": [],
  "invis_triangle_02_001.png": [{ t: "poly", p: [3, 117, 117, 3, 117, 117], fill: "none" }],
  "invis_triangle_04_001.png": [
    { t: "poly", p: [3, 117, 237, 3, 237, 117], fill: "none" },
    { t: "line", p: [120, 60, 120, 117] },
  ],
  "triangle_h_01_001.png": [
    { t: "poly", p: [3, 117, 117, 3, 117, 51, 51, 117] },
  ],
  "triangle_h_02_001.png": [
    { t: "poly", p: [3, 117, 237, 3, 237, 51.5, 106, 117] },
  ],
};
