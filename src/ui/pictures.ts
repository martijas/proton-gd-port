// The single pictures a menu shows on their own (the Map's promo, the closed
// chests), fetched the first time a screen asks for one and drawn with the
// interface's "image" widget. Until one has arrived, `picture` returns null
// and the screen draws without it for that frame.
// [tools/assets/pictures.ts]

import { assetUrl } from "../assets/paths";
import type { PicturesFile } from "../assets/miscTypes";

export interface Picture {
  image: ImageBitmap;
  /** Its size in design units. */
  w: number;
  h: number;
}

let index: PicturesFile | null = null;
let indexLoading = false;
const loaded = new Map<string, Picture | null>();

function loadIndex(): void {
  if (indexLoading || typeof fetch !== "function") return;
  indexLoading = true;
  void fetch(assetUrl("pictures.json"))
    .then((r) => (r.ok ? (r.json() as Promise<PicturesFile>) : null))
    .then((file) => {
      index = file;
    })
    .catch(() => undefined);
}

/** The picture by its name (`mapPromo`, `chest_01_01_001`), or null while it loads. */
export function picture(name: string): Picture | null {
  if (loaded.has(name)) return loaded.get(name) ?? null;
  if (!index) {
    loadIndex();
    return null;
  }
  const entry = index.images[name];
  loaded.set(name, null);
  if (!entry || typeof createImageBitmap !== "function") return null;
  void fetch(assetUrl(entry.image))
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then((b) => createImageBitmap(b))
    .then((image) => loaded.set(name, { image, w: entry.w / entry.pxPerUnit, h: entry.h / entry.pxPerUnit }))
    .catch(() => undefined);
  return null;
}
