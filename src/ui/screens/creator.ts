// The creator page: the game's grid of fifteen tiles behind the hammer.
//
// The online levels are behind Saved, Daily, Weekly, Event, Gauntlets,
// Featured, Lists, Map Packs and Search. The Map opens the game's promo
// picture, Versus and the vault lock and the secret door answer with the
// Keymaster, and Create opens My Levels, whose buttons all lead into the
// editor. The rest (the leaderboards, the quests, the paths) lead somewhere
// this port does not go yet, and tapping one says so in the port's one line
// for that. The two the game itself greys out (Versus and The Map) are
// greyed here too.
//
// [gdp CreatorLayer::init, gd-ida-decomp.cpp:239289-239720: five columns 90
//  apart at eight tenths, three rows 90 apart about the centre, the vault
//  lock top right, the secret door bottom right, the pink arrow back]

import type { Game } from "../../game/game";
import { LIST_TYPE } from "../../online/api";
import { FRAMES } from "../art";
import { backArrow, corners, gradient, label, NO_ART, spriteButton, TRANSPARENT, type ArtLookup } from "../chrome";
import { notInPort } from "../notInPort";
import { picture, type Picture } from "../pictures";
import { UI_COLOURS } from "../render";
import type { Screen } from "../screen";
import { rect, type UiViewport } from "../viewport";
import type { Widget } from "../widgets";
import { LevelBrowserScreen } from "./online/browser";
import { tableBack, tableFront, tableMessage } from "./online/common";
import { ListBrowserScreen } from "./online/lists";
import { CollectionScreen } from "./online/collections";
import { OnlineLevelScreen } from "./online/info";
import { SearchScreen } from "./online/search";
import { DialogScreen, type DialogLine } from "../dialog";
import { KEYMASTER, KEYMASTER_LINES, line, LockLines, treasureDoorLine } from "./secrets/doors";

/** The tiles in the game's own order, left to right and top to bottom. */
const TILES: ReadonlyArray<{ id: string; frame: string; off?: boolean }> = [
  { id: "create", frame: FRAMES.tileCreate },
  { id: "saved", frame: FRAMES.tileSaved },
  { id: "scores", frame: FRAMES.tileScores },
  { id: "quests", frame: FRAMES.tileQuests },
  { id: "versus", frame: FRAMES.tileVersus, off: true },
  { id: "map", frame: FRAMES.tileMap, off: true },
  { id: "daily", frame: FRAMES.tileDaily },
  { id: "weekly", frame: FRAMES.tileWeekly },
  { id: "event", frame: FRAMES.tileEvent },
  { id: "gauntlets", frame: FRAMES.tileGauntlets },
  { id: "featured", frame: FRAMES.tileFeatured },
  { id: "lists", frame: FRAMES.tileLists },
  { id: "paths", frame: FRAMES.tilePaths },
  { id: "mapPacks", frame: FRAMES.tileMapPacks },
  { id: "search", frame: FRAMES.tileSearch },
];

/** The grid: 90 apart at full size, the tiles at eight tenths. */
const TILE_PITCH = 90;
const TILE_SCALE = 0.8;

/** How the game greys a tile out: a CCSpriteGrayscale at even luminance, tinted 175. [:239497-239503] */
const GREYED = { r: 175, g: 175, b: 175, grey: true };

/** Diamonds the vault asks for. [:239630-239633] */
const VAULT_DIAMONDS = 50;

const SCRATCH = "Scratch";

/**
 * What Versus says, a line a tap, round and round: The Keymaster (box 2) and
 * Scratch, each with the face the game gives the line.
 * [2209 CreatorLayer::onMultiplayer: the switch on +0x1e4, back to 0 past 11]
 */
export const VERSUS_LINES: readonly DialogLine[] = [
  { name: KEYMASTER.name, text: "Versus mode has been <co>delayed</c>,\nbut it's in the works!", icon: 2 },
  { name: KEYMASTER.name, text: "Yea<d010>.<d010>.<d010>. It's still <cl>delayed</c>.", icon: 2 },
  { name: SCRATCH, text: "I blame <cg>RobTop</c>.", icon: 10 },
  { name: KEYMASTER.name, text: "Who else could we <cr>blame</c>?\nWe're not even real.", icon: 2 },
  { name: SCRATCH, text: "Speak for yourself <co>I'm real!</c>", icon: 14 },
  { name: KEYMASTER.name, text: "<cl>Yea, a real pain in the<d010>.<d010>.<d010>.</c>", icon: 2 },
  { name: SCRATCH, text: "You're just <cr>mad</c> because you don't have a <cy>shop</c>.", icon: 26 },
  { name: KEYMASTER.name, text: "You have a <cy>shop</c>?", icon: 4 },
  { name: SCRATCH, text: "<co>I HAVE SAID TOO MUCH!\nQUICKLY TO THE <i050><s260>CHOPPER!</s></i></c>", icon: 10 },
  { name: KEYMASTER.name, text: "You don't have a chop<d010>.<d010>.<d010>.", icon: 2 },
  { name: SCRATCH, text: ".<d010>.<d010>.", icon: 52 },
  { name: KEYMASTER.name, text: ".<d010>.<d010>.<d010>.<d010>.", icon: 17 },
];

export class CreatorScreen implements Screen {
  readonly name = "creator";
  readonly opaque = true;

  /** The Keymaster's place in his lines while this page is up. [2209 CreatorLayer +0x1e0] */
  private readonly keymaster = new LockLines(KEYMASTER_LINES);

  /** Where Versus is in its lines. [2209 CreatorLayer +0x1e4] */
  private versus = 0;

  constructor(private readonly game: Game) {}

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const w = view.width;
    const h = view.height;
    const out: Widget[] = [];
    out.push(gradient(view, UI_COLOURS.menuBlue));
    // The right-hand pair is made but never added. [:239574-239629]
    out.push(...corners(view, ["bottomLeft", "topLeft"]));

    // The tiles fit narrower windows by shrinking together, never past a tenth.
    // [:239442-239450]
    const searchW = art.quad(FRAMES.tileSearch)?.w ?? 100;
    const fit = Math.max(0.9, Math.min(1, (w - 100) / (searchW * 0.8 + 360)));
    TILES.forEach((tile, i) => {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = w / 2 + (col - 2) * TILE_PITCH * fit;
      const y = h / 2 - (row - 1) * TILE_PITCH * fit;
      out.push(...spriteButton(art, tile.id, x, y, tile.frame, { scale: TILE_SCALE * fit, tint: tile.off ? GREYED : undefined }));
    });

    // Still locked, so the price sits under it. [:239630-239671]
    out.push(...spriteButton(art, "vault", w - 22, h - 18, FRAMES.lockGrey, { sizeMult: 2 }));
    out.push(label(art, String(VAULT_DIAMONDS), w - 22 - 8.5, h - 18 - 22, { scale: 0.4 }));
    out.push({ kind: "sprite", x: w - 22 + 9, y: h - 18 - 23, frame: FRAMES.diamond, scale: 0.7 });
    out.push(...spriteButton(art, "treasure", w - 22, 24, FRAMES.secretDoor, { sizeMult: 1.2 }));
    out.push(...backArrow(art, view, "pink"));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "back") {
      this.game.audio.ui("back");
      this.game.stack.pop();
      return true;
    }
    // My Levels, the editor's way in. [2209 CreatorLayer::onMyLevels: LevelBrowserLayer, type 98]
    if (id === "create") {
      this.game.audio.ui("play");
      this.game.stack.push(new MyLevelsScreen(this.game));
      return true;
    }
    if (id === "versus") {
      const said = VERSUS_LINES[this.versus];
      this.versus = (this.versus + 1) % VERSUS_LINES.length;
      this.game.stack.push(new DialogScreen(this.game, [said], { colour: KEYMASTER.box }));
      return true;
    }
    if (id === "map") {
      this.game.stack.push(new PromoScreen(this.game, "mapPromo"));
      return true;
    }
    // The port awards neither diamonds nor keys yet, so the Vault of Secrets
    // (50 diamonds) and the treasure room (5 keys) stay shut, and the
    // Keymaster says so. [2209 CreatorLayer::onSecretVault, onTreasureRoom]
    if (id === "vault") {
      this.game.stack.push(new DialogScreen(this.game, [line(KEYMASTER, this.keymaster.next())], { colour: KEYMASTER.box }));
      return true;
    }
    if (id === "treasure") {
      this.game.stack.push(new DialogScreen(this.game, [line(KEYMASTER, treasureDoorLine(0))], { colour: KEYMASTER.box }));
      return true;
    }
    const next = this.screenFor(id);
    if (next) {
      this.game.audio.ui("play");
      this.game.stack.push(next);
      return true;
    }
    if (TILES.some((t) => t.id === id)) {
      notInPort(this.game);
      return true;
    }
    return false;
  }

  private screenFor(id: string): Screen | null {
    const game = this.game;
    switch (id) {
      case "saved":
        return new LevelBrowserScreen(game, "Saved Levels", { kind: "saved" });
      case "featured":
        return new LevelBrowserScreen(game, "Featured", { kind: "query", query: { type: LIST_TYPE.featured } });
      // Top Lists: the featured lists. [2209 CreatorLayer::onTopLists: GJSearchObject 6, lists]
      case "lists":
        return new ListBrowserScreen(game, { type: LIST_TYPE.featured });
      case "search":
        return new SearchScreen(game);
      case "mapPacks":
        return new CollectionScreen(game, "mapPacks");
      case "gauntlets":
        return new CollectionScreen(game, "gauntlets");
      case "daily":
        return new OnlineLevelScreen(game, { special: -1, heading: "Daily Level" });
      case "weekly":
        return new OnlineLevelScreen(game, { special: -2, heading: "Weekly Demon" });
      case "event":
        return new OnlineLevelScreen(game, { special: -3, heading: "Event Level" });
      default:
        return null;
    }
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

/**
 * A promo picture on its own over the screen, with the close button on its
 * top-left corner, 12 in. [2209 GJPromoPopup::init; CreatorLayer::onAdventureMap]
 */
export class PromoScreen implements Screen {
  readonly name = "promo";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(
    private readonly game: Game,
    private readonly image: string,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const pic = picture(this.image);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, view.width, view.height), tint: { r: 0, g: 0, b: 0 }, alpha: 150 / 255 }];
    if (!pic) return out;
    out.push({ kind: "image", rect: rect(cx - pic.w / 2, cy - pic.h / 2, pic.w, pic.h), image: pic.image });
    out.push(...spriteButton(art, "close", cx - pic.w / 2 + 12, cy + pic.h / 2 - 12, FRAMES.close));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "close") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return true;
  }
}

/**
 * My Levels: the levels a player made in the editor, which this port does not
 * have, so the table is always empty and every button but back leads into the
 * editor. [2209 LevelBrowserLayer::init, type 98]
 */
export const MY_LEVELS_BUTTONS = ["find", "folder", "import", "backups", "myLists", "new", "selectAll"] as const;

/** The game's line in an empty My Levels. [2209 LevelBrowserLayer::loadPage] */
export const MY_LEVELS_EMPTY = "Tap <cg>New</c> to create a <cl>level</c>!";

export class MyLevelsScreen implements Screen {
  readonly name = "myLevels";
  readonly opaque = true;

  constructor(private readonly game: Game) {}

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const w = view.width;
    const h = view.height;
    const out: Widget[] = [gradient(view, UI_COLOURS.menuBlue), ...corners(view, ["bottomLeft", "bottomRight"])];
    out.push(tableBack(view));
    out.push(...tableFront(art, view, "My Levels"));
    out.push(...tableMessage(art, view, MY_LEVELS_EMPTY));
    out.push(...spriteButton(art, "back", 24, h - 23, FRAMES.arrowGreen, { sizeMult: 1.6 }));

    // Find, by the page button's place: (left + 24, H/2 + 122 - 30) x1.2.
    out.push(...spriteButton(art, "find", 24, h / 2 + 122 - 30, FRAMES.find, { sizeMult: 1.2 }));
    // The folder with its number, 35 under the page button's place. [onGoToFolder;
    //  the number bigFont at the folder's middle + 0.5, limited to 24 at 0.55]
    const fx = w - 24 + 1;
    const fy = h / 2 + 122 - 35;
    const folder = picture(FOLDER_PICTURE);
    out.push(...pictureButton("folder", folder, fx, fy, 1, 1.2, { w: 34.5, h: 27.5 }));
    out.push(label(art, "0", fx, fy + 0.5, { scale: art.fit?.("bigFont", "0", 24, 0.55) ?? 0.55 }));

    // New in the bottom-right corner, its own half-width plus 4 in from both
    // edges; My Lists 2 right of it and 52 up at 0.8; import and backups up the
    // left edge, 5 further in, 46 and 82 up.
    const pic = picture(NEW_PICTURE);
    const d = (pic?.w ?? NEW_SIZE) / 2 + 4;
    out.push(...pictureButton("new", pic, w - d, d, 1, 1, { w: NEW_SIZE, h: NEW_SIZE }));
    out.push(...pictureButton("myLists", picture(LISTS_PICTURE), w - d + 2, d + 52, 0.8, 1, { w: 46, h: 46 }));
    out.push(...spriteButton(art, "import", d - 5, d + 46, FRAMES.importLevel));
    out.push(...spriteButton(art, "backups", d - 5, d + 82, FRAMES.manageBackup));

    // The selection strip's select-all, under the table's left end, at 0.715
    // and x1.4. [GJSelectionStrip::create(0.715, (W/2 - 150, H/2 - 121.5)); addButton]
    out.push(...spriteButton(art, "selectAll", w / 2 - 150, h / 2 - 121.5, FRAMES.listSelectAll, { scale: 0.715, sizeMult: 1.4 }));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "back") {
      this.game.audio.ui("back");
      this.game.stack.pop();
      return true;
    }
    if ((MY_LEVELS_BUTTONS as readonly string[]).includes(id)) {
      notInPort(this.game);
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

/** My Levels' art too big for the interface page, drawn as pictures. [tools/assets/pictures.ts] */
const NEW_PICTURE = "GJ_newBtn_001";
const LISTS_PICTURE = "GJ_viewListsBtn_001";
const FOLDER_PICTURE = "gj_folderBtn_001";
/** GJ_newBtn's width in units, for placing it before its picture arrives. */
const NEW_SIZE = 53.5;

/** A button drawn with a loose picture; its hit box stands even while the picture loads. */
function pictureButton(
  id: string,
  pic: Picture | null,
  x: number,
  y: number,
  scale: number,
  sizeMult: number,
  fallback: { w: number; h: number },
): Widget[] {
  const out: Widget[] = [];
  const pw = (pic?.w ?? fallback.w) * scale;
  const ph = (pic?.h ?? fallback.h) * scale;
  if (pic) out.push({ kind: "image", rect: rect(x - pw / 2, y - ph / 2, pw, ph), image: pic.image, pressedBy: id });
  out.push({
    kind: "button",
    id,
    rect: rect(x - (pw * sizeMult) / 2, y - (ph * sizeMult) / 2, pw * sizeMult, ph * sizeMult),
    label: { text: "", scale: 0 },
    tint: TRANSPARENT,
  });
  return out;
}
