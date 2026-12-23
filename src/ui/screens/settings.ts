// Settings, as the game lays them out: a green table that drops down over the
// main menu with seven buttons and the two volume sliders; Options, the grey
// tabbed popup of boxes (also the pause menu's gear); How To Play; Support and
// its links; and the port's own Video Options and Server pages.
//
// Every change writes through to the save at once rather than on the way out —
// closing a pane is not an event the game gets. Only Video Options waits for
// Apply, as the game's does.
//
// [2209 OptionsLayer::customSetup; GameSettingsLayer::init, buildTabContent,
//  addSpecialContent, valueDidChange; TutorialLayer::init; SupportLayer::customSetup;
//  gdp VideoOptionsLayer::init :364485]

import type { Game } from "../../game/game";
import { assetUrl } from "../../assets/paths";
import { hostConfig } from "../../online/hostConfig";
import { FRAMES, type FontName } from "../art";
import { dropDown, label, listRowTint, NO_ART, openLink, shade, sizeOf, spriteButton, tableBars, tableRect, TRANSPARENT, type ArtLookup } from "../chrome";
import type { Screen } from "../screen";
import { gvOn, performanceModeOn, setGv, shopItemOwned, TEXTURE_QUALITIES, type Settings, type TextureQuality } from "../../save/schema";
import { pageArrows, TABBED, tabbedPanel, tabRow } from "../tabbedPopup";
import { TextField } from "../textField";
import { KeybindingsScreen } from "./keybindings";
import { richLineCount, richText, type RichTextOptions } from "./alert";
import { rect, type UiViewport } from "../viewport";
import { listMetrics, sliderValueAt, type Widget } from "../widgets";
import { DialogScreen } from "../dialog";
import { countUserCoins } from "./menu";
import { GUARD, GUARD_LINES, line, LockLines } from "./secrets/doors";
import { VAULT_USER_COINS, VaultScreen } from "./secrets/vault";
import { notInPort } from "../notInPort";

type SaveData = ReturnType<Game["save"]["get"]>;

function artOf(game: Game): ArtLookup {
  return game.ui?.art ?? NO_ART;
}

/** Writes a settings change through and applies it to what is running. */
function changeSettings(game: Game, mutate: (s: Settings) => void): void {
  game.save.set((s: SaveData) => mutate(s.settings));
  const settings = game.save.get().settings;
  game.audio.setVolumes({ music: settings.musicVolume, sfx: settings.sfxVolume });
  game.audio.setMenuMusic(settings.menuMusic);
  // Performance Mode turns particles off whatever the setting says; the
  // game's applyMods keeps this right every frame, mods included.
  game.scene.particlesEnabled = settings.particles && !performanceModeOn(settings);
  game.scene.effectsEnabled = settings.shaders;
  game.save.flush();
}

/**
 * The game's text button: the label in gold on a green frame that is never
 * narrower than `width`, the label shrunk to fit inside it.
 * [gdp ButtonSprite::create(caption, width, 0, "goldFont.fnt", "GJ_button_01.png", 0, 1)]
 */
function textButton(
  art: ArtLookup,
  id: string,
  x: number,
  y: number,
  text: string,
  width: number,
  opts: { frame?: string; font?: FontName; height?: number; maxScale?: number } = {},
): Widget {
  const font = opts.font ?? "goldFont";
  const scale = art.fit?.(font, text, width, opts.maxScale ?? 1) ?? opts.maxScale ?? 1;
  const w = width + BUTTON_PAD;
  const h = opts.height ?? BUTTON_H;
  return {
    kind: "button",
    id,
    rect: rect(x - w / 2, y - h / 2, w, h),
    frame: opts.frame ?? FRAMES.button,
    label: { text, font, scale },
    labelOffset: BUTTON_LABEL_OFFSET,
  };
}

/** How much wider the frame is than its caption's room, how tall it is, and where the caption sits. [meas off the reference] */
const BUTTON_PAD = 15;
const BUTTON_H = 29;
const BUTTON_LABEL_OFFSET = { x: -3, y: 1.5 };

/**
 * A check box: the box, its press area, and the label beside it shrunk to fit.
 * [gdp GameToolbox::createToggleButton: label 8 past the box's edge]
 */
function checkbox(
  art: ArtLookup,
  id: string,
  x: number,
  y: number,
  on: boolean,
  opts: { scale: number; text?: string; textScale?: number; textWidth?: number; tint?: { r: number; g: number; b: number }; enabled?: boolean },
): Widget[] {
  const frame = on ? FRAMES.checkOn : FRAMES.checkOff;
  const out = spriteButton(art, id, x, y, frame, { scale: opts.scale, tint: opts.tint, enabled: opts.enabled });
  if (opts.text) {
    const box = sizeOf(art, FRAMES.checkOff, opts.scale);
    const lines = opts.text.split("\n");
    const widest = lines.reduce((a, b) => (b.length > a.length ? b : a), "");
    const scale = Math.min(opts.textScale ?? 0.4, art.fit?.("bigFont", widest, opts.textWidth ?? 130, opts.textScale ?? 0.4) ?? 1);
    out.push(label(art, opts.text, x + box.w / 2 + 8, y, { scale, anchorX: 0, align: "left", tint: opts.tint }));
  }
  return out;
}

/** A slider with the blue fill the game draws up to the thumb. */
function slider(id: string, cx: number, y: number, value: number): Widget[] {
  const v = Math.max(0, Math.min(1, value));
  const groove = rect(cx - SLIDER.w / 2, y - SLIDER.h / 2, SLIDER.w, SLIDER.h);
  const inner = SLIDER.w - SLIDER.inset * 2;
  return [
    { kind: "fill", rect: rect(groove.x + SLIDER.inset, y - SLIDER.bar / 2, inner * v, SLIDER.bar), frame: FRAMES.sliderBar },
    { kind: "slider", id, rect: groove, value: v, scale: SLIDER.thumb },
  ];
}

/** The groove is the art's own size; the thumb and bar are sized to the reference. [meas] */
const SLIDER = { w: 210, h: 16, inset: 4, bar: 8, thumb: 1 };

/** Where Rate goes: the game's own store page, the one the PC version is sold on. */
const RATE_URL = "https://store.steampowered.com/app/322170/Geometry_Dash/";

// ---------------------------------------------------------------------------
// The hub

export class SettingsScreen implements Screen {
  readonly name = "settings";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(private readonly game: Game) {}

  enter(): void {
    this.game.input.clear();
  }

  private get settings(): Settings {
    return this.game.save.get().settings;
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const out: Widget[] = dropDown(art, view, "Settings");

    // Seven buttons round the menu's centre. The PC layout puts Options and
    // Graphics on the second row. [OptionsLayer::customSetup :360395]
    const my = h / 2 + 80;
    out.push(textButton(art, "account", cx - 79, my, "Account", 130));
    out.push(textButton(art, "howToPlay", cx + 79, my, "How To Play", 130));
    out.push(textButton(art, "options", cx - 79, my - 40, "Options", 130));
    out.push(textButton(art, "graphics", cx + 79, my - 40, "Graphics", 130));
    out.push(textButton(art, "rate", cx - 105, my - 80, "Rate", 78));
    out.push(textButton(art, "songs", cx, my - 80, "Songs", 78));
    out.push(textButton(art, "help", cx + 105, my - 80, "Help", 78));

    // The sliders, each 20 under its name, and Menu Music beside them.
    const musicY = h / 2 - 34;
    const sfxY = musicY - 40;
    out.push(label(art, "Music", cx, musicY, { scale: 0.6 }));
    out.push(...slider("music", cx, musicY - 20, this.settings.musicVolume));
    out.push(label(art, "SFX", cx, sfxY, { scale: 0.6 }));
    out.push(...slider("sfx", cx, sfxY - 20, this.settings.sfxVolume));
    out.push(...checkbox(art, "menuMusic", cx + 145, musicY - 35, this.settings.menuMusic, { scale: 0.6 }));
    out.push(label(art, "Menu\nMusic", cx + 145, musicY - 13, { scale: 0.35, align: "center" }));

    // The vault, top right, locked behind ten user coins.
    out.push(...spriteButton(art, "vault", w - 20, h - 18, FRAMES.lockGrey));
    out.push(label(art, "10", w - 31, h - 41, { scale: 0.4 }));
    out.push({ kind: "sprite", x: w - 16, y: h - 41, frame: FRAMES.userCoin, scale: 0.5 });

    // How whoever hosts this copy set it up. Not one of the game's own buttons.
    out.push(textButton(art, "server", w - 45, 25, "Server", 60, { frame: FRAMES.buttonRed, font: "goldFont", height: 25, maxScale: 0.55 }));
    return out;
  }

  onPress(id: string): boolean {
    switch (id) {
      case "back":
        this.game.audio.ui("back");
        this.game.stack.pop();
        return true;
      case "options":
        this.game.stack.push(new OptionsScreen(this.game));
        return true;
      case "graphics":
        this.game.stack.push(new VideoOptionsScreen(this.game));
        return true;
      case "account":
        this.game.stack.push(new AccountScreen(this.game));
        return true;
      case "howToPlay":
        this.game.stack.push(new TutorialScreen(this.game));
        return true;
      case "songs":
        this.game.stack.push(new SongsScreen(this.game));
        return true;
      case "help":
        this.game.stack.push(new SupportScreen(this.game));
        return true;
      case "rate":
        // The game opens its store page to be rated. [2209 OptionsLayer::onRate -> GameManager::rateGame]
        openLink(RATE_URL);
        return true;
      case "server":
        this.game.stack.push(new HostInfoScreen(this.game));
        return true;
      case "vault":
        this.openVault();
        return true;
      case "menuMusic":
        changeSettings(this.game, (s) => void (s.menuMusic = !s.menuMusic));
        if (this.settings.menuMusic) void this.game.audio.playMenuMusic("menu");
        return true;
    }
    return false;
  }

  /** The Guard's place in his lines while this page is up. [2209 OptionsLayer +0x298] */
  private readonly guard = new LockLines(GUARD_LINES);

  /**
   * Ten user coins open The Vault in place of the menu; short of them, The
   * Guard turns the player away. [2209 OptionsLayer::onSecretVault]
   */
  private openVault(): void {
    if (countUserCoins(this.game) >= VAULT_USER_COINS) {
      this.game.audio.ui("play");
      this.game.stack.pop();
      this.game.stack.push(new VaultScreen(this.game));
      return;
    }
    this.game.stack.push(new DialogScreen(this.game, [line(GUARD, this.guard.next())], { colour: GUARD.box }));
  }

  onDrag(id: string, _dx: number, _dy: number, x: number): boolean {
    if (id !== "music" && id !== "sfx") return false;
    const widget = this.build(this.game.view).find((w) => w.kind === "slider" && w.id === id);
    if (!widget || widget.kind !== "slider") return true;
    const value = sliderValueAt(widget, x);
    changeSettings(this.game, (s) => {
      if (id === "music") s.musicVolume = value;
      else s.sfxVolume = value;
    });
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Options: the grey tabbed popup

/** One row of a tab: a game-variable box, the progress bar's, Practice Music Sync's, or a page break. */
export type OptionEntry =
  | { kind: "gv"; id: string; text: string; info?: string }
  | { kind: "bar"; text: string }
  | { kind: "sync"; text: string; info: string }
  | { kind: "break" };

export interface OptionsTab {
  id: string;
  label: string;
  entries: readonly OptionEntry[];
}

const gv = (id: string, text: string, info?: string): OptionEntry => ({ kind: "gv", id, text, info });

/**
 * Every box, tab by tab, in the game's order, with its own label and info.
 * The editor's boxes are kept and saved though the port has no editor, so
 * the tab reads as the game's. Hide Mod Buttons (0235) is for moderators,
 * so it stays out.
 * [2209 GameSettingsLayer::setupTabs, buildTabContent]
 */
export const OPTIONS_TABS: readonly OptionsTab[] = [
  {
    id: "gameplay",
    label: "Gameplay",
    entries: [
      gv("0026", "Auto-Retry", "Restarts level upon death automatically."),
      gv("0052", "Faster Reset", "Restarts in 0.5s instead of 1.0s upon death."),
      gv("0177", "Click Between Steps", "Toggles substeps on, allowing you to click in-between the default normal steps. This may affect performance."),
      gv("0176", "Click On Steps", "Allows you to click on every step, regardless of your refresh rate. This is beneficial for users below 240 Hz."),
      gv("0010", "Flip 2-Player\nControls", "Flips which side controls which player during 2-player mode."),
      gv("0011", "Always Limit\nControls", "Limits player 1 controls to one side even when dual mode is inactive."),
      gv("0203", "Disable Auto\nCreator Controls", "Ignores creator controls in platformer levels."),
      { kind: "bar", text: "Progress Bar" },
      gv("0040", "Percentage"),
      gv("0145", "Show Time"),
    ],
  },
  {
    id: "visual",
    label: "Visual",
    entries: [
      gv("0135", "Hide Attempts", "Hides the attempt counter when playing levels."),
      gv("0015", "Flip Pause Button", "Flips the location of the pause button."),
      gv("0129", "Disable Portal Guide", "Disables extra indicators on portals."),
      gv("0130", "Orb Guide", "Enables extra indicators on orbs."),
      gv("0140", "Disable Orb Scale", "Disables the scaling effect on all orbs."),
      gv("0141", "Disable Trigger\nOrb Scale", "Disables the scaling effect on only trigger orbs."),
      gv("0172", "Disable Shake", "Disables shake effects."),
      gv("0014", "Disable Explosion\nShake", "Disables the shake effect that happens upon death."),
      gv("0072", "Disable Gravity\nEffect", "Disables the effect that happens upon changing gravity."),
      gv("0060", "Default Mini Icon", "Sets player icon in mini mode to default."),
      gv("0061", "Switch Spider\nTeleport Color", "Toggles between main and secondary color for the teleport effect in spider mode."),
      gv("0062", "Switch Dash\nFire Color", "Toggles between main and secondary color for the fire effect from dash orbs."),
      gv("0096", "Switch Wave\nTrail Color", "Toggles between main and secondary color for the trail in wave mode."),
      gv("0196", "Disable Player\nTrail", "Hides the player trail in all modes except wave, including the trail from orbs and pads."),
      gv("0197", "Disable Wave\nTrail", "Hides the trail in wave mode."),
      gv("0174", "Hide Playtest Text", "Hides text in the top left when using start positions or ignore damage."),
      gv("0179", "Hitbox On Death", "Shows hitboxes upon death in both normal and practice mode."),
      gv("0214", "Hitbox Trail\nOn Death", "Shows a hitbox trail when you die, in normal and practice mode."),
      gv("0217", "Hitbox Trail\nHighlight", "Draws the hitbox trail in solid red with no fade. Easier to see on some backgrounds."),
    ],
  },
  {
    id: "practice",
    label: "Practice",
    entries: [
      gv("0134", "Hide Attempts", "Hides the attempt counter when playing levels in practice mode."),
      gv("0027", "Auto-Checkpoints", "Places checkpoints automatically in practice mode."),
      gv("0234", "No Auto-Checkpoints\nFor Start Pos", "Disables automatic checkpoints when using StartPos in Practice mode."),
      gv("0068", "Quick-Checkpoints", "Tries to place checkpoints more often in practice mode."),
      gv("0100", "Death Effect", "Shows death effects in practice mode."),
      gv("0212", "Skip Death Triggers", "Skips <cy>On Death</c> triggers and extra reset time in practice mode."),
      gv("0125", "Normal Music\nIn Editor", "Plays normal music in sync to editor levels in practice mode."),
      gv("0163", "Hitbox Key", "Press P to show or hide hitboxes in practice mode."),
      gv("0166", "Show Hitboxes", "Shows hitboxes while in practice mode."),
      gv("0171", "Disable Player Hitbox", "Disables the player's hitbox in practice mode\n(if hitboxes are shown)."),
      gv("0213", "Show Hitbox Trail", "Shows a hitbox trail in practice mode."),
      gv("0146", "Disable Checkpoints"),
    ],
  },
  {
    id: "editor",
    label: "Editor",
    entries: [
      gv("0044", "Draw Trigger Boxes", "Draws the hitbox for touch triggered objects."),
      gv("0046", "Playtest No UI", "Hides part of the editor's user interface during playtesting."),
      gv("0002", "Playtest Music", "Plays music during playtesting."),
      gv("0043", "Effect Lines", "Shows a vertical line for triggers to indicate where they are activated."),
      gv("0058", "Duration Lines", "Shows a horizontal line for triggers to indicate how long they are active."),
      gv("0039", "Grid On Top", "Shows the grid on top of objects in editor."),
      gv("0079", "Playtest No Grid", "Hides grid during playtesting."),
      gv("0078", "Hide Background", "Hides background in editor."),
      gv("0097", "Link Controls", "Enables option to link objects together in the editor. Linked objects are always selected and deleted together."),
      gv("0057", "Hold To Swipe", "Enables swiping after holding down anywhere on the grid for a short duration. Useful when selecting objects without the need to toggle swiping manually."),
      { kind: "break" },
      gv("0059", "Swipe Cycle Mode", "Cycles through touched objects instead of adding to selection when tapping in the same position while swiping is enabled. Useful if you want to select multiple objects that are mixed with other objects."),
      gv("0103", "Layer Locking", "Allows you to click on the editor layer number to lock and unlock a layer."),
      gv("0149", "Show Clicks", "Shows a marker during playtesting when the player clicks."),
      gv("0150", "Auto-Pause", "Pauses gameplay when starting from a start position to prepare gameplay. Click a second time to actually start playing. This is used to handle start lag in larger levels."),
      gv("0152", "Hide Path", "Hides the player path from playtesting."),
      gv("0151", "Start Optimization", "Tries to speed up start position loading in editor. Experimental."),
      gv("0137", "Hide Particle Icons", "Hides particle icons while preview mode is enabled."),
      gv("0013", "Increase Undo/Redo", "Increases maximum undo and redo limit from 200 to 1000 in editor."),
      gv("0102", "Playtest Smooth Fix", "Enables smooth fix when playtesting in the editor."),
      gv("0112", "Increase Scale", "Increases maximum object scale to 4x and minimum scale to 0.25x. Note that objects larger than 6x grid size may disappear near the screen edge. This may be fixed in the future."),
      gv("0156", "Disable Paste\nState Groups", "Makes it so that pasting state no longer updates the group info of the target object(s). Group state can be pasted directly on the edit group page instead."),
      gv("0169", "Small Warp Buttons", "Warp control buttons are 50% smaller. (Restart editor)"),
      gv("0181", "Static Trace Arrows", "Disable the arrows showing directed connections when using Trace In/Out."),
      gv("0191", "Legacy Move Menu", "Uses the classic grid layout for move buttons instead of the d-pad layout."),
      gv("0195", "Disable Zoom Label", "Hides the zoom label when zooming."),
      gv("0215", "Hitbox Trail", "Shows a trail of previous hitboxes while playtesting. The trail stays until the next playtest."),
      gv("0242", "Disable Anchor Snap", "Stops the warp anchor point from snapping to corners, midpoints and the grid."),
      gv("0245", "Disable Pinch", "Disables pinch to zoom and two-finger panning in the editor."),
    ],
  },
  {
    id: "audio",
    label: "Audio",
    entries: [
      { kind: "sync", text: "Practice Music Sync", info: "Plays normal music in practice mode in main and online levels. <cy>Requires the Music Unlocker.</c>" },
      gv("0144", "Audio Visualizer", ""),
      gv("0083", "Disable Song Alert", "Removes the alert shown when starting levels without the song downloaded."),
      gv("0018", "No Song Limit", "Stops automatic deletion of custom songs. This is done by default to save space."),
      gv("0142", "Reduce Quality\n(Read Info)", "Lowers audio sampling rate from 44100 Hz to 24000 Hz. Requires restarting to take effect."),
      gv("0159", "Audio Fix 01", "Increases the audio buffer size, which may fix certain issues. Do not enable if audio is working fine. Causes a slight more audio delay. Requires restarting to take effect."),
    ],
  },
  {
    id: "other",
    label: "Other",
    entries: [
      gv("0023", "Smooth Fix", "Makes some optimizations that can reduce lag. Disable if game speed becomes inconsistent."),
      gv("0066", "Increase Draw Capacity", "Increases draw capacity for batch nodes at level start. Can improve performance on some levels, but may cause issues on low-end devices."),
      gv("0108", "Low Detail", "Enables low detail mode on levels that support it automatically."),
      gv("0082", "Disable High Object\nAlert", "Removes the alert shown when starting levels with a high object count."),
      gv("0136", "Extra LDM", "Removes glow and enter effects while in low detail mode. Levels without LDM show LDM Lite."),
      gv("0042", "Increase Maximum\nLevels", "Increases maximum locally saved levels from 10 to 100. This refers to level data, not statistics. Enabling this can make your save file considerably larger, so keeping the option off is recommended for quicker saving."),
      gv("0119", "Disable Level Saving", "Saves level statistics as usual, but levels need to be redownloaded every time you restart the game. Makes saving and loading faster."),
      gv("0127", "Save Gauntlets", "Saves gauntlet levels locally so they do not have to be redownloaded. Increases save time but helpful if you have poor connection."),
      gv("0155", "Disable Shader\nAnti-Aliasing", "Disables anti-aliasing on shader effects."),
      gv("0109", "Show Info Label", ""),
      gv("0094", "More Comments", "Shows more comments per page. Why not?"),
      gv("0090", "Load Comments", "Loads comments automatically."),
      gv("0073", "New Completed Filter", "Makes completed levels filter based only on percentage from update 2.1. Useful to rebeat levels for Mana Orbs."),
      gv("0093", "Increase Local Levels\nPer Page", "Increases created and saved levels per page from 10 to 20."),
      gv("0084", "Manual Level Order", "Places new levels last in the saved levels list. Useful if you want to manually move levels to the top."),
      gv("0126", "Percentage Decimals", "Shows decimals in level progress."),
      gv("0099", "Show Leaderboard\nPercentage", "Toggles viewing the leaderboard percentage you have on levels. To upload your level progress to the level leaderboard, you need to replay levels completed before 2.11."),
      gv("0095", "Do Not...", "Does not do anything... Well, nothing useful."),
      gv("0167", "Confirm Exit", "Adds an extra confirmation window when exiting levels."),
      gv("0168", "Fast\nMenu", "Makes transitions between menu pages faster."),
      gv("0192", "Disable Auto-Save\nPlatformer", "Stops the game from automatically saving checkpoints on platformer levels. Existing saves are kept until you clear them."),
    ],
  },
];

/** How many boxes a page holds. [2209 TabbedPopupLayer::pageForButtonCount(count, 12)] */
export const TOGGLES_PER_PAGE = 12;

/** A tab's boxes cut into pages of twelve, with a new page wherever the list asks for one. [2209 TabbedPopupLayer::offsetToNextPage] */
export function optionPages(tab: OptionsTab): Exclude<OptionEntry, { kind: "break" }>[][] {
  const pages: Exclude<OptionEntry, { kind: "break" }>[][] = [[]];
  for (const e of tab.entries) {
    const page = pages[pages.length - 1];
    if (e.kind === "break") {
      if (page.length > 0) pages.push([]);
      continue;
    }
    if (page.length >= TOGGLES_PER_PAGE) pages.push([e]);
    else page.push(e);
  }
  return pages;
}

/**
 * Where the `slot`th box of a page goes (1 is the first): odd slots on the
 * left at -160, even on the right at +32, rows 37 apart from 75 over the
 * centre. [2209 GameSettingsLayer::nextPosition]
 */
export function optionPosition(cx: number, cy: number, slot: number): { x: number; y: number } {
  return { x: slot % 2 === 1 ? cx - 160 : cx + 32, y: cy + 75 - Math.floor((slot - 1) / 2) * 37 };
}

/** [2209 GameSettingsLayer::addToggle -> createToggleValueControlAdvanced(0.7, 0.35, …, (8, 0))] */
const OPTION_BOX = { scale: 0.7, textScale: 0.35, textWidth: 140, info: { dx: -17, dy: 15, scale: 0.5 } } as const;

/**
 * Options' buttons for parts of the game the port doesn't have: the saved
 * songs folder, the editor's button-bar steppers and Clear Plat. Saves. Each
 * says so when pressed. [2209 GameSettingsLayer::addSpecialContent]
 */
export const OPTION_DEAD_ENDS = {
  savedSongsIn: 38,
  clearPlat: { dx: 44, up: 26, scale: 0.475, h: 25 },
  steppers: {
    up: 28,
    rows: [
      { id: "buttonsPerRow", text: "Buttons\nPer Row:", labelDx: -172, valueDx: -65, value: 6, arrow: FRAMES.arrowPink },
      { id: "buttonRows", text: "Button\nRows:", labelDx: 20, valueDx: 115, value: 2, arrow: FRAMES.arrowGreenRight },
    ],
  },
} as const;

/** What Options' dead-end buttons are pressed as. */
export const OPTION_DEAD_END_IDS = ["savedSongs", "clearPlatSaves", "buttonsPerRow:down", "buttonsPerRow:up", "buttonRows:down", "buttonRows:up"] as const;

/** The info popup's width. [2209 InfoAlertButton::activate: FLAlertLayer width 430] */
export const OPTION_INFO_W = 430;

/** Practice Music Sync and its label while the Music Unlocker is not owned. [2209 GameSettingsLayer::addToggle param_4] */
const LOCKED_TINT = { r: 150, g: 150, b: 150 };

/** The Music Unlocker: shop item type 12, number 17. [2209 GameStatsManager::isItemUnlocked(0xc, 0x11)] */
const MUSIC_UNLOCKER = { type: 12, id: 17 } as const;

/**
 * The Audio tab's offset control: its anchor, and its pieces around it.
 * [2209 GameSettingsLayer::addSpecialContent: P = (left + 90, bottom + 40),
 *  the slider -100..100, the info at P + (-49, 5)] [meas: label (-21, 0),
 *  value box (31, 0) 48 x 21, slider (0, -22) 116 wide]
 */
export const OFFSET_CONTROL = {
  anchor: { x: -110, y: -100 },
  label: { dx: -21, dy: 0, scale: 0.6 },
  box: { dx: 31, dy: 0, w: 48, h: 21 },
  slider: { dx: 0, dy: -22, w: 116, h: 7, thumb: 0.55 },
  info: { dx: -49, dy: 5 },
  min: -100,
  max: 100,
} as const;

/**
 * The game's "Scratch and the Diamond Shopkeeper" bit a locked Practice Music
 * Sync plays, a line a tap, round and round.
 * [2209 GameSettingsLayer::showPracticeMusicSyncUnlockInfo: speaker, line, portrait]
 */
export const MUSIC_SYNC_LINES: readonly { name: string; text: string; icon: number }[] = [
  { name: "Scratch", text: "You need a <cg>Music Unlocker</c> to play <cy>normal music</c> in <cl>practice mode</c>.", icon: 10 },
  { name: "Scratch", text: "I think the <cl>Diamond Shopkeeper</c> has one, <d030><co>weird guy</c>...", icon: 26 },
  { name: "Diamond Shopkeeper", text: "<cl>SpaRkle gnAsH Glorp sHiMmerRr crUnCHle bLinGz...</c>", icon: 40 },
  { name: "Scratch", text: "See what I mean?.<d010>.<d010>.<d010>", icon: 12 },
  { name: "Diamond Shopkeeper", text: "<cl>ShiM gNaw glEaM.<d010>.<d010>.<d010></c> <cy>bRinG ShiNy!</c>", icon: 41 },
  { name: "Scratch", text: "Looks to me like you had enough <cy>shiny</c>.<d010>.<d010>.<d010>", icon: 11 },
  { name: "Diamond Shopkeeper", text: "<cl>ShiMmer.<d010>.<d010>.<d010> sHim.<d010>.<d010>.<d010> bLiNg<d020> sNap.<d010>.<d010>.<d010> HA!</c>", icon: 42 },
  { name: "Scratch", text: ".<d010>.<d010>.<d010>", icon: 12 },
];

/** The tab and page Options last showed, which it opens on again this session. [2209 GameSettingsLayer::showTab, init: two statics] */
const remembered = { tab: 0, page: 0 };

/**
 * Options: six tabs of boxes in a grey popup. The same screen opens from
 * Settings and from the pause menu's gear; from a level a change also tells
 * the level (`SaveStore.onSettingsChange`), as the game's calls into its
 * PlayLayer. Every box is kept in the save whether or not this version does
 * anything with it yet.
 * [2209 OptionsLayer::onOptions and PauseLayer::onSideButtonPressed case 0:
 *  GameSettingsLayer::create(level, 0); init; valueDidChange; didChangeGV]
 */
export class OptionsScreen implements Screen {
  readonly name: string = "options";
  readonly opaque = false;
  readonly ticksBelow = false;
  private tab: number;
  private page: number;
  private offsetField: TextField | null = null;
  /** Where the music sync bit is up to; it starts over each time Options opens. [2209 GameSettingsLayer +0x478, a field of the layer] */
  private musicSyncLine = 0;

  constructor(
    protected readonly game: Game,
    /** Opened from a level's pause menu: no saved-songs button, and changes reach the level. */
    readonly inLevel = false,
  ) {
    this.tab = Math.min(remembered.tab, OPTIONS_TABS.length - 1);
    this.page = Math.min(remembered.page, optionPages(OPTIONS_TABS[this.tab]).length - 1);
    this.tabPages[this.tab] = this.page;
  }

  /** Each tab's own page while this popup is up, so going back to a tab finds it where it was. [2209 TabbedPopupLayer tab +0x34] */
  private readonly tabPages: number[] = OPTIONS_TABS.map(() => 0);

  enter(): void {
    this.game.input.clear();
  }

  exit(): void {
    this.offsetField?.dispose();
    this.offsetField = null;
  }

  /** Which tab and page are showing. */
  get at(): { tab: string; page: number } {
    return { tab: OPTIONS_TABS[this.tab].id, page: this.page };
  }

  private get pages(): ReturnType<typeof optionPages> {
    return optionPages(OPTIONS_TABS[this.tab]);
  }

  private isOn(e: Exclude<OptionEntry, { kind: "break" }>, s: Settings): boolean {
    if (e.kind === "bar") return s.showProgressBar;
    if (e.kind === "sync") return s.practiceMusicSync && shopItemOwned(this.game.save.get(), MUSIC_UNLOCKER.type, MUSIC_UNLOCKER.id);
    return gvOn(s, e.id);
  }

  private entryId(e: Exclude<OptionEntry, { kind: "break" }>): string {
    return e.kind === "gv" ? e.id : e.kind;
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const settings = this.game.save.get().settings;
    const out: Widget[] = tabbedPanel(art, view);
    out.push(...tabRow(art, view, OPTIONS_TABS.map((t) => ({ id: t.id, label: t.label })), OPTIONS_TABS[this.tab].id));

    const entries = this.pages[this.page] ?? [];
    const owned = shopItemOwned(this.game.save.get(), MUSIC_UNLOCKER.type, MUSIC_UNLOCKER.id);
    entries.forEach((e, i) => {
      const { x, y } = optionPosition(cx, cy, i + 1);
      const id = this.entryId(e);
      const locked = e.kind === "sync" && !owned;
      out.push(...checkbox(art, `toggle:${id}`, x, y, this.isOn(e, settings), { scale: OPTION_BOX.scale, text: e.text, textScale: OPTION_BOX.textScale, textWidth: OPTION_BOX.textWidth, tint: locked ? LOCKED_TINT : undefined }));
      const info = e.kind === "bar" ? "" : (e.info ?? "");
      if (info) out.push(...spriteButton(art, `info:${id}`, x + OPTION_BOX.info.dx, y + OPTION_BOX.info.dy, FRAMES.infoIcon, { scale: OPTION_BOX.info.scale, sizeMult: 1.5 }));
    });

    out.push(...this.special(view));
    out.push(...pageArrows(art, view, this.pages.length));
    return out;
  }

  /** What a tab's page has besides its boxes. [2209 GameSettingsLayer::addSpecialContent] */
  private special(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const tab = OPTIONS_TABS[this.tab].id;
    const out: Widget[] = [];
    if (tab === "gameplay" && this.page === 0) {
      // The port's own: the PC build's Keys button, in the corner the Audio
      // tab keeps its folder in. [2209 GameSettingsLayer::onCustomButton -1003]
      out.push(textButton(art, "keys", cx + TABBED.w / 2 - 38, cy - TABBED.h / 2 + 30, "Keys", 48, { frame: FRAMES.buttonRed, font: "goldFont", height: 25, maxScale: 0.55 }));
    }
    if (tab === "audio" && this.page === 0) {
      out.push(...this.offsetControl(view));
      // The saved-songs folder, which only the menu's Options has. [2209 addSpecialContent: tag -1001, sizeMult 1.2, 38 in from the bottom-right corner]
      if (!this.inLevel) out.push(...spriteButton(art, "savedSongs", cx + TABBED.w / 2 - OPTION_DEAD_ENDS.savedSongsIn, cy - TABBED.h / 2 + OPTION_DEAD_ENDS.savedSongsIn, FRAMES.savedSongs, { sizeMult: 1.2 }));
    }
    if (tab === "editor" && this.page === 0) out.push(...this.editorSteppers(view));
    if (tab === "other" && this.page === 1) {
      // [2209 addSpecialContent: ButtonSprite("Clear Plat. Saves", 0, 0, 0.475, false, goldFont, GJ_button_05, 25), tag -1004]
      const c = OPTION_DEAD_ENDS.clearPlat;
      const text = "Clear Plat. Saves";
      const width = art.measure?.("goldFont", text, { scale: c.scale }).width ?? 112;
      out.push(textButton(art, "clearPlatSaves", cx + c.dx, cy - TABBED.h / 2 + c.up, text, width, { frame: FRAMES.buttonGrey, height: c.h, maxScale: c.scale }));
    }
    return out;
  }

  /**
   * The Editor tab's two steppers, for the editor's button bar. The port has
   * no editor, so they show the game's starting values and their arrows say so.
   * [2209 addSpecialContent; onButtonsPerRow 6..12, onButtonRows 2..3]
   */
  private editorSteppers(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const y = view.height / 2 - TABBED.h / 2 + OPTION_DEAD_ENDS.steppers.up;
    const out: Widget[] = [];
    for (const s of OPTION_DEAD_ENDS.steppers.rows) {
      out.push(label(art, s.text, cx + s.labelDx, y - 1, { font: "goldFont", scale: 0.45, anchorX: 0, align: "left" }));
      out.push(label(art, String(s.value), cx + s.valueDx, y, { font: "goldFont", scale: 0.85 }));
      out.push(...spriteButton(art, `${s.id}:down`, cx + s.valueDx - 32, y - 2, s.arrow, { scale: 0.6, sizeMult: 2 }));
      out.push(...spriteButton(art, `${s.id}:up`, cx + s.valueDx + 32, y - 2, s.arrow, { scale: 0.6, sizeMult: 2, flipX: true }));
    }
    return out;
  }

  private get offset(): number {
    return this.game.save.get().settings.musicOffsetMs;
  }

  private offsetControl(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const c = OFFSET_CONTROL;
    const px = view.width / 2 + c.anchor.x;
    const py = view.height / 2 + c.anchor.y;
    const out: Widget[] = [];
    out.push(label(art, "Offset", px + c.label.dx, py + c.label.dy, { scale: Math.min(c.label.scale, art.fit?.("bigFont", "Offset", 39, c.label.scale) ?? c.label.scale) }));
    const box = rect(px + c.box.dx - c.box.w / 2, py + c.box.dy - c.box.h / 2, c.box.w, c.box.h);
    out.push({ kind: "panel", rect: box, frame: FRAMES.offsetField, tint: { r: 0, g: 0, b: 0 }, alpha: 100 / 255 });
    const typing = this.offsetField?.focused === true;
    // The game takes the number as it is typed, so leaving the box any way keeps it. [2209 valueDidChange -3]
    if (typing) this.commitOffset();
    const shown = typing ? this.offsetField!.value || " " : String(this.offset);
    out.push(label(art, shown, box.x + box.w / 2, box.y + box.h / 2, { scale: Math.min(0.5, art.fit?.("bigFont", shown, box.w - 6, 0.5) ?? 0.5) }));
    out.push({ kind: "button", id: "offsetField", rect: box, label: { text: "", scale: 0 }, tint: TRANSPARENT });
    const s = c.slider;
    const value = (Math.max(c.min, Math.min(c.max, this.offset)) - c.min) / (c.max - c.min);
    out.push({ kind: "slider", id: "offset", rect: rect(px + s.dx - s.w / 2, py + s.dy - s.h / 2, s.w, s.h), value, scale: s.thumb });
    out.push(...spriteButton(art, "info:offset", px + c.info.dx, py + c.info.dy, FRAMES.infoIcon, { scale: 0.5, sizeMult: 1.5 }));
    return out;
  }

  private setOffset(ms: number): void {
    const v = Math.trunc(ms);
    if (v === this.offset) return;
    changeSettings(this.game, (s) => void (s.musicOffsetMs = v));
    this.game.save.settingsChanged?.("offset");
  }

  private showTab(i: number, page = this.tabPages[i] ?? 0): void {
    this.offsetField?.blur();
    this.tab = i;
    this.page = Math.max(0, Math.min(page, this.pages.length - 1));
    this.tabPages[i] = this.page;
    remembered.tab = this.tab;
    remembered.page = this.page;
  }

  onPress(id: string): boolean {
    if (id === "close") {
      this.game.stack.pop();
      return true;
    }
    if (id.startsWith("tab:")) {
      const i = OPTIONS_TABS.findIndex((t) => t.id === id.slice(4));
      if (i >= 0) this.showTab(i);
      return true;
    }
    if (id === "prev" || id === "next") {
      // [2209 TabbedPopupLayer::onTabPage: round and round]
      const n = this.pages.length;
      if (n > 1) this.showTab(this.tab, (this.page + (id === "next" ? 1 : -1) + n) % n);
      return true;
    }
    if (id === "keys") {
      this.game.stack.push(new KeybindingsScreen(this.game));
      return true;
    }
    if ((OPTION_DEAD_END_IDS as readonly string[]).includes(id)) {
      notInPort(this.game);
      return true;
    }
    if (id === "offsetField") {
      this.offsetField ??= new TextField({ maxLength: 6, allowed: /[-0-9]/, onSubmit: () => this.commitOffset() });
      this.offsetField.value = String(this.offset);
      this.offsetField.focus();
      return true;
    }
    if (id === "info:offset") {
      this.game.stack.push(new InfoScreen(this.game, "Music Offset", "Offset the game music in milliseconds.", OPTION_INFO_W));
      return true;
    }
    const [kind, key] = id.split(":");
    const entry = this.pages[this.page]?.find((e) => this.entryId(e) === key);
    if (!entry) return false;
    if (kind === "info") {
      const info = entry.kind === "bar" ? "" : (entry.info ?? "");
      if (info) this.game.stack.push(new InfoScreen(this.game, entry.text.replace(/\n/g, " "), info, OPTION_INFO_W));
      return true;
    }
    if (kind !== "toggle") return false;
    this.toggle(entry);
    return true;
  }

  /** [2209 GameSettingsLayer::valueDidChange] */
  private toggle(e: Exclude<OptionEntry, { kind: "break" }>): void {
    if (e.kind === "bar") {
      changeSettings(this.game, (s) => void (s.showProgressBar = !s.showProgressBar));
      this.game.save.settingsChanged?.("bar");
      return;
    }
    if (e.kind === "sync") {
      if (!shopItemOwned(this.game.save.get(), MUSIC_UNLOCKER.type, MUSIC_UNLOCKER.id)) {
        // The box stays as it was, and Scratch explains. [showPracticeMusicSyncUnlockInfo]
        const said = MUSIC_SYNC_LINES[this.musicSyncLine];
        this.musicSyncLine = (this.musicSyncLine + 1) % MUSIC_SYNC_LINES.length;
        this.game.stack.push(new DialogScreen(this.game, [said], { colour: said.name === "Scratch" ? 2 : 4 }));
        return;
      }
      changeSettings(this.game, (s) => void (s.practiceMusicSync = !s.practiceMusicSync));
      this.game.save.settingsChanged?.("practiceMusicSync");
      return;
    }
    changeSettings(this.game, (s) => setGv(s, e.id, !gvOn(s, e.id)));
    this.game.save.settingsChanged?.(e.id);
  }

  private commitOffset(): void {
    const text = this.offsetField?.value.trim() ?? "";
    const n = Number.parseInt(text, 10);
    if (Number.isFinite(n)) this.setOffset(Math.max(-10000, Math.min(10000, n)));
  }

  onDrag(id: string, _dx: number, _dy: number, x: number): boolean {
    if (id !== "offset") return false;
    const widget = this.build(this.game.view).find((w) => w.kind === "slider" && w.id === "offset");
    if (!widget || widget.kind !== "slider") return true;
    const c = OFFSET_CONTROL;
    this.setOffset(Math.round(c.min + sliderValueAt(widget, x) * (c.max - c.min)));
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (this.offsetField?.focused) return true;
    if (code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    if (code === "ArrowLeft" || code === "ArrowRight") return this.onPress(code === "ArrowRight" ? "next" : "prev");
    return false;
  }
}

/**
 * What the pause menu's gear opens: Options, with the level attached. The
 * level stops behind it. [2209 PauseLayer::onSideButtonPressed case 0]
 */
export class GameOptionsScreen extends OptionsScreen {
  override readonly name: string = "gameOptions";
  readonly freezesLevel = true;

  constructor(game: Game) {
    super(game, true);
  }
}

// ---------------------------------------------------------------------------
// How To Play

/**
 * How To Play's five pages: the text, its scale, how far down it starts, and
 * its line spacing. [2209 TutorialLayer::loadPage]
 *
 * `lift` is how many lines above the TextArea's anchor the first line really
 * sits. Pages 1 and 2 start on the anchor, but on the emulator pages 3 to 5
 * (whose lines wrap) start a whole line higher, so their text stays clear of
 * the picture. [meas data/ref-2209/screens/settings-howtoplay.png and
 *  settings-howtoplay-p2..p5.png: first lines at cy +56, +56, +67, +69, +67]
 */
export const TUTORIAL_PAGES: readonly { text: string; scale: number; dy: number; line: number; lift: number }[] = [
  { text: "<cg>Tap</c> the screen to jump.\n<cg>Hold</c> down to keep jumping.", scale: 0.7, dy: 0, line: 40, lift: 0 },
  { text: "<cg>Hold</c> to fly up.\n<cg>Release</c> to fly down.", scale: 0.7, dy: 0, line: 40, lift: 0 },
  { text: "You can enter <cl>practice mode</c> from the pause menu.\nPractice mode lets you place <cg>checkpoints</c>.", scale: 0.6, dy: -13, line: 40, lift: 1 },
  { text: "You can place checkpoints manually, or use the auto-checkpoint feature.\nTap the delete button to remove your last checkpoint.", scale: 0.55, dy: -13, line: 45, lift: 1 },
  { text: "<cy>Jump Orbs</c> activate when you are on top of them.\n<cg>Tap</c> while touching an orb to interact with it and use its effect.", scale: 0.6, dy: -13, line: 40, lift: 1 },
];

/** How far over its anchor the first line's middle sits, past `lift`. [meas, as above] */
const TUTORIAL_TEXT_RAISE = 3;

/** The pictures, fetched once each. hd: 610 x 182 pixels, 305 x 91 units. */
const tutorialPictures = new Map<number, ImageBitmap | null>();
const TUTORIAL_PICTURE = { w: 305, h: 91 };

function tutorialPicture(n: number): ImageBitmap | null {
  if (tutorialPictures.has(n)) return tutorialPictures.get(n) ?? null;
  tutorialPictures.set(n, null);
  if (typeof fetch !== "function" || typeof createImageBitmap !== "function") return null;
  void fetch(assetUrl(`ui/tutorial/tutorial_${String(n).padStart(2, "0")}.png`))
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then((b) => createImageBitmap(b))
    .then((img) => tutorialPictures.set(n, img))
    .catch(() => undefined);
  return null;
}

/**
 * How To Play: a brown popup, a page at a time, each with a picture and a
 * line or two. [2209 OptionsLayer::onHelp -> TutorialLayer::create; init:
 * GJ_square01 420 x 260, the title in bigFont 25 under the top (at most 300
 * wide), the close button at (-200, 120) with sizeMult 1.6, Next (ButtonSprite
 * 220, bigFont 0.6, GJ_button_01, 40 tall) at (158, -80) and Exit there on the
 * last page; loadPage: the picture's corner at (-200, -120), the text a
 * centred TextArea 400 wide hanging from 55 + dy]
 */
export class TutorialScreen implements Screen {
  readonly name = "tutorial";
  readonly opaque = false;
  readonly ticksBelow = false;
  /** 1 to 5. */
  page = 1;

  constructor(private readonly game: Game) {
    for (let n = 1; n <= TUTORIAL_PAGES.length; n++) tutorialPicture(n);
  }

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const page = TUTORIAL_PAGES[this.page - 1];
    const titleScale = Math.min(1, art.fit?.("bigFont", "How To Play", 300, 1) ?? 1);
    const out: Widget[] = [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - 210, cy - 130, 420, 260), frame: FRAMES.panel },
      label(art, "How To Play", cx, cy + 105, { scale: titleScale }),
    ];
    const picture = tutorialPicture(this.page);
    if (picture) out.push({ kind: "image", rect: rect(cx - 200, cy - 120, TUTORIAL_PICTURE.w, TUTORIAL_PICTURE.h), image: picture });
    const lineH = page.line * page.scale;
    const firstMid = cy + 55 + page.dy + TUTORIAL_TEXT_RAISE + page.lift * lineH;
    out.push(...richText(art, page.text, cx, firstMid + lineH / 2, { font: "bigFont", scale: page.scale, maxWidth: 400, lineHeight: lineH, align: "center" }));
    const last = this.page >= TUTORIAL_PAGES.length;
    out.push(textButton(art, last ? "exit" : "next", cx + 158, cy - 80, last ? "Exit" : "Next", (art.measure?.("bigFont", "Next", { scale: 0.6 }).width ?? 60) + 4, { font: "bigFont", height: 40, maxScale: 0.6 }));
    out.push(...spriteButton(art, "close", cx - 200, cy + 120, FRAMES.close, { sizeMult: 1.6 }));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "close" || id === "exit") {
      this.game.stack.pop();
      return true;
    }
    if (id === "next") {
      this.page = Math.min(TUTORIAL_PAGES.length, this.page + 1);
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    if (code === "ArrowRight" || code === "Enter" || code === "Space") return this.onPress(this.page >= TUTORIAL_PAGES.length ? "exit" : "next");
    return false;
  }
}

// ---------------------------------------------------------------------------
// Video Options

const QUALITY_LABELS: Record<TextureQuality, string> = { auto: "Auto", low: "Low", medium: "Medium", high: "High" };

/**
 * Window sizes the graphics page steps through, smallest first. Only the
 * ones that fit the screen are offered, and the largest of those starts
 * selected. [gdp GameManager::resolutionForKey :113224, VideoOptionsLayer::init
 * :364671]
 */
const RESOLUTIONS: readonly { w: number; h: number }[] = [
  { w: 640, h: 480 }, { w: 720, h: 480 }, { w: 720, h: 576 }, { w: 800, h: 600 },
  { w: 1024, h: 768 }, { w: 1152, h: 864 }, { w: 1176, h: 664 }, { w: 1280, h: 720 },
  { w: 1280, h: 768 }, { w: 1280, h: 800 }, { w: 1280, h: 960 }, { w: 1280, h: 1024 },
  { w: 1360, h: 768 }, { w: 1366, h: 768 }, { w: 1440, h: 900 }, { w: 1600, h: 900 },
  { w: 1600, h: 1024 }, { w: 1600, h: 1200 }, { w: 1680, h: 1050 }, { w: 1768, h: 992 },
  { w: 1920, h: 1080 }, { w: 1920, h: 1200 }, { w: 1920, h: 1440 }, { w: 2048, h: 1536 },
  { w: 2560, h: 1440 }, { w: 2560, h: 1600 }, { w: 3840, h: 2160 },
];

/** Grey, for a control the current fullscreen choice has switched off. */
const DIMMED = { r: 120, g: 120, b: 130 };

function resolutionsThatFit(): { w: number; h: number }[] {
  const w = typeof screen !== "undefined" && screen.width > 0 ? screen.width : 1920;
  const h = typeof screen !== "undefined" && screen.height > 0 ? screen.height : 1080;
  const fit = RESOLUTIONS.filter((r) => r.w <= w && r.h <= h);
  return fit.length > 0 ? fit : [{ w, h }];
}

/** [gdp VideoOptionsLayer::init: GJ_square01 360 x 260] */
const VIDEO_BOX = { w: 360, h: 260 };

function isFullscreen(): boolean {
  return typeof document !== "undefined" && document.fullscreenElement != null;
}

export class VideoOptionsScreen implements Screen {
  readonly name = "videoOptions";
  readonly opaque = false;
  readonly ticksBelow = false;
  private quality: TextureQuality;
  private fullscreen = isFullscreen();
  private readonly resolutions = resolutionsThatFit();
  private resolution: number;
  private readonly resolutionStart: number;

  constructor(private readonly game: Game) {
    this.quality = game.save.get().settings.textureQuality;
    this.resolution = this.resolutions.length - 1;
    this.resolutionStart = this.resolution;
  }

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [
      shade(view, 75 / 255),
      { kind: "panel", rect: rect(cx - VIDEO_BOX.w / 2, cy - VIDEO_BOX.h / 2, VIDEO_BOX.w, VIDEO_BOX.h), frame: FRAMES.panel },
      label(art, "Video Options", cx, cy + VIDEO_BOX.h / 2 - 14, { font: "goldFont", scale: 0.7 }),
    ];

    // Fullscreen turns the window-size row off and the borderless box on.
    // [gdp VideoOptionsLayer::toggleResolution :364155, createToggleButton :364707]
    const windowed = !this.fullscreen;
    const dim = windowed ? undefined : DIMMED;
    out.push(...checkbox(art, "fullscreen", cx - 65, cy + 85, this.fullscreen, { scale: 0.7, text: "Fullscreen", textScale: 0.5, textWidth: 100 }));
    out.push(...checkbox(art, "borderless", cx - 65, cy + 48, false, { scale: 0.7, text: "Borderless", textScale: 0.5, textWidth: 90, tint: windowed ? DIMMED : undefined, enabled: this.fullscreen }));
    out.push(...checkbox(art, "fix", cx + 78, cy + 48, false, { scale: 0.7, text: "Fix", textScale: 0.5, textWidth: 40, tint: DIMMED, enabled: false }));

    const size = this.resolutions[this.resolution] ?? this.resolutions[0];
    const sizeText = size ? `${size.w}x${size.h}` : "";
    const ry = cy - 8;
    out.push(label(art, "Windowed Resolution", cx, ry + 25, { font: "goldFont", scale: 0.8, tint: dim }));
    out.push(label(art, sizeText, cx, ry, { scale: art.fit?.("bigFont", sizeText, 100, 0.75) ?? 0.75, tint: dim }));
    out.push(...spriteButton(art, "resDown", cx - 70, ry, FRAMES.stepLeft, { sizeMult: 2, tint: dim, enabled: windowed }));
    out.push(...spriteButton(art, "resUp", cx + 70, ry, FRAMES.stepRight, { sizeMult: 2, tint: dim, enabled: windowed }));

    // [gdp VideoOptionsLayer::init :364748 quality at cy-66, heading 25 above, arrows 70 out, sizeMult 2]
    const qy = cy - 66;
    const qualityText = QUALITY_LABELS[this.quality];
    out.push(label(art, "Texture Quality", cx, qy + 25, { font: "goldFont", scale: 0.8 }));
    out.push(label(art, qualityText, cx, qy, { scale: art.fit?.("bigFont", qualityText, 100, 0.75) ?? 0.75 }));
    out.push(...spriteButton(art, "qualityDown", cx - 70, qy, FRAMES.stepLeft, { sizeMult: 2 }));
    out.push(...spriteButton(art, "qualityUp", cx + 70, qy, FRAMES.stepRight, { sizeMult: 2 }));

    const by = cy - VIDEO_BOX.h / 2 + 23;
    out.push(textButton(art, "cancel", cx - 55, by, "Back", 80));
    out.push(textButton(art, "apply", cx + 55, by, "Apply", 80));
    out.push(...spriteButton(art, "close", cx - VIDEO_BOX.w / 2 + 5, cy + VIDEO_BOX.h / 2 - 5, FRAMES.close, { sizeMult: 1.5 }));
    out.push(textButton(art, "advanced", cx + 132, cy + 110, "Advanced", 60, { frame: FRAMES.buttonRed, font: "goldFont", height: 25, maxScale: 0.6 }));
    return out;
  }

  onPress(id: string): boolean {
    switch (id) {
      case "close":
      case "cancel":
        this.game.stack.pop();
        return true;
      case "fullscreen":
        this.fullscreen = !this.fullscreen;
        return true;
      case "borderless":
        if (!this.fullscreen) return true;
        notInPort(this.game);
        return true;
      case "fix":
      case "advanced":
        notInPort(this.game);
        return true;
      case "resDown":
      case "resUp": {
        if (this.fullscreen) return true;
        const n = this.resolutions.length;
        this.resolution = (this.resolution + (id === "resUp" ? 1 : -1) + n) % n;
        return true;
      }
      case "qualityDown":
      case "qualityUp": {
        const n = TEXTURE_QUALITIES.length;
        const i = Math.max(0, TEXTURE_QUALITIES.indexOf(this.quality));
        this.quality = TEXTURE_QUALITIES[(i + (id === "qualityUp" ? 1 : -1) + n) % n] ?? this.quality;
        return true;
      }
      case "apply":
        this.apply();
        return true;
    }
    return false;
  }

  private apply(): void {
    if (this.fullscreen !== isFullscreen()) {
      const done = this.fullscreen ? document.documentElement.requestFullscreen?.() : document.exitFullscreen?.();
      void done?.catch(() => this.game.say("Fullscreen isn't available here."));
    }
    const saved = this.game.save.get().settings.textureQuality;
    if (this.quality !== saved) {
      changeSettings(this.game, (s) => void (s.textureQuality = this.quality));
      // The sheets are chosen as the game loads, so they only change with a
      // reload, and only when the new quality wants other ones than are
      // loaded (Auto and High are the same sheets with Performance Mode off).
      // This page opens from the main menu alone, so no level is lost.
      if (this.game.reloadForTextures?.()) return;
    }
    if (this.resolution !== this.resolutionStart) notInPort(this.game);
    this.game.stack.pop();
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// The info popup

/** [gdp FLAlertLayer::create(…, "OK", …, 380)] */
const INFO_W = 380;

/**
 * The game's info alert: a title in gold, the text in chatFont with its
 * colour tags, and OK. An Options box's is titled with the box's own label
 * and is 430 wide. [2209 InfoAlertButton::activate, FLAlertLayer::init]
 */
export class InfoScreen implements Screen {
  readonly name = "info";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(
    private readonly game: Game,
    readonly title: string,
    readonly text: string,
    private readonly width = INFO_W,
    /** Called once the alert has been closed, by OK or a key. */
    private readonly onClose?: () => void,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  private close(): void {
    this.game.stack.pop();
    this.onClose?.();
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const w = this.width;
    const textOpts: RichTextOptions = { font: "chatFont", scale: 1, maxWidth: w - 60, lineHeight: 20, align: "center" };
    const lines = richLineCount(art, this.text, textOpts);
    const h = Math.max(140, lines * 20 + 100);
    const top = cy + h / 2;
    const middle = (top - 45 + cy - h / 2 + 50) / 2;
    const titleScale = Math.min(0.9, art.fit?.("goldFont", this.title, w - 40, 0.9) ?? 0.9);
    return [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - w / 2, cy - h / 2, w, h), frame: FRAMES.panel },
      label(art, this.title, cx, top - 25, { font: "goldFont", scale: titleScale }),
      ...richText(art, this.text, cx, middle + (lines * 20) / 2, textOpts),
      textButton(art, "ok", cx, cy - h / 2 + 28, "OK", 40),
    ];
  }

  onPress(id: string): boolean {
    if (id !== "ok") return false;
    this.close();
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && (code === "Escape" || code === "Enter" || code === "Space")) {
      this.close();
      return true;
    }
    return false;
  }
}

/** What the Server page says about how online levels are reached. */
export function connectionText(): string {
  return "RobTop's servers";
}

/** The host's setup, read-only: where online levels come from and who hosts this copy. */
export class HostInfoScreen implements Screen {
  readonly name = "hostInfo";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(private readonly game: Game) {}

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const config = hostConfig();
    const h = 200;
    const top = cy + h / 2;
    const row = (name: string, value: string, y: number): Widget[] => [
      label(art, name, cx, y, { font: "goldFont", scale: 0.6 }),
      label(art, value, cx, y - 20, { font: "chatFont", maxWidth: INFO_W - 60 }),
    ];
    return [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - INFO_W / 2, cy - h / 2, INFO_W, h), frame: FRAMES.panel },
      label(art, "Server", cx, top - 25, { font: "goldFont", scale: 0.9 }),
      ...row("Online levels", connectionText(), top - 58),
      ...row("Hosted by", config.hostedBy || "Not set", top - 104),
      label(art, "Set by whoever hosts this copy of the game.", cx, top - 146, { font: "chatFont", scale: 0.7, alpha: 0.7 }),
      textButton(art, "ok", cx, cy - h / 2 + 24, "OK", 40),
    ];
  }

  onPress(id: string): boolean {
    if (id !== "ok") return false;
    this.game.stack.pop();
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && (code === "Escape" || code === "Enter" || code === "Space")) {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// The drop-downs Settings opens: Account, Soundtrack and Support

/** What every drop-down opened from Settings shares: Settings hides, Escape and back close it. */
abstract class SettingsDropDown implements Screen {
  abstract readonly name: string;
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(
    protected readonly game: Game,
    readonly hidesOpener = true,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  abstract build(view: UiViewport): Widget[];

  protected close(): void {
    this.game.audio.ui("back");
    this.game.stack.pop();
  }

  onPress(id: string): boolean {
    if (id !== "back") return false;
    this.close();
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.close();
      return true;
    }
    return false;
  }
}

/**
 * The account page as the game draws it for a player who isn't logged in:
 * Log in, Help and Register. The port has no RobTop accounts, so Log in and
 * Register say so; Help tells the player how their progress is kept here.
 * The game's Save, Load and More only show once logged in, so they are not
 * drawn. [2209 AccountLayer::customSetup: the title in goldFont 0.8 at
 * cy + 87, the text bigFont 0.4 hanging 17 under it, ButtonSprites 160 wide
 * at cy + 30, 30 - 45 and 30 - 90; updatePage]
 */
export const ACCOUNT_LAYOUT = {
  titleY: 87,
  textDrop: 17,
  /** The TextArea's first line sits on its anchor, so the two lines' middle is half a line (14) under it. [meas settings-account.png: lines at cy + 69.6 and + 55.7] */
  textMid: -7,
  textScale: 0.4,
  buttonW: 160,
  login: 30,
  help: -15,
  register: -60,
} as const;

/** The account page's buttons for what the port doesn't have. */
export const ACCOUNT_DEAD_ENDS = ["login", "register"] as const;

export class AccountScreen extends SettingsDropDown {
  readonly name = "account";

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const L = ACCOUNT_LAYOUT;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out = dropDown(art, view, "Account");
    out.push(label(art, "Not logged in", cx, cy + L.titleY, { font: "goldFont", scale: 0.8 }));
    out.push(label(art, "Create an account to back up\nand load your data from the cloud", cx, cy + L.titleY - L.textDrop + L.textMid, { scale: L.textScale, align: "center" }));
    out.push(textButton(art, "login", cx, cy + L.login, "Log in", L.buttonW));
    out.push(textButton(art, "accountHelp", cx, cy + L.help, "Help", L.buttonW));
    out.push(textButton(art, "register", cx, cy + L.register, "Register", L.buttonW));
    return out;
  }

  onPress(id: string): boolean {
    if ((ACCOUNT_DEAD_ENDS as readonly string[]).includes(id)) {
      notInPort(this.game);
      return true;
    }
    if (id === "accountHelp") {
      this.game.stack.push(new InfoScreen(this.game, "Account", "Your stars, coins, icons and settings are saved as you play, and come back whenever you sign in."));
      return true;
    }
    return super.onPress(id);
  }
}

/** One soundtrack row's height. [meas off the reference] */
const SONG_ROW = 60;
/** The practice track the game lists last. [gdp SongsLayer::customSetup :374763, SongObject -1] */
const PRACTICE_SONG = { title: "Practice: Stay Inside Me", artist: "OcularNebula", file: "StayInsideMe.mp3" };

/**
 * The official soundtrack, one row a song with View to listen.
 * [gdp SongsLayer::customSetup :374667, SongCell::loadFromObject :133259]
 */
export class SongsScreen extends SettingsDropDown {
  readonly name = "songs";
  private scroll = 0;

  private songs(): Array<{ title: string; artist: string; file: string }> {
    const out: Array<{ title: string; artist: string; file: string }> = [];
    for (let i = 0; i <= 21; i++) {
      const s = this.game.strings.song(i);
      if (s) out.push({ title: s.title, artist: s.artist ?? "", file: s.file });
    }
    out.push(PRACTICE_SONG);
    return out;
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const list = tableRect(view);
    const out = dropDown(art, view, "Soundtrack");
    const rows = this.songs().map((song, i): Widget[] => {
      const row: Widget[] = [{ kind: "fill", rect: rect(0, 0, list.w, SONG_ROW), tint: listRowTint(i) }];
      const titleScale = Math.min(0.7, art.fit?.("bigFont", song.title, 240, 0.7) ?? 0.7);
      row.push(label(art, song.title, 10, SONG_ROW / 2 + 10, { scale: titleScale, anchorX: 0 }));
      if (song.artist) {
        const by = `By ${song.artist}`;
        row.push(label(art, by, 12, SONG_ROW / 2 - 11, { font: "goldFont", scale: Math.min(0.7, art.fit?.("goldFont", by, 140, 0.7) ?? 0.7), anchorX: 0 }));
      }
      row.push(textButton(art, `song:${i}`, list.w - 9 - (45 + BUTTON_PAD) / 2, SONG_ROW / 2, "View", 45, { font: "bigFont", maxScale: 0.6, height: 30 }));
      return row;
    });
    out.push({ kind: "list", id: "songs", rect: list, rowSize: SONG_ROW, rows, scroll: this.scroll });
    out.push(...tableBars(art, view, "Soundtrack"));
    return out;
  }

  onPress(id: string): boolean {
    if (id.startsWith("song:")) {
      const song = this.songs()[Number(id.slice(5))];
      if (song) this.game.stack.push(new SongInfoScreen(this.game, song));
      return true;
    }
    return super.onPress(id);
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "songs") return false;
    const rows = this.songs().map(() => []);
    const metrics = listMetrics({ kind: "list", id, rect: tableRect(this.game.view), rowSize: SONG_ROW, rows, scroll: this.scroll });
    this.scroll = Math.max(0, Math.min(metrics.maxScroll, this.scroll + dy));
    return true;
  }

  exit(): void {
    this.game.audio.stopSong();
  }
}

/** A song's card: its name and artist, and a button to listen. */
class SongInfoScreen implements Screen {
  readonly name = "songInfo";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(
    private readonly game: Game,
    private readonly song: { title: string; artist: string; file: string },
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const playing = this.game.audio.isPlayingSong(this.song.file);
    const out: Widget[] = [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - 170, cy - 75, 340, 150), frame: FRAMES.panel },
      label(art, this.song.title, cx, cy + 45, { scale: Math.min(0.7, art.fit?.("bigFont", this.song.title, 300, 0.7) ?? 0.7) }),
    ];
    if (this.song.artist) out.push(label(art, `By ${this.song.artist}`, cx, cy + 18, { font: "goldFont", scale: 0.7 }));
    out.push(textButton(art, "listen", cx - 55, cy - 40, playing ? "Stop" : "Play", 80));
    out.push(textButton(art, "ok", cx + 55, cy - 40, "OK", 80));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "listen") {
      if (this.game.audio.isPlayingSong(this.song.file)) this.game.audio.stopSong();
      else this.game.audio.playSong(this.song.file);
      return true;
    }
    if (id !== "ok") return false;
    this.game.stack.pop();
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && (code === "Escape" || code === "Enter")) {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

/** [2209 SupportLayer::onLinks: "Support Links", in this order] */
export const SUPPORT_LINKS = [
  { name: "FAQ", url: "https://www.boomlings.com/FAQ" },
  { name: "Wiki", url: "https://www.geometrydash.com/wiki" },
  { name: "Editor Guide", url: "https://www.boomlings.com/GDEditor" },
  { name: "Rating System", url: "https://www.boomlings.com/GDRating" },
  { name: "Leaderboards", url: "https://www.boomlings.com/GDLeaderboards" },
  { name: "Editor Guide (Spanish)", url: "https://www.boomlings.com/GDEditor-ES" },
  { name: "Rating System (Spanish)", url: "https://www.boomlings.com/GDRating-ES" },
  { name: "Leaderboards (Spanish)", url: "https://www.boomlings.com/GDLeaderboards-ES" },
  { name: "Editor Guide (Russian)", url: "https://www.boomlings.com/GDEditor-RU" },
  { name: "Rating System (Russian)", url: "https://www.boomlings.com/GDRating-RU" },
  { name: "Leaderboards (Russian)", url: "https://www.boomlings.com/GDLeaderboards-RU" },
];

const SFX_CREDITS = [
  { name: "Epic Stock Media", url: "https://epicstockmedia.com" },
  { name: "Cyberwave Orchestra", url: "https://cyberwaveorchestra.com" },
  { name: "Fusehive", url: "http://fusehive.com" },
  { name: "SoundMorph", url: "https://www.soundmorph.com" },
  { name: "Stormwave Audio", url: "https://stormwave-audio.com" },
  { name: "David Dumais", url: "https://www.daviddumaisaudio.com" },
];

/**
 * Support: the game's links, who made it, and, where the game has its Low
 * Detail Mode box, the port's Performance Mode: simpler visuals for a slower
 * device, with the player's own Particles and Screen Effects left as they
 * set them (schema.performanceModeOn, Game.applyPerformance).
 * [gdp SupportLayer::customSetup :372958, createToggleButton :372872]
 */
export class SupportScreen extends SettingsDropDown {
  readonly name = "support";
  /** Seconds the page has been up, for the hint fading in. */
  private age = 0;

  update(dt: number): void {
    this.age += dt;
  }

  private get performance(): boolean {
    return performanceModeOn(this.game.save.get().settings);
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out = dropDown(art, view, "Support");
    const small = { font: "bigFont" as const, maxScale: 0.5, height: 30 };
    out.push(textButton(art, "links", cx - 100, cy + 80, "Links", 70, small));
    out.push(textButton(art, "contact", cx, cy + 80, "Contact", 70, small));
    out.push(textButton(art, "sfx", cx + 100, cy + 80, "SFX", 70, small));
    out.push(textButton(art, "privacy", cx - 50, cy + 40, "Privacy", 70, small));
    out.push(textButton(art, "tos", cx + 50, cy + 40, "ToS", 70, small));

    out.push({ kind: "sprite", x: cx - 55, y: cy + 2, frame: FRAMES.developedBy });
    out.push(...spriteButton(art, "robtopSite", cx + 45, cy + 2, FRAMES.robtop));
    // The port's own credit, under RobTop's.
    out.push(label(art, "Ported By:", cx - 55, cy - 24, { font: "chatFont", scale: 0.75 }));
    out.push(label(art, "Proton", cx + 45, cy - 24, { font: "bigFont", scale: 0.6 }));
    out.push({ kind: "sprite", x: cx - 55, y: cy - 50, frame: FRAMES.poweredBy });
    out.push(...spriteButton(art, "cocos", cx + 45, cy - 50, FRAMES.cocosLogo));
    out.push(label(art, "FMOD Studio by Firelight Technologies Pty Ltd.", cx, cy - 73, { font: "goldFont", scale: 0.35 }));

    const boxX = cx - 160;
    const boxY = cy - 90;
    out.push(...spriteButton(art, "performance", boxX, boxY, this.performance ? FRAMES.checkOn : FRAMES.checkOff, { scale: 0.8, sizeMult: 1.5 }));
    const boxW = sizeOf(art, FRAMES.checkOff, 0.8).w;
    const text = "Performance Mode";
    out.push(label(art, text, boxX + boxW / 2 + 8, boxY, { scale: Math.min(0.35, art.fit?.("bigFont", text, 120, 0.35) ?? 0.35), anchorX: 0 }));

    // A word for the vault, faint in the corner until its secret is found:
    // white, fading up to 100 over ten seconds.
    // [2209 SupportLayer::customSetup: unless geometry.ach.secret08 is earned]
    if (!this.game.save.get().totals.earned.includes("geometry.ach.secret08")) {
      const alpha = (Math.min(1, this.age / 10) * 100) / 255;
      out.push(label(art, '"blockbite"', view.width - 32, 8, { font: "chatFont", scale: 0.5, alpha }));
    }
    return out;
  }

  onPress(id: string): boolean {
    switch (id) {
      case "links":
        this.game.stack.push(new LinkListScreen(this.game, "Support Links", SUPPORT_LINKS));
        return true;
      case "sfx":
        this.game.stack.push(new LinkListScreen(this.game, "SFX Library Credits", SFX_CREDITS));
        return true;
      case "contact":
        this.game.stack.push(new InfoScreen(this.game, "Contact", "This version of the game runs here rather than in RobTop's app, so RobTop's support can't help with it."));
        return true;
      case "privacy":
        openLink("https://www.robtopgames.com/privacy");
        return true;
      case "tos":
        openLink("https://www.robtopgames.com/tos");
        return true;
      case "robtopSite":
        openLink("https://www.robtopgames.com");
        return true;
      case "cocos":
        openLink("https://www.cocos2d-x.org");
        return true;
      case "performance": {
        const on = !this.performance;
        changeSettings(this.game, (s) => {
          s.performanceMode = on;
        });
        // The mode loads smaller art, and art is loaded once, as the game
        // starts: so where the art loaded is no longer the art wanted (the
        // texture quality on Auto), the game starts over. Turning on, that
        // waits for the hint, which says so; turning off, it is at once.
        // Never with a level open (Game.reloadForTextures refuses).
        const reloads = this.game.textureResStale?.() === true && this.game.canReload?.() === true;
        const reload = (): void => void this.game.reloadForTextures?.();
        if (on) this.game.stack.push(new InfoScreen(this.game, "Performance Mode", reloads ? PERFORMANCE_HINT_RELOAD : PERFORMANCE_HINT, undefined, reload));
        else reload();
        return true;
      }
    }
    return super.onPress(id);
  }
}

/** What Performance Mode does, shown when it is turned on. */
export const PERFORMANCE_HINT =
  "Runs the game faster on slower devices with simpler visuals: no particles, fewer screen effects, plain backgrounds, less decoration, and a lower resolution when needed. Levels play exactly the same. Some changes start with the next level you play.";

/** The same where turning it on also reloads the game for its smaller art: closing the hint does it. */
export const PERFORMANCE_HINT_RELOAD =
  "Runs the game faster on slower devices with simpler visuals: no particles, fewer screen effects, plain backgrounds, less decoration, and a lower resolution when needed. Levels play exactly the same. The game will reload when you press OK.";

/** One link's row. [2209 CustomListView::getCellHeight(0x20) = 24] */
const LINK_ROW = 24;

/**
 * A titled list of links on the green drop-down table: each row the link's
 * name and Open. [2209 URLViewLayer::init: GJDropDownLayer with a 356 x 220
 * CustomListView of URL cells; URLCell::loadFromObject: the name in bigFont
 * from x 15, at most 250 wide and 0.5; "Open" (bigFont 0.7, GJ_button_01, 30
 * tall) at 0.6, 30 in from the right]
 */
export class LinkListScreen extends SettingsDropDown {
  readonly name = "links";
  private scroll = 0;

  constructor(
    game: Game,
    readonly title: string,
    readonly links: ReadonlyArray<{ name: string; url: string }>,
  ) {
    super(game);
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const list = tableRect(view);
    const out = dropDown(art, view, this.title);
    const rows = this.links.map((link, i): Widget[] => {
      const scale = Math.min(0.5, art.fit?.("bigFont", link.name, 250, 0.5) ?? 0.5);
      const open = (art.measure?.("bigFont", "Open", { scale: 0.7 }).width ?? 50) + 20; // the frame past the caption [meas settings-support-links.png: 44 wide at 0.6]
      return [
        { kind: "fill", rect: rect(0, 0, list.w, LINK_ROW), tint: listRowTint(i) },
        label(art, link.name, 15, LINK_ROW / 2, { scale, anchorX: 0 }),
        {
          kind: "button",
          id: `link:${i}`,
          rect: rect(list.w - 30 - (open * 0.6) / 2, LINK_ROW / 2 - 9, open * 0.6, 18),
          frame: FRAMES.button,
          label: { text: "Open", font: "bigFont", scale: 0.42 },
          labelOffset: { x: 0, y: 0.5 },
        },
      ];
    });
    out.push({ kind: "list", id: "links", rect: list, rowSize: LINK_ROW, rows, scroll: this.scroll });
    out.push(...tableBars(art, view, this.title));
    return out;
  }

  onPress(id: string): boolean {
    if (id.startsWith("link:")) {
      const link = this.links[Number(id.slice(5))];
      if (link) openLink(link.url);
      return true;
    }
    return super.onPress(id);
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "links") return false;
    const rows = this.links.map(() => []);
    const metrics = listMetrics({ kind: "list", id, rect: tableRect(this.game.view), rowSize: LINK_ROW, rows, scroll: this.scroll });
    this.scroll = Math.max(0, Math.min(metrics.maxScroll, this.scroll + dy));
    return true;
  }
}
