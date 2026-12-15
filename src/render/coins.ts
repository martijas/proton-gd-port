// Which coin each coin object is, and which of them the player already has.
import type { Level } from "../level/types";

export const SECRET_COIN_ID = 142;
export const USER_COIN_ID = 1329;

/**
 * The coin number (+1600) of every coin in the level, by object index. A
 * secret coin's is its key 12, read with atoi. Only the first three user
 * coins in the level's own order are in the level at all; those are numbered
 * 1 to 3 from the left. A later user coin has no entry.
 * [gdp EffectGameObject::customObjectSetup LABEL_126 :299556-299559;
 *  PlayLayer::createObjects :106720-106724 (the fourth is not added);
 *  PlayLayer::createObjectsFromSetupFinished :102143-102156 (xCompRealPos)]
 */
export function coinNumbers(level: Level): Map<number, number> {
  const out = new Map<number, number>();
  const user: { index: number; x: number }[] = [];
  for (const object of level.objects) {
    if (object.id === SECRET_COIN_ID) out.set(object.index, Number.parseInt(object.props[12] ?? "0", 10) || 0);
    else if (object.id === USER_COIN_ID && user.length < 3) user.push({ index: object.index, x: object.x });
  }
  user.sort((a, b) => a.x - b.x || a.index - b.index);
  user.forEach((coin, rank) => out.set(coin.index, rank + 1));
  return out;
}

/**
 * The coins the player already had when the level loaded, by object index:
 * these are drawn dull and have no sparkle. Asked once, at load, as the game
 * does. [gdp EnhancedGameObject::updateUserCoin :181643-181646 (+1258);
 *  GJBaseGameLayer::hasUniqueCoin :420798-420863]
 */
export function ownedCoins(level: Level, owned: ((coin: number) => boolean) | null): Set<number> {
  const out = new Set<number>();
  if (!owned) return out;
  for (const [index, coin] of coinNumbers(level)) if (owned(coin)) out.add(index);
  return out;
}

/**
 * The coins with no sparkle: the owned ones, and a user coin past the third,
 * which the game never sets up.
 * [gdp EnhancedGameObject::updateUserCoin :181643-181670]
 */
export function coinsWithoutSparkle(level: Level, owned: ReadonlySet<number>): Set<number> {
  const numbers = coinNumbers(level);
  const out = new Set<number>(owned);
  for (const object of level.objects) if (object.id === USER_COIN_ID && !numbers.has(object.index)) out.add(object.index);
  return out;
}
