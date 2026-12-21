// The interface's own art: window frames, buttons, sliders, the progress bar,
// the logo, the menu backdrop and one font.
//
// Most of these are loose PNGs in the install rather than sheet frames, and
// there are a few dozen of them. Copied one by one they would want a texture
// unit each, and WebGL2 only guarantees sixteen — so they are packed onto one
// page with the same packer the icon pages use, and the interface costs one
// unit.
//
// Three other things ride on the page because a unit is the scarce thing:
//   - `GJ_logo_001`, which lives in GJ_LaunchSheet — a menu sheet the port does
//     not ship. It is cut out of that sheet here rather than shipping 4 MiB of
//     launch art for one picture.
//   - chatFont's glyph page. Three faces are on screen at once (bigFont for
//     headings, goldFont for stats and tips, chatFont for hints) and there are
//     two font units; the smallest face gives its unit up and is read off this
//     page instead.
//   - the menu backdrop is *not* packed: `game_bg_01_001` repeats across the
//     screen and a repeated tile needs a texture of its own. It is copied at hd
//     beside the page, with the ground tile it hangs from.
//
// Everything else a menu draws is already in the gameplay sheets: the 152
// `GJ_*Btn` frames, the difficulty faces, the coins, the locks and the stars
// are all on GJ_GameSheet03 and 04. That is why this is a short list and not
// `--meta-sheets`, which is the shop, tower and editor art and is still not
// shipped.

import { createCanvas, loadImage, type CanvasRenderingContext2D, type Image } from "canvas";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SceneryImage, UiArtFile } from "../../src/assets/miscTypes";
import { PX_PER_UNIT } from "./config";
import { ensureDir, fileSize, listFiles, pngSize, copyIfChanged, writeJson } from "./fsx";
import { packGroups, type PackPlacement } from "./pack";
import { dict, point, readPlist, rect, str, type PlistDict } from "./plist";
import type { StepContext, StepModule, StepResult } from "./step";

/** Nine-slice window frames, the buttons, the sliders and the progress bar. */
const WANTED: readonly string[] = [
  "GJ_square01", "GJ_square02", "GJ_square03", "GJ_square04",
  "GJ_square05", "GJ_square06", "GJ_square07", "GJ_squareB_01",
  // The two plain rounded squares the level page and the pause menu tint:
  // one black, one white.
  "square02_001", "square04_001",
  // The tower's forest, behind the tower outside. [2209 LevelAreaLayer::init: getBGTexture(23)]
  "game_bg_23_001",
  // The tighter white squares the search page's panels are cut from.
  "square02b_001", "square02b_small",
  // The dark field the music-offset box on the Audio options page is.
  "square02_small",
  "GJ_button_01", "GJ_button_02", "GJ_button_03",
  "GJ_button_04", "GJ_button_05", "GJ_button_06",
  "sliderBar", "sliderBar2", "slidergroove", "slidergroove2", "slidergroove_02",
  "sliderthumb", "sliderthumbsel",
  "GJ_progressBar_001",
  // The vertical wash every menu but the main one sits on, tinted per screen.
  "GJ_gradientBG",
  // The primitives a flat fill and a divider are drawn with. They are also
  // copied loose for the particle system, which addresses them by name; here
  // they cost nothing and save the interface a whole texture unit for a white
  // pixel.
  "square", "pixel",
  // The soft dot the bubbles' built-in particle system is drawn with
  // (bubbleEffect.plist), beside the square the rest use.
  "circle",
  // The level's own loose art rides along: the player's trail and the ground
  // line are single PNGs in the install, and on this page they cost the
  // renderer nothing instead of a texture unit each out of a budget of
  // sixteen that is already full. The page is bound for the level as well as
  // for the menus, so one upload serves both.
  "streak_01_001", "streak_02_001", "streak_03_001", "streak_04_001",
  "streak_05_001", "streak_06_001", "streak_07_001",
  "streakb_01_001", "streakDWhite",
  "gravityLine_001",
  // The swing's three thrusters (PlayerFireBoostSprite, fireBoost_001.png),
  // a loose PNG the player draws behind its icon.
  "fireBoost_001",
  // 2.209's loose squares and outline: the level-stats popup's panel
  // [2209 LevelStatsInfoPopup::init], the death tracker's dark field
  // [2209 DeathMarkerLayer] and the controller picture the key capture shows
  // [2209 KeybindCapturePopup::init].
  "square01_001", "square02d_001", "controller_outline",
];

/**
 * Frames GD 2.209 added to sheets the port ships (GJ_GameSheet03 and 04) and
 * the secret rooms' sheets. The port's gameplay atlas predates them, so they
 * ride on this page rather than rebuilding the gameplay sheets. Each is read
 * from the best resolution whose sheet actually lists it. Build them from a
 * 2.209 PC install (GD_RESOURCES), which has them at uhd like the rest of the
 * interface; the 2.209 Android art has hd and sd only, and at hd they look
 * blurred next to everything else.
 */
const NEW_IN_2209: readonly { sheet: string; frame: string }[] = [
  // The main menu's News button and the news popup's video badge
  // [2209 MenuLayer::init, NewsPopup].
  ...frames("GJ_GameSheet04", ["GJ_newsBtn_001", "youtubePlayButton_001"]),
  // Keybindings [2209 KeybindingsLayer]: the shoulder buttons and the search glass.
  ...frames("GJ_GameSheet04", ["controllerBtn_LB_001", "controllerBtn_LT_001", "controllerBtn_RB_001", "controllerBtn_RT_001", "searchIcon_001"]),
  ...frames("GJ_GameSheet03", ["controllerBtn_DPad_None_001"]),
  // The pause menu's side buttons, coin badges and volume icons [2209 PauseLayer::customSetup].
  ...frames("GJ_GameSheet03", [
    "sideBtn_chat_001", "sideBtn_damageOff_001", "sideBtn_damageOn_001", "sideBtn_hide_001",
    "sideBtn_options_001", "sideBtn_platUI_001", "sideBtn_practiceUI_001", "sideBtn_quests_001",
    "sideBtn_time_001", "GJ_sfxIcon_001", "gj_songIcon_001",
  ]),
  ...frames("GJ_GameSheet04", [
    "sideBtn_death_001", "sideBtn_marker_001",
    "gjCoinUI_01_collected_001", "gjCoinUI_01_off_001", "gjCoinUI_01_on_001",
    "gjCoinUI_02_collected_001", "gjCoinUI_02_off_001", "gjCoinUI_02_on_001",
  ]),
  // The death tracker [2209 DeathTrackerPopup, DeathMarkerLayer].
  ...frames("GJ_GameSheet04", [
    "GJ_attemptsIcon_001", "GJ_flagIcon_001", "GJ_trophyIcon_001",
    "dtrackBtn_global_001", "dtrackBtn_local_001", "dtrackBtn_search_001",
    "dtrack_full_001", "dtrack_fullsp_001", "dtrack_graph_001", "dtrack_list_001",
    "dtrack_pillar_001", "dtrack_pillar2_001", "dtrack_prog_001", "dtrack_rate_001",
    "dtrack_raw_001", "dtrack_sp_001",
    "deathMarker_bg_001", "deathMarker_red_global_001", "deathMarker_x_white_001",
    "death_skullIcon_001", "death_skullIconGray_001", "death_skullIcon_glow_001",
    "death_wallIcon_001", "death_wallIconGray_001", "death_wallIcon_glow_001",
  ]),
  // Online levels [2209 LevelBrowserLayer, LevelSearchLayer, InfoLayer, SongInfoLayer].
  ...frames("GJ_GameSheet04", [
    "statInfoIcon_001", "GJ_noStarsIcon_001", "GJ_followIcon_001", "GJ_importBtn_001",
    "GJ_manageBackupBtn_001", "bonusLevelsLabel_001", "GJ_bonusBtn_001",
    "threadBtn_delete_001", "threadBtn_export_001", "threadBtn_selectAll_001",
    "threadBtn_timeOn_001", "threadBtn_uncompletedOn_001", "threadBtn_vaultOn_001",
  ]),
  // The secret rooms' locks and door [2209 SecretLayer2, SecretLayer4, SecretLayer5].
  ...frames("SecretSheet", [
    "GJ_secretLock2_001", "GJ_secretLock2_2_001", "GJ_secretLock3_001", "GJ_secretLock4_001",
    "GJ_secretLock4_eyes_001", "secretDoor_closed_001", "secretDoor_open_001",
  ]),
  // The tower's outside and inside screens [2209 LevelAreaLayer::init,
  // LevelAreaInnerLayer::init].
  ...frames("TowerSheet", [
    "towerTorchInner_001", "theTower_01_001", "towerBG_01_001", "towerDoor_locked_001", "towerDoor_open_001",
    "towerDoor_unlocked_001", "towerLockedArrow_001", "godray01_001", "towerTorch_001",
  ]),
];

/** The speakers' portraits the secret rooms' dialogs use: 1 The Guard, 2 The Keymaster, 3 The Gatekeeper, up to 7; and Scratch's faces at the Tower door (8, 10, 12, 13) [2209 LevelPage::onTheTower]. */
export const DIALOG_ICONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 13,
  // Scratch (11, 26) and the Diamond Shopkeeper (40-42) for Options' Practice Music Sync. [2209 GameSettingsLayer::showPracticeMusicSyncUnlockInfo]
  11, 26, 40, 41, 42,
  // The Keymaster (4, 17) and Scratch (10, 14, 26, 52) at Versus. [2209 CreatorLayer::onMultiplayer]
  14, 17, 52];

/** How To Play's pages, each with a picture. [2209 TutorialLayer::loadPage] */
export const TUTORIAL_PAGES = 5;

/** Where a How To Play picture is copied to, under assets/ (hd: 610 x 182). Read by src/ui/screens/settings.ts. */
export function tutorialPath(n: number): string {
  return `ui/tutorial/tutorial_${String(n).padStart(2, "0")}.png`;
}

/** Where a dialog portrait is copied to, under assets/. Read by src/ui/dialog.ts. */
export function dialogIconPath(n: number): string {
  return `ui/dialog/dialogIcon_${String(n).padStart(3, "0")}.png`;
}

function frames(sheet: string, names: readonly string[]): { sheet: string; frame: string }[] {
  return names.map((n) => ({ sheet, frame: `${n}.png` }));
}

/** Frames cut out of sheets the port does not ship, keyed by their frame name. */
const CUT: readonly { sheet: string; frame: string }[] = [
  { sheet: "GJ_LaunchSheet", frame: "GJ_logo_001.png" },
  // The Support page's "Powered by" mark.
  { sheet: "GJ_LaunchSheet", frame: "cocos2DxLogo.png" },
  // The Rewards page's two chests, ready to open.
  { sheet: "GJ_ShopSheet", frame: "chest_01_02_001.png" },
  { sheet: "GJ_ShopSheet", frame: "chest_02_02_001.png" },
  ...NEW_IN_2209,
];

/**
 * Font pages packed here rather than given a unit. The runtime reads the
 * face's `.fnt` metrics as usual and offsets each glyph by where the page
 * landed; the entry is keyed by the face name.
 */
export const PACKED_FONTS: readonly string[] = ["chatFont"];

/** The menu backdrop: a tile that repeats, so it keeps a texture of its own. */
const MENU = {
  background: { name: "game_bg_01_001", out: "ui/menu-bg.png" },
  ground: { name: "groundSquare_01_001", out: "ui/menu-ground.png" },
} as const;

/**
 * 2048 square: `GJ_progressBar_001-uhd` is 1360 px across on its own, the
 * eight window frames are 320 each, the logo is 1702 across and chatFont's
 * page is 512 square. About two million pixels, so one page this size holds
 * it with room to spare.
 */
// 4096 across since 2.209's additions come in at uhd too (from the Steam
// install's sheets; the Android art only has them at hd): the page is cut
// down to the height it uses.
const PAGE = 4096;
const PADDING = 2;

/** Pictures kept at hd: a whole screen's backdrop, which uhd would make 2048 square. */
const HD_ONLY = new Set(["game_bg_23_001"]);

function fileFor(name: string, present: Set<string>): string | null {
  // uhd for everything that has it, so the interface matches the sheets'
  // 4 px per unit; a couple only exist at hd or sd.
  for (const suffix of HD_ONLY.has(name) ? ["-hd.png", ".png"] : ["-uhd.png", "-hd.png", ".png"]) {
    if (present.has(name + suffix)) return name + suffix;
  }
  return null;
}

/** How many texture pixels one unit is, for the resolution a file came at. */
function pxPerUnitOf(fileName: string): number {
  if (fileName.endsWith("-uhd.png")) return PX_PER_UNIT.uhd;
  if (fileName.endsWith("-hd.png")) return PX_PER_UNIT.hd;
  return PX_PER_UNIT.sd;
}

interface Piece {
  name: string;
  /** Where it came from, for the input list. */
  file: string;
  pxPerUnit: number;
  image: Image;
  /** For a frame cut from a sheet: the region to copy, and whether it is stored turned. */
  region?: { x: number; y: number; w: number; h: number; rotated: boolean };
  /**
   * The frame's trim offset (cocos `spriteOffset`, y up) in units, for the
   * 2.209 additions only: the older cut frames are drawn without it and the
   * screens that use them were laid out that way.
   */
  offset?: { x: number; y: number };
}

/**
 * The sheets a cut frame may be read from, best resolution first. A frame is
 * taken from the first of these that lists it, so one that only exists at hd
 * (2.209's additions, from the Android art) still comes in.
 */
function sheetsFor(src: string, sheet: string, present: Set<string>): { plist: string; png: string; pxPerUnit: number }[] {
  const out: { plist: string; png: string; pxPerUnit: number }[] = [];
  for (const suffix of ["-uhd", "-hd", ""]) {
    if (present.has(`${sheet}${suffix}.png`) && present.has(`${sheet}${suffix}.plist`)) {
      out.push({ plist: join(src, `${sheet}${suffix}.plist`), png: join(src, `${sheet}${suffix}.png`), pxPerUnit: pxPerUnitOf(`${sheet}${suffix}.png`) });
    }
  }
  return out;
}

/** Copies one region of a sheet onto the page, turning a rotated frame upright. */
function drawRegion(g: CanvasRenderingContext2D, piece: Piece, x: number, y: number): void {
  const r = piece.region;
  if (!r) {
    g.drawImage(piece.image, x, y);
    return;
  }
  if (!r.rotated) {
    g.drawImage(piece.image, r.x, r.y, r.w, r.h, x, y, r.w, r.h);
    return;
  }
  // cocos stores a rotated frame turned 90° clockwise: h across by w down.
  // Turning it back anticlockwise about the destination's top-left corner
  // puts it upright at (x, y) with its own w across.
  g.save();
  g.translate(x, y + r.h);
  g.rotate(-Math.PI / 2);
  g.drawImage(piece.image, r.x, r.y, r.h, r.w, 0, 0, r.h, r.w);
  g.restore();
}

function uprightSize(piece: Piece): { w: number; h: number } {
  const r = piece.region;
  if (!r) return { w: piece.image.width, h: piece.image.height };
  return { w: r.w, h: r.h };
}

export const uiStep: StepModule = {
  name: "ui",

  inputs(ctx: StepContext): string[] {
    const present = new Set(listFiles(ctx.src, (n) => n.endsWith(".png") || n.endsWith(".plist")));
    const out = WANTED.map((n) => fileFor(n, present))
      .filter((n): n is string => n !== null)
      .map((n) => join(ctx.src, n));
    const sheets = new Set<string>();
    for (const cut of CUT) {
      for (const sheet of sheetsFor(ctx.src, cut.sheet, present)) sheets.add(sheet.plist).add(sheet.png);
    }
    out.push(...sheets);
    // A packed font's page is the fonts step's own, so it always matches the
    // glyph metrics that step wrote to fonts.json.
    for (const font of PACKED_FONTS) out.push(join(ctx.out, `fonts/${font}.png`));
    for (const image of Object.values(MENU)) {
      if (present.has(`${image.name}-hd.png`)) out.push(join(ctx.src, `${image.name}-hd.png`));
    }
    return out;
  },

  async run(ctx: StepContext): Promise<StepResult> {
    const present = new Set(listFiles(ctx.src, (n) => n.endsWith(".png") || n.endsWith(".plist")));
    const found: { name: string; file: string }[] = [];
    const absent: string[] = [];
    for (const name of WANTED) {
      const file = fileFor(name, present);
      if (file) found.push({ name, file });
      else absent.push(name);
    }

    const outputs = ["ui/ui-0.png", "ui.json", MENU.background.out, MENU.ground.out];
    if (ctx.opts.verify) {
      const bytes = outputs.reduce((sum, rel) => sum + fileSize(join(ctx.out, rel)), 0);
      return { files: 0, bytes, skipped: outputs.length, summary: `${found.length + CUT.length} pieces`, outputs };
    }

    const pieces: Piece[] = await Promise.all(
      found.map(async (f) => ({ ...f, pxPerUnit: pxPerUnitOf(f.file), image: await loadImage(join(ctx.src, f.file)) })),
    );
    // The fonts step's pages, at its own resolution: a source's -uhd page can
    // be bigger than the one its metrics were taken from.
    const fontsFile = join(ctx.out, "fonts/fonts.json");
    const fontPx = existsSync(fontsFile) ? (JSON.parse(readFileSync(fontsFile, "utf8")) as { pxPerUnit: number }).pxPerUnit : PX_PER_UNIT.uhd;
    for (const font of PACKED_FONTS) {
      const file = join(ctx.out, `fonts/${font}.png`);
      if (!existsSync(file)) {
        absent.push(font);
        continue;
      }
      pieces.push({ name: font, file: `fonts/${font}.png`, pxPerUnit: fontPx, image: await loadImage(file) });
    }
    const plists = new Map<string, PlistDict>();
    const sheetImages = new Map<string, Promise<Image>>();
    for (const cut of CUT) {
      let placed = false;
      for (const sheet of sheetsFor(ctx.src, cut.sheet, present)) {
        let frames = plists.get(sheet.plist);
        if (!frames) {
          frames = dict(dict(readPlist(sheet.plist), cut.sheet).frames, `${cut.sheet}.frames`);
          plists.set(sheet.plist, frames);
        }
        const frame = frames[cut.frame];
        if (!frame) continue;
        const f = dict(frame, cut.frame);
        const r = rect(str(f.textureRect, `${cut.frame}.textureRect`), cut.frame);
        let image = sheetImages.get(sheet.png);
        if (!image) {
          image = loadImage(sheet.png);
          sheetImages.set(sheet.png, image);
        }
        pieces.push({
          name: cut.frame,
          file: sheet.png,
          pxPerUnit: sheet.pxPerUnit,
          image: await image,
          region: { x: r.x, y: r.y, w: r.w, h: r.h, rotated: f.textureRotated === true },
          offset: NEW_IN_2209.includes(cut) && typeof f.spriteOffset === "string"
            ? (({ x, y }) => ({ x: x / sheet.pxPerUnit, y: y / sheet.pxPerUnit }))(point(f.spriteOffset, `${cut.frame}.spriteOffset`))
            : undefined,
        });
        placed = true;
        break;
      }
      if (!placed) absent.push(cut.frame);
    }

    const result = packGroups(
      pieces.map((p) => {
        const size = uprightSize(p);
        return { id: p.name, items: [{ key: p.name, w: size.w, h: size.h }] };
      }),
      { width: PAGE, maxHeight: PAGE, padding: PADDING, powerOfTwoHeight: true },
    );
    const placements: PackPlacement[] = result.placements;
    // One page is the whole point of packing these; more than one and the
    // interface is back to wanting a texture unit per sprite.
    if (result.pages.length > 1) throw new Error(`the interface art no longer fits on one ${PAGE}x${PAGE} page`);
    if (result.oversized.length > 0) throw new Error(`too big to pack: ${result.oversized.join(", ")}`);

    const pageHeight = result.pages[0]?.h ?? PAGE;
    const canvas = createCanvas(PAGE, pageHeight);
    const g = canvas.getContext("2d");
    const images: UiArtFile["images"] = {};
    for (const placement of placements) {
      const piece = pieces.find((p) => p.name === placement.key);
      if (!piece) continue;
      drawRegion(g, piece, placement.x, placement.y);
      const size = uprightSize(piece);
      images[placement.key] = {
        image: "ui/ui-0.png",
        x: placement.x,
        y: placement.y,
        w: size.w,
        h: size.h,
        pxPerUnit: piece.pxPerUnit,
      };
      if (piece.offset && (piece.offset.x !== 0 || piece.offset.y !== 0)) {
        images[placement.key].offsetX = piece.offset.x;
        images[placement.key].offsetY = piece.offset.y;
      }
    }

    ensureDir(join(ctx.out, "ui"));
    const png = canvas.toBuffer("image/png");
    writeFileSync(join(ctx.out, "ui/ui-0.png"), png);

    // The backdrop, beside the page. hd rather than uhd: the menu tints it flat
    // and scrolls it slowly, and 4 MiB of texture is plenty for that.
    let menu: UiArtFile["menu"];
    let menuBytes = 0;
    let menuFiles = 0;
    const bg = `${MENU.background.name}-hd.png`;
    const ground = `${MENU.ground.name}-hd.png`;
    if (present.has(bg) && present.has(ground)) {
      const copy = (from: string, to: string): SceneryImage & { pxPerUnit: number } => {
        const done = copyIfChanged(join(ctx.src, from), join(ctx.out, to));
        menuBytes += done.bytes;
        if (done.copied) menuFiles++;
        const size = pngSize(join(ctx.out, to));
        return { image: to, w: size.w, h: size.h, pxPerUnit: PX_PER_UNIT.hd };
      };
      menu = { background: copy(bg, MENU.background.out), ground: copy(ground, MENU.ground.out) };
    } else {
      absent.push(MENU.background.name, MENU.ground.name);
    }

    // The dialog portraits [2209 DialogLayer::displayDialogObject] are loose
    // PNGs in the install and too big for a page that is already full; they
    // are copied at hd beside it, and drawn as pictures of their own.
    for (const n of DIALOG_ICONS) {
      const from = `dialogIcon_${String(n).padStart(3, "0")}-hd.png`;
      if (!present.has(from)) {
        absent.push(from);
        continue;
      }
      const done = copyIfChanged(join(ctx.src, from), join(ctx.out, dialogIconPath(n)));
      menuBytes += done.bytes;
      if (done.copied) menuFiles++;
    }

    // How To Play's five pictures, the same way. [2209 TutorialLayer::loadPage: "tutorial_%02d.png"]
    for (let n = 1; n <= TUTORIAL_PAGES; n++) {
      const from = `tutorial_${String(n).padStart(2, "0")}-hd.png`;
      if (!present.has(from)) {
        absent.push(from);
        continue;
      }
      const done = copyIfChanged(join(ctx.src, from), join(ctx.out, tutorialPath(n)));
      menuBytes += done.bytes;
      if (done.copied) menuFiles++;
    }

    const file: UiArtFile = { version: 1, page: "ui/ui-0.png", pageWidth: PAGE, pageHeight, images, packedFonts: PACKED_FONTS.filter((f) => f in images) };
    if (menu) file.menu = menu;
    const json = writeJson(join(ctx.out, "ui.json"), file, true);
    if (absent.length > 0) ctx.log.note(`${absent.length} interface piece(s) are not in this install: ${absent.join(", ")}`);

    return {
      files: 2 + menuFiles,
      bytes: png.length + json.bytes + menuBytes,
      skipped: 0,
      summary: `${pieces.length} pieces on one ${PAGE}x${pageHeight} page`,
      outputs,
    };
  },
};
