import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, gzip } from "node:zlib";
import { promisify } from "node:util";
import { primaryStyle, styleScores, type PatternProfile } from "@osu-pp/shared";
import { fetchBeatmapText, sourcesBackAt } from "./beatmapCache";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { analyzePatterns, PATTERN_VERSION, SLOW_BPM } from "./patterns";
import { onShutdown } from "./shutdown";

/**
 * Pattern profiles, one per beatmap id. A map is read once, then its type is known for
 * every PP range and mod combination.
 *
 * Two files:
 * - data/patterns-seed.json.gz, shipped with the code: the whole ranked catalogue read
 *   ahead of time, so a fresh server knows every map from the first search;
 * - cache/patterns-v3.json.gz, written as maps are read, on top of the seed.
 * Both use the compact format of `encode`.
 *
 * When the way maps are read changes for some of them only (REVISION), those are read again
 * in the background; until then their old profile stands in.
 */

const DIR = join(repoRoot, "cache");
const FILE = join(DIR, `patterns-v${PATTERN_VERSION}.json.gz`);
/** Before the compact format: plain JSON, still read once to migrate. */
const OLD_FILE = join(DIR, `patterns-v${PATTERN_VERSION}.json`);
export const SEED_FILE = join(repoRoot, "data", "patterns-seed.json.gz");
/** Downloads in parallel. Three sources share the load (see beatmapCache). */
const CONCURRENCY = Number(process.env.ANALYSIS_CONCURRENCY) || 16;
/** 2: slow songs whose wide 1/4 are jumps. 3: how uneven the movement is, for the Tech and Alt tags. */
const REVISION = 3;
/** Objects per second under which a map is too easy to carry those tags: half the catalogue, left as it is. */
const MIN_DENSITY = 2.5;
/** 0 marks a map that cannot be analysed (not osu! standard, too short, gone). */
type Entry = PatternProfile | 0;

const gzipAsync = promisify(gzip);

/** Field order of the compact rows: [id, ...values] or [id, 0]. */
const FIELDS = [
  "objects", "bpm", "streamShare", "burstShare", "doubleShare", "longestStream", "streamSpacing", "jumpShare",
  "jumpSpacing", "speedShare", "sliderShare", "irregularShare", "rhythmEntropy", "svChanges", "drain",
  "chainSpacing", "cutShare", "kickShare", "speedChange", "flowShare",
] as const satisfies readonly (keyof PatternProfile)[];
/** Added in revision 3: left out, not 0, while they are not measured. */
const OPTIONAL = new Set<keyof PatternProfile>(["chainSpacing", "cutShare", "kickShare", "speedChange", "flowShare"]);

const densityOf = (entry: PatternProfile): number => entry.objects / Math.max(1, entry.drain);

/** What changed since `revision` matters for this map: it has to be read again. */
function outdated(profile: PatternProfile, revision: number): boolean {
  if (revision < 2 && profile.bpm <= SLOW_BPM) return true;
  // Jump maps have neither tag.
  return revision < 3 && densityOf(profile) >= MIN_DENSITY && primaryStyle(styleScores(profile)) !== "jump";
}

interface Packed {
  v: number;
  /** Missing in files written before revision 2. */
  rev?: number;
  /** Maps of an older revision, still to be read again. */
  stale?: number[];
  fields: readonly string[];
  rows: ((number | null)[] | [number, 0])[];
}

function encode(entries: Iterable<[number, Entry]>): Packed {
  const rows: Packed["rows"] = [];
  for (const [id, entry] of entries) rows.push(entry === 0 ? [id, 0] : [id, ...FIELDS.map((field) => entry[field] ?? null)]);
  return { v: PATTERN_VERSION, rev: REVISION, stale: [...stale], fields: FIELDS, rows };
}

function decodeInto(target: Map<number, Entry>, packed: Packed): number {
  if (packed.v !== PATTERN_VERSION || !Array.isArray(packed.rows) || !Array.isArray(packed.fields)) return 0;
  const fields = packed.fields as (keyof PatternProfile)[];
  const revision = packed.rev ?? 1;
  const waiting = new Set(packed.stale ?? []);
  let count = 0;
  for (const row of packed.rows) {
    const id = row[0];
    if (typeof id !== "number") continue;
    if (row.length === 2 && row[1] === 0) {
      target.set(id, 0);
      stale.delete(id);
    } else {
      const profile = { v: PATTERN_VERSION } as PatternProfile;
      fields.forEach((field, index) => {
        const value = row[index + 1];
        if (value != null || !OPTIONAL.has(field)) (profile as unknown as Record<string, number>)[field] = value ?? 0;
      });
      target.set(id, profile);
      if (waiting.has(id) || outdated(profile, revision)) stale.add(id);
      else stale.delete(id);
    }
    count += 1;
  }
  return count;
}

/** Maps whose profile comes from an older revision. */
const stale = new Set<number>();

function readPacked(file: string): Packed | null {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) as Packed;
  } catch {
    return null;
  }
}

let store: Map<number, Entry> | null = null;
let seeded = 0;
let dirty = false;
let saving = false;
let saveTimer: NodeJS.Timeout | null = null;
let pausedUntil = 0;

function load(): Map<number, Entry> {
  if (store) return store;
  store = new Map();
  const seed = readPacked(SEED_FILE);
  if (seed) seeded = decodeInto(store, seed);
  const own = readPacked(FILE);
  if (own) decodeInto(store, own);
  else {
    try {
      const raw = JSON.parse(readFileSync(OLD_FILE, "utf8")) as Record<string, Entry>;
      for (const [id, entry] of Object.entries(raw)) {
        if (entry === 0 || (entry && entry.v === PATTERN_VERSION)) store.set(Number(id), entry);
      }
      dirty = true;
    } catch {
      // First run.
    }
  }
  return store;
}

/** Profiles known at startup from the seed file, for the status page. */
export function seedSize(): number {
  load();
  return seeded;
}

export function knownCount(): number {
  return load().size;
}

let packed: { at: number; body: Promise<Buffer> } | null = null;

/** The whole store, compact and gzipped: what goes into data/patterns-seed.json.gz. */
export async function exportPacked(): Promise<Buffer> {
  // The address is public: the work is done at most once every ten minutes, however often it is asked.
  if (!packed || Date.now() - packed.at > 10 * 60_000) {
    const body = gzipAsync(JSON.stringify(encode(load())), { level: 9 });
    packed = { at: Date.now(), body };
    body.catch(() => (packed = null));
  }
  return packed.body;
}

function scheduleSave(): void {
  dirty = true;
  if (saveTimer || saving) return;
  // The whole catalogue is about 150 000 maps: write in batches, not after every map.
  const delay = load().size > 20_000 ? 30_000 : 3000;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void save().then(() => {
      if (dirty) scheduleSave();
    });
  }, delay);
  saveTimer.unref?.();
}

async function save(): Promise<void> {
  if (!dirty || !store || saving) return;
  dirty = false;
  saving = true;
  try {
    mkdirSync(DIR, { recursive: true });
    const body = await gzipAsync(JSON.stringify(encode(store)));
    const temp = `${FILE}.${process.pid}.tmp`;
    await writeFile(temp, body);
    await rename(temp, FILE);
  } catch {
    dirty = true;
  } finally {
    saving = false;
  }
}

onShutdown(save);

function put(id: number, entry: Entry): void {
  load().set(id, entry);
  stale.delete(id);
  scheduleSave();
}

/** Nothing more to learn about this map. */
const settled = (id: number): boolean => load().has(id) && !stale.has(id);

export function getProfile(id: number): PatternProfile | null | undefined {
  const entry = load().get(id);
  if (entry === undefined) return undefined;
  return entry === 0 ? null : entry;
}

/** The map changed: its type is measured again. */
export function forgetProfile(id: number): void {
  load().delete(id);
  stale.delete(id);
}

/** Stores a profile measured from a file that is already loaded (a lookup). */
export function rememberProfile(id: number, text: string): PatternProfile | null {
  const known = getProfile(id);
  // "Cannot be analysed" is read again: the file is here now, it may have been a failed download.
  if (known && !stale.has(id)) return known;
  const profile = analyzePatterns(text);
  put(id, profile ?? 0);
  return profile;
}

/* ---------- analysis queue ---------- */

const queued = new Set<number>();
/** What a search waits for. */
const urgent: number[] = [];
/** What searches will soon need. */
const background: number[] = [];
/** The full catalogue scan: only when nothing else is waiting. */
const scan: number[] = [];
const listeners = new Map<number, (() => void)[]>();
let running = 0;

function settle(id: number): void {
  queued.delete(id);
  for (const done of listeners.get(id) ?? []) done();
  listeners.delete(id);
}

/** False when it could not be read for now: the sources asked for a rest. */
async function analyzeOne(id: number): Promise<boolean> {
  try {
    const text = await fetchBeatmapText(id, true);
    put(id, analyzePatterns(text) ?? 0);
  } catch (error) {
    if (error instanceof AppError && error.code === "rate_limited") {
      pausedUntil = Math.max(pausedUntil, Date.now() + 2000, sourcesBackAt());
      return false;
    }
    if (error instanceof AppError && error.code === "not_found") {
      // Gone since it was first read: what is known of it stays.
      put(id, stale.has(id) ? (load().get(id) ?? 0) : 0);
    }
    // Other failures stay unknown and are retried later.
  }
  return true;
}

function next(): { id: number; lane: number[] } | undefined {
  // The scan leaves room for searches: it never takes the last two slots.
  const lane = urgent.length > 0 ? urgent : background.length > 0 ? background : running < CONCURRENCY - 2 ? scan : undefined;
  const id = lane?.shift();
  return lane && id !== undefined ? { id, lane } : undefined;
}

let resting: NodeJS.Timeout | undefined;

function pump(): void {
  while (running < CONCURRENCY) {
    if (Date.now() < pausedUntil) {
      clearTimeout(resting);
      resting = setTimeout(pump, pausedUntil - Date.now());
      resting.unref?.();
      return;
    }
    const taken = next();
    if (!taken) return;
    const { id, lane } = taken;
    if (settled(id)) {
      settle(id);
      continue;
    }
    running += 1;
    void analyzeOne(id).then((read) => {
      running -= 1;
      // Nobody waits for it: it goes back in line. A search is told it is still unknown.
      if (read || lane === urgent) settle(id);
      else lane.push(id);
      pump();
    });
  }
}

type Lane = "urgent" | "background" | "scan";

function enqueue(ids: Iterable<number>, lane: Lane): number[] {
  const added: number[] = [];
  for (const id of ids) {
    if (settled(id)) continue;
    if (queued.has(id)) {
      if (lane === "urgent") {
        for (const list of [background, scan]) {
          const index = list.indexOf(id);
          if (index >= 0) {
            list.splice(index, 1);
            urgent.push(id);
          }
        }
      }
      added.push(id);
      continue;
    }
    queued.add(id);
    (lane === "urgent" ? urgent : lane === "background" ? background : scan).push(id);
    added.push(id);
  }
  // Keep the background queue bounded: newer searches matter more than old ones.
  if (background.length > 1500) {
    for (const id of background.splice(0, background.length - 1500)) settle(id);
  }
  pump();
  return added;
}

/** Reads maps in the background so the next searches are exact. */
export function analyzeLater(ids: Iterable<number>): void {
  enqueue(ids, "background");
}

/** Feeds the full catalogue scan. Returns how many of these maps are still to read. */
export function analyzeEventually(ids: Iterable<number>): number {
  return enqueue(ids, "scan").length;
}

/** Reads again the maps of an older revision, densest first: those are the ones people look for. */
export function analyzeStale(): number {
  const density = (id: number) => {
    const entry = load().get(id);
    return entry ? densityOf(entry) : 0;
  };
  load();
  return enqueue([...stale].sort((a, b) => density(b) - density(a)), "scan").length;
}

export const staleCount = (): number => stale.size;

export function analysisConcurrency(): number {
  return CONCURRENCY;
}

export function analysisRunning(): number {
  return running;
}

/** Maps waiting in the scan lane. */
export function scanBacklog(): number {
  return scan.length;
}

/** Reads maps first in line and waits, at most `budgetMs`. Returns how many are still unknown. */
export async function analyzeNow(ids: Iterable<number>, budgetMs: number, signal?: AbortSignal): Promise<number> {
  const pending = enqueue(ids, "urgent");
  if (pending.length === 0) return 0;
  // No source before that: they are read later, and the search goes on without them.
  if (pausedUntil - Date.now() > budgetMs) return pending.length;
  const all = Promise.all(
    pending.map(
      (id) =>
        new Promise<void>((resolve) => {
          if (!queued.has(id)) return resolve();
          const list = listeners.get(id) ?? [];
          list.push(resolve);
          listeners.set(id, list);
        }),
    ),
  );
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs);
  });
  const aborted = new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
  await Promise.race([all, timeout, aborted]);
  clearTimeout(timer);
  return pending.filter((id) => !settled(id)).length;
}
