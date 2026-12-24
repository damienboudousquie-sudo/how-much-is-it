import { mkdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { apiMode, modRate, normalizeStatus, type BeatmapStatus, type Mode } from "@osu-pp/shared";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { Lru } from "./lru";
import { apiKeyConfigured, appGet } from "./osuApi";
import { onShutdown } from "./shutdown";

/**
 * Title, artist, stars, checksum… of maps known only by their id (most played maps, osu!
 * collections, replays). Asked from osu! 50 at a time and kept on disk.
 */

export interface MapInfo {
  id: number;
  setId: number;
  mode: Mode;
  title: string;
  artist: string;
  creator: string;
  version: string;
  status: BeatmapStatus;
  stars: number;
  /** Drain time, BPM and AR without mods. */
  length: number;
  bpm: number;
  ar: number;
  md5: string | null;
  at: number;
}

const FILE = join(repoRoot, "cache", "map-info-v1.json");
const MAX = 60_000;
const TTL_MS = 60 * 24 * 60 * 60 * 1000;
const BATCH = 50;

/** Ids and checksums osu! did not know, and when: asking again at once changes nothing. */
const absent = new Lru<number>(20_000);
const ABSENT_MS = 10 * 60 * 1000;
const isAbsent = (key: string) => Date.now() - (absent.get(key) ?? 0) < ABSENT_MS;

let known: Map<number, MapInfo> | null = null;
let dirty = false;

function load(): Map<number, MapInfo> {
  if (known) return known;
  known = new Map();
  try {
    for (const info of JSON.parse(readFileSync(FILE, "utf8")) as MapInfo[]) known.set(info.id, info);
  } catch {
    // First run.
  }
  return known;
}

async function save(): Promise<void> {
  if (!dirty || !known) return;
  dirty = false;
  try {
    mkdirSync(join(repoRoot, "cache"), { recursive: true });
    await writeFile(`${FILE}.tmp`, JSON.stringify([...known.values()]));
    await rename(`${FILE}.tmp`, FILE);
  } catch {
    dirty = true;
  }
}

setInterval(() => void save(), 5 * 60 * 1000).unref();
onShutdown(save);

const num = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const str = (value: unknown, fallback: string) => (typeof value === "string" && value ? value : fallback);

function readMapInfo(value: unknown, parent?: Record<string, unknown>): MapInfo | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const set = (parent ?? row.beatmapset ?? {}) as Record<string, unknown>;
  const mode = apiMode(typeof row.mode === "string" ? row.mode : null);
  if (typeof row.id !== "number" || !mode) return null;
  return {
    id: row.id,
    setId: num(row.beatmapset_id, num(set.id)),
    mode,
    title: str(set.title, `#${row.id}`),
    artist: str(set.artist, ""),
    creator: str(set.creator, ""),
    version: str(row.version, ""),
    status: normalizeStatus(typeof row.status === "string" ? row.status : null),
    stars: num(row.difficulty_rating),
    length: num(row.hit_length, num(row.total_length)),
    bpm: num(row.bpm),
    ar: num(row.ar),
    md5: typeof row.checksum === "string" && /^[0-9a-f]{32}$/i.test(row.checksum) ? row.checksum.toLowerCase() : null,
    at: Date.now(),
  };
}

function rememberInfo(info: MapInfo): void {
  const store = load();
  store.delete(info.id);
  store.set(info.id, info);
  dirty = true;
  for (const id of store.keys()) {
    if (store.size <= MAX) break;
    store.delete(id);
  }
}

/** What is known of these maps; the missing ones are asked from osu!. */
export async function mapInfos(ids: readonly number[]): Promise<Map<number, MapInfo>> {
  const store = load();
  const out = new Map<number, MapInfo>();
  const missing: number[] = [];
  for (const id of new Set(ids)) {
    const info = store.get(id);
    if (info) out.set(id, info);
    if ((!info || Date.now() - info.at > TTL_MS) && !isAbsent(`${id}`)) missing.push(id);
  }
  if (missing.length === 0 || !apiKeyConfigured()) return out;
  for (let from = 0; from < missing.length; from += BATCH) {
    try {
      const asked = missing.slice(from, from + BATCH);
      const query = asked.map((id) => `ids%5B%5D=${id}`).join("&");
      const json = (await appGet(`/beatmaps?${query}`)) as { beatmaps?: unknown[] };
      for (const row of json.beatmaps ?? []) {
        const info = readMapInfo(row);
        if (!info) continue;
        rememberInfo(info);
        out.set(info.id, info);
      }
      for (const id of asked) if (!out.has(id)) absent.set(`${id}`, Date.now());
    } catch {
      // osu! busy: what is known already is better than nothing.
      break;
    }
  }
  return out;
}

/** The map a replay was played on, from the checksum it carries. */
export async function mapByChecksum(md5: string): Promise<MapInfo | null> {
  for (const info of load().values()) if (info.md5 === md5) return info;
  if (!apiKeyConfigured() || isAbsent(md5)) return null;
  try {
    const info = readMapInfo(await appGet(`/beatmaps/lookup?checksum=${md5}`));
    if (info) rememberInfo(info);
    return info;
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "not_found") throw error;
    absent.set(md5, Date.now());
    return null;
  }
}

/** AR as felt with the mods: HR and EZ change it, DT and HT change how fast it goes by. */
export function arWith(ar: number, mods: readonly string[]): number {
  let value = ar;
  if (mods.includes("HR")) value = Math.min(10, value * 1.4);
  if (mods.includes("EZ")) value *= 0.5;
  const rate = modRate(mods);
  if (rate === 1) return Math.round(value * 100) / 100;
  const preempt = (value < 5 ? 1200 + (600 * (5 - value)) / 5 : 1200 - (750 * (value - 5)) / 5) / rate;
  const felt = preempt > 1200 ? 5 - ((preempt - 1200) * 5) / 600 : 5 + ((1200 - preempt) * 5) / 750;
  return Math.round(felt * 100) / 100;
}
