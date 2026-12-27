import { ppGain } from "./gain";
import { MOD_ORDER } from "./mods";
import type { TopPlay } from "./types";

/**
 * "What do I need?": from which accuracy a score on a map is worth it for a player, with a
 * full combo or a few misses. The server gives the pp of a map on a small grid (WorthMap);
 * everything about the player is worked out from it here, in the browser.
 */

/** Accuracies of the grid. Between two of them a straight line is close enough (0.2 % off at most). */
export const WORTH_ACCS = [90, 92, 94, 95, 96, 97, 98, 98.5, 99, 99.5, 100] as const;
/** Misses of the grid. */
export const WORTH_MISSES = [0, 1, 2, 3] as const;
/** Under +1 pp on the profile, a score is not worth the retries. */
export const WORTH_GAIN = 1;
/** Lowest accuracy looked at: under it nobody calls it a good score. */
export const WORTH_MIN_ACC = WORTH_ACCS[0];

export interface WorthMap {
  beatmapId: number;
  /** Mods as calculated (NC as DT). */
  mods: string[];
  /** Speed chosen by hand; null = the one of the mods. */
  rate: number | null;
  stars: number;
  objects: number;
  /** pp for each number of misses, then for each accuracy of WORTH_ACCS. */
  pp: number[][];
}

export interface WorthResponse {
  maps: WorthMap[];
  /** Maps whose file is not here yet: worth asking again a little later. */
  missing: number[];
}

/** The mods that change the pp, always in the same order; Nightcore counts as DT, Daycore as HT. */
export function worthMods(mods: readonly string[]): string[] {
  const set = new Set(mods.map((mod) => (mod === "NC" ? "DT" : mod === "DC" ? "HT" : mod)));
  return MOD_ORDER.filter((mod) => set.has(mod));
}

/** One name for a map, its mods and its speed, whatever the order the mods come in. */
export function worthKey(beatmapId: number, mods: readonly string[], rate: number | null = null): string {
  const list = worthMods(mods).join("") || "NM";
  return `${beatmapId}-${list}${rate == null ? "" : `-${rate}`}`;
}

/** Best accuracy a score with misses can have: a map of 200 notes stops at 99.5 % with one miss. */
export function bestAccuracy(map: Pick<WorthMap, "objects">, misses: number): number {
  if (misses <= 0) return 100;
  const share = map.objects > 0 ? Math.max(0, 1 - misses / map.objects) : 0;
  return Math.floor(share * 1000 + 1e-9) / 10;
}

/** pp of a score. Null when nobody can get it (99.9 % with three misses on a short map). */
export function worthPp(map: WorthMap, accuracy: number, misses: number): number | null {
  const row = map.pp[misses];
  if (!row || accuracy > bestAccuracy(map, misses) + 1e-9) return null;
  const wanted = Math.max(WORTH_MIN_ACC, Math.min(100, accuracy));
  let at = 1;
  while (at < WORTH_ACCS.length - 1 && WORTH_ACCS[at]! < wanted) at += 1;
  const [low, high] = [WORTH_ACCS[at - 1]!, WORTH_ACCS[at]!];
  const [from, to] = [row[at - 1]!, row[at]!];
  return from + ((to - from) * (wanted - low)) / (high - low);
}

/** Smallest accuracy, in steps of 0.1, that gives at least `pp`. Null when no score does. */
export function accuracyFor(map: WorthMap, misses: number, pp: number): number | null {
  const top = Math.round(bestAccuracy(map, misses) * 10);
  let low = WORTH_MIN_ACC * 10;
  let high = top;
  if (high < low || (worthPp(map, high / 10, misses) ?? 0) < pp) return null;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((worthPp(map, middle / 10, misses) ?? 0) >= pp) high = middle;
    else low = middle + 1;
  }
  return low / 10;
}

/** Smallest pp on a map that adds at least `gain` to the player's total. */
export function ppForGain(top: readonly Pick<TopPlay, "beatmapId" | "pp">[], beatmapId: number, gain: number): number {
  let low = 0;
  let high = 6000;
  while (high - low > 0.05) {
    const middle = (low + high) / 2;
    if (ppGain(top, beatmapId, middle) >= gain) high = middle;
    else low = middle;
  }
  return high;
}

/** The accuracy the player usually gets: the middle one of their best 50 plays, to 0.1. */
export function usualAccuracy(top: readonly Pick<TopPlay, "pp" | "accuracy">[]): number | null {
  const list = [...top]
    .sort((a, b) => b.pp - a.pp)
    .slice(0, 50)
    .map((play) => play.accuracy)
    .filter((value): value is number => value != null && value > 0)
    .sort((a, b) => a - b);
  if (list.length < 5) return null;
  return Math.max(WORTH_MIN_ACC, Math.round(list[Math.floor(list.length / 2)]! * 10) / 10);
}
