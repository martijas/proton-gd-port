// One online level, before playing it: who made it, how hard it is, what it
// plays to, how far you have got, and the button that starts it. The level is
// downloaded as soon as the page opens, as the game's LevelInfoLayer does, so
// the play button is ready by the time it is reached for.
//
// Also the daily, weekly and event levels, which open by their special ids
// and learn what they are from the download.
//
// [2209 LevelInfoLayer::init, setupLevelInfo, updateLabelValues,
//  setupProgressBars, addProgressBar; InfoLayer::init, setupCommentsBrowser]

import type { Game } from "../../../game/game";
import { downloadLevel, lengthName, levelComments, LIST_TYPE, OnlineError, progressKey, type CommentPage, type Downloaded, type LevelComment, type OnlineLevel } from "../../../online/api";
import { OFFLINE } from "../../../online/robtop";
import { FRAMES } from "../../art";
import { corners, gradient, label, listRowTint, NO_ART, popup, shade, sizeOf, spriteButton, TRANSPARENT, type ArtLookup } from "../../chrome";
import type { Tint } from "../../draw";
import { UI_COLOURS } from "../../render";
import type { Screen } from "../../screen";
import { rect, type UiViewport } from "../../viewport";
import type { Widget } from "../../widgets";
import { ConfirmScreen, richText } from "../alert";
import { notInPort } from "../../notInPort";
import { IconKitScreen } from "../iconKit";
import { openDeathTracker } from "../deathTracker";
import {
  AUTHOR_UNREGISTERED,
  coinOffsets,
  coinTint,
  faceWidgets,
  hasOrbs,
  loadingCircle,
  NO_INTERNET,
  orbText,
  scrolled,
  shortStat,
  STARS_EARNED,
  TABLE_FILL,
} from "./common";
import { showInfo } from "./popups";
import { runTime } from "../play";
import { pointsToString } from "../../../triggers/runtime";
import type { LevelProgress } from "../../../save/schema";
import { LevelBrowserScreen } from "./browser";

/**
 * A platformer's bests on its level page, in place of the bars: "Best Time:"
 * in the pause menu's time format at (W/2, 145), or "No Best Time" 10 lower
 * when none is kept, and "Best Points:" 28 under it when they are not 0, each
 * goldFont fitted to 200 at 0.6.
 * [gdp LevelInfoLayer::setupPlatformerStats :246827-246896]
 */
export function platformerStats(art: ArtLookup, progress: Pick<LevelProgress, "bestTime" | "bestPoints">, cx: number): Widget[] {
  const time = progress.bestTime ?? 0;
  const text = time > 0 ? `Best Time: ${runTime(time)}` : "No Best Time";
  const y = time > 0 ? 145 : 135;
  const out: Widget[] = [label(art, text, cx, y, { font: "goldFont", scale: art.fit?.("goldFont", text, 200, 0.6) ?? 0.6 })];
  const points = progress.bestPoints ?? 0;
  if (points !== 0) {
    const line = `Best Points: ${pointsToString(points)}`;
    out.push(label(art, line, cx, y - 28, { font: "goldFont", scale: art.fit?.("goldFont", line, 200, 0.6) ?? 0.6 }));
  }
  return out;
}

export type LevelTarget =
  /** A level already described by a list. */
  | { level: OnlineLevel }
  /** -1, -2 or -3, today's daily, weekly or event level, under a heading. */
  | { special: number; heading: string };

/** The bars' colours. [2209 LevelInfoLayer::setupProgressBars: 0x00ff00, 0xffff00 as bytes] */
const BAR_NORMAL: Tint = { r: 0, g: 255, b: 0 };
const BAR_PRACTICE: Tint = { r: 0, g: 255, b: 255 };

/** The small gold tag after a special level's name. [2209 LevelInfoLayer::init] */
export function specialTag(special: number | null): string | null {
  if (special === -1) return "(Daily)";
  if (special === -2) return "(Weekly)";
  if (special === -3) return "(Event)";
  return null;
}

/**
 * Where the stats column's rows go: downloads, likes, length, then orbs when
 * the level has stars. [2209 LevelInfoLayer::setupLevelInfo: icons at
 *  W/2 + 80, labels at W/2 + 113; the base H/2 + 51, or + 61 with stars and
 *  28 apart rather than 30]
 */
export function statRows(cx: number, cy: number, stars: boolean): { iconX: number; labelX: number; base: number; ys: number[] } {
  const step = stars ? 28 : 30;
  const base = cy + 51 + (stars ? 10 : 0);
  const ys = [base + step, base + 1, base - step];
  if (stars) ys.push(base - step * 2);
  return { iconX: cx + 80, labelX: cx + 113, base, ys };
}

export class OnlineLevelScreen implements Screen {
  readonly name = "onlineLevel";
  readonly opaque = true;
  private info: OnlineLevel | null;
  private download: Downloaded | null = null;
  private error: string | null = null;
  private starting = false;
  private fetching = false;

  constructor(
    private readonly game: Game,
    private readonly target: LevelTarget,
  ) {
    this.info = "level" in target ? target.level : null;
  }

  enter(): void {
    this.fetch();
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private get special(): number | null {
    return "special" in this.target ? this.target.special : null;
  }

  private fetch(): void {
    this.error = null;
    this.fetching = true;
    const id = "level" in this.target ? this.target.level.id : this.target.special;
    downloadLevel(id).then(
      (got) => {
        this.fetching = false;
        this.download = got;
        // A list knows the author's name; a download by id sometimes does not.
        this.info = { ...got.info, author: got.info.author || this.info?.author || "" };
      },
      (e: unknown) => {
        this.fetching = false;
        this.error = e instanceof OnlineError && e.message !== OFFLINE ? e.message : "This level couldn't be downloaded.";
      },
    );
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const cy = h / 2;
    const out: Widget[] = [gradient(view, UI_COLOURS.menuBlue), ...corners(view, ["bottomLeft", "bottomRight"])];
    out.push(...spriteButton(art, "back", 24, h - 23, FRAMES.arrowGreen, { sizeMult: 1.6 }));

    const level = this.info;
    if (!level) {
      if (this.error) out.push(label(art, this.error, cx, cy + 10, { scale: 0.6, maxWidth: (w - 80) / 0.6 }));
      else out.push(...loadingCircle(cx, cy));
      if (this.error) out.push(...spriteButton(art, "update", w - 30, h - 30, "GJ_updateBtn_001.png"));
      return out;
    }

    // The name, with the special tag after it, and "By" under it.
    const tag = specialTag(this.special);
    const titleY = h - 17;
    const titleScale = art.fit?.("bigFont", level.name, tag ? 260 : 300, 0.8) ?? 0.8;
    out.push(label(art, level.name, cx, titleY, { scale: titleScale }));
    if (tag) {
      const titleW = art.measure?.("bigFont", level.name, { scale: titleScale }).width ?? 0;
      out.push(label(art, tag, cx + titleW / 2 + 3, titleY - 0.5, { font: "goldFont", scale: 0.6, anchorX: 0 }));
    }
    // "By" and the creator, a button to their profile when they have an
    // account, with the "view profile" hint after it until one has been seen.
    // [2209 LevelInfoLayer::init: "By %s" goldFont limited to 300 at 0.8, 26
    //  under the name, a CCMenuItemSpriteExtra to onViewProfile, disabled and
    //  0x5affff for no account; GJ_viewProfileTxt at (labelW/2 + 48, -1) from
    //  it unless the level has over 40000 objects]
    const by = `By ${level.author || "-"}`;
    const byScale = art.fit?.("goldFont", by, 300, 0.8) ?? 0.8;
    const byY = titleY - 26;
    const byW = art.measure?.("goldFont", by, { scale: byScale }).width ?? 0;
    out.push(label(art, by, cx, byY, { font: "goldFont", scale: byScale, tint: level.author ? undefined : AUTHOR_UNREGISTERED }));
    if (level.author) {
      const bh = 22 * byScale;
      out.push({ kind: "button", id: "profile", rect: rect(cx - byW / 2, byY - bh / 2, byW, bh), label: { text: "", scale: 0 }, tint: TRANSPARENT });
    }
    // A copied level has the copy mark after the name instead of the hint,
    // and the many-objects mark 18 further on.
    // [2209 LevelInfoLayer::init: collaborationIcon_001 anchored (0, 0.5) at
    //  (labelW/2 + 6, -1) when the level has an original]
    let markX = cx + byW / 2 + 6;
    if (level.original) {
      out.push({ kind: "sprite", x: markX, y: byY - 1, frame: "collaborationIcon_001.png", originX: 0 });
      markX += 18;
    }
    if (level.objects > 40000 || level.original) {
      if (level.objects > 40000) out.push({ kind: "sprite", x: markX, y: byY - 1, frame: "highObjectIcon_001.png", originX: 0 });
    } else if (level.author) {
      out.push({ kind: "sprite", x: cx + byW / 2 + 48, y: byY - 1, frame: "GJ_viewProfileTxt_001.png" });
    }

    // The play button, with the spinner over it until the level is here.
    const ready = this.download !== null && !this.starting;
    out.push(...spriteButton(art, "play", cx, cy + 51, "GJ_playBtn2_001.png", { enabled: ready }));
    if (!ready && !this.error) out.push(...loadingCircle(cx, cy + 51));
    if (this.error) out.push(label(art, this.error, cx, cy + 2, { scale: 0.4, maxWidth: 400 }));

    out.push(...this.stats(level, cx, cy));
    out.push(...this.sideColumn(level, w, h));
    out.push(...this.bars(level, cx));
    out.push(...this.songWidget(level, cx, 45));

    // Bottom left: the level's numbers, the favourite heart and the level's
    // options above them. A daily, weekly or event level has no heart.
    // [2209 LevelInfoLayer::init: GJ_infoIcon at (left + 30, bottom + 30)
    //  x1.2, the heart 38 right of it x1.1, GJ_optionsBtn at 0.6 at (30, 70);
    //  the heart, folder, list and move buttons hidden when the level is a
    //  daily]
    out.push(...spriteButton(art, "levelInfo", 30, 30, FRAMES.infoIcon, { sizeMult: 1.2 }));
    const daily = this.special !== null;
    if (!daily) {
      const fav = this.game.save.isFavourite(level.id);
      out.push(...spriteButton(art, "favourite", 68, 30, fav ? "gj_heartOn_001.png" : "gj_heartOff_001.png", { sizeMult: 1.1 }));
    }
    out.push(...spriteButton(art, "levelOptions", 30, 70, "GJ_optionsBtn_001.png", { scale: 0.6 }));
    if (!daily) out.push(...this.savedColumn(w));
    out.push(...this.cloneButton(level, h));
    // Top right: the rope to the icon kit. [2209 LevelInfoLayer::init: (W-85, H-25), x1.2]
    out.push(...spriteButton(art, "garage", w - 85, h - 25 - 8, "garageRope_001.png", { sizeMult: 1.2, originY: 0.5 }));
    return out;
  }

  /**
   * The face with its star and coins, and the stats beside the play button.
   * [2209 LevelInfoLayer::setupLevelInfo, updateLabelValues: the face at
   *  (W/2 - 100, base + 5); the star at +(8, -30) with its count 8 left at
   *  0.4, a demon's 4 lower; labels bigFont 0.5 limited to 60, the length
   *  0.35 limited to 42 when a platformer's]
   */
  private stats(level: OnlineLevel, cx: number, cy: number): Widget[] {
    const art = this.art;
    const out: Widget[] = [];
    const progress = this.game.save.onlineLevel(progressKey(level));
    const stars = level.stars > 0;
    const rows = statRows(cx, cy, stars);
    const fx = cx - 100;
    const fy = rows.base + 5;
    out.push(...faceWidgets(level, fx, fy));
    const demonDrop = level.demon ? -4 : 0;
    if (stars) {
      const sx = fx + 8;
      const sy = fy - 30 + demonDrop;
      out.push({ kind: "sprite", x: sx, y: sy, frame: level.length === 5 ? "moon_small01_001.png" : "star_small01_001.png" });
      out.push(label(art, String(level.stars), sx - 8, sy, { scale: 0.4, anchorX: 1, tint: progress.completions > 0 ? STARS_EARNED : undefined }));
    }
    if (level.coins > 0) {
      const y = fy + (stars ? -45.5 : -31.5) + demonDrop;
      coinOffsets(level.coins).forEach((dx, i) => {
        out.push({ kind: "sprite", x: fx + dx, y, frame: "usercoin_small01_001.png", tint: coinTint(level.verifiedCoins, progress.coins[i]) });
      });
    }

    const lengthText = level.length === 5 ? "Plat." : lengthName(level.length);
    const items: Array<{ frame: string; text: string }> = [
      { frame: FRAMES.downloads, text: shortStat(level.downloads) },
      { frame: level.likes < 0 ? FRAMES.dislikes : FRAMES.likes, text: shortStat(level.likes) },
      { frame: FRAMES.length, text: lengthText },
    ];
    if (stars && hasOrbs(level)) items.push({ frame: FRAMES.orb, text: orbText(level, progress.best) });
    items.forEach((it, i) => {
      const y = rows.ys[i];
      if (y === undefined) return;
      out.push({ kind: "sprite", x: rows.iconX + (i === 3 ? 1 : 0), y, frame: it.frame, originX: 0 });
      out.push(label(art, it.text, rows.labelX, y, { scale: art.fit?.("bigFont", it.text, 60, 0.5) ?? 0.5, anchorX: 0 }));
    });
    return out;
  }

  /**
   * The buttons down the right, 50 apart from the top corner: delete for a
   * saved level, refresh, the level's description and comments, then its
   * leaderboard, like, and rating its stars (unrated) and its demon (a demon).
   * [2209 LevelInfoLayer::init: (right - 30, top - 30), then 50 down;
   *  GJ_levelLeaderboardBtn, GJ_like2Btn, GJ_starBtn when the level has no
   *  stars, GJ_rateDiffBtn when it is a demon]
   */
  private sideColumn(level: OnlineLevel, w: number, h: number): Widget[] {
    const art = this.art;
    const out: Widget[] = [];
    let y = h - 30;
    if (this.game.save.isSaved(level.id)) {
      out.push(...spriteButton(art, "delete", w - 30, y, "GJ_deleteBtn_001.png"));
      y -= 50;
    }
    out.push(...spriteButton(art, "update", w - 30, y, "GJ_updateBtn_001.png", { enabled: !this.fetching }));
    y -= 50;
    out.push(...spriteButton(art, "infoLayer", w - 30, y, "GJ_infoBtn_001.png"));
    const more: Array<[string, string]> = [
      ["leaderboard", "GJ_levelLeaderboardBtn_001.png"],
      ["like", "GJ_like2Btn_001.png"],
    ];
    if (level.stars === 0) more.push(["rateStars", "GJ_starBtn_001.png"]);
    if (level.demon) more.push(["rateDemon", "GJ_rateDiffBtn_001.png"]);
    for (const [id, frame] of more) {
      y -= 50;
      out.push(...spriteButton(art, id, w - 30, y, frame));
    }
    return out;
  }

  /**
   * The saved level's own buttons right of the song: add to a list, its
   * folder with the folder's number on it, and move it to the top or the
   * bottom of the saved levels.
   * [2209 LevelInfoLayer::init: gj_folderBtn at 0.8 x1.2 at (W - 73, 80),
   *  "%i" bigFont limited to 24 at 0.55 on it, 1 above its middle;
   *  GJ_listAddBtn at 0.9 35 above it; edit_leftBtn at 0.9 x1.1 turned 90
   *  at (W - 73, 55), and flipped and turned -90 30 under it]
   */
  private savedColumn(w: number): Widget[] {
    const art = this.art;
    const x = w - 73;
    const out: Widget[] = [];
    out.push(...spriteButton(art, "addToList", x, 115, "GJ_listAddBtn_001.png", { scale: 0.9 }));
    out.push(...spriteButton(art, "folder", x, 80, "gj_folderBtn_001.png", { scale: 0.8, sizeMult: 1.2 }));
    out.push(label(art, "0", x, 80 + 0.8, { scale: Math.min(0.55, 0.8 * 0.55) }));
    // Turned a quarter, the arrow's box is its height across. The port turns
    // with y up, so the game's 90 is -90 here.
    const arrow = sizeOf(art, "edit_leftBtn_001.png", 0.9);
    const hit = (id: string, y: number): Widget => ({
      kind: "button",
      id,
      rect: rect(x - (arrow.h * 1.1) / 2, y - (arrow.w * 1.1) / 2, arrow.h * 1.1, arrow.w * 1.1),
      label: { text: "", scale: 0 },
      tint: TRANSPARENT,
    });
    out.push({ kind: "sprite", x, y: 55, frame: "edit_leftBtn_001.png", scale: 0.9, rotation: -90, pressedBy: "moveToTop" }, hit("moveToTop", 55));
    out.push({ kind: "sprite", x, y: 25, frame: "edit_leftBtn_001.png", scale: 0.9, rotation: 90, flipY: true, pressedBy: "moveToBottom" }, hit("moveToBottom", 25));
    return out;
  }

  /**
   * Copying the level into the editor, on the left: free to copy shows the
   * plain button; otherwise the locked one, which takes no press when the
   * level can't be copied at all.
   * [2209 LevelInfoLayer::init: at (left + 30, ((H - 51) + 92) / 2) for a
   *  player who neither made the level nor moderates; tryCloneLevel;
   *  GJ_duplicateBtn for password 1, GJ_duplicateLockedBtn otherwise,
   *  enabled unless the password is 0]
   */
  private cloneButton(level: OnlineLevel, h: number): Widget[] {
    const copy = level.copy ?? this.download?.info.copy ?? 0;
    const frame = copy === 1 ? "GJ_duplicateBtn_001.png" : "GJ_duplicateLockedBtn_001.png";
    return spriteButton(this.art, "clone", 30, (h - 51 + 92) / 2, frame, { enabled: copy !== 0 });
  }

  /**
   * Your bests: Normal Mode over Practice Mode, each a bar at 0.7 with its
   * percentage on it and its name above.
   * [2209 LevelInfoLayer::setupProgressBars: (W/2, bottom + 136), the second
   *  32 below; addProgressBar: "%i%%" at 0.4 on the bar, the title at 0.4,
   *  15 above]
   */
  private bars(level: OnlineLevel, cx: number): Widget[] {
    const art = this.art;
    const progress = this.game.save.onlineLevel(progressKey(level));
    // A platformer shows its best time and points instead.
    // [gdp LevelInfoLayer::init :249498-249501]
    if (level.length === 5) return platformerStats(art, progress, cx);
    const out: Widget[] = [];
    const rows = [
      { y: 136, title: "Normal Mode", value: progress.best, fill: BAR_NORMAL },
      { y: 104, title: "Practice Mode", value: progress.practiceBest, fill: BAR_PRACTICE },
    ];
    for (const bar of rows) {
      out.push({ kind: "progress", x: cx, y: bar.y, frame: FRAMES.progressBar, value: bar.value / 100, fill: bar.fill, scale: 0.7 });
      out.push(label(art, `${Math.floor(bar.value)}%`, cx, bar.y, { scale: 0.4 }));
      out.push(label(art, bar.title, cx, bar.y + 15, { scale: 0.4 }));
    }
    // The death tracker's skull right of the Normal Mode bar, for a classic level.
    // [2209 LevelInfoLayer::setupProgressBars: sideBtn_death_001 at 0.9, bar + (barW * 0.7 / 2 + 22, 0)]
    if (level.length !== 5) {
      const barW = (art.quad(FRAMES.progressBar)?.w ?? 340) * 0.7;
      out.push(...spriteButton(art, "deathTracker", cx + barW / 2 + 22, 136, FRAMES.sideDeath, { scale: 0.9 }));
    }
    return out;
  }

  /**
   * The song under it all: its name, artist and id, with the NCS badge for a
   * library song and an info button.
   * [2209 LevelInfoLayer::init: CustomSongWidget at (W/2, bottom + 45);
   *  CustomSongWidget::init: 300 x 90, the info icon at (w/2 - 14, h/2 - 15)
   *  at 0.65]
   */
  private songWidget(level: OnlineLevel, cx: number, cy: number): Widget[] {
    const art = this.art;
    const out: Widget[] = [];
    const left = cx - 150 + 12;
    let name: string;
    let artist: string;
    let idLine: string;
    const song = level.song;
    if (song.kind === "official") {
      const track = this.game.strings.song(song.index) ?? this.game.strings.song(0);
      name = track?.title ?? "Stereo Madness";
      artist = track?.artist ?? "";
      idLine = "";
    } else {
      name = song.name;
      artist = song.artist;
      idLine = song.available ? `SongID: ${song.id}` : `SongID: ${song.id}  (can't be played here)`;
    }
    let nameX = left;
    if (song.kind === "custom" && song.id >= 10_000_000) {
      out.push({ kind: "sprite", x: left, y: cy + 22, frame: "ncs_small_001.png", originX: 0 });
      nameX += (sizeOf(art, "ncs_small_001.png").w || 24) + 4;
    }
    out.push(label(art, name, nameX, cy + 22, { scale: art.fit?.("bigFont", name, 240 - (nameX - left), 0.8) ?? 0.8, anchorX: 0 }));
    if (artist) out.push(label(art, artist, left, cy + 2, { font: "goldFont", scale: art.fit?.("goldFont", artist, 200, 0.6) ?? 0.6, anchorX: 0 }));
    if (idLine) out.push(label(art, idLine, left, cy - 16, { font: "chatFont", scale: 0.6, anchorX: 0 }));
    out.push(...spriteButton(art, "songInfo", cx + 150 - 14, cy + 45 - 15, FRAMES.infoIcon, { scale: 0.65, sizeMult: 1.2 }));
    return out;
  }

  private play(): void {
    const got = this.download;
    if (!got || this.starting || !this.info) return;
    this.starting = true;
    this.game.audio.ui("play");
    this.game.startOnlineLevel(this.info, got.level).then(
      () => {
        this.starting = false;
      },
      (e: unknown) => {
        console.error(e);
        this.starting = false;
        this.game.say("This level couldn't be started.");
      },
    );
  }

  /** The level's numbers: id, version, objects, and your play. [2209 LevelInfoLayer::onLevelInfo] */
  private levelInfoText(level: OnlineLevel): string {
    const p = this.game.save.onlineLevel(progressKey(level));
    const lines = [
      `ID: <cy>${level.id}</c>`,
      `Version: <cy>${level.version}</c>`,
      `Objects: <cy>${level.objects > 0 ? level.objects : "NA"}</c>`,
      `Attempts: <cy>${p.attempts}</c>`,
      `Jumps: <cy>${p.jumps ?? 0}</c>`,
    ];
    if (level.twoPlayer) lines.push("<cg>Two player</c>");
    return lines.join("\n");
  }

  onPress(id: string): boolean {
    const game = this.game;
    const level = this.info;
    switch (id) {
      case "deathTracker":
        // [2209 LevelInfoLayer::onDeathTracker: not while the level is loading]
        if (!this.starting && level) openDeathTracker(game, { level: { id: level.id, online: true }, name: level.name });
        return true;
      case "back":
        game.audio.ui("back");
        game.stack.pop();
        return true;
      case "play":
        this.play();
        return true;
      case "update":
        if (!this.fetching) {
          this.download = null;
          this.fetch();
        }
        return true;
      case "garage":
        game.stack.push(new IconKitScreen(game));
        return true;
      // The account, editor and server parts of the page.
      case "profile":
      case "leaderboard":
      case "like":
      case "rateStars":
      case "rateDemon":
      case "clone":
      case "levelOptions":
      case "addToList":
      case "folder":
      case "moveToTop":
      case "moveToBottom":
        notInPort(game);
        return true;
    }
    if (!level) return false;
    switch (id) {
      case "infoLayer":
        game.stack.push(new LevelDetailsScreen(game, level, () => this.levelInfoText(level)));
        return true;
      case "levelInfo":
        showInfo(game, "Level Info", this.levelInfoText(level), 300);
        return true;
      case "songInfo": {
        const s = level.song;
        if (s.kind === "official") {
          const t = game.strings.song(s.index);
          showInfo(game, t?.title ?? "Song", t?.artist ? `By <cy>${t.artist}</c>` : "An official song.", 300);
        } else {
          const text = [`By <cy>${s.artist || "-"}</c>`, `SongID: <cy>${s.id}</c>`, s.available ? "" : "<cr>This song can't be played here, so the level is silent.</c>"]
            .filter(Boolean)
            .join("\n");
          showInfo(game, s.name, text, 300);
        }
        return true;
      }
      case "favourite": {
        const on = !game.save.isFavourite(level.id);
        // A favourite is a saved level; the game has every level it opens saved already.
        if (on && !game.save.isSaved(level.id)) game.save.saveOnlineLevel(level);
        game.save.setFavourite(level.id, on);
        return true;
      }
      case "delete":
        game.stack.push(
          new ConfirmScreen(game, {
            title: "Delete Level",
            text: "Are you sure you want to <cr>delete</c> this level?",
            cancel: "Cancel",
            ok: "Delete",
            onOk: () => {
              game.save.forgetOnlineLevel(level.id);
              game.stack.pop();
            },
          }),
        );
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
    if (code === "Enter" || code === "Space") {
      this.play();
      return true;
    }
    return false;
  }
}

/**
 * The comment order and view buttons left of the list, top down: most liked,
 * most recent, the extended and the small view. Each is a 32-wide
 * GJ_button_01 with its icon, at 0.7; the order in use is on GJ_button_02.
 * [2209 InfoLayer::init: a menu at (W/2 - 195, H/2 + 145 - 110), items
 *  aligned down with 4 between; getSpriteButton: ButtonSprite 32 x 32, the
 *  icon offset (0, -0.5), (0, -1), (0, -1), (0, -1.5);
 *  updateCommentModeButtons]
 */
export function commentModeColumn(art: ArtLookup, cx: number, cy: number, mostLiked: boolean): Widget[] {
  const scale = 0.7;
  const size = 32 * scale;
  const items: Array<{ id: string; icon: string; dy: number; on: boolean }> = [
    { id: "sortLikes", icon: FRAMES.likes, dy: -0.5, on: mostLiked },
    { id: "sortRecent", icon: "GJ_timeIcon_001.png", dy: -1, on: !mostLiked },
    { id: "extended", icon: "GJ_extendedIcon_001.png", dy: -1, on: false },
    { id: "smallMode", icon: "GJ_smallModeIcon_001.png", dy: -1.5, on: false },
  ];
  const total = items.length * size + (items.length - 1) * 4;
  const top = cy + 145 - 110 + total / 2;
  const out: Widget[] = [];
  items.forEach((it, i) => {
    const y = top - size / 2 - i * (size + 4);
    out.push({ kind: "button", id: it.id, rect: rect(cx - 195 - size / 2, y - size / 2, size, size), frame: it.on ? "GJ_button_02" : "GJ_button_01", label: { text: "", scale: 0 } });
    out.push({ kind: "sprite", x: cx - 195, y: y + it.dy * scale, frame: it.icon, scale, pressedBy: it.id });
  });
  return out;
}

/**
 * One comment: the name (a button to the profile), the age and best, the
 * text, the likes as a button to like it, and the "..." for more.
 * [2209 CommentCell::loadFromComment: the name onViewProfile; the likes
 *  icon onLike x2; "..." bigFont at 0.4, opacity 120, onMoreOptions x1.6 at
 *  (w - 10, h - 7) in the small cell]
 */
function commentRow(art: ArtLookup, c: LevelComment, i: number): Widget[] {
  const w = COMMENTS.w;
  const h = COMMENT_H;
  const row: Widget[] = [{ kind: "fill", rect: rect(0, 0, w, h), frame: FRAMES.white, tint: listRowTint(i) }];
  const name = c.author || "-";
  row.push(label(art, name, 6, h - 9, { font: "goldFont", scale: 0.45, anchorX: 0 }));
  if (c.author) {
    const nw = art.measure?.("goldFont", name, { scale: 0.45 }).width ?? 40;
    row.push({ kind: "button", id: `cprofile:${i}`, rect: rect(6, h - 16, nw, 14), label: { text: "", scale: 0 }, tint: TRANSPARENT });
  }
  const pct = c.percent > 0 ? `${c.percent}%` : "";
  row.push(label(art, `${c.age}${pct ? `  ${pct}` : ""}`, w - 22, h - 9, { font: "chatFont", scale: 0.45, anchorX: 1, tint: { r: 230, g: 200, b: 160 } }));
  row.push(label(art, "...", w - 10, h - 7, { scale: 0.4, alpha: 120 / 255 }));
  row.push({ kind: "button", id: `cmore:${i}`, rect: rect(w - 18, h - 13, 16, 12), label: { text: "", scale: 0 }, tint: TRANSPARENT });
  row.push(label(art, c.text, 6, 10, { font: "chatFont", scale: art.fit?.("chatFont", c.text, w - 60, 0.55) ?? 0.55, anchorX: 0 }));
  row.push(...spriteButton(art, `clike:${i}`, w - 40, 10, c.likes < 0 ? FRAMES.dislikes : FRAMES.likes, { scale: 0.4, sizeMult: 2 }));
  row.push(label(art, String(c.likes), w - 32, 10, { scale: 0.3, anchorX: 0 }));
  return row;
}

/** A comment row's height. [2209 CustomListView::getCellHeight: 7, the small comment cell, 36] */
const COMMENT_H = 36;
/** The comment list. [2209 InfoLayer::setupCommentsBrowser: 340 wide, 53 under the middle] */
const COMMENTS = { w: 340, h: 130, dy: -53 };

/**
 * The level's description and its comments.
 * [2209 InfoLayer::init: GJ_square01 440 x 290; the name bigFont at
 *  (W/2, H/2 + 145 - 20) limited to 300; "By %s" goldFont 26 under it; the
 *  description in a square02b 340 x 55 at (W/2, H/2 + 52), chatFont, or
 *  "(No description provided)"; close at (W/2 - 210, H/2 + 135) x1.6; the
 *  comment page arrows GJ_arrow_01 at 0.8 at W/2 -+ 195; the sort buttons
 *  GJ_likesIcon and GJ_timeIcon]
 */
export class LevelDetailsScreen implements Screen {
  readonly name = "levelDetails";
  readonly opaque = false;
  readonly ticksBelow = false;
  private page = 0;
  private mostLiked = false;
  private result: CommentPage | null = null;
  private error: string | null = null;
  private loading = false;
  private ticket = 0;
  private scroll = 0;

  constructor(
    private readonly game: Game,
    private readonly level: OnlineLevel,
    /** The level's numbers for the info button, as the level page shows them. */
    private readonly infoText?: () => string,
  ) {}

  enter(): void {
    this.load();
  }

  private load(): void {
    const ticket = ++this.ticket;
    this.loading = true;
    this.error = null;
    this.scroll = 0;
    levelComments(this.level.id, this.page, this.mostLiked).then(
      (page) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        this.result = page;
      },
      (e: unknown) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        this.result = null;
        this.error = e instanceof OnlineError && e.message !== OFFLINE ? e.message : NO_INTERNET;
      },
    );
  }

  build(view: UiViewport): Widget[] {
    const art = this.game.ui?.art ?? NO_ART;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [shade(view, 150 / 255)];
    const box = rect(cx - 220, cy - 145, 440, 290);
    out.push(...popup(art, box).filter((w) => !(w.kind === "button" && w.id === "close") && !(w.kind === "sprite" && w.pressedBy === "close")));
    out.push(...spriteButton(art, "close", cx - 210, cy + 135, FRAMES.close, { scale: 0.8, sizeMult: 1.6 }));
    const level = this.level;
    const nameY = cy + 145 - 20;
    out.push(label(art, level.name, cx, nameY, { scale: art.fit?.("bigFont", level.name, 300, 1) ?? 1 }));
    // "By" and the creator, a button to their profile. [2209 InfoLayer::init: onMore]
    const by = `By ${level.author || "-"}`;
    const byScale = art.fit?.("goldFont", by, 300, 0.8) ?? 0.8;
    out.push(label(art, by, cx, nameY - 26, { font: "goldFont", scale: byScale, tint: level.author ? undefined : AUTHOR_UNREGISTERED }));
    const byW = art.measure?.("goldFont", by, { scale: byScale }).width ?? 100;
    if (level.author) {
      out.push({ kind: "button", id: "profile", rect: rect(cx - byW / 2, nameY - 26 - 11 * byScale, byW, 22 * byScale), label: { text: "", scale: 0 }, tint: TRANSPARENT });
    }
    // A copied level's "Original", 70 right of the name's end, opens the
    // level it was copied from.
    // [2209 InfoLayer::init: ButtonSprite "Original" bigFont 0.45, GJ_button_01,
    //  25 high, at 0.8, x1.2, at the "By" label + (its width / 2 + 70, 0);
    //  onOriginal searches the original's id]
    if (level.original) {
      const textW = art.measure?.("bigFont", "Original", { scale: 0.45 }).width ?? 60;
      const bw = (textW + 8) * 0.8;
      const bh = 25 * 0.8;
      const ox = cx + byW / 2 + 70;
      const oy = nameY - 26;
      out.push({ kind: "button", id: "original", rect: rect(ox - bw / 2, oy - bh / 2, bw, bh), frame: FRAMES.button, label: { text: "Original", scale: 0.45 * 0.8 } });
    }
    // The level's numbers top right, posting a comment bottom right and
    // reporting the level bottom left.
    // [2209 InfoLayer::init: GJ_infoIcon x2 at (W/2 + 220 - 17, H/2 + 145 - 17);
    //  GJ_chatBtn x1.5 at (W/2 + 220 - 10, H/2 - 145 + 10); GJ_reportBtn x1.5
    //  at (W/2 - 220 + 10, H/2 - 145 + 10)]
    out.push(...spriteButton(art, "levelInfo", cx + 220 - 17, cy + 145 - 17, FRAMES.infoIcon, { sizeMult: 2 }));
    out.push(...spriteButton(art, "comment", cx + 220 - 10, cy - 145 + 10, "GJ_chatBtn_001.png", { sizeMult: 1.5 }));
    out.push(...spriteButton(art, "report", cx - 220 + 10, cy - 145 + 10, "GJ_reportBtn_001.png", { sizeMult: 1.5 }));
    out.push({ kind: "panel", rect: rect(cx - 170, cy + 52 - 27.5, 340, 55), frame: FRAMES.squareTight, tint: { r: 0, g: 0, b: 0 }, alpha: 0.4 });
    const desc = level.description || "(No description provided)";
    out.push(label(art, desc, cx, cy + 52, { font: "chatFont", scale: 0.8, maxWidth: 324.5 / 0.8, align: "center" }));

    // The comments.
    const list = rect(cx - COMMENTS.w / 2, cy + COMMENTS.dy - COMMENTS.h / 2, COMMENTS.w, COMMENTS.h);
    out.push({ kind: "fill", rect: list, frame: FRAMES.white, tint: TABLE_FILL });
    const comments = this.result?.comments ?? [];
    if (comments.length > 0 && !this.loading) {
      const rows = comments.map((c, i): Widget[] => commentRow(art, c, i));
      out.push({ kind: "list", id: "comments", rect: list, rowSize: COMMENT_H, rows, scroll: this.scroll });
    }
    // [2209 InfoLayer::init: "No comments" or "No Internet connection!" in
    //  goldFont at 0.8 in the list's middle; refresh GJ_updateBtn at 0.6 at
    //  (W/2 + 195, H/2)]
    if (this.loading) out.push(...loadingCircle(cx, list.y + list.h / 2));
    else if (this.error) {
      const text = this.error === NO_INTERNET ? "No Internet connection!" : this.error;
      out.push(label(art, text, cx, list.y + list.h / 2, { font: "goldFont", scale: art.fit?.("goldFont", text, COMMENTS.w - 20, 0.8) ?? 0.8 }));
    } else if (comments.length === 0) out.push(label(art, "No comments", cx, list.y + list.h / 2, { font: "goldFont", scale: 0.8 }));
    out.push(...spriteButton(art, "refreshComments", cx + 195, cy, "GJ_updateBtn_001.png", { scale: 0.6, enabled: !this.loading }));

    const r = this.result;
    if (r && !this.loading) {
      const first = this.page * r.perPage;
      if (this.page > 0) out.push(...spriteButton(art, "prevComments", cx - 195, list.y + list.h / 2, FRAMES.arrowGreen, { scale: 0.8, sizeMult: 2 }));
      if (first + r.perPage < r.total) out.push(...spriteButton(art, "nextComments", cx + 195, list.y + list.h / 2, FRAMES.arrowGreen, { scale: 0.8, sizeMult: 2, flipX: true }));
      if (r.total > 0) {
        const count = `${first + 1} to ${Math.min(r.total, first + r.perPage)} of ${r.total}`;
        out.push(label(art, count, view.width - 7, view.height - 2, { font: "goldFont", scale: 0.4, anchorX: 1, anchorY: 1 }));
      }
    }
    out.push(...commentModeColumn(art, cx, cy, this.mostLiked));
    return out;
  }

  onPress(id: string): boolean {
    if (/^c(profile|like|more):/.test(id)) {
      notInPort(this.game);
      return true;
    }
    switch (id) {
      case "close":
        this.game.stack.pop();
        return true;
      case "levelInfo":
        if (this.infoText) showInfo(this.game, "Level Info", this.infoText(), 300);
        else notInPort(this.game);
        return true;
      case "profile":
      case "comment":
      case "report":
      case "extended":
      case "smallMode":
        notInPort(this.game);
        return true;
      case "original": {
        // [2209 InfoLayer::onOriginal: a search for the original's id]
        const original = this.level.original;
        if (original) {
          this.game.audio.ui("play");
          this.game.stack.push(new LevelBrowserScreen(this.game, "Online Levels", { kind: "query", query: { type: LIST_TYPE.search, str: String(original) } }));
        }
        return true;
      }
      case "refreshComments":
        if (!this.loading) this.load();
        return true;
      case "prevComments":
      case "nextComments":
        if (!this.loading) {
          this.page = Math.max(0, this.page + (id === "prevComments" ? -1 : 1));
          this.load();
        }
        return true;
      case "sortLikes":
      case "sortRecent": {
        const liked = id === "sortLikes";
        if (liked !== this.mostLiked && !this.loading) {
          this.mostLiked = liked;
          this.page = 0;
          this.load();
        }
        return true;
      }
    }
    return true;
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "comments") return false;
    this.scroll = scrolled(this.scroll, dy, this.result?.comments.length ?? 0, COMMENT_H, COMMENTS.h);
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") this.game.stack.pop();
    return true;
  }
}
