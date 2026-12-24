import { resolveClockRate, sanitizeMods, type Mode, type ReplayRequest, type ReplayResponse } from "@osu-pp/shared";
import { AppError } from "./errors";
import { tr } from "./locale";
import { mapByChecksum } from "./mapMeta";
import { calculateHits, calculatePlay, type HitCounts } from "./pp";
import { lookup } from "./service";

/** pp of a replay (its judgements only: the browser reads the file and keeps it) and of the same score as a full combo. */

const MODES = new Set<Mode>(["osu", "taiko", "catch", "mania"]);

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 200_000) throw new AppError("invalid", tr("replay.unreadable"), 400);
  return value;
}

export function parseReplay(body: unknown): ReplayRequest {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof raw.checksum !== "string" || !/^[0-9a-f]{32}$/i.test(raw.checksum) || !MODES.has(raw.mode as Mode)) {
    throw new AppError("invalid", tr("replay.unreadable"), 400);
  }
  const mods = Array.isArray(raw.mods) ? raw.mods.filter((mod): mod is string => typeof mod === "string" && /^[A-Z0-9]{2}$/.test(mod)).slice(0, 12) : [];
  return {
    checksum: raw.checksum.toLowerCase(),
    mode: raw.mode as Mode,
    mods,
    lazer: raw.lazer === true,
    n300: count(raw.n300),
    n100: count(raw.n100),
    n50: count(raw.n50),
    geki: count(raw.geki),
    katu: count(raw.katu),
    misses: count(raw.misses),
    combo: count(raw.combo),
  };
}

/** Accuracy in percent, as each mode counts it. */
export function accuracyOf(mode: Mode, s: Pick<ReplayRequest, "n300" | "n100" | "n50" | "geki" | "katu" | "misses" | "lazer">): number {
  const of = (points: number, total: number) => (total > 0 ? Math.min(100, (points / total) * 100) : 0);
  if (mode === "osu") return of(300 * s.n300 + 100 * s.n100 + 50 * s.n50, 300 * (s.n300 + s.n100 + s.n50 + s.misses));
  if (mode === "taiko") return of(s.n300 + 0.5 * s.n100, s.n300 + s.n100 + s.misses);
  // Catch: fruits, drops and droplets caught; katu are the droplets missed.
  if (mode === "catch") return of(s.n300 + s.n100 + s.n50, s.n300 + s.n100 + s.n50 + s.katu + s.misses);
  // Mania: a perfect is worth 305 out of 305 on osu!lazer, the same as a 300 on osu!stable.
  const total = s.geki + s.n300 + s.katu + s.n100 + s.n50 + s.misses;
  const perfect = s.lazer ? 305 : 300;
  return of(perfect * s.geki + 300 * s.n300 + 200 * s.katu + 100 * s.n100 + 50 * s.n50, perfect * total);
}

/** The score with its misses hit: 300s, or perfects in mania. */
export function asFullCombo(mode: Mode, s: ReplayRequest): ReplayRequest {
  return mode === "mania" ? { ...s, geki: s.geki + s.misses, misses: 0 } : { ...s, n300: s.n300 + s.misses, misses: 0 };
}

function hitsOf(mode: Mode, s: ReplayRequest): HitCounts {
  const base: HitCounts = { n300: s.n300, n100: s.n100, n50: s.n50 };
  if (mode === "mania") return { ...base, nGeki: s.geki, nKatu: s.katu };
  if (mode === "catch") return { ...base, nKatu: s.katu };
  return base;
}

const round = (value: number) => Math.round(value * 100) / 100;

export async function replayPp(request: ReplayRequest): Promise<ReplayResponse> {
  const info = await mapByChecksum(request.checksum);
  if (!info) throw new AppError("not_found", tr("replay.unknownMap"), 404);
  const { mode } = request;
  // Scores set on osu!stable follow its rules (slider ends do not count): that is what CL says.
  const mods = sanitizeMods(request.lazer || mode !== "osu" ? request.mods : [...request.mods, "CL"], mode) as string[];
  const found = await lookup({ beatmapId: info.id, beatmapsetId: info.setId || undefined, mode, mods, clockRate: null, accuracy: 100, misses: 0, combo: null });
  const max = found.stats.maxCombo;
  const full = asFullCombo(mode, request);
  const [pp, fc, ss] = await Promise.all([
    calculateHits(info.id, mode, mods, { hits: hitsOf(mode, request), combo: request.combo, misses: request.misses }),
    calculateHits(info.id, mode, mods, { hits: hitsOf(mode, full), combo: max, misses: 0 }),
    calculatePlay({ beatmapId: info.id, mode, mods, clockRate: resolveClockRate(mods, null) ?? null, accuracy: 100, combo: null, misses: 0 }, mode, 0, true),
  ]);
  return {
    meta: found.meta,
    stats: found.stats,
    mods,
    accuracy: round(accuracyOf(mode, request)),
    combo: request.combo,
    misses: request.misses,
    pp: round(pp),
    fc: { accuracy: round(accuracyOf(mode, full)), pp: round(Math.max(pp, fc)) },
    ss: round(ss.score.pp),
  };
}
