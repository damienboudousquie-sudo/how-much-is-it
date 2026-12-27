import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Beatmap, type DifficultyAttributes, GameMode } from "rosu-pp-js";
import type { Mode } from "@osu-pp/shared";
import { trimDir } from "./disk";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { tr } from "./locale";
import { Lru } from "./lru";
import { decodeOsu, drainMs, looksLikeOsu } from "./osuFile";
import { readBytes, remoteFetch } from "./remote";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_DIFFS = 8;

interface StoredMap {
  bytes: Uint8Array;
  text: string;
  byMode: Map<Mode, Beatmap>;
  diffs: Map<string, DifficultyAttributes>;
  /** Drain time at normal speed, once asked. */
  drain?: number;
}

const maps = new Lru<StoredMap>(48, (entry) => {
  for (const diff of entry.diffs.values()) diff.free();
  for (const map of entry.byMode.values()) map.free();
});

const inflight = new Map<number, Promise<{ bytes: Uint8Array; text: string }>>();

function cachePath(id: number): string {
  return join(repoRoot, "cache", "osu", `${id}.osu`);
}

function toGameMode(mode: Mode): GameMode {
  switch (mode) {
    case "osu":
      return GameMode.Osu;
    case "taiko":
      return GameMode.Taiko;
    case "catch":
      return GameMode.Catch;
    case "mania":
      return GameMode.Mania;
  }
}

export function gameModeToMode(mode: GameMode): Mode {
  switch (mode) {
    case GameMode.Taiko:
      return "taiko";
    case GameMode.Catch:
      return "catch";
    case GameMode.Mania:
      return "mania";
    default:
      return "osu";
  }
}

async function readDisk(id: number): Promise<{ bytes: Uint8Array; text: string } | null> {
  try {
    const bytes = new Uint8Array(await readFile(cachePath(id)));
    const text = decodeOsu(bytes);
    if (!looksLikeOsu(text)) {
      await rm(cachePath(id), { force: true });
      return null;
    }
    return { bytes, text };
  } catch {
    return null;
  }
}

/**
 * Where .osu files come from. osu.ppy.sh slows down heavy users, so downloads rotate
 * between it and two mirrors serving the same files; a source that refuses or fails
 * rests for a while and the others take over.
 */
const SOURCES = [
  (id: number) => `https://osu.ppy.sh/osu/${id}`,
  (id: number) => `https://catboy.best/osu/${id}`,
  (id: number) => `https://osu.direct/api/osu/${id}`,
];
const restUntil = SOURCES.map(() => 0);
/** Failures in a row: a source that is really down rests longer and longer. */
const downs = SOURCES.map(() => 0);
/** A source that has not answered after this long is overtaken by the next one, in ms. */
const PATIENCE_MS = 2000;
const MAX_REST_MS = 5 * 60_000;

function rest(index: number): void {
  restUntil[index] = Date.now() + Math.min(MAX_REST_MS, 15_000 * 2 ** Math.min(5, downs[index]!++));
}
const stats = SOURCES.map(() => ({ ok: 0, limited: 0, missing: 0, failed: 0, ms: 0 }));

/** Per-source download counts, for /api/scan. */
export function downloadStats() {
  const now = Date.now();
  return SOURCES.map((source, index) => {
    const entry = stats[index]!;
    return {
      source: new URL(source(1)).host,
      ok: entry.ok,
      limited: entry.limited,
      missing: entry.missing,
      failed: entry.failed,
      averageMs: entry.ok > 0 ? Math.round(entry.ms / entry.ok) : null,
      resting: restUntil[index]! > now,
    };
  });
}
let turn = 0;

/** When the first source is ready again (in the past: one is). */
export const sourcesBackAt = (): number => Math.min(...restUntil);

/** `quiet`: work nobody waits for leaves the sources that rest alone. */
function sourceOrder(quiet: boolean): number[] {
  const start = turn++ % SOURCES.length;
  const order = SOURCES.map((_, index) => (start + index) % SOURCES.length);
  const now = Date.now();
  if (quiet) return order.filter((index) => restUntil[index]! <= now);
  return [...order.filter((index) => restUntil[index]! <= now), ...order.filter((index) => restUntil[index]! > now)];
}

async function fetchFrom(index: number, id: number, overtaken: AbortSignal): Promise<Uint8Array | number> {
  const started = Date.now();
  const result = await fetchFromSource(index, id, overtaken);
  // Stopped because another source was quicker, and it had not kept anybody waiting.
  if (result === 0 && overtaken.aborted && Date.now() - started < PATIENCE_MS) return result;
  const entry = stats[index]!;
  if (typeof result !== "number") entry.ok += 1;
  else if (result === 429) entry.limited += 1;
  else if (result === 404) entry.missing += 1;
  else entry.failed += 1;
  return result;
}

async function fetchFromSource(index: number, id: number, overtaken: AbortSignal): Promise<Uint8Array | number> {
  const started = Date.now();
  const lost = () => {
    if (!overtaken.aborted || Date.now() - started >= PATIENCE_MS) rest(index);
    return 0;
  };
  let response: Response;
  try {
    response = await remoteFetch(SOURCES[index]!(id), {
      headers: { Accept: "text/plain,*/*", "User-Agent": "osu-pp-lookup/1.0" },
      signal: AbortSignal.any([overtaken, AbortSignal.timeout(10_000)]),
    });
  } catch {
    return lost();
  }
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after")) || 30;
    restUntil[index] = Date.now() + Math.min(120, retry) * 1000;
    return 429;
  }
  if (!response.ok) {
    if (response.status !== 404) rest(index);
    return response.status;
  }
  let bytes: Buffer | null;
  try {
    bytes = await readBytes(response, MAX_BYTES);
  } catch {
    // Cut off half-way.
    return lost();
  }
  if (!bytes) return 413;
  const buffer = new Uint8Array(bytes);
  // A mirror may answer with a page instead of the file: that counts as missing there.
  if (!looksLikeOsu(decodeOsu(buffer))) return 404;
  stats[index]!.ms += Date.now() - started;
  downs[index] = 0;
  return buffer;
}

/** The first source to give the file: each one gets a head start on the next. */
function firstOf(order: readonly number[], id: number): Promise<{ buffer: Uint8Array | null; statuses: number[]; gone: boolean }> {
  return new Promise((resolve) => {
    const statuses: number[] = [];
    const overtaken = new AbortController();
    let asked = 0;
    let waiting = 0;
    let timer: NodeJS.Timeout | undefined;
    let over = false;
    const finish = (buffer: Uint8Array | null, gone = false) => {
      over = true;
      clearTimeout(timer);
      resolve({ buffer, statuses, gone });
      overtaken.abort();
    };
    const next = () => {
      clearTimeout(timer);
      if (asked === order.length) return waiting === 0 ? finish(null) : undefined;
      const index = order[asked++]!;
      waiting += 1;
      if (asked < order.length) timer = setTimeout(next, PATIENCE_MS);
      void fetchFrom(index, id, overtaken.signal).then((result) => {
        waiting -= 1;
        if (over) return;
        if (typeof result !== "number") return finish(result);
        statuses.push(result);
        // osu.ppy.sh is the reference: if it has no such map, nobody has.
        if (index === 0 && result === 404) return finish(null, true);
        next();
      });
    };
    next();
  });
}

async function download(id: number, store = true, quiet = false): Promise<{ bytes: Uint8Array; text: string }> {
  const { buffer, statuses, gone } = await firstOf(sourceOrder(quiet), id);
  if (!buffer) {
    if (gone) throw new AppError("not_found", tr("map.missing"), 404);
    if (statuses.includes(413)) throw new AppError("unavailable", tr("map.huge"), 502);
    // A mirror without the map proves nothing (new maps reach them late): only osu! can say
    // it does not exist. Otherwise it stays unknown and is asked again later.
    if (statuses.length === 0 || statuses.includes(429)) {
      throw new AppError("rate_limited", tr("search.osuWait", { seconds: 30 }), 429);
    }
    throw new AppError("unavailable", tr("map.download"), 502);
  }
  const text = decodeOsu(buffer);
  if (store) await persist(id, buffer);
  return { bytes: buffer, text };
}

/** .osu files kept on disk, at most: they can always be downloaded again. */
const MAX_DISK = 2 * 1024 * 1024 * 1024;
let written = 0;

async function persist(id: number, bytes: Uint8Array): Promise<void> {
  try {
    const path = cachePath(id);
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, bytes);
    await rename(temp, path);
    if (++written % 500 === 1) void trimDir(dirname(path), MAX_DISK).catch(() => undefined);
  } catch {
    // The disk copy only saves a later download.
  }
}

/** .osu files read for pattern analysis, kept so opening one of those maps is instant. */
const recentText = new Lru<{ bytes: Uint8Array; text: string }>(300);

/**
 * The .osu text for pattern analysis. Uses the lookup cache when the map was opened,
 * otherwise downloads without writing to disk, so scanning a range does not fill it.
 */
export async function fetchBeatmapText(id: number, quiet = false): Promise<string> {
  const cached = maps.get(String(id)) ?? recentText.get(String(id));
  if (cached) return cached.text;
  const disk = await readDisk(id);
  if (disk) return disk.text;
  let pending = inflight.get(id);
  if (!pending) {
    pending = download(id, false, quiet).finally(() => inflight.delete(id));
    inflight.set(id, pending);
  }
  const file = await pending;
  recentText.set(String(id), file);
  return file.text;
}

export function primeBeatmap(id: number, bytes: Uint8Array): void {
  maps.set(String(id), {
    bytes,
    text: decodeOsu(bytes),
    byMode: new Map(),
    diffs: new Map(),
  });
}

export async function loadBeatmapFile(id: number): Promise<{ bytes: Uint8Array; text: string }> {
  const cached = maps.get(String(id));
  if (cached) return { bytes: cached.bytes, text: cached.text };

  const recent = recentText.get(String(id));
  if (recent) {
    maps.set(String(id), { ...recent, byMode: new Map(), diffs: new Map() });
    void persist(id, recent.bytes);
    return recent;
  }

  const disk = await readDisk(id);
  if (disk) {
    maps.set(String(id), { ...disk, byMode: new Map(), diffs: new Map() });
    return disk;
  }

  let pending = inflight.get(id);
  if (!pending) {
    pending = download(id).finally(() => inflight.delete(id));
    inflight.set(id, pending);
  }
  const file = await pending;
  if (!maps.get(String(id))) {
    maps.set(String(id), { ...file, byMode: new Map(), diffs: new Map() });
  }
  return file;
}

/** When a map was last checked against a checksum its file did not have. */
const checked = new Lru<number>(2000);

/**
 * Unranked maps change: when osu! gives another checksum than the file kept here, the file
 * is downloaded again. Returns true when a newer one replaced it.
 */
export async function refreshIfChanged(id: number, checksum: string | null): Promise<boolean> {
  const wanted = checksum?.toLowerCase();
  const entry = maps.get(String(id));
  if (!wanted || !/^[0-9a-f]{32}$/.test(wanted) || !entry) return false;
  const md5 = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("hex");
  if (md5(entry.bytes) === wanted) return false;
  const key = `${id}:${wanted}`;
  if (Date.now() - (checked.get(key) ?? 0) < 10 * 60 * 1000) return false;
  checked.set(key, Date.now());
  // osu! first: mirrors are the ones that lag behind.
  for (const index of SOURCES.keys()) {
    const bytes = await fetchFrom(index, id, AbortSignal.timeout(2 * PATIENCE_MS));
    if (typeof bytes === "number" || md5(bytes) !== wanted) continue;
    const file = { bytes, text: decodeOsu(bytes) };
    recentText.set(String(id), file);
    maps.set(String(id), { ...file, byMode: new Map(), diffs: new Map() });
    await persist(id, bytes);
    return true;
  }
  return false;
}

/** Drain time of a loaded map, in ms at normal speed. */
export function playedMs(id: number): number {
  const entry = maps.get(String(id));
  if (!entry) return 0;
  entry.drain ??= drainMs(entry.text);
  return entry.drain;
}

export function openBeatmap(id: number, mode: Mode): Beatmap {
  const entry = maps.get(String(id));
  if (!entry) {
    throw new AppError("unavailable", tr("map.cache"), 502);
  }
  const existing = entry.byMode.get(mode);
  if (existing) return existing;

  const map = new Beatmap(entry.bytes);
  if (map.isSuspicious()) {
    map.free();
    throw new AppError("suspicious", tr("map.suspicious"), 422);
  }

  if (gameModeToMode(map.mode) !== mode) {
    try {
      map.convert(toGameMode(mode));
    } catch {
      map.free();
      throw new AppError("invalid", tr("map.convert"), 400);
    }
  }

  entry.byMode.set(mode, map);
  return map;
}

export function getDifficulty(
  id: number,
  key: string,
  create: () => DifficultyAttributes,
): DifficultyAttributes {
  const entry = maps.get(String(id));
  if (!entry) throw new AppError("unavailable", tr("map.cache"), 502);

  const cached = entry.diffs.get(key);
  if (cached) {
    entry.diffs.delete(key);
    entry.diffs.set(key, cached);
    return cached;
  }

  const created = create();
  entry.diffs.set(key, created);
  while (entry.diffs.size > MAX_DIFFS) {
    const oldest = entry.diffs.keys().next().value;
    if (oldest === undefined) break;
    entry.diffs.get(oldest)?.free();
    entry.diffs.delete(oldest);
  }
  return created;
}
