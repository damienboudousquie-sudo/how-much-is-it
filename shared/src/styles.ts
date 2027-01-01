import type { MapStyle } from "./types";

export type ConcreteStyle = Exclude<MapStyle, "any">;
export const CONCRETE_STYLES: readonly ConcreteStyle[] = ["jump", "stream", "hybrid", "speed", "hjump", "hstream", "tech", "alt", "fingercontrol"];

/** Every map is one of these, or none when it has too little of anything (easy maps). */
export const MAIN_STYLES = ["jump", "stream", "hybrid"] as const;
export type MainStyle = (typeof MAIN_STYLES)[number];

/** Secondary tags, each narrowing one main type. */
export const SECONDARY_STYLES = ["speed", "hjump", "hstream", "tech", "alt", "fingercontrol"] as const;
export type SecondaryStyle = (typeof SECONDARY_STYLES)[number];
export const PARENT_STYLE: Record<SecondaryStyle, MainStyle> = {
  speed: "stream",
  hjump: "hybrid",
  hstream: "hybrid",
  tech: "hybrid",
  alt: "hybrid",
  fingercontrol: "hybrid",
};

export function isMainStyle(style: ConcreteStyle): style is MainStyle {
  return style === "jump" || style === "stream" || style === "hybrid";
}

/** Tech is a tag of stream maps too: streams cut by jumps, kick sliders, changes of speed. */
function belongs(tag: SecondaryStyle, main: MainStyle): boolean {
  return PARENT_STYLE[tag] === main || (tag === "tech" && main === "stream");
}

export function parentOf(style: ConcreteStyle): MainStyle {
  return isMainStyle(style) ? style : PARENT_STYLE[style];
}

/** Measured from the hit objects of an osu! standard map (see server/src/patterns.ts). */
export interface PatternProfile {
  v: number;
  objects: number;
  bpm: number;
  streamShare: number;
  burstShare: number;
  doubleShare: number;
  longestStream: number;
  streamSpacing: number;
  jumpShare: number;
  jumpSpacing: number;
  speedShare: number;
  sliderShare: number;
  irregularShare: number;
  rhythmEntropy: number;
  svChanges: number;
  drain: number;
  /** How uneven the movement is. Missing on maps read before revision 3, until they are read again. */
  chainSpacing?: number;
  cutShare?: number;
  kickShare?: number;
  speedChange?: number;
  flowShare?: number;
}

export type StyleScores = Record<ConcreteStyle, number>;

function clamp(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 0 at `from`, 1 at `to`, linear between. Works in both directions. */
function ramp(value: number, from: number, to: number): number {
  return clamp((value - from) / (to - from));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** How far the measures are, on average, from what plain maps have (0) to what the tagged ones have (1). */
function leaning(signs: readonly (readonly [value: number, plain: number, tagged: number])[]): number {
  return signs.reduce((sum, [value, plain, tagged]) => sum + ramp(value, plain, tagged), 0) / signs.length;
}

/** Turns a leaning into a score: `limit` is where the tag starts (0.55). */
function tagScore(value: number, limit: number): number {
  return value < limit ? (0.55 * value) / limit - 0.01 : 0.55 + (0.45 * (value - limit)) / (1 - limit);
}

/** Streams that stop, turn and change speed, as opposed to streams that just run. */
function streamTech(p: PatternProfile): number {
  if (p.cutShare == null || p.flowShare == null || p.kickShare == null) return 0;
  return tagScore(
    leaning([[p.cutShare, 0, 0.03], [p.flowShare, 0.54, 0.36], [p.kickShare, 0.05, 0.13], [p.doubleShare, 0.015, 0.06], [p.svChanges, 9, 24]]),
    0.65,
  );
}

/** Mixed maps: few plain jumps, kick sliders, doubles, slider speed changing all the time. */
function mixedTech(p: PatternProfile): number {
  const signs: [number, number, number][] = [[p.svChanges, 9, 24], [p.jumpShare, 0.38, 0.21], [p.doubleShare, 0.03, 0.08]];
  if (p.kickShare != null) signs.push([p.kickShare, 0.04, 0.16]);
  return tagScore(leaning(signs), 0.6);
}

/** Spaced 1/4 and kick sliders in place of jumps, on a slower song: one finger after the other. */
function alternating(p: PatternProfile): number {
  if (p.chainSpacing == null || p.kickShare == null) return 0;
  return tagScore(leaning([[p.jumpShare, 0.32, 0.16], [p.chainSpacing, 0.75, 1.35], [p.kickShare, 0.05, 0.18], [p.bpm, 188, 156]]), 0.75);
}

const NAME_HINTS: { style: ConcreteStyle; pattern: RegExp }[] = [
  { style: "fingercontrol", pattern: /finger[\s-]*control/i },
  { style: "tech", pattern: /\btech(?:nical)?\b/i },
  { style: "alt", pattern: /\balternat(?:e|ing|ion)\b/i },
  { style: "speed", pattern: /\bspeed\b/i },
  { style: "stream", pattern: /\b(?:death\s*)?streams?\b|\bstamina\b/i },
  { style: "jump", pattern: /\bjumps?\b|\baim(?:[\s-]*slop)?\b/i },
];

/**
 * How strongly each type describes the map, from 0 to 1.
 *
 * `rate` is the clock rate of the mods (DT 1.5, HT 0.75): a 180 BPM stream map
 * played with DT is a 270 BPM speed map.
 *
 * - stream: long 1/4 chains and bursts carry the map, jumps allowed in between.
 * - speed (tag of stream): those streams, fast: about 240 BPM and up, mods counted.
 *   Fast 1/2 jumps are not speed: DT aim maps stay jump maps.
 * - jump: at least 60 % spaced 1/2 and 1/1 movement (50 to 60 % ranks lower, by ratio),
 *   few streams and bursts, at any speed; with DT this is
 *   "speed aim". Fast maps mixing jumps with complex rhythm and sliders are tech.
 * - alt: spaced 1/4 and kick sliders in place of jumps.
 * - fingercontrol: uneven rhythm (1/3, 1/6, 3/4 gaps) and short chains at moderate BPM.
 * - tech: frequent SV changes, kick sliders, doubles; on stream maps, streams that are cut
 *   and turn instead of running (Foolish Hero [Jean-Mi's Hi-Tech Ninja]).
 * - hybrid: jumps mixed with streams, bursts or sliders, neither clearly jump nor stream.
 *
 * jump, stream and hybrid are the main types; speed narrows stream, alt and fingercontrol
 * narrow hybrid, and tech both.
 *
 * The limits were set against the tags players vote for on osu! (December 2026): what they
 * call jumps or streams lands there, and mixed maps stay out of both. Tech and alt were set
 * the same way on 768 maps (January 2027).
 */
export function styleScores(profile: PatternProfile, names?: { version?: string; tags?: string }, rate = 1): StyleScores {
  const p = profile;
  const bpm = p.bpm * (rate > 0 ? rate : 1);
  const streamMass = p.streamShare + 0.6 * p.burstShare;
  // A map carried by streams and bursts is a stream map even with jumps in between
  // (FREEDOM DiVE). How pure it is decides its rank, see streamPurity.
  // Bursts and streams on an uneven rhythm (triplets, 1/3 and 1/6 mixed in, doubles) are
  // finger control and alternating, not stream maps (Sapphire On Fire [Extravaganza]).
  const uneven = 1 - 0.7 * ramp(p.irregularShare, 0.12, 0.25);
  // Lots of doubles (one in five notes or more) next to the bursts: spaced 1/4 pairs
  // and triples to aim, an aim control / alternating map, not a stream map
  // (Burning Star [Burn Out]: 36 % streams but 21 % doubles and 37 % bursts).
  const paired = 1 - 0.7 * ramp(p.doubleShare, 0.12, 0.2);
  // Bursts count for half here: bursts alone make a mixed map (Sidetracked Day).
  const streamCore = ramp(p.streamShare + 0.5 * p.burstShare, 0.25, 0.5) * (1 - 0.5 * ramp(p.jumpShare, 0.35, 0.7)) * uneven * paired;
  // Speed starts around 240 BPM: 200 BPM streams are plain streams.
  const fast = ramp(bpm, 228, 248);

  const speed = streamCore * fast;
  // Fast streams are still streams; speed is their secondary tag.
  const stream = streamCore;

  // Fast maps (nomod BPM, so DT aim maps are not affected) whose jumps come with complex
  // rhythm, slider-heavy sections and streams are tech / mixed maps, not jump maps
  // (IMAGE -MATERIAL- for instance).
  const mixed =
    ramp(p.bpm, 210, 245) *
    (0.45 * ramp(p.rhythmEntropy, 1.9, 2.15) +
      0.35 * ramp(p.sliderShare, 0.45, 0.62) +
      0.3 * ramp(p.streamShare + 0.4 * p.burstShare, 0.1, 0.25));
  // 60 % of jumps or more: a jump map. From 60 % down to 50 % it still is one, ranked by
  // its jump ratio (0.55 at 50 %, the lowest score that still matches). Under 50 %, no.
  const jumpRatio =
    p.jumpShare >= 0.5 ? 0.55 + 0.45 * ramp(p.jumpShare, 0.5, 0.6) : 0.55 * ramp(p.jumpShare, 0.4, 0.5);
  // Between 50 and 65 % of jumps, a fair share of streams and bursts makes it a hybrid map.
  // Sliders do not: slider-heavy jump maps are jump maps (No title [Lust's Insane]).
  const blend = (1 - ramp(p.jumpShare, 0.5, 0.65)) * ramp(streamMass, 0.1, 0.2);
  const jump =
    jumpRatio *
    (1 - 0.5 * blend) *
    // Even above, many bursts next to the jumps are felt as a mix (Night of Knights).
    (1 - 0.3 * ramp(streamMass, 0.12, 0.28)) *
    (1 - ramp(p.streamShare, 0.22, 0.5)) *
    (0.85 + 0.15 * ramp(p.jumpSpacing, 4.5, 6.5)) *
    clamp(1 - mixed);

  const alt = alternating(p);

  const unevenRhythm = 0.5 * ramp(p.irregularShare, 0.06, 0.2) + 0.5 * ramp(p.rhythmEntropy, 1.9, 2.3);
  const fingercontrol =
    unevenRhythm * ramp(p.burstShare + p.doubleShare, 0.15, 0.35) * (1 - ramp(bpm, 200, 230)) * (1 - 0.5 * ramp(p.streamShare, 0.4, 0.7));

  // Hybrid: real jumps mixed with streams, bursts or sliders, without being clearly
  // a jump map or a stream map. Easy maps with little of either stay without a type.
  const hybrid =
    (1 - Math.max(jump, streamCore)) *
    ramp(p.jumpShare + streamMass, 0.3, 0.5) *
    ramp(p.jumpShare, 0.12, 0.25);

  const tech = clamp(stream >= MAIN_MIN && stream >= hybrid ? streamTech(p) : mixedTech(p));

  // Hybrid leanings, shown as the Jump and Stream tags of a hybrid map (both can apply).
  const hjump = ramp(p.jumpShare, 0.25, 0.45);
  const hstream = ramp(streamMass, 0.12, 0.3);

  const scores: StyleScores = { jump, stream, hybrid, speed, hjump, hstream, tech, alt, fingercontrol };
  const text = `${names?.version ?? ""} ${names?.tags ?? ""}`;
  for (const hint of NAME_HINTS) {
    if (hint.pattern.test(text)) scores[hint.style] = clamp(scores[hint.style] + 0.2);
  }
  for (const style of CONCRETE_STYLES) scores[style] = round2(scores[style]);
  return scores;
}

/**
 * 0 to 1: how much a stream map is only streams and bursts. Jumps between the streams
 * and widely spaced streams lower it. Tower of Heaven is near 1, FREEDOM DiVE lower.
 * Used to rank stream and speed maps, not to decide their type.
 */
export function streamPurity(profile: PatternProfile): number {
  return clamp(1 - 0.6 * ramp(profile.jumpShare, 0.1, 0.35) - 0.3 * ramp(profile.streamSpacing, 2.2, 3.5));
}

/** Main type: jump, stream or hybrid, or null when none reaches 0.5. */
export function primaryStyle(scores: StyleScores): MainStyle {
  let best: MainStyle = "hybrid";
  let value = 0;
  for (const style of MAIN_STYLES) {
    if (scores[style] > value) {
      value = scores[style];
      best = style;
    }
  }
  // A map that is clearly none of the three is a mix: it goes with the hybrids.
  return value >= MAIN_MIN ? best : "hybrid";
}

/** Score a main type needs to count as the map's type. */
const MAIN_MIN = 0.55;

/** True when no main type is strong enough: such mixed maps are listed as hybrids. */
function isMixed(scores: StyleScores): boolean {
  return MAIN_STYLES.every((style) => scores[style] < MAIN_MIN);
}

/**
 * Secondary tags of the main type: speed and tech for streams; for hybrids, every tag that
 * fits (jump, stream, tech, alt, fingercontrol), strongest first.
 */
export function secondaryStyles(scores: StyleScores, main: MainStyle | null = primaryStyle(scores)): SecondaryStyle[] {
  if (main == null || main === "jump") return [];
  return SECONDARY_STYLES.filter((style) => belongs(style, main) && scores[style] >= 0.55).sort((x, y) => scores[y] - scores[x]);
}

/** A stream map whose streams are tech: it comes after the plain ones in a list of streams. */
export function isTechStream(scores: StyleScores): boolean {
  return scores.tech >= 0.55 && primaryStyle(scores) === "stream";
}

/** Clock rate of a mod list: DT and NC 1.5, HT and DC 0.75. */
export function modRate(mods: readonly string[]): number {
  if (mods.includes("DT") || mods.includes("NC")) return 1.5;
  if (mods.includes("HT") || mods.includes("DC")) return 0.75;
  return 1;
}

/**
 * The types that really filter: a secondary tag replaces its main type when both are
 * picked (stream + speed means fast streams only), and implies it when picked alone.
 */
export function effectiveStyles(wanted: readonly ConcreteStyle[]): ConcreteStyle[] {
  const narrowed = new Set(wanted.filter((style) => !isMainStyle(style)).map(parentOf));
  return wanted.filter((style) => !(isMainStyle(style) && narrowed.has(style)));
}

/** A map matches when one of the wanted types fits it. No type wanted means every map. */
export function matchesAnyStyle(scores: StyleScores, wanted: readonly ConcreteStyle[]): boolean {
  return wanted.length === 0 || effectiveStyles(wanted).some((style) => matchesStyleScores(scores, style));
}

/**
 * Main type: strong (0.55) and close to the best main type (75 %). A map with no strong
 * main type (slider-heavy or mixed maps) counts as a hybrid, so every map has a list.
 * Secondary tag: its main type matches and the tag is strong; several tags can match.
 */
export function matchesStyleScores(scores: StyleScores, wanted: MapStyle): boolean {
  if (wanted === "any") return true;
  const value = scores[wanted];
  if (isMainStyle(wanted)) {
    let max = 0;
    for (const style of MAIN_STYLES) max = Math.max(max, scores[style]);
    if (wanted === "hybrid" && isMixed(scores)) return true;
    return value >= MAIN_MIN && value >= 0.75 * max;
  }
  // A tag needs its main type; a map can carry several tags.
  return value >= 0.55 && MAIN_STYLES.some((main) => belongs(wanted, main) && matchesStyleScores(scores, main));
}

/** Scores guessed from metadata only, before the .osu file is read. */
export function guessedScores(guess: ConcreteStyle | null): StyleScores {
  const scores: StyleScores = { jump: 0.3, stream: 0.3, hybrid: 0.3, speed: 0.15, hjump: 0.15, hstream: 0.15, tech: 0.15, alt: 0.15, fingercontrol: 0.1 };
  if (guess) {
    scores[guess] = 0.6;
    scores[parentOf(guess)] = 0.6;
  }
  return scores;
}
