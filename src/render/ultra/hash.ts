// A fingerprint of everything that decides what the Ultra LDM sheets look
// like, stored in their manifest when they are baked. The tests recompute it,
// so a design (or a rule) changed without re-running `npm run ultra` fails.

import { STROKE, type DesignSet } from "./style";

/**
 * Bump when the bake itself changes what it draws (the silhouette, the blank
 * rules, the drawing code) so the committed sheets are known to be stale.
 */
export const BAKE_REVISION = 5;

/** FNV-1a over a canonical form of the designs, hex. */
export function ultraHash(designs: DesignSet): string {
  const names = Object.keys(designs).sort();
  const text = JSON.stringify([BAKE_REVISION, STROKE, names.map((n) => [n, designs[n]])]);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}
