import { defaultClockRate, worthKey, worthMods, type Mode, type WorthMap, type WorthResponse } from "@osu-pp/shared";
import { AppError, isPermanent } from "./errors";
import { allowed } from "./limits";
import { tr } from "./locale";
import { Lru } from "./lru";
import { calculateGrid } from "./pp";

/** The pp of maps for a few accuracies and misses: what the "worth it" lines of the site are made of. */

export const MAX_WORTH = 20;
/**
 * Maps already read answer at once; the others get this long to arrive. Those still on their way
 * go on in the background, and are there when the page asks again.
 */
const BUDGET_MS = 1500;
/** Maps fetched and calculated at the same time, for all visitors together. */
const AT_ONCE = 6;
/** Maps on their way for one visitor, and for everybody. Past this a map is "missing" at once: the page asks again. */
export const MAX_EACH = 40;
export const MAX_ALL = 200;
/** A map nobody asked for again in this time is left out when its turn comes: the visitor is gone. */
const STALE_MS = 10_000;

interface Wanted {
  beatmapId: number;
  mods: string[];
  rate: number | null;
}

const kept = new Lru<WorthMap | null>(6000);
const pending = new Map<string, { job: Promise<WorthMap | null>; asked: { at: number } }>();
/** Maps on their way, by the visitor who asked first. */
const held = new Map<string, number>();

/** How many maps are on their way. */
export const onTheirWay = () => pending.size;

let running = 0;
const waiting: (() => void)[] = [];

/** One of the few places at work. Calculating holds everything else up: the other visitors go through between two maps. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await work();
  } finally {
    setImmediate(() => {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    });
  }
}

/** "129891-HDDT,1944926-NM,53-DT-1.3" */
export function readWanted(raw: unknown): Wanted[] {
  const bad = () => new AppError("invalid", tr("request.beatmap"), 400);
  const parts = typeof raw === "string" && raw.length <= 1000 ? raw.split(",").filter(Boolean) : [];
  if (parts.length === 0 || parts.length > MAX_WORTH) throw bad();
  return parts.map((part) => {
    const match = /^([1-9]\d{0,9})-([A-Z]{2,16})(?:-(\d(?:\.\d{1,2})?))?$/.exec(part);
    if (!match || match[2]!.length % 2 !== 0) throw bad();
    const mods = worthMods(match[2]!.match(/../g)!);
    const rate = match[3] ? Number(match[3]) : null;
    const usual = defaultClockRate(mods);
    if (rate != null && (rate < 0.5 || rate > 2)) throw bad();
    return { beatmapId: Number(match[1]), mods, rate: rate == null || usual == null || Math.abs(rate - usual) < 0.001 ? null : rate };
  });
}

function gridOf(mode: Mode, wanted: Wanted, visitor: string): Promise<WorthMap | null> {
  const key = `${mode}:${worthKey(wanted.beatmapId, wanted.mods, wanted.rate)}`;
  const known = kept.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const same = pending.get(key);
  if (same) {
    same.asked.at = Date.now();
    return same.job;
  }
  const mine = held.get(visitor) ?? 0;
  // The limit of the route counts requests, each of up to twenty maps: here the maps are counted.
  if (pending.size >= MAX_ALL || mine >= MAX_EACH || !allowed(visitor, "maps")) return Promise.reject(new Error("too many maps at once"));
  held.set(visitor, mine + 1);
  const asked = { at: Date.now() };
  const job = inTurn(async () => {
    if (Date.now() - asked.at > STALE_MS) throw new Error("nobody waits for this map any more");
    return calculateGrid(wanted.beatmapId, mode, wanted.mods, wanted.rate);
  })
    .catch((error: unknown) => {
      // A map that cannot be calculated is not tried again; a download that failed is.
      if (isPermanent(error)) return null;
      throw error;
    })
    .then((grid) => {
      // Named as it was asked for: that is how the page finds it back.
      const named = grid && { ...grid, mods: wanted.mods, rate: wanted.rate };
      kept.set(key, named);
      return named;
    })
    .finally(() => {
      pending.delete(key);
      const left = (held.get(visitor) ?? 1) - 1;
      if (left > 0) held.set(visitor, left);
      else held.delete(visitor);
    });
  pending.set(key, { job, asked });
  return job;
}

export async function worthOf(mode: Mode, wanted: readonly Wanted[], visitor: string): Promise<WorthResponse> {
  const maps: WorthMap[] = [];
  const failed = new Set<Wanted>(wanted);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, BUDGET_MS)));
  const all = Promise.all(
    wanted.map((item) =>
      gridOf(mode, item, visitor).then(
        (grid) => {
          failed.delete(item);
          if (grid) maps.push(grid);
        },
        () => undefined,
      ),
    ),
  );
  await Promise.race([all, late]);
  clearTimeout(timer);
  // Copied: the maps still on their way go on arriving in these lists, for the next request.
  return { maps: [...maps], missing: [...failed].map((item) => item.beatmapId) };
}
