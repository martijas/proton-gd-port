// Hand-written corrections to the generated art half of the object table, the
// render-side counterpart of objectData.ts.
//
// The generator merges two machine sources — the game's own table for ids up to
// 1911 (data/ref/gdclone-object.json) and the old fan port's table above that —
// and drops any frame name that no sheet actually contains. Almost everything
// the fan port got wrong is already fixed by the first source winning, so this
// map starts nearly empty. It exists so a correction has somewhere to live that
// is not a generated file.
//
// Each entry needs a comment saying what was observed and where.

import type { ObjectRecord } from "../assets/objectTypes";

export const RENDER_OVERRIDES: ReadonlyMap<number, Partial<ObjectRecord>> = new Map<number, Partial<ObjectRecord>>([
  [
    142,
    // The original secret coin is the only drawable object no source gives a z
    // to. Every other collectible in the table is layer 5, order 9 — all eleven
    // of them, from both machine sources, including id 1329, which is the 2.0
    // secret coin (secretCoin_2_01_001.png) and the closest thing this has to a
    // twin. [meas: assets/objects.json, every record with a `collectible` kind]
    { zl: 5, zo: 9 },
  ],
  [
    2063,
    // The checkpoint object draws nothing itself, nor does its colour sprite:
    // the art is four children of each, all at the object's centre, order -1.
    // Three diamond pieces show until it is lit and one sprite after, with a
    // detail-colour twin of each on the colour sprite. The fan port's table
    // had all four at once, at a frozen frame of the hover, and no twins.
    // [gdp CheckpointGameObject::setupCustomSprites :301904-301965 (+471 on
    //  both, tags 1125-1128, 1128 hidden); updateCheckpointSpriteVisibility
    //  :312122-312159]
    {
      dd: 1,
      ch: [
        { f: "checkpoint_d_01_001.png", dx: 0, dy: 0, z: -1, lit: 0 },
        { f: "checkpoint_d_02_001.png", dx: 0, dy: 0, z: -1, lit: 0 },
        { f: "checkpoint_d_03_001.png", dx: 0, dy: 0, z: -1, lit: 0 },
        { f: "checkpoint_01_001.png", dx: 0, dy: 0, z: -1, lit: 1 },
        {
          f: "checkpoint_d_01_001.png",
          dx: 0,
          dy: 0,
          z: -100,
          ct: "D",
          dd: 1,
          ch: [
            { f: "checkpoint_d_01_color_001.png", dx: 0, dy: 0, z: -1, ct: "D", lit: 0 },
            { f: "checkpoint_d_02_color_001.png", dx: 0, dy: 0, z: -1, ct: "D", lit: 0 },
            { f: "checkpoint_d_03_color_001.png", dx: 0, dy: 0, z: -1, ct: "D", lit: 0 },
            { f: "checkpoint_01_color_001.png", dx: 0, dy: 0, z: -1, ct: "D", lit: 1 },
          ],
        },
      ],
    },
  ],
]);

/**
 * Object ids drawn by a skeletal animation rather than by a sprite frame. The
 * values are entity keys in objectDefinitions.plist, whose per-limb layout the
 * build writes to assets/anims/<entity>.json.
 *
 * Every mapping below is read off a frame name in one of the two machine
 * sources rather than guessed: the game's own table names GJBeast01_01_001.png
 * for 918, GJBeast04_01_001.png for 1584, GJBeast02/03 for 1327/1328 and
 * dA_blackSludge_01_001.png for 919, and the fan port's table names
 * GJBeast05_02_001.png for 2012, which is past the range the first source
 * covers.
 */
export const ANIM_ENTITY_IDS: ReadonlyMap<number, string> = new Map<number, string>([
  [918, "GJBeast01"],
  [919, "BlackSludge"],
  [1327, "GJBeast02"],
  [1328, "GJBeast03"],
  [1584, "GJBeast04"],
  [2012, "GJBeast05"],
]);
