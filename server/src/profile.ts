import { modRate, ppGain, primaryStyle, styleScores, type Mode, type ProfileChoke, type ProfileInsights, type TopPlay } from "@osu-pp/shared";
import { playerData, type PlayerAccount } from "./account";
import { historyOf } from "./history";
import { Lru } from "./lru";
import { publicPlayer } from "./players";
import { AppError, isPermanent } from "./errors";
import { rankForPp } from "./osuApi";
import { getProfile } from "./patternStore";
import { calculatePlay } from "./pp";

/**
 * "My profile": the player card (weighted skills, map types, mods) and "if I had FC'd":
 * each top play recomputed as a full combo, misses turned into 300s, the rest unchanged.
 */

interface FcRead {
  pp: number;
  maxCombo: number | null;
  aim: number;
  speed: number;
  accuracy: number;
  reading: number;
  cs: number | null;
  bpm: number | null;
  length: number | null;
}

const fcCache = new Map<string, FcRead | null>();

/**
 * Accuracy of the same score with its combo-breaking misses hit: as a 300 (osu!, taiko,
 * mania: as a GREAT) or as a caught fruit (catch). The other judgements stay as they were.
 */
function fcAccuracy(play: TopPlay, mode: Mode): number | null {
  const s = play.stats;
  if (mode !== "osu" && s) {
    const n = (key: string) => s[key] ?? 0;
    if (mode === "taiko") {
      const total = n("great") + n("ok") + n("miss");
      return total > 0 ? Math.min(100, ((n("great") + n("miss") + 0.5 * n("ok")) / total) * 100) : play.accuracy;
    }
    if (mode === "mania") {
      const total = n("perfect") + n("great") + n("good") + n("ok") + n("meh") + n("miss");
      const points = 300 * (n("perfect") + n("great") + n("miss")) + 200 * n("good") + 100 * n("ok") + 50 * n("meh");
      return total > 0 ? Math.min(100, (points / (300 * total)) * 100) : play.accuracy;
    }
    // catch: fruits and drops missed become caught; missed droplets stay missed.
    const caught = n("great") + n("large_tick_hit") + n("small_tick_hit") + n("miss") + n("large_tick_miss");
    const total = caught + n("small_tick_miss");
    return total > 0 ? Math.min(100, (caught / total) * 100) : play.accuracy;
  }
  const { n300, n100, n50, misses = 0 } = play;
  if (n300 == null || n100 == null || n50 == null) return play.accuracy;
  const total = n300 + n100 + n50 + misses;
  if (total <= 0) return play.accuracy;
  // osu! accuracy with the misses hit as 300s.
  return Math.min(100, ((300 * (n300 + misses) + 100 * n100 + 50 * n50) / (300 * total)) * 100);
}

/** Misses that broke the combo: misses, plus missed drops in catch. */
function missesOf(play: TopPlay, mode: Mode): number {
  return (play.misses ?? 0) + (mode === "catch" ? (play.stats?.large_tick_miss ?? 0) : 0);
}

async function readFc(play: TopPlay, mode: Mode, missing: { count: number }): Promise<FcRead | null> {
  const accuracy = fcAccuracy(play, mode) ?? 100;
  const mods = play.classic ? [...play.mods, "CL"] : play.mods;
  const key = `${mode}:${play.beatmapId}:${[...mods].sort().join("")}:${accuracy.toFixed(3)}`;
  if (fcCache.has(key)) return fcCache.get(key)!;
  let value: FcRead | null = null;
  try {
    const result = await calculatePlay({ beatmapId: play.beatmapId, mode, mods, clockRate: null, accuracy, combo: null, misses: 0 }, mode, 0, true);
    const s = result.score;
    value =
      s.pp > 0
        ? {
            pp: s.pp,
            maxCombo: result.stats.maxCombo ?? null,
            aim: s.aim ?? 0,
            speed: s.speed ?? 0,
            accuracy: s.accuracyPp ?? 0,
            reading: s.reading ?? 0,
            cs: result.stats.cs ?? null,
            bpm: result.stats.bpm || null,
            length: result.stats.lengthSeconds || null,
          }
        : null;
  } catch (error) {
    // A download that failed is asked again next time.
    if (!isPermanent(error)) {
      missing.count += 1;
      return null;
    }
  }
  if (fcCache.size > 20000) fcCache.clear();
  fcCache.set(key, value);
  return value;
}

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        out[index] = await work(items[index]);
      }
    }),
  );
  return out;
}

const weighted = (values: number[]) => values.reduce((sum, value, index) => sum + value * 0.95 ** index, 0);
const round = (value: number, step = 1) => Math.round(value / step) * step;

function comboName(mods: readonly string[]): string {
  const set = new Set(mods.map((mod) => (mod === "NC" ? "DT" : mod)));
  return ["EZ", "HD", "HR", "DT", "HT", "FL"].filter((mod) => set.has(mod)).join("") || "NM";
}

function medianOf(values: (number | null)[]): number | null {
  const list = values.filter((value): value is number => value != null && value > 0).sort((a, b) => a - b);
  return list.length ? list[Math.floor(list.length / 2)] : null;
}

const answers = new Lru<{ at: number; topKey: string; value: ProfileInsights }>(1000);
const ANSWER_TTL_MS = 10 * 60 * 1000;

/** The signed-in player's own page. */
export async function profileInsights(sessionId: string | undefined, askedMode?: Mode): Promise<ProfileInsights> {
  const account = await playerData(sessionId, askedMode);
  if (!account.profile) throw new AppError("signed_out", "Sign in with osu! first.", 401);
  return withHistory(account, true);
}

/** Anybody's page, by name or id. */
export async function publicInsights(name: string, askedMode?: Mode): Promise<ProfileInsights> {
  return withHistory(await publicPlayer(name, askedMode), false);
}

async function withHistory(account: PlayerAccount, own: boolean): Promise<ProfileInsights> {
  const [value, history] = await Promise.all([
    insightsOf(account),
    historyOf({ userId: account.profile.id, mode: account.mode, pp: account.profile.pp, top: account.top, ranks: account.ranks, own }),
  ]);
  return { ...value, history };
}

export async function insightsOf(account: PlayerAccount): Promise<ProfileInsights> {
  const profile = account.profile;
  const mode = account.mode;
  const plays = [...account.top].sort((a, b) => b.pp - a.pp);
  const topKey = plays.map((play) => `${play.beatmapId}:${play.pp}`).join(",");
  const cacheKey = `${profile.id}:${mode}`;
  const kept = answers.get(cacheKey);
  if (kept && kept.topKey === topKey && Date.now() - kept.at < ANSWER_TTL_MS) return kept.value;

  // Map types (jump, stream…) exist for osu! (standard) only; the FC replays work in every mode.
  const standard = mode === "osu";
  // Only the top 20 is recomputed (the chokes, lengths and BPM come from it): five times
  // fewer maps to download and compute than the whole top. The ranking pages the new rank
  // will need are fetched meanwhile (they sit near the player's own pp).
  const warm = profile.pp ? rankForPp(profile.pp * 1.03, undefined, mode).catch(() => null) : Promise.resolve(null);
  const missing = { count: 0 };
  const reads = await mapLimit(plays.slice(0, 20), 8, (play) => readFc(play, mode, missing));
  await warm;

  // Skills: each part of every play, weighted like pp (best play counts the most).
  const parts = { aim: [] as number[], speed: [] as number[], accuracy: [] as number[], reading: [] as number[] };
  reads.forEach((read) => {
    if (!read) return;
    parts.aim.push(read.aim);
    parts.speed.push(read.speed);
    parts.accuracy.push(read.accuracy);
    parts.reading.push(read.reading);
  });
  const skills = {
    aim: round(weighted(parts.aim.sort((a, b) => b - a))),
    speed: round(weighted(parts.speed.sort((a, b) => b - a))),
    accuracy: round(weighted(parts.accuracy.sort((a, b) => b - a))),
    reading: round(weighted(parts.reading.sort((a, b) => b - a))),
  };
  // If FC: a play counts for its FC pp when that is higher than what it gave.
  const chokes: ProfileChoke[] = [];
  // Only the top 20: the plays that really make the total.
  plays.slice(0, 20).forEach((play, index) => {
    const read = reads[index];
    if (!read) return;
    const misses = missesOf(play, mode);
    // A slider break (combo cut without a miss) exists in osu! and catch only.
    const broke = (mode === "osu" || mode === "catch") && read.maxCombo != null && play.combo != null && play.combo < read.maxCombo * 0.97;
    const fc = Math.max(play.pp, read.pp);
    if ((misses > 0 || broke) && fc - play.pp >= 0.5) {
      chokes.push({
        beatmapId: play.beatmapId,
        setId: play.setId ?? null,
        title: play.title ?? `#${play.beatmapId}`,
        artist: play.artist ?? "",
        version: play.version ?? "",
        mods: play.classic ? [...play.mods, "CL"] : play.mods,
        stars: play.stars ?? null,
        accuracy: play.accuracy,
        misses,
        combo: play.combo ?? null,
        maxCombo: read.maxCombo,
        pp: play.pp,
        fcPp: round(fc, 0.01),
        gain: ppGain(plays, play.beatmapId, fc),
      });
    }
  });
  // Biggest choke first (pp lost on the play), and the total with all of them FC'd.
  chokes.sort((a, b) => b.fcPp - b.pp - (a.fcPp - a.pp));
  const shown = chokes;
  const fcById = new Map(shown.map((choke) => [`${choke.beatmapId}`, choke.fcPp]));
  const fcValues = plays.map((play) => fcById.get(`${play.beatmapId}`) ?? play.pp);
  const now = weighted(plays.map((play) => play.pp));
  const totalPp = profile.pp ?? now;
  const bonus = Math.max(0, totalPp - now);
  const ifFcPp = round(weighted([...fcValues].sort((a, b) => b - a)) + bonus, 0.01);
  const anchor = profile.pp && profile.rank ? { pp: profile.pp, rank: profile.rank } : undefined;
  let rank: { rank: number; exact: boolean } | null = null;
  try {
    rank = chokes.length ? await rankForPp(ifFcPp, anchor, mode) : profile.rank ? { rank: profile.rank, exact: true } : null;
  } catch {
    rank = null;
  }

  // Map types over the top 20, mods over the whole top.
  const styleCount = new Map<string, number>();
  let styled = 0;
  for (const play of standard ? plays.slice(0, 20) : []) {
    const pattern = getProfile(play.beatmapId);
    if (!pattern) continue;
    const style = primaryStyle(styleScores(pattern, { version: play.version ?? "" }, modRate(play.mods)));
    styleCount.set(style, (styleCount.get(style) ?? 0) + 1);
    styled++;
  }
  const modCount = new Map<string, number>();
  for (const play of plays) modCount.set(comboName(play.mods), (modCount.get(comboName(play.mods)) ?? 0) + 1);
  const accs = plays.map((play) => play.accuracy).filter((acc): acc is number => acc != null);

  const value: ProfileInsights = {
    id: profile.id,
    username: profile.username,
    mode,
    avatarUrl: profile.avatarUrl,
    country: profile.country,
    pp: totalPp,
    rank: profile.rank,
    countryRank: profile.countryRank ?? null,
    coverUrl: profile.coverUrl ?? null,
    skills,
    styles: [...styleCount].map(([style, count]) => ({ style, share: count / (styled || 1) })).sort((a, b) => b.share - a.share),
    mods: [...modCount].map(([mods, count]) => ({ mods, share: count / (plays.length || 1) })).sort((a, b) => b.share - a.share).slice(0, 5),
    averageAccuracy: accs.length ? round(accs.reduce((sum, acc) => sum + acc, 0) / accs.length, 0.01) : null,
    medianLength: medianOf(reads.map((read) => read?.length ?? null)),
    medianBpm: !standard ? null : medianOf(reads.map((read) => read?.bpm ?? null)),
    topPlay: plays[0] ? { title: plays[0].title ?? `#${plays[0].beatmapId}`, version: plays[0].version ?? "", pp: plays[0].pp, mods: plays[0].mods } : null,
    ifFc: {
      pp: ifFcPp,
      gain: round(Math.max(0, ifFcPp - totalPp), 0.01),
      rank,
      chokes: shown,
      lost: round(shown.reduce((sum, choke) => sum + choke.fcPp - choke.pp, 0), 0.01),
    },
  };
  // With a map missing (mirror down), the next visit tries again instead of keeping the hole.
  if (missing.count === 0) answers.set(cacheKey, { at: Date.now(), topKey, value });
  return value;
}

/** Plain pictures only: an SVG served from this site could carry code. */
const SAFE_IMAGE = /^image\/(jpeg|png|gif|webp)\b/;

const flags = new Lru<Buffer>(260);

/** A country flag, asked once and then kept in memory. */
export async function flagBytes(code: string): Promise<Buffer | null> {
  const known = flags.get(code);
  if (known) return known;
  const response = await fetch(`https://flagcdn.com/w40/${code}.png`, { signal: AbortSignal.timeout(6000) });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) return null;
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > 50_000) return null;
  flags.set(code, body);
  return body;
}

/** The player's avatar from our own origin, so the card can be drawn into a PNG. */
export async function avatarBytes(userId: number): Promise<{ type: string; body: Buffer } | null> {
  const response = await fetch(`https://a.ppy.sh/${userId}`, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) return null;
  const type = response.headers.get("content-type") ?? "image/jpeg";
  if (!SAFE_IMAGE.test(type)) return null;
  const body = Buffer.from(await response.arrayBuffer());
  return body.length < 2_000_000 ? { type, body } : null;
}

/** The player's banner from our own origin (osu! asset hosts only), for the PNG card. */
export async function coverBytes(url: string | null | undefined): Promise<{ type: string; body: Buffer } | null> {
  if (!url || !/^https:\/\/(assets\.ppy\.sh|osu\.ppy\.sh)\//.test(url)) return null;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const type = response.headers.get("content-type") ?? "image/jpeg";
  if (!SAFE_IMAGE.test(type)) return null;
  const body = Buffer.from(await response.arrayBuffer());
  return body.length < 8_000_000 ? { type, body } : null;
}
