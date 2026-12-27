import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { classifyStyle, farmHint, modRate, modsInCombo, type ConcreteStyle, type Mode } from "@osu-pp/shared";
import { trimDir } from "./disk";
import { AppError } from "./errors";
import { repoRoot } from "./env";
import { tr } from "./locale";
import { Lru } from "./lru";
import { readJson, remoteFetch } from "./remote";

const MIRROR = "https://mirror.hinamizawa.ai";
const MODE_ID: Record<Mode, string> = { osu: "0", taiko: "1", catch: "2", mania: "3" };
/**
 * Asked page size. The mirror caps it (200 on the range lists, 100 on text search), so the
 * next offset always moves by what a page really held, never by this number.
 */
const PAGE_SIZE = 200;
/** PP width of one cached slice. A range is the union of the slices it touches. */
export const BAND = 25;

/**
 * Band width by PP. Maps get rare at high PP, so bands widen there: a 1000 to 2000 pp
 * search needs 4 bands instead of 40.
 */
function bandWidth(low: number): number {
  return low < 600 ? BAND : low < 1000 ? 50 : 250;
}

/** Lower edge of the band holding `pp`. Band edges are fixed, so caches line up. */
function bandLow(pp: number): number {
  if (pp < 600) return Math.floor(Math.max(0, pp) / BAND) * BAND;
  if (pp < 1000) return 600 + Math.floor((pp - 600) / 50) * 50;
  return 1000 + Math.floor((pp - 1000) / 250) * 250;
}

/** Lower edge of the band just below the one starting at `low`. */
function previousBand(low: number): number {
  return bandLow(low - 1);
}
/** Widest range loaded at once, so a 0 to 2000 request does not pull the whole catalogue. */
export const MAX_BANDS = 24;
const MAX_PAGES_PER_BAND = 50;
/** Ranked maps change slowly; the background warmer refreshes lists before they expire. */
const TTL_MS = 4 * 24 * 60 * 60 * 1000;
/** Text searches are cheap and should find newly ranked maps the same day. */
const TEXT_TTL_MS = 12 * 60 * 60 * 1000;
/** The warmer loads a band again once it is this old, so new ranked maps show within a day. */
const REFRESH_MS = 20 * 60 * 60 * 1000;
const SCHEMA = 6;
const DIR = join(repoRoot, "cache", "pp-bands");

export interface PpDbMap {
  beatmapId: number;
  beatmapsetId: number | null;
  title: string;
  artist: string;
  creator: string;
  version: string;
  stars: number;
  pp: number;
  /** Drain time as played: the mirror gives it without DT/HT, so it is divided by the clock rate. */
  lengthSeconds: number | null;
  /** BPM and AR as played with the mods (the mirror applies them). */
  bpm: number | null;
  ar: number | null;
  mods: string;
  /** Type guessed from tags, name and density, before the .osu file is read. */
  guess: ConcreteStyle | null;
  /** 0 to 1, see farmHint. */
  hint: number;
}

export interface RangeLoad {
  maps: PpDbMap[];
  /** Lowest PP actually loaded when the range was wider than MAX_BANDS. */
  limitedFrom: number | null;
}

/* ---------- mirror requests, at most 16 at a time ---------- */

let active = 0;
const waiting: (() => void)[] = [];

async function slot<T>(job: () => Promise<T>): Promise<T> {
  if (active >= 16) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try {
    return await job();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readId(value: unknown): number | null {
  const id = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

function readText(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function readTags(value: unknown): string {
  if (Array.isArray(value)) return value.filter((tag): tag is string => typeof tag === "string").join(" ");
  return typeof value === "string" ? value : "";
}

function toMap(row: Record<string, unknown>, mods: string): PpDbMap | null {
  const beatmapId = readId(row.beatmap_id);
  const pp = readNumber(row.pp);
  const stars = readNumber(row.stars);
  if (beatmapId == null || pp == null || stars == null) return null;
  const seconds = readNumber(row.drain_time_seconds ?? row.hit_length ?? row.total_length);
  const objects = readNumber(row.total_objects);
  const drain = readNumber(row.drain_time_seconds);
  const circles = readNumber(row.count_circles);
  const bpm = readNumber(row.bpm);
  const title = readText(row.title, "Untitled");
  const creator = readText(row.creator, "Unknown creator");
  const version = readText(row.version, "Difficulty");
  const tags = readTags(row.tags);
  const comboMods = typeof row.mods === "string" ? row.mods : mods;
  const rate = modRate(modsInCombo(comboMods));
  return {
    beatmapId,
    beatmapsetId: readId(row.beatmapset_id),
    title,
    artist: readText(row.artist, "Unknown artist"),
    creator,
    version,
    stars,
    pp,
    lengthSeconds: seconds != null && seconds > 0 ? Math.round(seconds / rate) : null,
    bpm,
    ar: readNumber(row.ar),
    mods: comboMods,
    guess: classifyStyle({
      tags,
      version,
      // Density below is nomod, so the BPM must be too.
      bpm: bpm != null ? bpm / rate : null,
      stars,
      density: objects != null && drain != null && drain > 0 ? objects / drain : null,
      circleRatio: objects != null && circles != null && objects > 0 ? circles / objects : null,
    }),
    hint: farmHint({ title, creator, tags }),
  };
}

const catalogStats = { ok: 0, retried: 0, failed: 0, lastError: null as string | null, lastErrorAt: null as string | null };

/** Catalogue mirror requests, for /api/health/catalog. */
export function catalogHealth() {
  return { ...catalogStats, active, waiting: waiting.length };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One page of the pp catalogue. Retries twice on a slow, busy or failing mirror. */
async function fetchPage(path: string, mods: string, signal?: AbortSignal): Promise<{ maps: PpDbMap[]; total: number; size: number }> {
  return slot(async () => {
    let problem = "";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) catalogStats.retried += 1;
      const timeout = AbortSignal.timeout(20_000);
      const signals = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await remoteFetch(`${MIRROR}${path}`, {
          headers: { Accept: "application/json", "User-Agent": "how-much-is-it (osu! pp finder)" },
          signal: signals,
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        problem = error instanceof Error ? `${error.name}: ${error.message}` : "network error";
        await pause(1500 * (attempt + 1));
        continue;
      }
      if (!response.ok) {
        problem = `HTTP ${response.status}`;
        if (response.status === 404) break;
        const retry = Number(response.headers.get("retry-after"));
        await pause(Number.isFinite(retry) && retry > 0 ? Math.min(retry, 10) * 1000 : 1500 * (attempt + 1));
        continue;
      }
      try {
        const json = (await readJson(response)) as { maps?: unknown; total?: unknown };
        if (!Array.isArray(json.maps)) throw new Error("no maps in the answer");
        const maps: PpDbMap[] = [];
        for (const item of json.maps) {
          if (!item || typeof item !== "object") continue;
          const map = toMap(item as Record<string, unknown>, mods);
          if (map) maps.push(map);
        }
        catalogStats.ok += 1;
        return { maps, total: typeof json.total === "number" ? json.total : maps.length, size: json.maps.length };
      } catch (error) {
        problem = error instanceof Error ? error.message : "invalid answer";
        await pause(1500 * (attempt + 1));
      }
    }
    catalogStats.failed += 1;
    catalogStats.lastError = `${problem} (${path.slice(0, 120)})`;
    catalogStats.lastErrorAt = new Date().toISOString();
    console.warn(`[catalogue] ${catalogStats.lastError}`);
    throw new AppError("unavailable", tr("ppdb.down"), 502);
  });
}

/** One page of the whole osu! ranked catalogue (every difficulty, nomod), for the full scan. */
export async function fetchCatalogPage(offset: number, signal?: AbortSignal): Promise<{ ids: number[]; total: number }> {
  const params = new URLSearchParams({ mods: "", game_mode: "0", min_pp: "0", max_pp: "100000", limit: String(PAGE_SIZE), offset: String(offset) });
  const { maps, total } = await fetchPage(`/v3/osu/pp-maps?${params}`, "", signal);
  return { ids: maps.map((map) => map.beatmapId), total };
}

async function fetchAll(pathFor: (offset: number) => string, mods: string, maxPages: number): Promise<{ maps: PpDbMap[]; complete: boolean }> {
  const first = await fetchPage(pathFor(0), mods);
  // The page the mirror really serves (text search stops at 100 even when asked 200).
  const size = Math.max(1, Math.min(PAGE_SIZE, first.size));
  const pages = Math.max(1, Math.ceil(first.total / size));
  const wanted = Math.min(maxPages, pages);
  const rest = await Promise.all(
    Array.from({ length: wanted - 1 }, (_, index) => fetchPage(pathFor((index + 1) * size), mods).then((page) => page.maps)),
  );
  return { maps: first.maps.concat(...rest), complete: wanted === pages };
}

/* ---------- cache: memory LRU over disk files ---------- */

interface Stored {
  schema: number;
  at: number;
  maps: PpDbMap[];
}

// A band near 200 pp holds ~6 000 maps (~2 MB in memory); 48 bands fit the 512 MB free plan.
const memory = new Lru<Stored>(48);
const inflight = new Map<string, Promise<PpDbMap[]>>();

function fileFor(key: string): string {
  return join(DIR, `${createHash("sha1").update(key).digest("hex")}.json`);
}

async function readStored(key: string): Promise<Stored | null> {
  try {
    const parsed = JSON.parse(await readFile(fileFor(key), "utf8")) as Stored;
    if (parsed?.schema !== SCHEMA || !Array.isArray(parsed.maps) || Date.now() - parsed.at > TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Each search text with each combination is a file: the ones past their time are erased, and there is a limit to the rest. */
const MAX_DISK = 1024 * 1024 * 1024;
const TRIM_EVERY_MS = 6 * 60 * 60 * 1000;
let trimmedAt = 0;

function trimStored(): void {
  if (Date.now() - trimmedAt < TRIM_EVERY_MS) return;
  trimmedAt = Date.now();
  void trimDir(DIR, MAX_DISK, TTL_MS).catch(() => undefined);
}

async function writeStored(key: string, stored: Stored): Promise<void> {
  trimStored();
  try {
    await mkdir(DIR, { recursive: true });
    const path = fileFor(key);
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(stored));
    await rename(temp, path);
  } catch {
    // The cache is an optimisation. A failed write only costs a refetch.
  }
}

function cached(key: string, load: () => Promise<PpDbMap[]>, ttl = TTL_MS): Promise<PpDbMap[]> {
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.maps);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = (async () => {
    const disk = await readStored(key);
    if (disk && Date.now() - disk.at < ttl) {
      memory.set(key, disk);
      return disk.maps;
    }
    const maps = await load();
    const stored = { schema: SCHEMA, at: Date.now(), maps };
    memory.set(key, stored);
    void writeStored(key, stored);
    return maps;
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

/**
 * A band fills page by page in the background. Searches read whatever has arrived,
 * so a new range answers in a couple of seconds instead of waiting for every page.
 */
interface Band {
  maps: PpDbMap[];
  total: number | null;
  done: boolean;
  failed: boolean;
  /** A list that failed is asked for again from then on, not by every search. */
  retryAt: number;
  /** When the mirror gave this list. */
  at: number;
  ready: Promise<void>;
}

const bands = new Lru<Band>(48);
const RETRY_MS = 15_000;

function bandParams(mode: Mode, mods: string, low: number, offset: number): string {
  return new URLSearchParams({
    mods,
    game_mode: MODE_ID[mode],
    min_pp: String(low),
    max_pp: String(low + bandWidth(low)),
    limit: String(PAGE_SIZE),
    offset: String(offset),
  }).toString();
}

function inBand(map: PpDbMap, low: number): boolean {
  // Bands share their edges; keep the low edge only so a map is never counted twice.
  return map.pp >= low && map.pp < low + bandWidth(low);
}

const renewing = new Set<string>();

/**
 * A band shown to someone but fetched more than REFRESH_MS ago is fetched again behind the
 * scenes. The warmer only covers the common osu! combos; this keeps every other mod combo and
 * the three other modes up to date too, instead of frozen for as long as they stay in memory.
 */
function renewIfOld(mode: Mode, mods: string, low: number, key: string, band: Band): void {
  if (!band.done || band.failed || Date.now() - band.at < REFRESH_MS || renewing.has(key)) return;
  renewing.add(key);
  void startBand(mode, mods, low, true).ready.finally(() => renewing.delete(key));
}

function startBand(mode: Mode, mods: string, low: number, refresh = false): Band {
  const key = `band\n${mode}\n${mods}\n${low}\n${bandWidth(low)}`;
  const existing = bands.get(key);
  if (existing && !refresh && (!existing.failed || Date.now() < existing.retryAt)) {
    renewIfOld(mode, mods, low, key, existing);
    return existing;
  }
  const band: Band = { maps: [], total: null, done: false, failed: false, retryAt: 0, at: Date.now(), ready: Promise.resolve() };
  band.ready = (async () => {
    const disk = memory.get(key) ?? (await readStored(key));
    // A refresh only refetches a band older than REFRESH_MS; searches keep the old one meanwhile.
    if (disk && (!refresh || Date.now() - disk.at < REFRESH_MS)) {
      band.maps = disk.maps;
      band.total = disk.maps.length;
      band.at = disk.at;
      band.done = true;
      if (!refresh) renewIfOld(mode, mods, low, key, band);
      return;
    }
    // Nothing kept: searches may read this band while it fills. With an old copy, they go on
    // using it until the new one is complete (below).
    if (refresh && !disk && !bands.get(key)) bands.set(key, band);
    const path = (offset: number) => `/v3/osu/pp-maps?${bandParams(mode, mods, low, offset)}`;
    try {
      const first = await fetchPage(path(0), mods);
      band.maps.push(...first.maps.filter((map) => inBand(map, low)));
      band.total = first.total;
      const size = Math.max(1, Math.min(PAGE_SIZE, first.size));
      const pages = Math.min(MAX_PAGES_PER_BAND, Math.max(1, Math.ceil(first.total / size)));
      await Promise.all(
        Array.from({ length: pages - 1 }, (_, index) =>
          fetchPage(path((index + 1) * size), mods).then((page) => {
            band.maps.push(...page.maps.filter((map) => inBand(map, low)));
          }),
        ),
      );
      band.done = true;
      const stored = { schema: SCHEMA, at: Date.now(), maps: band.maps };
      memory.set(key, stored);
      void writeStored(key, stored);
      if (refresh) bands.set(key, band);
    } catch {
      // Keep what arrived; a search starts the band again a little later.
      band.failed = true;
      band.retryAt = Date.now() + RETRY_MS;
      band.done = true;
    }
  })();
  if (!refresh) bands.set(key, band);
  return band;
}

/** Every band edge from 0 to `max` pp, highest first. */
function allBandLows(max: number): number[] {
  const lows: number[] = [];
  for (let low = bandLow(max); ; low = previousBand(low)) {
    lows.push(low);
    if (low === 0) break;
  }
  return lows;
}

/** Combos loaded ahead of time: the ones people search with most. */
const WARM_COMBOS = ["NM", "DT", "HD", "HR", "HDDT", "HDHR"];
const WARM_EVERY_MS = 24 * 60 * 60 * 1000;
const warmStatus = { combo: null as string | null, bandsDone: 0, bandsTotal: 0, lastPass: null as string | null };

export function warmerStatus() {
  return { ...warmStatus };
}

/**
 * Loads every PP band of the common mod combos in the background, one band at a time
 * and only while searches leave the mirror idle, so every range is already on disk
 * when someone asks for it. Runs again every day and reloads bands older than 20 hours,
 * so newly ranked maps show up within a day.
 */
export function startCatalogueWarmer(): void {
  if (process.env.WARM_CATALOGUE === "0") return;
  void (async () => {
    for (;;) {
      const lows = allBandLows(4000);
      warmStatus.bandsTotal = lows.length * WARM_COMBOS.length;
      warmStatus.bandsDone = 0;
      for (const combo of WARM_COMBOS) {
        warmStatus.combo = combo;
        for (const low of lows) {
          // Searches first: wait while the mirror queue is busy.
          while (active > 4 || waiting.length > 0) await pause(2000);
          await startBand("osu", combo, low, true).ready;
          warmStatus.bandsDone += 1;
        }
      }
      warmStatus.combo = null;
      warmStatus.lastPass = new Date().toISOString();
      await pause(WARM_EVERY_MS);
    }
  })();
}

export interface RangeProgress extends RangeLoad {
  /** Maps received so far and expected, while bands are still loading. */
  loaded: number;
  expected: number;
  complete: boolean;
  /** The mirror failed on a part of it: nothing more is coming for now, but this is not all. */
  partial: boolean;
}

/**
 * Every ranked map in a PP window, band by band from the top of the window.
 * Waits at most `waitMs` for the bands, then answers with what has arrived.
 */
export async function loadRangeMaps(
  input: { mode: Mode; mods: string; ppMin: number; ppMax: number },
  waitMs = 2500,
): Promise<RangeProgress> {
  const top = bandLow(input.ppMax);
  const bottom = bandLow(input.ppMin);
  const lows: number[] = [];
  for (let low = top; low >= bottom && lows.length < MAX_BANDS; low = previousBand(low)) {
    lows.push(low);
    if (low === 0) break;
  }
  const lowest = lows[lows.length - 1] ?? bottom;
  const list = lows.map((low) => startBand(input.mode, input.mods, low));

  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(list.map((band) => band.ready)),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    }),
  ]);
  clearTimeout(timer);

  if (list.every((band) => band.failed && band.maps.length === 0)) throw new AppError("unavailable", tr("ppdb.down"), 502);
  const maps: PpDbMap[] = [];
  let loaded = 0;
  let expected = 0;
  for (const band of list) {
    loaded += band.maps.length;
    expected += band.done ? band.maps.length : Math.max(band.total ?? PAGE_SIZE, band.maps.length);
    for (const map of band.maps) if (map.pp >= input.ppMin && map.pp <= input.ppMax) maps.push(map);
  }
  return { maps, limitedFrom: lowest > bottom ? lowest : null, loaded, expected, complete: list.every((band) => band.done), partial: list.some((band) => band.failed) };
}

/** Text search across the catalogue. The PP range is then a local filter. */
export function loadTextMaps(input: { query: string; mode: Mode; mods: string }): Promise<PpDbMap[]> {
  const query = input.query.trim().toLowerCase();
  const key = `text\n${input.mode}\n${input.mods}\n${query}`;
  return cached(key, async () => {
    const params = (offset: number) =>
      new URLSearchParams({ q: query, mods: input.mods, game_mode: MODE_ID[input.mode], limit: String(PAGE_SIZE), offset: String(offset) });
    const { maps } = await fetchAll((offset) => `/v3/osu/pp-maps/search?${params(offset)}`, input.mods, 20);
    return maps;
  }, TEXT_TTL_MS);
}

export function coverFor(beatmapsetId: number | null, size: "card" | "cover" = "card"): string | null {
  return beatmapsetId ? `https://assets.ppy.sh/beatmaps/${beatmapsetId}/covers/${size}.jpg` : null;
}
