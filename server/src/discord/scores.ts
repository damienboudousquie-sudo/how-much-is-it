import { modRate, type Mode } from "@osu-pp/shared";
import { appGet } from "../osuApi";
import { mapInfos } from "../mapMeta";
import { pathMode, type ApiScore } from "../osuPlayer";
import { calculateHits, calculatePartial, calculatePlay, type HitCounts } from "../pp";

/** Scores as the bot shows them, whatever the osu! page they come from. */

export interface Play {
  mapId: number;
  setId: number | null;
  title: string;
  artist: string;
  version: string;
  creator: string;
  status: string;
  /** Without mods, as osu! gives it. */
  stars: number;
  length: number;
  bpm: number;
  mode: Mode;
  mods: string[];
  rate: number | undefined;
  accuracy: number;
  combo: number;
  score: number;
  grade: string;
  passed: boolean;
  /** osu!'s pp, or null (failed, not ranked, not the player's best). */
  pp: number | null;
  at: number;
  stats: Record<string, number>;
  most: Record<string, number>;
  misses: number;
  /** osu!stable: the total score, from which osu! works out the slider breaks. */
  legacyScore?: number;
  player: { id: number; name: string; country: string } | null;
}

export function toPlay(score: ApiScore, mode: Mode, map?: Partial<Play>): Play | null {
  const id = score.beatmap?.id ?? score.beatmap_id ?? map?.mapId;
  if (!id) return null;
  const clean = (list: Record<string, number | undefined> | undefined) => Object.fromEntries(Object.entries(list ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
  const stats = clean(score.statistics);
  const mods = (score.mods ?? []).map((mod) => (typeof mod === "string" ? mod : mod.acronym));
  const rate = (score.mods ?? []).map((mod) => (typeof mod === "string" ? undefined : mod.settings?.speed_change)).find((value) => typeof value === "number");
  return {
    mapId: id,
    setId: score.beatmapset?.id ?? map?.setId ?? null,
    title: score.beatmapset?.title ?? map?.title ?? `#${id}`,
    artist: score.beatmapset?.artist ?? map?.artist ?? "",
    version: score.beatmap?.version ?? map?.version ?? "",
    creator: score.beatmapset?.creator ?? map?.creator ?? "",
    status: score.beatmap?.status ?? score.beatmapset?.status ?? map?.status ?? "",
    stars: score.beatmap?.difficulty_rating ?? map?.stars ?? 0,
    length: score.beatmap?.hit_length ?? map?.length ?? 0,
    bpm: score.beatmap?.bpm ?? map?.bpm ?? 0,
    mode,
    mods,
    rate,
    accuracy: (score.accuracy ?? 0) * 100,
    combo: score.max_combo ?? 0,
    score: score.legacy_total_score || score.total_score || 0,
    grade: score.passed === false ? "F" : (score.rank ?? "D"),
    passed: score.passed !== false,
    pp: typeof score.pp === "number" ? score.pp : null,
    at: Date.parse(score.ended_at ?? score.created_at ?? "") || 0,
    stats,
    most: clean(score.maximum_statistics),
    misses: (stats.miss ?? 0) + (mode === "catch" ? (stats.large_tick_miss ?? 0) : 0),
    ...(mods.includes("CL") && score.legacy_total_score ? { legacyScore: score.legacy_total_score } : {}),
    player: score.user?.username ? { id: score.user.id ?? score.user_id ?? 0, name: score.user.username, country: score.user.country_code ?? "" } : null,
  };
}

export type ScoreList = "best" | "recent" | "firsts" | "pinned";

export async function playerScores(id: number, mode: Mode, list: ScoreList, options: { fails?: boolean; limit?: number } = {}): Promise<Play[]> {
  const query = new URLSearchParams({ mode: pathMode(mode), limit: String(options.limit ?? 100), ...(list === "recent" ? { include_fails: options.fails === false ? "0" : "1" } : {}) });
  const json = await appGet(`/users/${id}/scores/${list}?${query}`, undefined, true);
  return (Array.isArray(json) ? (json as ApiScore[]) : []).map((score) => toPlay(score, mode)).filter((play): play is Play => play != null);
}

async function onMap(path: string, mapId: number, mode: Mode): Promise<Play[]> {
  const [json, infos] = await Promise.all([appGet(path, undefined, true) as Promise<{ scores?: ApiScore[] }>, mapInfos([mapId])]);
  const info = infos.get(mapId);
  const map: Partial<Play> = info ? { mapId, setId: info.setId, title: info.title, artist: info.artist, version: info.version, creator: info.creator, status: info.status, stars: info.stars, length: info.length, bpm: info.bpm } : { mapId };
  return (json.scores ?? []).map((score) => toPlay(score, mode, map)).filter((play): play is Play => play != null);
}

export const scoresOnMap = (mapId: number, playerId: number, mode: Mode) => onMap(`/beatmaps/${mapId}/scores/users/${playerId}/all?ruleset=${pathMode(mode)}&mode=${pathMode(mode)}`, mapId, mode);
export const mapLeaderboard = (mapId: number, mode: Mode) => onMap(`/beatmaps/${mapId}/scores?mode=${pathMode(mode)}`, mapId, mode);

/** The judgements as the calculator wants them. */
export function hitsOf(play: Pick<Play, "mode" | "stats">): HitCounts {
  const n = (key: string) => play.stats[key] ?? 0;
  if (play.mode === "catch") return { n300: n("great"), n100: n("large_tick_hit"), n50: n("small_tick_hit"), nKatu: n("small_tick_miss") };
  if (play.mode === "mania") return { n300: n("great"), n100: n("ok"), n50: n("meh"), nGeki: n("perfect"), nKatu: n("good") };
  return { n300: n("great"), n100: n("ok"), n50: n("meh") };
}

/** Everything the play was judged on, misses included. */
function judgedOf(play: Play): number {
  const n = (key: string) => play.stats[key] ?? 0;
  return play.mode === "catch" ? n("great") + n("large_tick_hit") + n("small_tick_hit") + n("miss") + n("large_tick_miss") + n("small_tick_miss") : n("perfect") + n("great") + n("good") + n("ok") + n("meh") + n("miss");
}

/**
 * Close to a full combo: five misses at most, and no more than one note in a hundred. A play
 * with thirty misses is not a choke, whatever a full combo of the map would be worth.
 */
export const nearFc = (play: Play): boolean => play.misses <= Math.max(1, Math.min(5, Math.round(judgedOf(play) / 100)));

/** Accuracy with the misses hit as 300s. */
export function fcAccuracy(play: Play): number {
  if (play.misses === 0 || play.accuracy >= 100) return play.accuracy;
  const total = judgedOf(play);
  return total > 0 ? Math.min(100, play.accuracy + (play.misses / total) * 100) : play.accuracy;
}

export interface Worth {
  /** pp of the score itself. */
  pp: number;
  /** The same score as a full combo, and a perfect one. */
  fc: number;
  ss: number;
  stars: number;
  maxCombo: number;
  ar: number | null;
  od: number | null;
  cs: number | null;
  hp: number | null;
  bpm: number;
  length: number;
  /** How far a failed play went (1: to the end). */
  share: number;
  /** A combo break, or a miss. */
  choke: boolean;
}

/** What a score gives with the site's calculator, and what it could have given. */
export async function worthOf(play: Play): Promise<Worth> {
  const { mapId, mode, mods } = play;
  const clockRate = play.rate ?? null;
  const ss = await calculatePlay({ beatmapId: mapId, mode, mods, clockRate, accuracy: 100, combo: null, misses: 0 }, mode, 0, true);
  const maxCombo = ss.stats.maxCombo;
  const hits = hitsOf(play);
  const sliderEndMisses = Math.max(0, (play.most.slider_tail_hit ?? 0) - (play.stats.slider_tail_hit ?? 0));
  const extra = { sliderEndMisses: mods.includes("CL") ? 0 : sliderEndMisses, rate: play.rate };
  const judged = hits.n300 + hits.n100 + hits.n50 + (hits.nGeki ?? 0) + (hits.nKatu ?? 0) + play.misses;
  let share = 1;
  let own = play.pp;
  if (!play.passed) {
    const cut = await calculatePartial(mapId, mode, mods, { hits, combo: play.combo, misses: play.misses, passed: judged, rate: play.rate });
    share = cut.share;
    own = cut.pp;
  } else own ??= await calculateHits(mapId, mode, mods, { hits, combo: play.combo, misses: play.misses, legacyScore: play.legacyScore, ...(play.most.large_tick_hit ? { tickHits: play.stats.large_tick_hit ?? 0 } : {}), ...extra });
  const choke = play.misses > 0 || (mode !== "mania" && play.combo < maxCombo - Math.max(1, Math.round(maxCombo * 0.004)));
  let fc = own;
  if (choke || !play.passed) {
    if (play.passed && mode !== "catch") {
      const full: HitCounts = mode === "mania" ? { ...hits, nGeki: (hits.nGeki ?? 0) + play.misses } : { ...hits, n300: hits.n300 + play.misses };
      fc = await calculateHits(mapId, mode, mods, { hits: full, combo: maxCombo, misses: 0, ...extra });
    } else fc = (await calculatePlay({ beatmapId: mapId, mode, mods, clockRate, accuracy: fcAccuracy(play), combo: null, misses: 0 }, mode, 0, true)).score.pp;
  }
  const { stats } = ss;
  return { pp: own, fc: Math.max(fc, play.passed ? own : 0), ss: ss.score.pp, stars: stats.stars, maxCombo, ar: stats.ar, od: stats.od, cs: stats.cs, hp: stats.hp, bpm: stats.bpm, length: stats.lengthSeconds, share, choke };
}

/** Total of a list of pp, weighted as osu! does. */
export const weighted = (list: readonly number[]): number => [...list].sort((a, b) => b - a).slice(0, 200).reduce((sum, pp, i) => sum + pp * 0.95 ** i, 0);

export const felt = (play: Play) => {
  const rate = play.rate ?? modRate(play.mods);
  return { length: play.length / rate, bpm: play.bpm * rate };
};
