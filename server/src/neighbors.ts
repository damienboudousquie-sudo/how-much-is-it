import { readFileSync } from "node:fs";
import { join } from "node:path";
import { weightedPp, type Mode, type TopPlay } from "@osu-pp/shared";
import { writeWhole } from "./disk";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { apiKeyConfigured, appGet, osuLimited, visitorsWaiting } from "./osuApi";
import { optedOut } from "./optOut";
import { onShutdown } from "./shutdown";

/**
 * "Who plays what", like Tillerinobot: the top plays of thousands of players, collected in
 * the background through the osu! API, and the maps that players with a top like yours
 * (same maps with the same mods, a similar pp level) have and you don't.
 *
 * Players come from random user ids (every rank, not only the top 10,000 that the rankings
 * show) and from the rankings pages; logged-in players are added as they come. A player is
 * fetched again after a week. One API request every 2 s at most, paused while osu! asks us
 * to slow down, so the site itself always keeps its share of the API.
 */

const DIR = join(repoRoot, "cache", "who-plays");
const MODES: Mode[] = ["osu", "taiko", "catch", "mania"];
const API_MODE: Record<Mode, string> = { osu: "osu", taiko: "taiko", catch: "fruits", mania: "mania" };
/** Players kept per mode. */
const TARGET: Record<Mode, number> = { osu: 12000, taiko: 3000, catch: 3000, mania: 3000 };
/** Below this pp a top is too thin to say much. */
const MIN_PP: Record<Mode, number> = { osu: 1000, taiko: 400, catch: 400, mania: 400 };
const STALE_MS = 7 * 24 * 60 * 60 * 1000;
const STEP_MS = 2000;
const MAX_USER_ID = 40_000_000;

/** One play: beatmap id, mod combo ("NM", "HD", "HDDT"…), pp. */
type Play = [number, string, number];

interface Player {
  at: number;
  plays: Play[];
}

/** Who has each map + mods: player id * 128 + place in their top, in one number to stay small. */
type Index = Map<string, number[]>;

interface Store {
  players: Map<number, Player>;
  dirty: boolean;
  /** Built once from every play, then kept up to date player by player: building it again would hold everything else up. */
  index: Index | null;
  level: Map<number, number>;
  /** Writes of this mode, one after the other. */
  saving: Promise<void>;
}

/** Figures read from every collected player are kept this long. */
const TOTALS_TTL_MS = 30 * 60 * 1000;

const stores = new Map<Mode, Store>();

const PP_MODS = ["EZ", "HD", "HR", "DT", "HT", "FL"];

/** The pp-relevant mod combo of a play, as the recommendations name it. */
export function comboKey(mods: readonly string[]): string {
  const set = new Set(mods.map((mod) => (mod === "NC" ? "DT" : mod === "DC" ? "HT" : mod)));
  return PP_MODS.filter((mod) => set.has(mod)).join("") || "NM";
}

function fileOf(mode: Mode): string {
  return join(DIR, `${mode}.json`);
}

function store(mode: Mode): Store {
  let kept = stores.get(mode);
  if (kept) return kept;
  kept = { players: new Map(), dirty: false, index: null, level: new Map(), saving: Promise.resolve() };
  try {
    const raw = JSON.parse(readFileSync(fileOf(mode), "utf8")) as { players?: Record<string, Player> };
    for (const [id, player] of Object.entries(raw.players ?? {})) {
      // Asked to be left out while the site was stopped (DEPLOY.md): not kept.
      if (optedOut(Number(id))) kept.dirty = true;
      else kept.players.set(Number(id), player);
    }
  } catch {
    // First run.
  }
  stores.set(mode, kept);
  return kept;
}

function save(mode: Mode): Promise<void> {
  const s = store(mode);
  s.saving = s.saving.catch(() => undefined).then(() => write(mode, s));
  return s.saving;
}

async function write(mode: Mode, s: Store): Promise<void> {
  if (!s.dirty) return;
  s.dirty = false;
  try {
    // Tens of MB: turned into text a few hundred players at a time, so that visitors do not wait.
    const parts: string[] = [];
    for (const [id, player] of [...s.players]) {
      parts.push(`"${id}":${JSON.stringify(player)}`);
      if (parts.length % 300 === 0) await new Promise((resolve) => setImmediate(resolve));
    }
    await writeWhole(fileOf(mode), `{"v":1,"players":{${parts.join(",")}}}`);
  } catch (error) {
    s.dirty = true;
    throw error;
  }
}

function drop(s: Store, userId: number): boolean {
  const player = s.players.get(userId);
  if (!player) return false;
  unlist(s, userId, player.plays);
  s.players.delete(userId);
  s.dirty = true;
  return true;
}

function put(mode: Mode, userId: number, plays: Play[]): void {
  const s = store(mode);
  drop(s, userId);
  if (plays.length < 10) return;
  const player = { at: Date.now(), plays: plays.slice(0, 100) };
  s.players.set(userId, player);
  if (s.index) list(s, s.index, userId, player.plays);
  s.dirty = true;
}

/** A logged-in player's top, added as it is fetched for the site. */
export function addPlayer(mode: Mode, userId: number, top: readonly TopPlay[]): void {
  if (optedOut(userId)) return;
  const plays = [...top].sort((a, b) => b.pp - a.pp).map((play): Play => [play.beatmapId, comboKey(play.mods), play.pp]);
  put(mode, userId, plays);
}

/** Takes a player out of the collection, in every mode. */
export function forgetPlayer(userId: number): void {
  for (const mode of MODES) {
    if (!drop(store(mode), userId)) continue;
    void save(mode).catch(() => undefined);
  }
}

/** Middle pp of a top 20: the player's level. */
function levelOf(plays: readonly Play[]): number {
  const pps = plays.slice(0, 20).map((play) => play[2]).sort((a, b) => a - b);
  return pps.length ? pps[Math.floor(pps.length / 2)] : 0;
}

function list(s: Store, index: Index, userId: number, plays: readonly Play[]): void {
  s.level.set(userId, levelOf(plays));
  plays.forEach(([beatmapId, combo], rank) => {
    const key = `${beatmapId}:${combo}`;
    const listed = index.get(key);
    if (listed) listed.push(userId * 128 + rank);
    else index.set(key, [userId * 128 + rank]);
  });
}

function unlist(s: Store, userId: number, plays: readonly Play[]): void {
  s.level.delete(userId);
  if (!s.index) return;
  for (const [beatmapId, combo] of plays) {
    const key = `${beatmapId}:${combo}`;
    const left = s.index.get(key)?.filter((entry) => Math.floor(entry / 128) !== userId);
    if (left?.length) s.index.set(key, left);
    else s.index.delete(key);
  }
}

function indexOf(s: Store): { index: Index; level: Map<number, number> } {
  if (!s.index) {
    const index: Index = new Map();
    for (const [id, player] of s.players) list(s, index, id, player.plays);
    s.index = index;
  }
  return { index: s.index, level: s.level };
}

/**
 * For each map + mod combo the player has not played, 0 to 1: how much the players closest
 * to them (top overlap, pp level) have it in their own top. Empty when too few players
 * look alike (new player, rare mods, not enough data yet).
 */
export function neighbourScores(mode: Mode, userId: number, top: readonly TopPlay[]): Map<string, number> {
  const out = new Map<string, number>();
  const s = store(mode);
  if (s.players.size < 200 || top.length < 10) return out;
  const { index, level } = indexOf(s);
  const mine = [...top].sort((a, b) => b.pp - a.pp);
  const myLevel = levelOf(mine.map((play): Play => [play.beatmapId, comboKey(play.mods), play.pp]));
  if (!(myLevel > 0)) return out;

  // Players sharing maps (with the same mods) with the top 50, weighted by where the map
  // sits in both tops, then by how close their level is.
  const sim = new Map<number, number>();
  mine.slice(0, 50).forEach((play, rank) => {
    const list = index.get(`${play.beatmapId}:${comboKey(play.mods)}`);
    if (!list) return;
    const mineWeight = 0.95 ** rank;
    for (const entry of list) {
      const player = Math.floor(entry / 128);
      if (player === userId) continue;
      sim.set(player, (sim.get(player) ?? 0) + mineWeight * 0.97 ** (entry % 128));
    }
  });
  const near = [...sim]
    .map(([player, value]) => {
      const theirs = level.get(player) ?? 0;
      const closeness = theirs > 0 ? Math.exp(-Math.abs(Math.log(theirs / myLevel)) / 0.12) : 0;
      return { player, value: value * closeness };
    })
    .filter((item) => item.value > 0.05)
    .sort((a, b) => b.value - a.value)
    .slice(0, 200);
  if (near.length < 5) return out;

  const played = new Set(mine.map((play) => play.beatmapId));
  const sum = new Map<string, number>();
  for (const { player, value } of near) {
    const plays = s.players.get(player)?.plays ?? [];
    plays.forEach(([beatmapId, combo], rank) => {
      if (played.has(beatmapId)) return;
      const key = `${beatmapId}:${combo}`;
      sum.set(key, (sum.get(key) ?? 0) + value * 0.97 ** rank);
    });
  }
  const best = Math.max(0, ...sum.values());
  if (!(best > 0)) return out;
  for (const [key, value] of [...sum].sort((a, b) => b[1] - a[1]).slice(0, 400)) out.set(key, value / best);
  return out;
}

/* ---------- most played maps ---------- */

/**
 * osu! adds up to 417 pp for the number of ranked plays. The collected tops do not say how
 * many a player has; nearly everyone past a few hundred plays is close to the maximum.
 */
const FULL_BONUS = 400;
const totals = new Map<Mode, { at: number; list: { id: number; pp: number }[] }>();

/** Every collected player's total pp (from their top 100), lowest first. Kept half an hour. */
function totalsOf(mode: Mode): { id: number; pp: number }[] {
  const kept = totals.get(mode);
  if (kept && Date.now() - kept.at < TOTALS_TTL_MS) return kept.list;
  const list = [...store(mode).players]
    .map(([id, player]) => ({ id, pp: weightedPp(player.plays.map((play) => play[2])) + FULL_BONUS }))
    .sort((a, b) => a.pp - b.pp);
  totals.set(mode, { at: Date.now(), list });
  return list;
}

export interface PlayedMap {
  beatmapId: number;
  combo: string;
  count: number;
  pp: number;
}

/**
 * What players around `pp` have most in their top 100. The window opens from 5 % to 20 %
 * until it holds enough of them to mean something.
 */
export function mostPlayed(mode: Mode, pp: number, limit: number): { players: number; ppMin: number; ppMax: number; maps: PlayedMap[] } {
  const all = totalsOf(mode);
  let ppMin = pp;
  let ppMax = pp;
  let near: { id: number; pp: number }[] = [];
  for (const width of [0.05, 0.08, 0.12, 0.16, 0.2]) {
    ppMin = Math.round(pp * (1 - width));
    ppMax = Math.round(pp * (1 + width));
    near = all.filter((player) => player.pp >= ppMin && player.pp <= ppMax);
    if (near.length >= 200) break;
  }
  const found = new Map<string, { beatmapId: number; combo: string; pps: number[] }>();
  for (const { id } of near) {
    for (const [beatmapId, combo, value] of store(mode).players.get(id)?.plays ?? []) {
      const key = `${beatmapId}:${combo}`;
      const entry = found.get(key);
      if (entry) entry.pps.push(value);
      else found.set(key, { beatmapId, combo, pps: [value] });
    }
  }
  const maps = [...found.values()]
    .filter((entry) => entry.pps.length >= 2)
    .sort((a, b) => b.pps.length - a.pps.length)
    .slice(0, limit)
    .map((entry) => ({ beatmapId: entry.beatmapId, combo: entry.combo, count: entry.pps.length, pp: entry.pps.sort((a, b) => a - b)[Math.floor(entry.pps.length / 2)]! }));
  return { players: near.length, ppMin, ppMax, maps };
}

/* ---------- maps in the tops, for the farm value ---------- */

/** Fewer collected players than this say nothing about the maps nobody has. */
const ENOUGH_PLAYERS = 1000;
/** Players of a close level are counted together: at least this many, and at least 10 % of pp apart. */
const GROUP_PLAYERS = 150;
const GROUP_WIDTH = 1.1;
const shared = new Map<Mode, { at: number; shares: Map<string, number> }>();
const counting = new Set<Mode>();

/** HD changes nothing to what makes a map worth farming: plays with and without it count together. */
export function farmKey(beatmapId: number, combo: string): string {
  return `${beatmapId}:${combo.replace("HD", "") || "NM"}`;
}

/** Groups of players one after the other, lowest pp first. */
function levelGroups(all: readonly { id: number; pp: number }[]): number[][] {
  const groups: number[][] = [];
  let group: number[] = [];
  let from = 0;
  for (const { id, pp } of all) {
    if (group.length >= GROUP_PLAYERS && pp >= from * GROUP_WIDTH) {
      groups.push(group);
      group = [];
    }
    if (group.length === 0) from = pp;
    group.push(id);
  }
  // The few highest players go with the group below.
  if (group.length < GROUP_PLAYERS && groups.length > 0) groups[groups.length - 1]!.push(...group);
  else if (group.length > 0) groups.push(group);
  return groups;
}

async function countTops(mode: Mode): Promise<Map<string, number>> {
  const shares = new Map<string, number>();
  const { players } = store(mode);
  let read = 0;
  for (const group of levelGroups(totalsOf(mode))) {
    const counts = new Map<string, number>();
    for (const id of group) {
      for (const [beatmapId, combo] of players.get(id)?.plays ?? []) {
        const key = farmKey(beatmapId, combo);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      // More than a million plays: a few hundred players at a time, so that visitors do not wait.
      read += 1;
      if (read % 300 === 0) await new Promise((resolve) => setImmediate(resolve));
    }
    for (const [key, count] of counts) {
      const share = count / group.length;
      if (count >= 3 && share > (shares.get(key) ?? 0)) shares.set(key, share);
    }
  }
  return shares;
}

/**
 * For each map + mods (see farmKey), the share of players who have it in their top 100, at the
 * level where it is the most common. Null while too few players are collected, or while the
 * first count is running; later ones run behind the last.
 */
export function topShares(mode: Mode): ReadonlyMap<string, number> | null {
  const kept = shared.get(mode);
  if ((!kept || Date.now() - kept.at > TOTALS_TTL_MS) && !counting.has(mode) && store(mode).players.size >= ENOUGH_PLAYERS) {
    counting.add(mode);
    void countTops(mode)
      .then((shares) => shared.set(mode, { at: Date.now(), shares }))
      .finally(() => counting.delete(mode));
  }
  return kept?.shares ?? null;
}

const MOST_PRESENT = 20_000;
let present: { at: number; list: { id: number; mode: Mode }[] } | null = null;

/** The maps most present in all the collected tops: the ones worth listing for search engines. */
export function popularIds(limit: number): { id: number; mode: Mode }[] {
  if (!present?.list.length || Date.now() - present.at > TOTALS_TTL_MS) present = { at: Date.now(), list: mostPresent() };
  return present.list.slice(0, limit);
}

function mostPresent(): { id: number; mode: Mode }[] {
  const counts = new Map<number, { mode: Mode; count: number }>();
  for (const mode of MODES) {
    for (const player of store(mode).players.values()) {
      for (const [id] of player.plays) {
        const entry = counts.get(id);
        if (entry) entry.count += 1;
        else counts.set(id, { mode, count: 1 });
      }
    }
  }
  return [...counts]
    .filter(([, entry]) => entry.count >= 3)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, MOST_PRESENT)
    .map(([id, entry]) => ({ id, mode: entry.mode }));
}

/* ---------- crawler ---------- */

interface ApiUser {
  id: number;
  statistics_rulesets?: Partial<Record<string, { pp?: number | null } | null>>;
}

interface ApiScore {
  pp?: number | null;
  mods?: ({ acronym: string } | string)[];
  beatmap?: { id: number };
}

const queue: { mode: Mode; userId: number }[] = [];
const queued = new Set<string>();
let step = 0;

function wants(mode: Mode, userId: number): boolean {
  if (optedOut(userId)) return false;
  const s = store(mode);
  const kept = s.players.get(userId);
  if (kept) return Date.now() - kept.at > STALE_MS;
  return s.players.size < TARGET[mode];
}

function enqueue(mode: Mode, userId: number): void {
  const key = `${mode}:${userId}`;
  if (queued.has(key) || !wants(mode, userId)) return;
  queued.add(key);
  queue.push({ mode, userId });
}

/** A batch of random user ids: every rank of every mode, not only the top 10,000. */
async function sampleUsers(): Promise<void> {
  const ids = Array.from({ length: 50 }, () => 2 + Math.floor(Math.random() * MAX_USER_ID));
  const query = ids.map((id) => `ids[]=${id}`).join("&");
  const json = (await appGet(`/users?${query}`)) as { users?: ApiUser[] };
  for (const user of json.users ?? []) {
    for (const mode of MODES) {
      const pp = user.statistics_rulesets?.[API_MODE[mode]]?.pp ?? 0;
      if (pp >= MIN_PP[mode]) enqueue(mode, user.id);
    }
  }
}

/** A random rankings page of a mode: the high ranks, rarer among random ids. */
async function sampleRanking(mode: Mode): Promise<void> {
  const page = 1 + Math.floor(Math.random() * 200);
  const json = (await appGet(`/rankings/${API_MODE[mode]}/performance?cursor%5Bpage%5D=${page}`)) as {
    ranking?: { user?: { id?: number } }[];
  };
  for (const row of json.ranking ?? []) if (row.user?.id) enqueue(mode, row.user.id);
}

async function fetchTop(mode: Mode, userId: number): Promise<void> {
  let scores: ApiScore[];
  try {
    scores = (await appGet(`/users/${userId}/scores/best?mode=${API_MODE[mode]}&limit=100`)) as ApiScore[];
  } catch (error) {
    // Account gone or restricted: forget it, or it would be asked again forever.
    if (error instanceof AppError && error.code === "not_found") drop(store(mode), userId);
    throw error;
  }
  const plays = (Array.isArray(scores) ? scores : [])
    .filter((score) => score.beatmap?.id && typeof score.pp === "number")
    .map((score): Play => [score.beatmap!.id, comboKey((score.mods ?? []).map((mod) => (typeof mod === "string" ? mod : mod.acronym))), Math.round(score.pp! * 10) / 10]);
  put(mode, userId, plays);
}

/** The mode furthest from its target, to sample the rankings of. */
function hungriest(): Mode | null {
  let best: Mode | null = null;
  let need = 0;
  for (const mode of MODES) {
    const missing = 1 - store(mode).players.size / TARGET[mode];
    if (missing > need) {
      need = missing;
      best = mode;
    }
  }
  return best;
}

async function tick(): Promise<void> {
  if (osuLimited() || visitorsWaiting()) return;
  step++;
  const next = queue.shift();
  if (next) {
    queued.delete(`${next.mode}:${next.userId}`);
    await fetchTop(next.mode, next.userId);
    return;
  }
  // Nothing queued. Every other time, players kept for more than a week come first: they
  // must not wait until every mode is full, which takes weeks.
  if (step % 2 === 0 && refreshOldest()) return;
  const mode = hungriest();
  if (mode && step % 4 === 1) await sampleRanking(mode);
  else if (mode) await sampleUsers();
}

/** Queues the players not fetched for a week. False when there are none. */
function refreshOldest(): boolean {
  const before = queue.length;
  for (const mode of MODES) {
    const old = [...store(mode).players]
      .filter(([, player]) => Date.now() - player.at > STALE_MS)
      .sort((a, b) => a[1].at - b[1].at)
      .slice(0, 50);
    for (const [userId] of old) enqueue(mode, userId);
  }
  return queue.length > before;
}

let started = false;

export function startNeighbourCrawler(): void {
  if (started || !apiKeyConfigured()) return;
  started = true;
  // Now rather than while the first visitor waits.
  for (const mode of MODES) indexOf(store(mode));
  topShares("osu");
  const loop = async () => {
    try {
      await tick();
    } catch {
      // A failed request: the next step tries something else.
    }
    setTimeout(loop, STEP_MS);
  };
  setTimeout(loop, 30_000);
  // Tens of MB to write once full: every 15 minutes, and when the server stops.
  setInterval(() => {
    for (const mode of MODES) void save(mode).catch(() => undefined);
  }, 15 * 60 * 1000).unref();
  onShutdown(() => Promise.allSettled(MODES.map((mode) => save(mode))));
}

/** Counts for the health page. */
export function neighbourStats(): Record<string, number> {
  return Object.fromEntries(MODES.map((mode) => [mode, store(mode).players.size]));
}
