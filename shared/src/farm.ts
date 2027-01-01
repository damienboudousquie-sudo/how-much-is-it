import { effectiveStyles, isMainStyle, isTechStream, parentOf, primaryStyle, type ConcreteStyle, type StyleScores } from "./styles";

/**
 * Farm maps give more pp than they cost. In practice:
 * - aim-heavy jump maps, because star rating and pp reward spaced movement more than it feels,
 * - a drain cheap to retry: under about 2 min 40 for jump maps, up to 5 min for stream maps,
 * - a lower star rating than other maps worth the same pp,
 * - at high pp, stream maps too: past about 550 pp they fill a good part of the tops,
 * - often anime TV sizes and cuts, and mappers known for farm sets,
 * - above all, players do have them in their top 100.
 *
 * The weights were set against what players of 2,000 to 13,000 pp have in their tops
 * (December 2026).
 */

/** Mappers found in tops several times more often than in the catalogue. */
const FARM_MAPPERS = new Set([
  "sotarks", "fieryrage", "log off now", "taeyang", "akitoshi", "parad0xa", "my angel ram", "nevo", "reform", "kroytz",
  "browiec", "fatfan kolek", "mita", "monstrata", "lami", "[karcher]", "seni", "awaken", "blue dragon", "kuki1537",
  "nebuwua", "chanci",
]);
const SHORT_CUT = /\b(?:tv[\s.-]*(?:size|ver(?:sion)?)|cut[\s.-]*ver(?:sion)?|short[\s.-]*ver(?:sion)?|game[\s.-]*ver(?:sion)?|sped[\s-]*up|nightcore)\b/i;

/** 0 to 1, from title, mapper and tags. Computed once when a map enters the index. */
export function farmHint(input: { title: string; creator: string; tags: string }): number {
  let hint = 0;
  if (SHORT_CUT.test(input.title)) hint += 0.5;
  if (FARM_MAPPERS.has(input.creator.trim().toLowerCase())) hint += 0.5;
  if (/(?:^|\s)(?:farm|pp[\s-]*farm)(?:\s|$)/i.test(input.tags)) hint += 0.4;
  return Math.min(1, hint);
}

/** Points (seconds, score) joined by straight lines; flat before the first and after the last. */
type Curve = readonly (readonly [number, number])[];

/**
 * How cheap a map is to retry, by drain time, for each type. Stream and stamina maps are
 * long by nature, so their sweet spot reaches much further than for jump maps.
 */
const LENGTH_CURVES: Record<ConcreteStyle, Curve> = {
  jump: [[10, 0.4], [22, 1], [160, 1], [260, 0.6], [400, 0.3], [600, 0.2]],
  stream: [[15, 0.4], [35, 1], [300, 1], [480, 0.7], [720, 0.4], [900, 0.3]],
  hybrid: [[10, 0.4], [22, 1], [220, 1], [360, 0.6], [540, 0.3]],
  hjump: [[10, 0.4], [22, 1], [200, 1], [320, 0.6], [480, 0.3]],
  hstream: [[15, 0.4], [30, 1], [260, 1], [420, 0.6], [600, 0.3]],
  speed: [[15, 0.4], [30, 1], [210, 1], [360, 0.6], [540, 0.3]],
  tech: [[10, 0.4], [22, 1], [200, 1], [320, 0.6], [480, 0.3]],
  alt: [[15, 0.4], [30, 1], [240, 1], [400, 0.6], [600, 0.3]],
  fingercontrol: [[10, 0.4], [22, 1], [200, 1], [320, 0.6], [480, 0.3]],
};

function onCurve(curve: Curve, x: number): number {
  if (x <= curve[0]![0]) return curve[0]![1];
  for (let index = 1; index < curve.length; index += 1) {
    const [x1, y1] = curve[index]!;
    const [x0, y0] = curve[index - 1]!;
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return curve[curve.length - 1]![1];
}

/** 0 to 1. With several types, the most lenient one counts; with none, jump maps set the pace. */
export function lengthScore(seconds: number | null, wanted: readonly ConcreteStyle[] = []): number {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return 0.5;
  const styles = wanted.length > 0 ? wanted : (["jump"] as const);
  return Math.max(...styles.map((style) => onCurve(LENGTH_CURVES[style], seconds)));
}

function clamp(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** What is left of the fit of a stream map whose streams are tech: it comes after the plain ones. */
const TECH_STREAM = 0.5;

/**
 * How well the map fits what the player wants to farm: the chosen types, or jump maps by
 * default, and stream maps as the pp rise (from 550 pp, fully at 700), so that both show.
 */
export function typeFit(scores: StyleScores, wantedTypes: readonly ConcreteStyle[], purity: number | null = null, pp = 0): number {
  const wanted = effectiveStyles(wantedTypes);
  const streams = isTechStream(scores) ? TECH_STREAM : 1;
  if (wanted.length > 0) {
    // Among stream maps, the ones that are only streams and bursts come first.
    const pure = (0.55 + 0.45 * (purity ?? 0.7)) * streams;
    // A tag counts with its main type: a hybrid tagged tech is judged as hybrid and tech.
    const main = (style: ConcreteStyle) => (style === "tech" ? Math.max(scores.hybrid, scores.stream) : scores[parentOf(style)]);
    const fit = (style: ConcreteStyle) => (isMainStyle(style) ? scores[style] : (scores[style] + main(style)) / 2);
    return Math.max(...wanted.map((style) => fit(style) * (style === "stream" || style === "speed" ? pure : 1)));
  }
  const against = Math.max(scores.stream, scores.speed, scores.tech, scores.fingercontrol);
  return Math.max(0.15 + 0.85 * clamp(scores.jump - 0.4 * against), 0.8 * clamp((pp - 550) / 150) * scores.stream * streams);
}

export interface FarmCandidate {
  pp: number;
  stars: number;
  lengthSeconds: number | null;
  hint: number;
  scores: StyleScores;
  /** False while the .osu file is not read yet: its type is only a guess. */
  known?: boolean;
  /** 0 to 1, see streamPurity; null when the map is not read yet. */
  purity?: number | null;
  /** Share of players who have it in their top 100, at the level where it is the most common; null when not known. */
  topShare?: number | null;
}

/**
 * What real tops add to the farm value: they weigh a quarter of the order, the rest three.
 * Added on top, so that a map nobody has yet keeps the value it had.
 */
const TOPS_BONUS = 1 / 3;
/** A map 15 % of the players of a level have in their top is farmed as much as a map can be. */
const FULL_SHARE = 0.15;

/**
 * Type fit given to a map whose file is not read yet: the best case. An unread map can
 * then only fall once read, never stay below its real place, and the top of the list
 * is always made of maps that were read and checked (the server reads the top first).
 */
export const UNREAD_TYPE_FIT = 1;

/** log(pp) minus what stars and length usually give. Positive means cheap pp. */
function residual(map: FarmCandidate): number {
  const length = Math.max(30, map.lengthSeconds ?? 120);
  return Math.log(Math.max(1, map.pp)) - (2.6 * Math.log(Math.max(0.5, map.stars)) + 0.15 * Math.log(length));
}

/** Farm score, 0 to 100, for every candidate. Efficiency is relative to the other candidates. */
export function farmScores(maps: readonly FarmCandidate[], wanted: readonly ConcreteStyle[]): number[] {
  if (maps.length === 0) return [];
  const values = maps.map(residual);
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const deviations = values.map((value) => Math.abs(value - median)).sort((a, b) => a - b);
  const spread = Math.max(0.02, 1.4826 * deviations[Math.floor(deviations.length / 2)]!);
  return maps.map((map, index) => {
    const efficiency = 1 / (1 + Math.exp(-(values[index]! - median) / spread));
    // Without a type picked, a map is as long as its own type allows: five minutes are fine for streams.
    const styles = wanted.length > 0 || map.known === false ? wanted : [primaryStyle(map.scores)];
    // Cheap pp first, then the type, then how cheap a retry is, then the hints.
    const farm =
      0.4 * efficiency +
      0.33 * (map.known === false ? UNREAD_TYPE_FIT : typeFit(map.scores, wanted, map.purity ?? null, map.pp)) +
      0.17 * lengthScore(map.lengthSeconds, styles) +
      0.1 * map.hint;
    // Play counts are left out: they mostly measure how old a map is. Tops do not.
    return Math.round(clamp(farm + TOPS_BONUS * clamp((map.topShare ?? 0) / FULL_SHARE)) * 100);
  });
}
