import { mkdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  farmHint,
  farmScores,
  guessedScores,
  modRate,
  modsInCombo,
  primaryStyle,
  secondaryStyles,
  streamPurity,
  styleScores,
  type Mode,
  type NewMapHit,
  type NewMapsResponse,
} from "@osu-pp/shared";
import { fetchBeatmapText } from "./beatmapCache";
import { repoRoot } from "./env";
import { isPermanent } from "./errors";
import { arWith, readMapInfo, rememberInfo, type MapInfo } from "./mapMeta";
import { apiKeyConfigured, appGet, osuLimited } from "./osuApi";
import { getProfile, rememberProfile } from "./patternStore";
import { calculatePlay } from "./pp";
import { onShutdown } from "./shutdown";

/**
 * Maps ranked lately, with the pp of an SS worked out here: the pp catalogue used by the
 * finder needs a day or more to have them, osu! lists them within minutes.
 */

const FILE = join(repoRoot, "cache", "new-maps-v1.json");
const KEEP_DAYS = 31;
const REFRESH_MS = 30 * 60 * 1000;
export const NEW_COMBOS: Record<Mode, readonly string[]> = {
  osu: ["NM", "HD", "HR", "DT", "HDDT", "HDHR"],
  taiko: ["NM", "HR", "DT"],
  catch: ["NM", "HR", "DT"],
  mania: ["NM", "DT"],
};

interface NewMap extends MapInfo {
  rankedAt: string;
  tags: string;
  /** SS pp and stars per mod combo; null once a combo cannot be computed. */
  pp: Record<string, [number, number] | null>;
}

let maps: Map<number, NewMap> | null = null;
let dirty = false;
let listedAt = 0;

function load(): Map<number, NewMap> {
  if (maps) return maps;
  maps = new Map();
  try {
    for (const map of JSON.parse(readFileSync(FILE, "utf8")) as NewMap[]) maps.set(map.id, map);
  } catch {
    // First run.
  }
  return maps;
}

async function save(): Promise<void> {
  if (!dirty || !maps) return;
  dirty = false;
  try {
    mkdirSync(join(repoRoot, "cache"), { recursive: true });
    await writeFile(`${FILE}.tmp`, JSON.stringify([...maps.values()]));
    await rename(`${FILE}.tmp`, FILE);
  } catch {
    dirty = true;
  }
}

/** Reads one page of "ranked, newest first". Returns the next cursor, or null when far enough back. */
export function takePage(json: unknown, into: Map<number, NewMap>, cutoff: number): string | null {
  const page = json as { beatmapsets?: Record<string, unknown>[]; cursor_string?: string | null };
  let older = false;
  for (const set of page.beatmapsets ?? []) {
    const rankedAt = typeof set.ranked_date === "string" ? set.ranked_date : null;
    if (!rankedAt) continue;
    if (Date.parse(rankedAt) < cutoff) {
      older = true;
      continue;
    }
    for (const row of (Array.isArray(set.beatmaps) ? set.beatmaps : []) as unknown[]) {
      const info = readMapInfo(row, set);
      if (!info || (info.status !== "ranked" && info.status !== "approved")) continue;
      rememberInfo(info);
      into.set(info.id, { ...info, rankedAt, tags: typeof set.tags === "string" ? set.tags : "", pp: into.get(info.id)?.pp ?? {} });
    }
  }
  return older || !(page.beatmapsets?.length) ? null : (page.cursor_string ?? null);
}

async function refreshList(): Promise<void> {
  const store = load();
  const first = store.size === 0;
  // A full month the first time; afterwards, back to a day before the newest known map.
  const newest = first ? 0 : Math.max(...[...store.values()].map((map) => Date.parse(map.rankedAt)));
  const month = Date.now() - KEEP_DAYS * 86_400_000;
  const cutoff = Math.max(month, newest - 86_400_000);
  let cursor: string | null = "";
  for (let page = 0; page < 40 && cursor != null; page += 1) {
    const query: string = `/beatmapsets/search?s=ranked&sort=ranked_desc${cursor ? `&cursor_string=${encodeURIComponent(cursor)}` : ""}`;
    cursor = takePage(await appGet(query), store, cutoff);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  for (const [id, map] of store) if (Date.parse(map.rankedAt) < month) store.delete(id);
  listedAt = Date.now();
  dirty = true;
  await save();
}

function nextToCompute(): { map: NewMap; combo: string } | null {
  // Newest maps first, and nomod before the other combos.
  const list = [...load().values()].sort((a, b) => (a.rankedAt < b.rankedAt ? 1 : -1));
  for (let index = 0; index < 6; index += 1) {
    for (const map of list) {
      const combo = NEW_COMBOS[map.mode][index];
      if (combo && !(combo in map.pp)) return { map, combo };
    }
  }
  return null;
}

async function computeOne({ map, combo }: { map: NewMap; combo: string }): Promise<void> {
  try {
    const result = await calculatePlay({ beatmapId: map.id, mode: map.mode, mods: modsInCombo(combo), clockRate: null, accuracy: 100, combo: null, misses: 0 }, map.mode, 0, true);
    map.pp[combo] = [Math.round(result.score.pp * 100) / 100, Math.round(result.stats.stars * 1000) / 1000];
    if (map.mode === "osu" && getProfile(map.id) === undefined) rememberProfile(map.id, await fetchBeatmapText(map.id));
    dirty = true;
  } catch (error) {
    if (!isPermanent(error)) throw error;
    map.pp[combo] = null;
    dirty = true;
  }
}

let started = false;

export function startNewMapsJob(): void {
  if (started || !apiKeyConfigured()) return;
  started = true;
  load();
  onShutdown(save);
  setInterval(() => void save(), 2 * 60 * 1000).unref();
  const loop = async () => {
    let wait = 250;
    try {
      if (osuLimited()) wait = 5000;
      else if (Date.now() - listedAt > REFRESH_MS) await refreshList();
      else {
        const next = nextToCompute();
        if (next) await computeOne(next);
        else wait = 60_000;
      }
    } catch {
      // osu! or a mirror did not answer: slow down, then try again.
      wait = 20_000;
    }
    setTimeout(loop, wait);
  };
  setTimeout(loop, 10_000);
}

export function newMaps(mode: Mode, combo: string, days: number): NewMapsResponse {
  const wanted = NEW_COMBOS[mode].includes(combo) ? combo : "NM";
  const mods = modsInCombo(wanted);
  const rate = modRate(mods);
  const cutoff = Date.now() - days * 86_400_000;
  const recent = [...load().values()].filter((map) => map.mode === mode && Date.parse(map.rankedAt) >= cutoff);
  const ready = recent.filter((map) => map.pp[wanted]);
  const osu = mode === "osu";
  const read = ready.map((map) => {
    const profile = osu ? getProfile(map.id) : null;
    return {
      map,
      pp: map.pp[wanted]![0],
      stars: map.pp[wanted]![1],
      length: map.length > 0 ? Math.round(map.length / rate) : null,
      scores: profile ? styleScores(profile, { version: map.version }, rate) : guessedScores(null),
      known: Boolean(profile),
      purity: profile ? streamPurity(profile) : null,
    };
  });
  const farms = farmScores(
    read.map((item) => ({ ...item, lengthSeconds: item.length, hint: farmHint({ title: item.map.title, creator: item.map.creator, tags: item.map.tags }) })),
    [],
  );
  const results = read.map((item, index): NewMapHit => {
    const { map } = item;
    return {
      beatmapId: map.id,
      beatmapsetId: map.setId || null,
      title: map.title,
      artist: map.artist,
      creator: map.creator,
      version: map.version,
      mode,
      status: map.status,
      cover: map.setId ? `https://assets.ppy.sh/beatmaps/${map.setId}/covers/card.jpg` : null,
      stars: item.stars,
      pp: item.pp,
      lengthSeconds: item.length,
      bpm: map.bpm * rate,
      ar: arWith(map.ar, mods),
      mods,
      style: osu && item.known ? primaryStyle(item.scores) : null,
      tags: osu && item.known ? secondaryStyles(item.scores) : [],
      farm: farms[index]!,
      estimated: false,
      rankedAt: map.rankedAt,
    };
  });
  results.sort((a, b) => b.farm - a.farm || b.pp - a.pp);
  return { mode, days, pending: recent.filter((map) => !(wanted in map.pp)).length, results };
}
