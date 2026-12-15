// The checkpoints' markers: the green gem each checkpoint leaves standing in
// the level where the player was.
//
// The game makes one with every checkpoint — a GameObject of id 44 from
// checkpoint_01_001.png, put at the player's position — and adds it to the
// level when the checkpoint is stored, so it is drawn with the level's
// objects, in the batch its layer gives it (id 44: layer 5, order 3), and
// fades at the screen's edges as they do. It is taken out again with its
// checkpoint. It has no glow and no colour sprite: createWithFrame makes
// neither.
//
// Drawn here straight after its batch rather than among that batch's sprites
// by z order, as the pickups' copies are.
// [gdp PlayLayer::createCheckpoint :105208-105221; storeCheckpoint
//  :93930-93932 (addObject); removeCheckpoint :93854-93857; markCheckpoint
//  :105256-105264 and postUpdate :105345-105346 (makeInvisible);
//  PlayLayer::updateVisibility :96001-96076 (the fade)]

import type { AtlasSet } from "../assets/atlas";
import { frameSourceSize } from "../assets/atlasTypes";
import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import { LAYER_Z } from "../triggers/shaderState";
import { batchZ, parentMode, slotOfZ, type CountedRuns } from "./batchNodes";
import { enterProgress } from "./enterEffects";
import { frameQuad } from "./frameQuad";

/** The marker's art. [gdp PlayLayer::createCheckpoint :105208] */
export const CHECKPOINT_FRAME = "checkpoint_01_001.png";
/** The marker's object id. [gdp PlayLayer::createCheckpoint :105209 (+884)] */
export const CHECKPOINT_OBJECT_ID = 44;
/** Id 44's own z layer, T1. [customSetup, as prebuilt/assets/objects.json has it: zl 5] */
const CHECKPOINT_Z_LAYER = 5;
/** As many as a run keeps. [gdp PlayLayer::storeCheckpoint :93934-93935] */
const MAX_MARKERS = 50;

/** What a marker is drawn from: where it stands (the port's y) and whether it is hidden. */
export interface CheckpointMarker {
  readonly x: number;
  readonly y: number;
  readonly hidden?: boolean;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** This frame's markers, as one run drawn straight after their batch. */
export class CheckpointMarkers implements CountedRuns {
  readonly data = new Float32Array(MAX_MARKERS * INSTANCE_FLOATS);
  private readonly bytes = new Uint8Array(this.data.buffer);
  readonly runZ = new Int16Array(1);
  readonly runStart = new Int32Array(1);
  readonly runCount = new Int32Array(1);
  readonly layerRunFirst = new Int32Array(LAYER_Z.length);
  readonly layerRuns = new Int32Array(LAYER_Z.length);
  runs = 0;

  /** The z of the batch the markers are in. [GJBaseGameLayer::parentForZLayer] */
  static readonly nodeZ = batchZ(CHECKPOINT_Z_LAYER, false, parentMode(CHECKPOINT_OBJECT_ID));

  /**
   * Writes the markers that show in `screen` (the view's real edges, which
   * the fade is measured from) and returns how many: oldest first, so a
   * newer one is over an older.
   */
  build(markers: readonly CheckpointMarker[], atlas: AtlasSet | null, screen: Box): number {
    this.runs = 0;
    this.layerRunFirst.fill(0);
    this.layerRuns.fill(0);
    if (!atlas || markers.length === 0) return 0;
    const found = atlas.frame(CHECKPOINT_FRAME);
    if (!found) return 0;
    const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
    // The fade is measured half the width beyond a block ahead of it (+704).
    const width = frameSourceSize(found.frame).w / atlas.pxPerUnit;
    const ahead = width > 30 ? width / 2 - 15 : 0;
    const mid = (screen.x0 + screen.x1) / 2;
    let n = 0;
    for (let k = Math.max(0, markers.length - MAX_MARKERS); k < markers.length; k++) {
      const m = markers[k];
      if (m.hidden) continue;
      const cx = m.x + quad.cx;
      const cy = m.y + quad.cy;
      if (cx + quad.hw < screen.x0 || cx - quad.hw > screen.x1 || cy + quad.hh < screen.y0 || cy - quad.hh > screen.y1) continue;
      const alpha = enterProgress(m.x > mid ? screen.x1 - (m.x - ahead) : m.x + ahead - screen.x0);
      if (alpha <= 0) continue;
      const f = n * INSTANCE_FLOATS;
      this.data[f] = quad.hw;
      this.data[f + 1] = 0;
      this.data[f + 2] = 0;
      this.data[f + 3] = quad.hh;
      this.data[f + 4] = cx;
      this.data[f + 5] = cy;
      this.data[f + 6] = quad.u0;
      this.data[f + 7] = quad.v0;
      this.data[f + 8] = quad.du;
      this.data[f + 9] = quad.dv;
      const o = n * INSTANCE_BYTES;
      this.bytes[o + 40] = 255;
      this.bytes[o + 41] = 255;
      this.bytes[o + 42] = 255;
      this.bytes[o + 43] = Math.round(alpha * 255);
      this.bytes[o + 44] = found.atlasIndex;
      this.bytes[o + 45] = quad.rotated ? 1 : 0;
      this.bytes[o + 46] = BLEND.NORMAL;
      this.bytes[o + 47] = 0;
      n++;
    }
    if (n === 0) return 0;
    this.runs = 1;
    this.runZ[0] = CheckpointMarkers.nodeZ;
    this.runStart[0] = 0;
    this.runCount[0] = n;
    const slot = slotOfZ(CheckpointMarkers.nodeZ);
    this.layerRunFirst[slot] = 0;
    this.layerRuns[slot] = 1;
    return n;
  }
}
