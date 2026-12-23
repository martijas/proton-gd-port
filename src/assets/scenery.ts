// Backgrounds, grounds and foregrounds: the flat images behind and under a
// level, as opposed to the sheets everything else comes from.
//
// A background tile is 512 GD units square and a ground tile 128, both measured
// at 4 px per unit. Grounds from 8 upward carry a second image the game draws
// over the first.

import type { SceneryFile, SceneryImage } from "./miscTypes";
import { decodeLoose } from "../engine/gl/texture";
import { assetUrl, fetchAsset } from "./paths";

/**
 * The background a level's or a Change Background trigger's id shows: 0 or
 * less is the first, 59 or more the last, so two ids with one answer are the
 * same art. [gdp GameManager::loadBackgroundAsync :111662-111671;
 *  getBGTexture :112216-112225; GJBaseGameLayer::createBackground
 *  :418077-418078]
 */
export function backgroundArtId(id: number): number {
  return id > 0 ? Math.min(Math.trunc(id), 59) : 1;
}

/**
 * The ground an id shows: 0 or less is the first, 22 or more the last.
 * [gdp GameManager::loadGroundAsync :112046-112055]
 */
export function groundArtId(id: number): number {
  return id > 0 ? Math.min(Math.trunc(id), 22) : 1;
}

/**
 * The middleground an id shows: 0 or less is none, 3 or more the third.
 * [gdp GJBaseGameLayer::createMiddleground :418223-418236;
 *  GameManager::getMGTexture :112251-112260]
 */
export function middlegroundArtId(id: number): number {
  return id > 0 ? Math.min(Math.trunc(id), 3) : 0;
}

export class Scenery {
  private readonly images = new Map<string, Promise<HTMLImageElement>>();

  private constructor(readonly file: SceneryFile) {}

  static async load(): Promise<Scenery> {
    return new Scenery(await fetchAsset<SceneryFile>("scenery.json"));
  }

  get pxPerUnit(): number {
    return this.file.pxPerUnit;
  }

  /** Level headers are 1-based and write 0 for "the default", which is the first one. */
  background(id: number): SceneryImage | undefined {
    return this.file.backgrounds[backgroundArtId(id)] ?? this.file.backgrounds[1];
  }

  ground(id: number): { base: SceneryImage; detail?: SceneryImage } | undefined {
    return this.file.grounds[groundArtId(id)] ?? this.file.grounds[1];
  }

  foreground(id: number): { base: SceneryImage; detail?: SceneryImage } | undefined {
    // [gdp GJBaseGameLayer::createMiddleground :418226-418227]
    return this.file.foregrounds[middlegroundArtId(id)];
  }

  image(entry: SceneryImage): Promise<HTMLImageElement> {
    let pending = this.images.get(entry.image);
    if (!pending) {
      pending = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`${entry.image} did not load`));
        img.src = assetUrl(entry.image);
      });
      this.images.set(entry.image, pending);
    }
    return pending;
  }

  /**
   * The same image decoded for an upload (decodeLoose): not cached, so the
   * caller uploads it and then releases it (releaseSource). Scenery ships at
   * one size, so this comes at the scale of the texture tier in use and may
   * be smaller than the entry's `w` and `h`, which still give the size a tile
   * is drawn at.
   */
  bitmap(entry: SceneryImage): Promise<TexImageSource> {
    return decodeLoose(entry.image, this.file.pxPerUnit);
  }
}
