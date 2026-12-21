// The Tower: the screen outside it, whose door you walk up to and zoom into,
// and the inside, four floors of doors up a stair, one a floor-level.
//
// [2209 LevelAreaLayer::init, onClickDoor, fadeInsideTower, onEnterTower;
//  LevelAreaInnerLayer::init (door spots :687474-687480, coins above a beaten
//  door, the music credits), onDoor]

import { OFFICIAL_LEVELS } from "../../assets/levels";
import type { Game } from "../../game/game";
import { FRAMES } from "../art";
import { backArrow, label, NO_ART, spriteButton, type ArtLookup } from "../chrome";
import type { Tint } from "../draw";
import type { Screen } from "../screen";
import { rect, type UiViewport } from "../viewport";
import type { Widget } from "../widgets";
import { levelStatsText } from "./levelSelect";
import { MessageAlertScreen } from "./messageAlert";

/** The forest is tinted this blue. [LevelAreaLayer::init :687044 (0, 60, 180)] */
const FOREST: Tint = { r: 0, g: 60, b: 180 };
const ADD: Tint = { r: 255, g: 255, b: 255, additive: true };

/** The click on the door: the tower grows to 20 times over 1.4 s and rises 1550, easing in. [onClickDoor] */
const ZOOM_SECONDS = 1.4;
const ZOOM_SCALE = 20;
const ZOOM_RISE = 1550;
/** Everything else fades over a second; at 1.1 s the screen goes black over 0.3 s, and 0.3 s later the inside opens. [onClickDoor, fadeInsideTower] */
const FADE_OUT_SECONDS = 1;
const BLACK_AT = 1.1;
const BLACK_SECONDS = 0.3;
const ENTER_AT = BLACK_AT + BLACK_SECONDS + 0.3;
/** The door sits 75 below the tower's centre. [LevelAreaLayer::init :687230] */
const DOOR_BELOW = 75;

const easeIn = (t: number): number => (t <= 0 ? 0 : Math.pow(2, 10 * (Math.min(1, t) - 1)));

function forest(art: ArtLookup, view: UiViewport, alpha = 1): Widget[] {
  const size = art.quad(FRAMES.towerForest)?.w ?? 512;
  const scale = Math.max(view.width, view.height) / size;
  const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, view.width, view.height), tint: { r: 0, g: 20, b: 60 }, alpha }];
  out.push({ kind: "sprite", x: view.width / 2, y: view.height / 2, frame: FRAMES.towerForest, scale, tint: FOREST, alpha });
  return out;
}

/** The screen outside the Tower. [LevelAreaLayer] */
export class TowerOutsideScreen implements Screen {
  readonly name = "towerOutside";
  readonly opaque = true;
  private clock = 0;
  /** Seconds since the door was clicked, or -1. */
  private zoom = -1;

  constructor(private readonly game: Game) {}

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  update(dt: number): void {
    this.clock += dt;
    if (this.zoom < 0) return;
    this.zoom += dt;
    if (this.zoom >= ENTER_AT) this.game.stack.replace(new TowerInsideScreen(this.game));
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [];
    const z = this.zoom;
    const fade = z < 0 ? 1 : 1 - Math.min(1, z / FADE_OUT_SECONDS);

    out.push(...forest(art, view, fade));
    // The light falling in from the top left, breathing between 150 and 255
    // over three seconds each way.
    const breath = 0.59 + 0.41 * (0.5 + 0.5 * Math.sin((this.clock / 3) * Math.PI));
    out.push({ kind: "sprite", x: view.width * 0.3, y: view.height * 0.62, frame: FRAMES.towerGodRay, scale: 5, rotation: -35, tint: ADD, alpha: 0.3 * breath * fade });

    // The tower grows about the screen's centre and rises, so the door ends up in front of the player.
    const k = z < 0 ? 0 : easeIn(z / ZOOM_SECONDS);
    const scale = 1 + (ZOOM_SCALE - 1) * k;
    const rise = ZOOM_RISE * k;
    out.push({ kind: "sprite", x: cx, y: cy + rise, frame: FRAMES.towerOutside, scale });
    if (z < 0 || z < ZOOM_SECONDS) {
      // The stand and its flame, beside the door; they go with the tower.
      const stand = { x: cx + 35, y: cy - DOOR_BELOW - 4 };
      const sx = cx + (stand.x - cx) * scale;
      const sy = cy + rise + (stand.y - cy) * scale;
      out.push({ kind: "sprite", x: sx, y: sy, frame: FRAMES.towerStand, scale });
      const flicker = 0.7 + 0.3 * Math.sin(this.clock * 17) * Math.sin(this.clock * 7.3);
      out.push({ kind: "sprite", x: sx, y: sy + 8 * scale, frame: FRAMES.circle, scale: 0.5 * scale * flicker, tint: { r: 255, g: 170, b: 40, additive: true }, alpha: 0.9 });
    }
    if (z < 0) out.push({ kind: "button", id: "door", rect: rect(cx - 17, cy - DOOR_BELOW - 22, 34, 44), label: { text: "", scale: 0 }, tint: { r: 255, g: 255, b: 255, a: 0 } });

    if (z >= 0) {
      const black = Math.min(1, Math.max(0, (z - BLACK_AT) / BLACK_SECONDS));
      if (black > 0) out.push({ kind: "fill", rect: rect(0, 0, view.width, view.height), tint: { r: 0, g: 0, b: 0 }, alpha: black });
    } else {
      out.push(...backArrow(art, view));
    }
    return out;
  }

  onPress(id: string): boolean {
    if (this.zoom >= 0) return true;
    if (id === "back") {
      this.game.stack.pop();
      return true;
    }
    if (id === "door") {
      this.zoom = 0;
      return true;
    }
    return false;
  }
}

/** Where each floor's door stands, from the middle of the picture. [LevelAreaInnerLayer::init :687474-687480] */
const DOORS: readonly { x: number; y: number }[] = [
  { x: -95.5, y: -89.25 },
  { x: 103.75, y: -33.5 },
  { x: -95.5, y: 21.25 },
  { x: 57.5, y: 75.5 },
];
/** Each door's level-stats button; the top door stands on a ledge, so its button is under it. [meas] */
const INFO_BESIDE = { x: 35, y: -18 };
const INFO_UNDER = { x: 0, y: -33 };
/** A door that is not yet open is tinted this. [LevelAreaInnerLayer::init :687500 (209, 229, 255)] */
const LOCKED_TINT: Tint = { r: 209, g: 229, b: 255 };
const FLOORS = OFFICIAL_LEVELS.filter((l) => l.id > 5000);
const CREDITS =
  "<cy>Kevin MacLeod</c>\n<cy>Sebaravila</c>\n<cy>Cyberwave Orchestra</c>\n<cy>Daniel Carl</c>\n<cy>Boom Kitty</c>\n<cy>Skyth</c>";

/** The inside of the Tower. [LevelAreaInnerLayer] */
export class TowerInsideScreen implements Screen {
  readonly name = "towerInside";
  readonly opaque = true;
  private clock = 0;

  constructor(private readonly game: Game) {}

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  update(dt: number): void {
    this.clock += dt;
  }

  private progress(i: number) {
    return this.game.save.level(FLOORS[i]?.id ?? 0);
  }

  /** A floor's door: beaten, opening on the way in, or locked behind the one below. */
  private state(i: number): "open" | "unlocked" | "locked" {
    if (this.progress(i).best >= 100) return "open";
    return i === 0 || this.progress(i - 1).best >= 100 ? "unlocked" : "locked";
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, view.width, view.height), tint: { r: 0, g: 0, b: 0 } }];
    out.push({ kind: "sprite", x: cx, y: cy, frame: FRAMES.towerInside });

    // A torch on each side, 195 from the middle, in a glow.
    for (const side of [-1, 1]) {
      const x = cx + side * 195;
      const y = cy + 17.6;
      const flicker = 0.75 + 0.25 * Math.sin(this.clock * 13 + side) * Math.sin(this.clock * 5.1);
      out.push({ kind: "sprite", x, y: y + 20, frame: FRAMES.circle, scale: 3.6, tint: { r: 255, g: 150, b: 20, additive: true }, alpha: 0.3 * flicker });
      out.push({ kind: "sprite", x, y, frame: FRAMES.towerTorch });
      // The flame: a tall yellow tongue over an orange one, flickering.
      out.push({ kind: "sprite", x, y: y + 22, frame: FRAMES.circle, scale: 0.55 * flicker, scaleY: 1.9, tint: { r: 255, g: 120, b: 10, additive: true }, alpha: 0.95 });
      out.push({ kind: "sprite", x, y: y + 20, frame: FRAMES.circle, scale: 0.3 * flicker, scaleY: 1.6, tint: { r: 255, g: 230, b: 90, additive: true }, alpha: 1 });
    }

    DOORS.forEach((spot, i) => {
      const state = this.state(i);
      const x = cx + spot.x;
      const y = cy + spot.y;
      const frame = state === "open" ? FRAMES.towerDoorOpen : state === "unlocked" ? FRAMES.towerDoorUnlocked : FRAMES.towerDoorLocked;
      const tint = state === "locked" ? LOCKED_TINT : undefined;
      out.push({ kind: "sprite", x, y, frame, tint, alpha: 1 });
      if (state !== "locked") out.push({ kind: "button", id: `door:${i}`, rect: rect(x - 28, y - 26, 56, 53), label: { text: "", scale: 0 }, tint: { r: 255, g: 255, b: 255, a: 0 } });
      if (state === "open") {
        const coins = this.progress(i).coins;
        for (let c = 0; c < 3; c++) {
          out.push({ kind: "sprite", x: x + (c - 1) * 20, y: y + 32 + (c === 1 ? 8 : 0), frame: coins[c] ? FRAMES.coin : FRAMES.coinGrey, scale: 0.7, tint: coins[c] ? undefined : { r: 255, g: 225, b: 225 } });
        }
      }
      const at = i === 3 ? INFO_UNDER : INFO_BESIDE;
      out.push(...spriteButton(art, `info:${i}`, x + at.x, y + at.y, FRAMES.infoIcon, { scale: 0.5, sizeMult: 2.4 }));
    });

    out.push(...backArrow(art, view));
    out.push(...spriteButton(art, "credits", view.width - 20, view.height - 20, FRAMES.infoIcon, { scale: 0.7, sizeMult: 1.7, tint: { r: 190, g: 190, b: 190 } }));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "back") {
      this.game.stack.pop();
      return true;
    }
    if (id === "credits") {
      this.game.stack.push(new MessageAlertScreen(this.game, { title: "Music Credits", width: 300, text: CREDITS }));
      return true;
    }
    const [kind, n] = id.split(":");
    const floor = FLOORS[Number(n)];
    if (!floor) return false;
    if (kind === "door") {
      this.game.audio.ui("play");
      void this.game.startLevel(floor.id, false);
      return true;
    }
    if (kind === "info") {
      const p = this.progress(Number(n));
      this.game.stack.push(
        new MessageAlertScreen(this.game, {
          title: "Level Stats",
          width: 300,
          text: levelStatsText({ name: floor.name, attempts: p.attempts, practiceAttempts: p.practiceAttempts ?? 0, jumps: p.jumps ?? 0, normal: Math.floor(p.best), practice: Math.floor(p.practiceBest) }),
        }),
      );
      return true;
    }
    return false;
  }
}
