import {
  compareDiscover,
  emptyRanges,
  farmScores,
  inRange,
  guessedScores,
  matchesAnyStyle,
  modRate,
  matchingCombos,
  modsInCombo,
  isMainStyle,
  parentOf,
  primaryStyle,
  secondaryStyles,
  streamPurity,
  styleScores,
  textMatches,
  type CalculateRequest,
  type CalculateResponse,
  type DifficultyChip,
  type DiscoverHit,
  type DiscoverRequest,
  type DiscoverResponse,
  type LookupRequest,
  type LookupResponse,
  type MapMeta,
  type SearchResponse,
  type StyleScores,
} from "@osu-pp/shared";
import { loadBeatmapFile, refreshIfChanged } from "./beatmapCache";
import { AppError } from "./errors";
import { parseOsuText } from "./osuFile";
import { apiKeyConfigured, chipsFrom, getBeatmapset, pickBeatmap, searchBeatmaps, type RemoteSet } from "./osuApi";
import { tr } from "./locale";
import { Lru } from "./lru";
import { comboKey, farmKey, topShares } from "./neighbors";
import { analyzeLater, analyzeNow, forgetProfile, getProfile, rememberProfile } from "./patternStore";
import { coverFor, loadRangeMaps, loadTextMaps, type PpDbMap } from "./ppDb";
import { calculatePlay } from "./pp";
import { completed } from "./sets";

export async function search(query: string, signal?: AbortSignal, ranked = false): Promise<SearchResponse> {
  const trimmed = query.trim();
  if (!trimmed) return { results: [], apiKeyConfigured: apiKeyConfigured(), message: null };
  if (trimmed.length > 100) {
    throw new AppError("invalid", tr("request.query", { max: 100 }), 400);
  }
  try {
    const results = await searchBeatmaps(trimmed, signal, ranked);
    return {
      results,
      apiKeyConfigured: apiKeyConfigured(),
      message: results.length > 0 ? null : tr("search.none"),
    };
  } catch (error) {
    if (error instanceof AppError && error.code === "rate_limited") {
      return { results: [], apiKeyConfigured: apiKeyConfigured(), message: error.message };
    }
    throw error;
  }
}

async function remoteSet(id: number, warnings: string[]): Promise<RemoteSet | null> {
  try {
    return await getBeatmapset(id);
  } catch (error) {
    if (error instanceof AppError && (error.code === "rate_limited" || error.code === "unavailable" || error.code === "not_found")) {
      warnings.push(error.code === "not_found" ? tr("map.missing") : error.message);
      return null;
    }
    throw error;
  }
}

/** Warms the .osu file and the set so a click right after a hover opens instantly. */
export function prefetch(beatmapId: number, beatmapsetId: number | null): void {
  void loadBeatmapFile(beatmapId)
    .then((file) => {
      const setId = beatmapsetId ?? parseOsuText(file.text).beatmapsetId;
      if (setId) return getBeatmapset(setId).then(() => undefined);
    })
    .catch(() => undefined);
}

export type Timing = Record<string, number>;

async function timed<T>(timing: Timing | undefined, name: string, job: Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await job;
  } finally {
    if (timing) timing[name] = performance.now() - start;
  }
}

export async function lookup(input: LookupRequest, timing?: Timing): Promise<LookupResponse> {
  const warnings: string[] = [];
  let beatmapId = input.beatmapId;
  let remotePromise: Promise<RemoteSet | null> | null = null;

  if (beatmapId == null) {
    const remote = await getBeatmapset(input.beatmapsetId as number);
    beatmapId = pickBeatmap(remote).id;
    remotePromise = Promise.resolve(remote);
  } else if (input.beatmapsetId != null) {
    // The set id is known: fetch the set and the .osu file at the same time.
    remotePromise = timed(timing, "set", remoteSet(input.beatmapsetId, warnings));
  }

  let file = await timed(timing, "file", loadBeatmapFile(beatmapId));
  let local = parseOsuText(file.text);
  const setId = input.beatmapsetId ?? local.beatmapsetId;
  if (!remotePromise && setId) remotePromise = timed(timing, "set", remoteSet(setId, warnings));

  const [remote, first] = await Promise.all([
    remotePromise ?? Promise.resolve(null),
    timed(timing, "calc", calculatePlay({ ...input, beatmapId }, local.mode, local.endMs, true)),
  ]);
  const current = remote?.beatmaps.find((beatmap) => beatmap.id === beatmapId);
  let play = first;
  // An unranked map updated by its mapper since it was kept here: compute the new version.
  if (await refreshIfChanged(beatmapId, current?.checksum ?? null)) {
    file = await loadBeatmapFile(beatmapId);
    local = parseOsuText(file.text);
    play = await calculatePlay({ ...input, beatmapId }, local.mode, local.endMs, true);
    forgetProfile(beatmapId);
  }
  if (current?.totalLength != null && play.clockRate > 0) {
    play.stats.lengthSeconds = current.totalLength / play.clockRate;
  }

  const pattern = local.mode === "osu" ? rememberProfile(beatmapId, file.text) : null;
  const meta = buildMeta(beatmapId, local, remote, play.stats.stars, play.mode);
  return {
    meta,
    stats: play.stats,
    curve: play.curve,
    score: play.score,
    warnings: [...play.warnings, ...warnings],
    pattern,
    styles: pattern ? styleScores(pattern, { version: meta.version }) : null,
    apiKeyConfigured: apiKeyConfigured(),
  };
}

export async function calculate(input: CalculateRequest): Promise<CalculateResponse> {
  const file = await loadBeatmapFile(input.beatmapId);
  const local = parseOsuText(file.text);
  const play = await calculatePlay(input, local.mode, local.endMs);
  return {
    mode: play.mode,
    stats: play.stats,
    curve: play.curve,
    score: play.score,
    warnings: play.warnings,
  };
}

/* ---------- discover ---------- */

const PAGE = 60;
/** Maps read before answering: the page asked for and the next one. */
const REFINE_WINDOW = PAGE * 2;
/** Short: answers must stay fast. The client asks again while maps are being read. */
const REFINE_BUDGET_MS = 600;
/** Maps read in the background after answering: the whole result list, so every map gets its real place. */
const BACKGROUND_WINDOW = 1500;

/** A map with its type and what it is sorted by. Tens of thousands of them are sorted at once: kept flat. */
interface Candidate {
  map: PpDbMap;
  scores: StyleScores;
  known: boolean;
  /** See streamPurity; null when the map is not read yet. */
  purity: number | null;
  pp: number;
  stars: number;
  lengthSeconds: number | null;
  bpm: number | null;
  ar: number | null;
  hint: number;
  /** See topShares; null when not known. */
  topShare: number | null;
  farm: number;
}

function read(map: PpDbMap, osu: boolean, rate: number): Pick<Candidate, "scores" | "known" | "purity"> {
  if (!osu) return { scores: guessedScores(null), known: false, purity: null };
  const profile = getProfile(map.beatmapId);
  if (profile) return { scores: styleScores(profile, { version: map.version }, rate), known: true, purity: streamPurity(profile) };
  return { scores: guessedScores(map.guess), known: profile === null, purity: null };
}

function candidate(map: PpDbMap, osu: boolean, rate = modRate(modsInCombo(map.mods)), farm = 0): Candidate {
  const { scores, known, purity } = read(map, osu, rate);
  return { map, scores, known, purity, pp: map.pp, stars: map.stars, lengthSeconds: map.lengthSeconds, bpm: map.bpm, ar: map.ar, hint: map.hint, topShare: null, farm };
}

/**
 * Known maps must really be of the type. Unread maps are candidates for reading (`strict`
 * false), but a typed list only shows maps whose file was read: metadata alone mistakes
 * fast 1/2 jump maps for streams (Time to Say Goodbye at 250 BPM). The client keeps asking
 * while maps are read, so the list fills in with checked maps only.
 */
function keep(candidate: Candidate, input: DiscoverRequest, strict: boolean): boolean {
  if (input.styles.length === 0) return true;
  if (candidate.known) return matchesAnyStyle(candidate.scores, input.styles);
  return !strict;
}

function rank(list: Candidate[], input: DiscoverRequest): Candidate[] {
  // Measured on osu! (standard) only.
  const tops = input.mode === "osu" ? topShares("osu") : null;
  if (tops) {
    const combos = new Map<string, string>();
    for (const item of list) {
      let combo = combos.get(item.map.mods);
      if (combo == null) combos.set(item.map.mods, (combo = comboKey(modsInCombo(item.map.mods))));
      item.topShare = tops.get(farmKey(item.map.beatmapId, combo)) ?? 0;
    }
  }
  const farms = farmScores(list, input.styles);
  list.forEach((item, index) => {
    item.farm = farms[index]!;
  });
  return list.sort((a, b) => compareDiscover(input.sort, a, b));
}

function toHit(item: Candidate, input: DiscoverRequest): DiscoverHit {
  const map = item.map;
  return {
    beatmapId: map.beatmapId,
    beatmapsetId: map.beatmapsetId,
    title: map.title,
    artist: map.artist,
    creator: map.creator,
    version: map.version,
    mode: input.mode,
    status: "ranked",
    cover: coverFor(map.beatmapsetId),
    stars: map.stars,
    pp: map.pp,
    lengthSeconds: map.lengthSeconds,
    bpm: map.bpm,
    ar: map.ar,
    mods: modsInCombo(map.mods),
    style: input.mode === "osu" ? (item.known ? primaryStyle(item.scores) : map.guess ? parentOf(map.guess) : null) : null,
    tags:
      input.mode === "osu"
        ? item.known
          ? secondaryStyles(item.scores)
          : map.guess && !isMainStyle(map.guess)
            ? [map.guess]
            : []
        : [],
    farm: item.farm,
    estimated: input.mode === "osu" && !item.known,
  };
}

async function loadCombos(input: DiscoverRequest, combos: string[]) {
  const query = input.query.trim();
  const settled = await Promise.allSettled(
    combos.map(async (mods) => {
      if (query) {
        const maps = await loadTextMaps({ query, mode: input.mode, mods });
        return { maps, limitedFrom: null as number | null, loaded: maps.length, expected: maps.length, complete: true, partial: false };
      }
      return loadRangeMaps({ mode: input.mode, mods, ppMin: input.ppMin, ppMax: input.ppMax });
    }),
  );
  if (settled.every((result) => result.status === "rejected")) throw new AppError("unavailable", tr("ppdb.down"), 502);
  const maps: PpDbMap[] = [];
  let limitedFrom: number | null = null;
  let loaded = 0;
  let expected = 0;
  let complete = true;
  let partial = false;
  for (const result of settled) {
    if (result.status !== "fulfilled") {
      partial = true;
      continue;
    }
    partial ||= result.value.partial;
    // One by one: a wide range holds more maps than a call can take arguments.
    for (const map of result.value.maps) maps.push(map);
    loaded += result.value.loaded;
    expected += result.value.expected;
    complete = complete && result.value.complete;
    if (result.value.limitedFrom != null) limitedFrom = Math.max(limitedFrom ?? 0, result.value.limitedFrom);
  }
  return { maps, limitedFrom, partial, catalog: complete ? null : { loaded, expected: Math.max(expected, loaded) } };
}

/**
 * Lists already sorted, for the next pages and for whoever asks the same thing: only their
 * first maps, and only when every map of the list has been read (its place is final).
 */
interface Sorted {
  until: number;
  top: { map: PpDbMap; farm: number }[];
  total: number;
  scanned: number;
  limitedFrom: number | null;
}

const sortedLists = new Lru<Sorted>(40);
const SORTED_TOP = 1500;
const SORTED_MS = 5 * 60 * 1000;

function sortedKey(input: DiscoverRequest, combos: readonly string[]): string {
  const { query, mode, styles, ppMin, ppMax, sort, ranges } = input;
  return JSON.stringify([query.trim().toLowerCase(), mode, [...styles].sort(), combos, ppMin, ppMax, sort, ranges]);
}

/**
 * `only`: server-side only (Maps for you), keeps just these beatmap ids, e.g. the maps that
 * players like the one asking have in their top.
 */
export async function discover(input: DiscoverRequest, signal?: AbortSignal, only?: ReadonlySet<number>): Promise<DiscoverResponse> {
  const osu = input.mode === "osu";
  const styleIgnored = !osu && input.styles.length > 0;
  const effective: DiscoverRequest = styleIgnored ? { ...input, styles: [] } : input;
  const combos = matchingCombos(input.mods);
  const empty = { results: [], scanned: 0, total: 0, hasMore: false, nextOffset: 0, styleIgnored, analyzing: 0, limitedFrom: null, catalog: null };
  if (combos.length > 8) return { ...empty, notice: "too_many" };

  const key = only ? null : sortedKey(effective, combos);
  const ready = key ? sortedLists.get(key) : undefined;
  if (ready && Date.now() < ready.until && (effective.offset + PAGE <= ready.top.length || ready.top.length === ready.total)) {
    const slice = ready.top.slice(effective.offset, effective.offset + PAGE);
    const nextOffset = effective.offset + slice.length;
    return {
      ...empty,
      results: await completed(slice.map(({ map, farm }) => toHit(candidate(map, osu, undefined, farm), effective))),
      scanned: ready.scanned,
      total: ready.total,
      hasMore: nextOffset < ready.total,
      nextOffset,
      notice: ready.total === 0 ? "none" : "preview",
      limitedFrom: ready.limitedFrom,
    };
  }

  const { maps, limitedFrom, catalog, partial } = await loadCombos(effective, combos);
  if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");

  const query = effective.query.trim();
  // Each combination lists a map once; two pages read while the list moved may repeat one.
  const seen = new Map<string, Set<number>>();
  const rates = new Map(combos.map((combo) => [combo, modRate(modsInCombo(combo))]));
  const pool: Candidate[] = [];
  for (const map of maps) {
    if (map.pp < effective.ppMin || map.pp > effective.ppMax) continue;
    if (only && !only.has(map.beatmapId)) continue;
    if (query && !textMatches(query, [map.title, map.artist, map.creator, map.version])) continue;
    const ranges = effective.ranges;
    if (!inRange(map.stars, ranges.stars) || !inRange(map.bpm, ranges.bpm) || !inRange(map.ar, ranges.ar) || !inRange(map.lengthSeconds, ranges.length)) continue;
    let listed = seen.get(map.mods);
    if (!listed) seen.set(map.mods, (listed = new Set()));
    if (listed.has(map.beatmapId)) continue;
    listed.add(map.beatmapId);
    pool.push(candidate(map, osu, rates.get(map.mods)));
  }

  // Exact types and farm ranking need the hit objects. Read the maps that would be shown first.
  const refine = osu && (effective.styles.length > 0 || effective.sort.some((rule) => rule.key === "farm"));
  let analyzing = 0;
  let ranked: Candidate[] | null = null;
  if (refine) {
    ranked = rank(pool.filter((item) => keep(item, effective, false)), effective);
    const unknownIds = (list: Candidate[]) => [...new Set(list.filter((item) => !item.known).map((item) => item.map.beatmapId))];
    // Reading maps reorders the list and pulls new unknown maps into view: repeat while time remains.
    const deadline = Date.now() + REFINE_BUDGET_MS;
    for (let round = 0; round < 2; round += 1) {
      const front = unknownIds(ranked.slice(0, effective.offset + REFINE_WINDOW));
      const left = deadline - Date.now();
      if (front.length === 0 || left < 150) break;
      await analyzeNow(front, left, signal);
      if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      for (const item of pool) if (!item.known) Object.assign(item, read(item.map, osu, rates.get(item.map.mods) ?? 1));
      ranked = rank(pool.filter((item) => keep(item, effective, false)), effective);
    }
    const window = ranked.slice(0, effective.offset + REFINE_WINDOW);
    analyzing = unknownIds(window).length;
    analyzeLater(unknownIds(ranked.slice(0, effective.offset + BACKGROUND_WINDOW)));
  }

  const allKnown = !osu || pool.every((item) => item.known);
  // Every map read: the list above is already the right one.
  const matched = ranked && allKnown ? ranked : rank(pool.filter((item) => keep(item, effective, true)), effective);
  if (key && allKnown && !catalog && !partial && maps.length > 0) {
    sortedLists.set(key, {
      until: Date.now() + SORTED_MS,
      top: matched.slice(0, SORTED_TOP).map(({ map, farm }) => ({ map, farm })),
      total: matched.length,
      scanned: maps.length,
      limitedFrom,
    });
  }
  const slice = matched.slice(effective.offset, effective.offset + PAGE);
  const nextOffset = effective.offset + slice.length;
  const results = await completed(slice.map((item) => toHit(item, effective)));
  return {
    results,
    scanned: maps.length,
    total: matched.length,
    hasMore: nextOffset < matched.length,
    nextOffset,
    notice: matched.length === 0 ? (analyzing > 0 || catalog ? "preview" : "none") : "preview",
    styleIgnored,
    analyzing,
    limitedFrom,
    catalog,
  };
}

/** Fills the caches for the page shown on first visit. */
export function warmFinderIndex(): void {
  void discover({
    query: "",
    mode: "osu",
    styles: [],
    mods: { EZ: "off", HD: "off", HR: "off", DT: "off", HT: "off", FL: "off" },
    ppMin: 500,
    ppMax: 600,
    offset: 0,
    sort: [{ key: "farm", dir: "desc" }],
    ranges: emptyRanges(),
  }).catch(() => undefined);
}

function buildMeta(
  beatmapId: number,
  local: ReturnType<typeof parseOsuText>,
  remote: RemoteSet | null,
  stars: number,
  mode: ReturnType<typeof parseOsuText>["mode"],
): MapMeta {
  const fromApi = remote?.beatmaps.find((beatmap) => beatmap.id === beatmapId);
  const status = fromApi?.status ?? remote?.status ?? "unknown";
  const setId = remote?.id ?? local.beatmapsetId;
  let difficulties: DifficultyChip[] = remote ? chipsFrom(remote) : [];
  if (!difficulties.some((chip) => chip.id === beatmapId)) {
    difficulties = [
      {
        id: beatmapId,
        version: fromApi?.version ?? local.version,
        mode,
        stars: fromApi?.stars ?? stars,
        status,
      },
      ...difficulties,
    ];
  }
  return {
    beatmapId,
    beatmapsetId: setId,
    title: remote?.title ?? local.title,
    artist: remote?.artist ?? local.artist,
    creator: remote?.creator ?? local.creator,
    version: fromApi?.version ?? local.version,
    mode,
    status,
    cover: remote?.cover ?? coverFor(setId, "cover"),
    difficulties,
  };
}
