import type { CalculateRequest, CurvePoint, MapStats, Mode, ScoreResult, WorthMap } from "@osu-pp/shared";
import { assertMods, InputError, isClassic, resolveClockRate, sanitizeMods, scoreMods, WORTH_ACCS, WORTH_MISSES } from "@osu-pp/shared";
import {
  Beatmap,
  BeatmapAttributesBuilder,
  Difficulty,
  type DifficultyAttributes,
  GameMode,
  HitResultGenerator,
  Performance,
} from "rosu-pp-js";
import { AppError } from "./errors";
import { tr } from "./locale";
import { gameModeToMode, getDifficulty, loadBeatmapFile, openBeatmap, playedMs } from "./beatmapCache";

const FC_ACCURACIES = [100, 99, 98, 97, 95];

export interface PlayResult {
  mode: Mode;
  stats: MapStats;
  curve: CurvePoint[];
  score: ScoreResult;
  warnings: string[];
  endMs: number;
  clockRate: number;
}

/** Judgements of a real score, as a replay stores them (geki = perfect in mania). */
export interface HitCounts {
  n300: number;
  n100: number;
  n50: number;
  nGeki?: number;
  nKatu?: number;
}

interface PerfParts {
  pp: number;
  aim: number | null;
  speed: number | null;
  accuracyPp: number | null;
  flashlight: number | null;
  difficultyPp: number | null;
  reading: number | null;
}

function asError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof InputError) return new AppError("invalid", tr(error.message, error.vars), 400);
  throw error;
}

function modArg(mods: string[]): { acronym: string }[] {
  return mods.map((acronym) => ({ acronym }));
}

function readPerf(attrs: { pp: number; ppAim?: number; ppSpeed?: number; ppAccuracy?: number; ppFlashlight?: number; ppDifficulty?: number; ppReading?: number }): PerfParts {
  return {
    reading: attrs.ppReading ?? null,
    pp: attrs.pp,
    aim: attrs.ppAim ?? null,
    speed: attrs.ppSpeed ?? null,
    accuracyPp: attrs.ppAccuracy ?? null,
    flashlight: attrs.ppFlashlight ?? null,
    difficultyPp: attrs.ppDifficulty ?? null,
  };
}

function runPerf(
  difficulty: DifficultyAttributes,
  mods: { acronym: string }[],
  clockRate: number | undefined,
  play: { accuracy: number; combo: number | null; misses: number; sliderEndMisses?: number; sliderEndHits?: number; hits?: HitCounts; tickHits?: number; legacyScore?: number },
): PerfParts {
  const lazer = !isClassic(mods.map((mod) => mod.acronym));
  // Missed slider ends lower a lazer score's accuracy but cost far less pp than 100s: told
  // apart, the pp land on osu!'s (0.2 % off on average instead of 0.65 %).
  const sliders = (difficulty as { nSliders?: number }).nSliders ?? 0;
  const endMisses = lazer && sliders > 0 ? Math.max(0, Math.min(sliders, play.sliderEndHits != null ? sliders - play.sliderEndHits : (play.sliderEndMisses ?? 0))) : 0;
  const perf = new Performance({
    mods,
    clockRate,
    // CL = an osu!stable score; everything else is scored like osu!lazer.
    lazer,
    // With the real counts of a replay, nothing has to be guessed from the accuracy.
    ...(play.hits ?? { accuracy: play.accuracy }),
    misses: play.misses,
    ...(play.combo != null ? { combo: play.combo } : {}),
    ...(endMisses > 0 ? { sliderEndHits: sliders - endMisses } : {}),
    ...(lazer && play.tickHits != null ? { largeTickHits: play.tickHits } : {}),
    // osu! finds the slider breaks of an osu!stable score in its total score: without it, a
    // score with a miss can be 10 % off.
    ...(!lazer && play.legacyScore ? { legacyTotalScore: play.legacyScore } : {}),
  });
  // From an accuracy alone, "Closest" picks the 300/100/50 split that matches it best: on 100
  // real top plays it lands within 0.65 % of osu!'s pp on average, against ~6 % with "Fast".
  perf.setHitresultGenerator(HitResultGenerator.Closest, GameMode.Osu);
  try {
    const attrs = perf.calculate(difficulty);
    try {
      return readPerf(attrs);
    } finally {
      attrs.free();
    }
  } finally {
    perf.free();
  }
}

function mapStats(
  map: Beatmap,
  difficulty: DifficultyAttributes,
  mods: { acronym: string }[],
  clockRate: number | undefined,
  endMs: number,
): { stats: MapStats; rate: number } {
  const builder = new BeatmapAttributesBuilder({ map, mods, clockRate });
  const built = builder.build();
  const rate = built.clockRate > 0 ? built.clockRate : 1;
  const stats: MapStats = {
    stars: difficulty.stars,
    maxCombo: difficulty.maxCombo,
    ar: built.ar,
    od: built.od,
    cs: built.cs,
    hp: built.hp,
    bpm: map.bpm * rate,
    lengthSeconds: endMs > 0 ? endMs / 1000 / rate : 0,
  };
  built.free();
  return { rate, stats };
}

export async function calculatePlay(
  input: CalculateRequest,
  nativeMode: Mode,
  endMs = 0,
  tolerant = false,
): Promise<PlayResult> {
  try {
    await loadBeatmapFile(input.beatmapId);
    const mode = input.mode ?? nativeMode;
    const map = openBeatmap(input.beatmapId, mode);
    return compute(input.beatmapId, map, mode, input, endMs > 0 ? endMs : playedMs(input.beatmapId), tolerant);
  } catch (error) {
    throw asError(error);
  }
}

function compute(
  beatmapId: number,
  map: Beatmap,
  mode: Mode,
  input: CalculateRequest,
  endMs: number,
  tolerant: boolean,
): PlayResult {
  const mods = tolerant ? scoreMods(input.mods, mode) : assertMods(input.mods, mode);
  const clockRate = resolveClockRate(mods, input.clockRate);
  const modsArg = modArg(mods);
  const diffKey = `${mode}|${mods.join(".")}|${clockRate ?? "mod"}`;

  const difficulty = getDifficulty(beatmapId, diffKey, () => {
    const calculator = new Difficulty({ mods: modsArg, clockRate, lazer: !isClassic(mods) });
    try {
      return calculator.calculate(map);
    } catch {
      throw new AppError("invalid", tr("map.mods"), 400);
    } finally {
      calculator.free();
    }
  });

  if (input.misses > map.nObjects) {
    throw new AppError("invalid", tr("map.misses", { count: map.nObjects }), 400);
  }

  const warnings: string[] = [];
  let combo = input.combo;
  if (combo != null && combo > difficulty.maxCombo) {
    warnings.push(tr("map.combo", { combo: difficulty.maxCombo }));
    combo = difficulty.maxCombo;
  }

  const curve = FC_ACCURACIES.map((accuracy) => {
    const parts = runPerf(difficulty, modsArg, clockRate, { accuracy, combo: null, misses: 0 });
    return { accuracy, pp: parts.pp };
  });

  const custom = runPerf(difficulty, modsArg, clockRate, {
    accuracy: input.accuracy,
    combo,
    misses: input.misses,
    sliderEndMisses: input.sliderEndMisses,
  });
  const { stats, rate } = mapStats(map, difficulty, modsArg, clockRate, endMs);

  return {
    mode,
    stats,
    curve,
    warnings,
    clockRate: rate,
    endMs,
    score: {
      accuracy: input.accuracy,
      combo: combo ?? difficulty.maxCombo,
      misses: input.misses,
      pp: custom.pp,
      aim: custom.aim,
      speed: custom.speed,
      accuracyPp: custom.accuracyPp,
      reading: custom.reading,
      flashlight: custom.flashlight,
      difficultyPp: custom.difficultyPp,
    },
  };
}

/** Longest run left on average when `misses` fall anywhere in the map: 75 % of it with one, 61 % with two, 52 % with three. */
function comboShare(misses: number): number {
  let sum = 0;
  for (let part = 1; part <= misses + 1; part += 1) sum += 1 / part;
  return sum / (misses + 1);
}

/** pp of a map for the accuracies and misses of the "worth it" grid (shared/src/worth.ts). */
export async function calculateGrid(beatmapId: number, mode: Mode, modList: readonly string[], rate: number | null): Promise<WorthMap> {
  try {
    await loadBeatmapFile(beatmapId);
    const map = openBeatmap(beatmapId, mode);
    const mods = sanitizeMods([...modList], mode);
    const arg = modArg(mods);
    const clockRate = resolveClockRate(mods, rate);
    const difficulty = getDifficulty(beatmapId, `${mode}|${mods.join(".")}|${clockRate ?? "mod"}`, () => {
      const calculator = new Difficulty({ mods: arg, clockRate, lazer: !isClassic(mods) });
      try {
        return calculator.calculate(map);
      } catch {
        throw new AppError("invalid", tr("map.mods"), 400);
      } finally {
        calculator.free();
      }
    });
    const pp = WORTH_MISSES.map((misses) => {
      const combo = misses === 0 ? null : Math.round(difficulty.maxCombo * comboShare(misses));
      return WORTH_ACCS.map((accuracy) => Math.round(runPerf(difficulty, arg, clockRate, { accuracy, combo, misses: Math.min(misses, map.nObjects) }).pp * 100) / 100);
    });
    return { beatmapId, mods, rate, stars: Math.round(difficulty.stars * 100) / 100, objects: map.nObjects, pp };
  } catch (error) {
    throw asError(error);
  }
}

/** What is known of a score that was really played. */
export interface JudgedPlay {
  hits: HitCounts;
  /** Null: a full combo. */
  combo: number | null;
  misses: number;
  /** osu!lazer: slider ends missed, or hit, whichever is known. */
  sliderEndMisses?: number;
  sliderEndHits?: number;
  /** osu!lazer: slider ticks and repeats hit (all of them when left out). */
  tickHits?: number;
  /** osu!stable: the total score. */
  legacyScore?: number;
  rate?: number;
}

/** pp of a score whose judgements are all known: the same as osu!'s, to the hundredth. */
export async function calculateHits(beatmapId: number, mode: Mode, modList: string[], play: JudgedPlay): Promise<number> {
  return (await judge(beatmapId, mode, modList, play)).parts.pp;
}

/** A score as a full combo (its misses already counted as hits), with the figures of the map. */
export async function calculateFullCombo(
  beatmapId: number,
  mode: Mode,
  modList: string[],
  play: Pick<JudgedPlay, "hits" | "sliderEndMisses" | "sliderEndHits" | "rate">,
): Promise<{ score: PerfParts & { combo: number }; stats: MapStats }> {
  const { parts, stats } = await judge(beatmapId, mode, modList, { ...play, combo: null, misses: 0 });
  const { stats: map } = stats();
  return { score: { ...parts, combo: map.maxCombo }, stats: map };
}

async function judge(beatmapId: number, mode: Mode, modList: string[], play: JudgedPlay): Promise<{ parts: PerfParts; stats: () => ReturnType<typeof mapStats> }> {
  try {
    await loadBeatmapFile(beatmapId);
    const map = openBeatmap(beatmapId, mode);
    const mods = scoreMods(modList, mode);
    const arg = modArg(mods);
    const clockRate = resolveClockRate(mods, play.rate ?? null);
    const difficulty = getDifficulty(beatmapId, `${mode}|${mods.join(".")}|${clockRate ?? "mod"}`, () => {
      const calculator = new Difficulty({ mods: arg, clockRate, lazer: !isClassic(mods) });
      try {
        return calculator.calculate(map);
      } finally {
        calculator.free();
      }
    });
    const { hits, misses, sliderEndMisses, sliderEndHits, tickHits, legacyScore } = play;
    const combo = play.combo == null ? null : Math.min(play.combo, difficulty.maxCombo);
    const parts = runPerf(difficulty, arg, clockRate, { accuracy: 100, combo, misses, sliderEndMisses, sliderEndHits, hits, tickHits, legacyScore });
    return { parts, stats: () => mapStats(map, difficulty, arg, clockRate, playedMs(beatmapId)) };
  } catch (error) {
    throw asError(error);
  }
}

/** pp a failed play had when it stopped: only the first `passed` objects of the map count. */
export async function calculatePartial(beatmapId: number, mode: Mode, modList: string[], play: { hits: HitCounts; combo: number; misses: number; passed: number; rate?: number }): Promise<{ pp: number; share: number }> {
  try {
    await loadBeatmapFile(beatmapId);
    const map = openBeatmap(beatmapId, mode);
    const mods = scoreMods(modList, mode);
    const arg = modArg(mods);
    const clockRate = resolveClockRate(mods, play.rate ?? null);
    const calculator = new Difficulty({ mods: arg, clockRate, lazer: !isClassic(mods), passedObjects: Math.max(1, play.passed) });
    try {
      const difficulty = calculator.calculate(map);
      try {
        return { pp: runPerf(difficulty, arg, clockRate, { accuracy: 100, combo: Math.min(play.combo, difficulty.maxCombo), misses: play.misses, hits: play.hits }).pp, share: Math.min(1, play.passed / Math.max(1, map.nObjects)) };
      } finally {
        difficulty.free();
      }
    } finally {
      calculator.free();
    }
  } catch (error) {
    throw asError(error);
  }
}

/** Used by tests. Parses a map, calculates, then frees it. */
export function calculateFixture(bytes: Uint8Array, input: Omit<CalculateRequest, "beatmapId"> & { endMs?: number }): PlayResult {
  const map = new Beatmap(bytes);
  try {
    if (map.isSuspicious()) {
      throw new AppError("suspicious", tr("map.suspicious"), 422);
    }
    const mode = input.mode ?? gameModeToMode(map.mode);
    if (gameModeToMode(map.mode) !== mode) map.convert(mode === "osu" ? 0 : mode === "taiko" ? 1 : mode === "catch" ? 2 : 3);
    const mods = assertMods(input.mods, mode);
    const clockRate = resolveClockRate(mods, input.clockRate);
    const modsArg = modArg(mods);
    const calculator = new Difficulty({ mods: modsArg, clockRate, lazer: !isClassic(mods) });
    let difficulty: DifficultyAttributes;
    try {
      difficulty = calculator.calculate(map);
    } finally {
      calculator.free();
    }
    try {
      const warnings: string[] = [];
      let combo = input.combo;
      if (combo != null && combo > difficulty.maxCombo) {
        warnings.push(tr("map.combo", { combo: difficulty.maxCombo }));
        combo = difficulty.maxCombo;
      }
      if (input.misses > map.nObjects) {
        throw new AppError("invalid", tr("map.misses", { count: map.nObjects }), 400);
      }
      const curve = FC_ACCURACIES.map((accuracy) => ({
        accuracy,
        pp: runPerf(difficulty, modsArg, clockRate, { accuracy, combo: null, misses: 0 }).pp,
      }));
      const custom = runPerf(difficulty, modsArg, clockRate, {
        accuracy: input.accuracy,
        combo,
        misses: input.misses,
        sliderEndMisses: input.sliderEndMisses,
      });
      const { stats, rate } = mapStats(map, difficulty, modsArg, clockRate, input.endMs ?? 2500);
      return {
        mode,
        stats,
        curve,
        warnings,
        clockRate: rate,
        endMs: input.endMs ?? 2500,
        score: {
          accuracy: input.accuracy,
          combo: combo ?? difficulty.maxCombo,
          misses: input.misses,
          pp: custom.pp,
          aim: custom.aim,
          speed: custom.speed,
          accuracyPp: custom.accuracyPp,
          reading: custom.reading,
          flashlight: custom.flashlight,
          difficultyPp: custom.difficultyPp,
        },
      };
    } finally {
      difficulty.free();
    }
  } finally {
    map.free();
  }
}
