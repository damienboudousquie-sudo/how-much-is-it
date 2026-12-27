import type { Mode, TopPlay, UserProfile } from "@osu-pp/shared";

/** osu! API answers about players, read the same way whoever asks (a sign-in or the site). */

/** Scores in the current format (great, ok, miss…) rather than the old count_300 one. */
export const API_VERSION = "20240529";

export interface ApiUser {
  id: number;
  username: string;
  avatar_url?: string;
  country_code?: string;
  cover_url?: string;
  cover?: { url?: string | null; custom_url?: string | null };
  playmode?: string;
  is_online?: boolean;
  /** Null when the player hides it. */
  last_visit?: string | null;
  statistics?: {
    pp?: number;
    global_rank?: number | null;
    country_rank?: number | null;
    hit_accuracy?: number;
    play_count?: number;
    play_time?: number | null;
    ranked_score?: number;
    maximum_combo?: number;
    level?: { current?: number; progress?: number };
    grade_counts?: { ss?: number; ssh?: number; s?: number; sh?: number; a?: number };
  };
  join_date?: string;
  rank_highest?: { rank?: number; updated_at?: string } | null;
  user_achievements?: unknown[];
  badges?: unknown[];
  monthly_playcounts?: { start_date: string; count: number }[];
  /** Global rank over the last 90 days, oldest first. */
  rank_history?: { data?: number[] } | null;
}

export interface ApiScore {
  pp?: number | null;
  accuracy?: number;
  mods?: ({ acronym: string; settings?: { speed_change?: number } } | string)[];
  passed?: boolean;
  rank?: string;
  total_score?: number;
  legacy_total_score?: number | null;
  user?: { id?: number; username?: string; country_code?: string };
  user_id?: number;
  maximum_statistics?: Record<string, number | undefined>;
  beatmap_id?: number;
  beatmap?: { id: number; version?: string; difficulty_rating?: number; hit_length?: number; bpm?: number; status?: string; ranked?: number };
  beatmapset?: { id?: number; title?: string; artist?: string; creator?: string; status?: string };
  max_combo?: number;
  ended_at?: string;
  created_at?: string;
  statistics?: Record<string, number | undefined> & { great?: number; ok?: number; meh?: number; miss?: number; count_300?: number; count_100?: number; count_50?: number; count_miss?: number };
}

/** The player's main mode as osu! names it (osu, taiko, fruits, mania). */
export function playMode(value: string | undefined): Mode {
  return value === "taiko" ? "taiko" : value === "fruits" ? "catch" : value === "mania" ? "mania" : "osu";
}

/** The mode name in osu! API paths. */
export function pathMode(mode: Mode): string {
  return mode === "catch" ? "fruits" : mode;
}

export function toProfile(user: ApiUser): UserProfile {
  return {
    id: user.id,
    username: user.username,
    avatarUrl: user.avatar_url ?? null,
    coverUrl: user.cover?.custom_url ?? user.cover?.url ?? user.cover_url ?? null,
    country: user.country_code ?? null,
    pp: user.statistics?.pp ?? null,
    rank: user.statistics?.global_rank ?? null,
    countryRank: user.statistics?.country_rank ?? null,
    mode: playMode(user.playmode),
  };
}

/** Ranks of the last 90 days, without the days osu! left at 0 (inactive). */
export function toRankHistory(user: ApiUser): number[] {
  const data = user.rank_history?.data;
  return Array.isArray(data) ? data.slice(-90).map((rank) => (Number.isFinite(rank) && rank > 0 ? Math.round(rank) : 0)) : [];
}

export function toTop(scores: ApiScore[]): TopPlay[] {
  return scores
    .filter((score) => score.beatmap?.id && typeof score.pp === "number")
    .map((score) => {
      const acronyms = (score.mods ?? []).map((mod) => (typeof mod === "string" ? mod : mod.acronym));
      const stats = score.statistics ?? {};
      const raw: Record<string, number> = {};
      for (const [key, value] of Object.entries(stats)) if (typeof value === "number") raw[key] = value;
      return {
        beatmapId: score.beatmap!.id,
        pp: Math.round(score.pp! * 100) / 100,
        accuracy: typeof score.accuracy === "number" ? Math.round(score.accuracy * 10000) / 100 : null,
        mods: acronyms.filter((mod) => mod !== "CL"),
        misses: stats.miss ?? stats.count_miss ?? 0,
        combo: typeof score.max_combo === "number" ? score.max_combo : undefined,
        n300: stats.great ?? stats.count_300,
        n100: stats.ok ?? stats.count_100,
        n50: stats.meh ?? stats.count_50,
        classic: acronyms.includes("CL"),
        stats: raw,
        title: score.beatmapset?.title,
        artist: score.beatmapset?.artist,
        version: score.beatmap?.version,
        setId: score.beatmapset?.id,
        stars: typeof score.beatmap?.difficulty_rating === "number" ? Math.round(score.beatmap.difficulty_rating * 100) / 100 : undefined,
        at: score.ended_at ?? score.created_at,
      };
    });
}
