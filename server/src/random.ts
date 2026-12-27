import { modRate, type DiscoverHit, type Mode, type RandomPick, type RandomResponse, type TopPlay } from "@osu-pp/shared";
import { onDelete, playerData } from "./account";
import { Lru } from "./lru";
import { getProfileStyle } from "./mapStyle";
import { analyzeNow } from "./patternStore";
import { coverFor, loadRangeMaps, type PpDbMap } from "./ppDb";
import { comboOf, listFor, ssInfo } from "./recommend";
import { withOfficialStars } from "./stars";

/**
 * "Random": a map drawn at random among the ones the player can play. Each draw starts from one
 * of their top plays, taken at random too, and looks for maps like it: same mods, same type,
 * stars, pp, length and BPM close by. Every such map has the same chance: how well it farms does
 * not count.
 */

/** Maps given at once: the next draws are then immediate. */
const PICKS = 5;
/** After this long, the maps already found are enough: the page asks for more while they are played with. */
const PATIENCE_MS = 1500;
const DEADLINE_MS = 12_000;
/** Draws that ended after their request: kept this long for the player's next one. */
const SPARE_MS = 20 * 60 * 1000;
const MAX_SPARE = 10;
/** Top plays a draw may start from. */
const SEEDS = 60;
/** What a score with the player's usual accuracy gives, next to an SS. */
const USUAL_SHARE = 0.92;

export interface Target {
  pp: number;
  stars: number | null;
  length: number | null;
  bpm: number | null;
  style: DiscoverHit["style"];
}

/** What a top play says of the player's level. A choke on a much harder map counts for what was really scored there. */
export function targetOf(play: Pick<TopPlay, "pp" | "stars" | "mods">, info: { pp: number; stars: number; length: number; bpm: number } | null, style: Target["style"]): Target {
  const reached = play.pp / USUAL_SHARE;
  if (!info) return { pp: reached, stars: play.mods.length === 0 ? (play.stars ?? null) : null, length: null, bpm: null, style };
  const share = Math.min(1, reached / info.pp);
  // pp grow about like the cube of the stars.
  return { pp: info.pp * share, stars: info.stars * share ** 0.35, length: info.length || null, bpm: info.bpm || null, style };
}

/** `loose`: 0 asks for a close match, then 1 and 2 let go of the length and BPM, then of the type. */
export function fits(map: Pick<PpDbMap, "pp" | "stars" | "lengthSeconds" | "bpm">, style: Target["style"], target: Target, loose: 0 | 1 | 2): boolean {
  if (map.pp < target.pp * 0.8 || map.pp > target.pp * 1.1) return false;
  if (target.stars != null && (map.stars < target.stars - 0.6 || map.stars > target.stars + 0.4)) return false;
  if (loose < 2 && target.style && style !== target.style) return false;
  if (loose > 0) return true;
  if (target.length && map.lengthSeconds && (map.lengthSeconds < target.length * 0.5 || map.lengthSeconds > target.length * 1.8)) return false;
  // Speed is what a stream map is about; for the rest it matters less.
  const spread = target.style === "stream" ? 0.12 : 0.25;
  return !(target.bpm && map.bpm && Math.abs(map.bpm / target.bpm - 1) > spread);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function shuffled<T>(list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

async function draw(play: TopPlay, mode: Mode, refused: ReadonlySet<number>, taken: Set<number>): Promise<RandomPick | null> {
  const mods = comboOf(play.mods);
  const rate = modRate(mods);
  // Its file may be slow to come: the score alone then says enough.
  const info = await Promise.race([ssInfo(play.beatmapId, mods, mode), sleep(1000).then(() => null)]);
  if (info && mode === "osu") await analyzeNow([play.beatmapId], 500);
  const target = targetOf({ ...play, mods }, info, getProfileStyle(play.beatmapId, mode, play.version ?? "", rate).main);
  // Rare mods have no list of their own: theirs is worked out from the closest one.
  const list = listFor(mods, mode);
  const near: Target = { ...target, pp: target.pp / list.factor, stars: list.factor === 1 ? target.stars : null, length: target.length && target.length * list.rate, bpm: target.bpm && target.bpm / list.rate };
  const { maps } = await loadRangeMaps({ mode, mods: list.mods.join("") || "NM", ppMin: near.pp * 0.8, ppMax: near.pp * 1.1 });
  const free = maps.filter((map) => !refused.has(map.beatmapId) && !taken.has(map.beatmapId));
  const styles = new Map(free.map((map) => [map.beatmapId, getProfileStyle(map.beatmapId, mode, map.version, modRate(list.mods))]));
  let pool: PpDbMap[] = [];
  for (const loose of [0, 1, 2] as const) {
    pool = free.filter((map) => fits(map, styles.get(map.beatmapId)!.main, near, loose));
    if (pool.length >= 12) break;
  }
  /** Right level, but another type than hoped for: better than nothing. */
  let spare: RandomPick | null = null;
  for (const map of shuffled(pool).slice(0, 4)) {
    if (taken.has(map.beatmapId)) continue;
    taken.add(map.beatmapId);
    // Our own figures, as on the map's page: the list's may be a little old.
    const exact = await ssInfo(map.beatmapId, mods, mode);
    if (!exact || exact.pp < target.pp * 0.7 || exact.pp > target.pp * 1.25) continue;
    if (mode === "osu") await analyzeNow([map.beatmapId], 500);
    const style = getProfileStyle(map.beatmapId, mode, map.version, rate);
    const pick: RandomPick = {
      hit: {
        beatmapId: map.beatmapId,
        beatmapsetId: map.beatmapsetId,
        title: map.title,
        artist: map.artist,
        creator: map.creator,
        version: map.version,
        mode,
        status: "ranked",
        cover: coverFor(map.beatmapsetId),
        stars: exact.stars,
        pp: Math.round(exact.pp * 100) / 100,
        lengthSeconds: exact.length ? Math.round(exact.length) : map.lengthSeconds,
        bpm: exact.bpm,
        ar: exact.ar == null ? null : Math.round(exact.ar * 10) / 10,
        mods: [...mods],
        style: style.main,
        tags: style.tags,
        farm: 0,
        estimated: false,
      },
      like: { beatmapId: play.beatmapId, title: play.title ?? `#${play.beatmapId}`, version: play.version ?? "", mods: [...mods], pp: play.pp },
    };
    if (!target.style || !style.main || style.main === target.style) return pick;
    spare ??= pick;
  }
  return spare;
}

const spares = new Lru<{ at: number; picks: RandomPick[] }>(500);
onDelete((userId) => spares.forget((key) => key.startsWith(`${userId}:`)));

export async function randomMaps(sessionId: string | undefined, skip: ReadonlySet<number> = new Set(), mode?: Mode): Promise<RandomResponse> {
  const account = await playerData(sessionId, mode);
  const plays = [...account.top].sort((a, b) => b.pp - a.pp).slice(0, SEEDS);
  const refused = new Set([...account.top.map((play) => play.beatmapId), ...skip]);
  for (const [id, mark] of Object.entries(account.marks)) if (mark === "done" || mark === "no") refused.add(Number(id));
  const key = `${account.profile.id}:${account.mode}`;
  const spare = spares.get(key) ?? { at: 0, picks: [] };
  spares.set(key, spare);
  const old = spare.picks.splice(0);
  const picks = Date.now() - spare.at < SPARE_MS ? old.filter((pick) => !refused.has(pick.hit.beatmapId)) : [];
  const taken = new Set<number>(picks.map((pick) => pick.hit.beatmapId));
  const seeds = shuffled(plays);
  const keep = (late: readonly RandomPick[]) => {
    spare.at = Date.now();
    spare.picks = [...spare.picks, ...late].slice(-MAX_SPARE);
  };
  const started = Date.now();
  let over = false;
  await new Promise<void>((resolve) => {
    const check = () => {
      const spent = Date.now() - started;
      if (picks.length >= PICKS || spent >= DEADLINE_MS || (picks.length > 0 && spent >= PATIENCE_MS)) resolve();
    };
    const patience = setTimeout(check, PATIENCE_MS);
    const deadline = setTimeout(resolve, DEADLINE_MS);
    void Promise.all(
      Array.from({ length: PICKS }, async () => {
        while (!over && picks.length < PICKS) {
          const seed = seeds.shift();
          if (!seed) return;
          const pick = await draw(seed, account.mode, refused, taken).catch(() => null);
          if (pick && over) keep([pick]);
          else if (pick) picks.push(pick);
          check();
        }
      }),
    ).then(() => {
      clearTimeout(patience);
      clearTimeout(deadline);
      resolve();
    });
  });
  over = true;
  const list = picks.slice(0, PICKS);
  if (picks.length > PICKS) keep(picks.slice(PICKS));
  const starred = await withOfficialStars(list.map((pick) => pick.hit));
  return { picks: list.map((pick, index) => ({ ...pick, hit: starred[index]! })) };
}
