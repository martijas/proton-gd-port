// The Rewards page behind the main menu's chest: the small and the large
// chest side by side on a blue window, with the free chest in the corner.
//
// The chests' timers come from the game's servers, and until they have come
// the game shows both chests closed with no timer under them. This port has
// no timed chests, so both stay closed, and a tap on one, like a tap on the
// free chest, says the port's one line for what it doesn't have.
//
// [2209 RewardsPage::init: shade 150, a GJ_square02 340x220, the label 32
//  below its top, a rewardCorner 145 and 85 out from the centre at each
//  corner, the close button and the free chest 10 in from the top corners;
//  the chests getRewardFrame(type, 1) (closed) at (cx +-70, cy - 24 + 14),
//  the small one lowered by a tenth of the big one's height, sizeMult 1.08;
//  the "00:00:00" timers at (cx -+70, cy - 74) hidden until the rewards have
//  loaded. RewardsPage::onReward: a chest that is not ready only flashes its
//  hidden timer.]

import type { Game } from "../../game/game";
import { FRAMES } from "../art";
import { NO_ART, shade, spriteButton, TRANSPARENT, type ArtLookup } from "../chrome";
import { notInPort } from "../notInPort";
import { picture } from "../pictures";
import type { Screen } from "../screen";
import { rect, type UiViewport } from "../viewport";
import type { Widget } from "../widgets";

const BOX = { w: 340, h: 220 };
const CORNER = { x: 145, y: 85 };
const CHEST = { x: 70, y: -10, sizeMult: 1.08 };

/** The closed chests: the small wooden one and the big steel one. [2209 RewardsPage::getRewardFrame(1 | 2, 1)] */
const CLOSED = { small: "chest_01_01_001", big: "chest_02_01_001" } as const;

/** The free chest breathes between full size and a tenth over, half a second each way, CCEaseInOut at rate 2. [2209 RewardsPage::init] */
const FREE_PULSE = { seconds: 0.5, grow: 0.1 };

/** The page's buttons that lead to what the port doesn't have. */
export const REWARD_BUTTONS = ["chest:small", "chest:big", "free"] as const;

export class RewardsScreen implements Screen {
  readonly name = "rewards";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(private readonly game: Game) {}

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [
      shade(view, 150 / 255),
      { kind: "panel", rect: rect(cx - BOX.w / 2, cy - BOX.h / 2, BOX.w, BOX.h), frame: FRAMES.panelBlue },
      { kind: "sprite", x: cx, y: cy + BOX.h / 2 - 32, frame: FRAMES.rewardsLabel },
    ];
    for (const [sx, sy] of [[-1, -1], [-1, 1], [1, 1], [1, -1]] as const) {
      out.push({ kind: "sprite", x: cx + sx * CORNER.x, y: cy + sy * CORNER.y, frame: FRAMES.rewardCorner, flipX: sx > 0, flipY: sy > 0 });
    }

    const big = picture(CLOSED.big);
    const bigH = big?.h ?? 100;
    out.push(...chest("chest:small", picture(CLOSED.small), cx - CHEST.x, cy + CHEST.y - bigH * 0.1));
    out.push(...chest("chest:big", big, cx + CHEST.x, cy + CHEST.y));

    const t = (performance.now() / 1000 / FREE_PULSE.seconds) % 2;
    const leg = t < 1 ? t : 2 - t;
    const eased = leg < 0.5 ? 2 * leg * leg : 1 - 2 * (1 - leg) * (1 - leg);
    out.push(...spriteButton(art, "free", cx + BOX.w / 2 - 10, cy + BOX.h / 2 - 10, FRAMES.freeChest, { scale: 1 + FREE_PULSE.grow * eased, sizeMult: 1.6 }));
    out.push(...spriteButton(art, "close", cx - BOX.w / 2 + 10, cy + BOX.h / 2 - 10, FRAMES.close, { sizeMult: 1.6 }));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "close") {
      this.game.stack.pop();
      return true;
    }
    // The timed chests and the free chest. [2209 RewardsPage::onReward, onFreeStuff]
    if (REWARD_BUTTONS.includes(id as (typeof REWARD_BUTTONS)[number])) {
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

/** A chest as a button: its picture, once it has loaded, and the area a tap takes. */
function chest(id: string, pic: ReturnType<typeof picture>, x: number, y: number): Widget[] {
  const w = pic?.w ?? 100;
  const h = pic?.h ?? 80;
  const out: Widget[] = [];
  if (pic) out.push({ kind: "image", rect: rect(x - w / 2, y - h / 2, w, h), image: pic.image });
  const hw = w * CHEST.sizeMult;
  const hh = h * CHEST.sizeMult;
  out.push({ kind: "button", id, rect: rect(x - hw / 2, y - hh / 2, hw, hh), label: { text: "", scale: 0 }, tint: TRANSPARENT });
  return out;
}
