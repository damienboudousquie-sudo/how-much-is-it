import { isClassic, resolveClockRate, scoreMods, type Mode, type ReplayLiveRequest, type ReplayLiveResponse, type ReplayRequest, type ReplayResponse } from "@osu-pp/shared";
import { Difficulty, GradualPerformance } from "rosu-pp-js";
import { loadBeatmapFile, openBeatmap } from "./beatmapCache";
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

/** The total score of an osu!stable replay: 32 bits in the file. */
function totalScore(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value < 2 ** 32 ? value : undefined;
}

/** "Hit, out of how many". */
function share(value: unknown): [number, number] {
  const [hit, max] = Array.isArray(value) ? value.map(count) : [];
  if (hit == null || max == null || hit > max) throw new AppError("invalid", tr("replay.unreadable"), 400);
  return [hit, max];
}

export function parseReplay(body: unknown): ReplayRequest {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof raw.checksum !== "string" || !/^[0-9a-f]{32}$/i.test(raw.checksum) || !MODES.has(raw.mode as Mode)) {
    throw new AppError("invalid", tr("replay.unreadable"), 400);
  }
  const mods = Array.isArray(raw.mods) ? raw.mods.filter((mod): mod is string => typeof mod === "string" && /^[A-Z0-9]{2}$/.test(mod)).slice(0, 12) : [];
  const legacyScore = raw.lazer === true ? undefined : totalScore(raw.legacyScore);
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
    ...(typeof raw.rate === "number" && raw.rate >= 0.5 && raw.rate <= 2 ? { rate: raw.rate } : {}),
    ...(raw.lazer === true && raw.tails ? { tails: share(raw.tails) } : {}),
    ...(raw.lazer === true && raw.ticks ? { ticks: share(raw.ticks) } : {}),
    ...(legacyScore ? { legacyScore } : {}),
  };
}

/** Accuracy in percent, as each mode counts it. */
export function accuracyOf(mode: Mode, s: Pick<ReplayRequest, "n300" | "n100" | "n50" | "geki" | "katu" | "misses" | "lazer"> & Pick<ReplayRequest, "tails" | "ticks">): number {
  const of = (points: number, total: number) => (total > 0 ? Math.min(100, (points / total) * 100) : 0);
  if (mode === "osu") {
    // On osu!lazer, slider ends count for half a hit and ticks for a tenth.
    const [tail, tails] = s.tails ?? [0, 0];
    const [tick, ticks] = s.ticks ?? [0, 0];
    return of(300 * s.n300 + 100 * s.n100 + 50 * s.n50 + 150 * tail + 30 * tick, 300 * (s.n300 + s.n100 + s.n50 + s.misses) + 150 * tails + 30 * ticks);
  }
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
  return mode === "mania" ? { ...s, geki: s.geki + s.misses, misses: 0 } : { ...s, n300: s.n300 + s.misses, misses: 0, ...(s.ticks ? { ticks: [s.ticks[1], s.ticks[1]] } : {}) };
}

function hitsOf(mode: Mode, s: ReplayRequest): HitCounts {
  const base: HitCounts = { n300: s.n300, n100: s.n100, n50: s.n50 };
  if (mode === "mania") return { ...base, nGeki: s.geki, nKatu: s.katu };
  if (mode === "catch") return { ...base, nKatu: s.katu };
  return base;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Scores set on osu!stable follow its rules (slider ends do not count, long notes are judged once): that is what CL says. */
const playedMods = (request: Pick<ReplayRequest, "lazer" | "mods" | "mode">): string[] => scoreMods(request.lazer ? request.mods : [...request.mods, "CL"], request.mode);

export async function replayPp(request: ReplayRequest): Promise<ReplayResponse> {
  const info = await mapByChecksum(request.checksum);
  if (!info) throw new AppError("not_found", tr("replay.unknownMap"), 404);
  const { mode } = request;
  const mods = playedMods(request);
  const clockRate = resolveClockRate(mods, request.rate ?? null) ?? null;
  const extra = { sliderEndMisses: request.tails ? request.tails[1] - request.tails[0] : 0, rate: request.rate };
  const { legacyScore, ticks } = request;
  const found = await lookup({ beatmapId: info.id, beatmapsetId: info.setId || undefined, mode, mods, clockRate, accuracy: 100, misses: 0, combo: null });
  const max = found.stats.maxCombo;
  const full = asFullCombo(mode, request);
  const [pp, fc, ss] = await Promise.all([
    calculateHits(info.id, mode, mods, { hits: hitsOf(mode, request), combo: request.combo, misses: request.misses, legacyScore, ...(ticks ? { tickHits: ticks[0] } : {}), ...extra }),
    calculateHits(info.id, mode, mods, { hits: hitsOf(mode, full), combo: max, misses: 0, ...extra }),
    calculatePlay({ beatmapId: info.id, mode, mods, clockRate, accuracy: 100, combo: null, misses: 0 }, mode, 0, true),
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

/* ---------- pp during the play ---------- */

const MAX_OBJECTS = 20_000;
/** Points on the pp curve, whatever the length of the map. */
const POINTS = 800;

function counts(value: unknown, length: number): number[] {
  if (!Array.isArray(value) || value.length !== length) throw new AppError("invalid", tr("replay.unreadable"), 400);
  return value.map(count);
}

export function parseLive(body: unknown): ReplayLiveRequest {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const marks = raw.marks;
  if (typeof raw.checksum !== "string" || !/^[0-9a-f]{32}$/i.test(raw.checksum) || !MODES.has(raw.mode as Mode) || typeof marks !== "string" || marks.length > MAX_OBJECTS || !/^[g3k150]+$/.test(marks)) {
    throw new AppError("invalid", tr("replay.unreadable"), 400);
  }
  const mods = Array.isArray(raw.mods) ? raw.mods.filter((mod): mod is string => typeof mod === "string" && /^[A-Z0-9]{2}$/.test(mod)).slice(0, 12) : [];
  return {
    checksum: raw.checksum.toLowerCase(),
    mode: raw.mode as Mode,
    mods,
    lazer: raw.lazer === true,
    ...(typeof raw.rate === "number" && raw.rate >= 0.5 && raw.rate <= 2 ? { rate: raw.rate } : {}),
    marks,
    combos: counts(raw.combos, marks.length),
    ...(raw.ends ? { ends: counts(raw.ends, marks.length) } : {}),
    ...(raw.ticks ? { ticks: counts(raw.ticks, marks.length) } : {}),
  };
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));
/** One curve at a time: each takes a few hundred milliseconds of calculation. */
let turn: Promise<unknown> = Promise.resolve();
let waiting = 0;
/** Past this many the visitor is told at once, rather than left at the end of a long line. */
const MAX_WAITING = 15;

export function livePp(request: ReplayLiveRequest): Promise<ReplayLiveResponse> {
  if (waiting >= MAX_WAITING) return Promise.reject(new AppError("rate_limited", tr("request.tooMany"), 429));
  waiting += 1;
  const mine = turn.then(() => computeLive(request)).finally(() => (waiting -= 1));
  turn = mine.catch(() => undefined);
  return mine;
}

async function computeLive(request: ReplayLiveRequest): Promise<ReplayLiveResponse> {
  const info = await mapByChecksum(request.checksum);
  if (!info) throw new AppError("not_found", tr("replay.unknownMap"), 404);
  await loadBeatmapFile(info.id);
  const { mode, marks, combos } = request;
  const mods = playedMods(request);
  return ppCurve(openBeatmap(info.id, mode), mods, marks, combos, request.ends, request.ticks, resolveClockRate(mods, request.rate ?? null));
}

/** The pp after every `step` objects. Leaves room for other requests along the way. */
export async function ppCurve(map: ReturnType<typeof openBeatmap>, mods: string[], marks: string, combos: number[], ends?: number[], ticks?: number[], clockRate?: number): Promise<ReplayLiveResponse> {
  const difficulty = new Difficulty({ mods: mods.map((acronym) => ({ acronym })), clockRate, lazer: !isClassic(mods) });
  const gradual = new GradualPerformance(difficulty, map);
  difficulty.free();
  const step = Math.max(1, Math.ceil(marks.length / POINTS));
  const pp: number[] = [];
  const state = { maxCombo: 0, n300: 0, n100: 0, n50: 0, misses: 0, nGeki: 0, nKatu: 0, osuLargeTickHits: 0, osuSmallTickHits: 0, sliderEndHits: 0 };
  const KEYS: Record<string, "n300" | "n100" | "n50" | "misses" | "nGeki" | "nKatu"> = { "3": "n300", "1": "n100", "5": "n50", "0": "misses", g: "nGeki", k: "nKatu" };
  try {
    let next = 0;
    for (let from = 0; from < marks.length; from += step) {
      const to = Math.min(marks.length, from + step);
      for (; next < to; next++) state[KEYS[marks[next]!]!]++;
      state.maxCombo = combos[to - 1]!;
      state.sliderEndHits = ends?.[to - 1] ?? 0;
      state.osuLargeTickHits = ticks?.[to - 1] ?? 0;
      const attrs = gradual.nth(state, to - from - 1);
      if (!attrs) break;
      pp.push(Math.round(attrs.pp * 10) / 10);
      attrs.free();
      if (pp.length % 40 === 0) await breathe();
    }
  } finally {
    gradual.free();
  }
  return { step, pp };
}
