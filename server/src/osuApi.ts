import {
  apiMode,
  normalizeStatus,
  type BeatmapStatus,
  type DifficultyChip,
  type Mode,
  type SearchHit,
} from "@osu-pp/shared";
import { AppError } from "./errors";
import { tr } from "./locale";
import { Lru } from "./lru";
import { API_VERSION } from "./osuPlayer";
import { readJson, remoteFetch } from "./remote";

const API = "https://osu.ppy.sh/api/v2";
const TOKEN_URL = "https://osu.ppy.sh/oauth/token";
/** Beatmap mirrors, tried in order. catboy refuses some cloud hosts, so osu.direct comes first. */
const MIRRORS = ["https://osu.direct/api/v2", "https://catboy.best/api/v2"];

interface MirrorHealth {
  /** Last answer: an HTTP status, or 0 when the mirror did not answer. */
  status: number | null;
  ms: number | null;
  at: number | null;
  okCount: number;
  failCount: number;
  /** A failing mirror is skipped until then, so requests do not wait on it. */
  downUntil: number;
}

const health: MirrorHealth[] = MIRRORS.map(() => ({ status: null, ms: null, at: null, okCount: 0, failCount: 0, downUntil: 0 }));

export function mirrorHealth() {
  return MIRRORS.map((base, index) => ({ base, ...health[index]!, down: health[index]!.downUntil > Date.now() }));
}

function note(index: number, status: number, ms: number): void {
  const entry = health[index]!;
  entry.status = status;
  entry.ms = Math.round(ms);
  entry.at = Date.now();
  if (status >= 200 && status < 300) {
    entry.okCount += 1;
    entry.downUntil = 0;
  } else if (status !== 404) {
    entry.failCount += 1;
    entry.downUntil = Date.now() + (status === 429 ? 30_000 : 120_000);
  }
}

/** Mirrors to try, healthy ones first, in their usual order. */
function mirrorOrder(): number[] {
  const now = Date.now();
  const all = MIRRORS.map((_, index) => index);
  return [...all.filter((index) => health[index]!.downUntil <= now), ...all.filter((index) => health[index]!.downUntil > now)];
}

export interface RemoteBeatmap {
  id: number;
  version: string;
  mode: Mode;
  stars: number | null;
  status: BeatmapStatus;
  totalLength: number | null;
  /** MD5 of the current .osu file, when the source gives it. */
  checksum: string | null;
  /** Plays on this difficulty, when the source gives it. */
  playcount: number | null;
}

export interface RemoteSet {
  id: number;
  title: string;
  artist: string;
  creator: string;
  status: BeatmapStatus;
  cover: string | null;
  tags: string;
  playCount: number | null;
  beatmaps: RemoteBeatmap[];
}

interface Token {
  access: string;
  expiresAt: number;
}

let token: Token | null = null;
let tokenJob: Promise<string> | null = null;
let limitedUntil = 0;

/**
 * Calls to osu! per minute, everything together. osu! allows 1200 and may close the key of
 * whoever goes past: visitors, however many, must not be able to lead the site there.
 */
const BUDGET = 900;
let spent = { from: 0, count: 0 };

function spend(): void {
  const now = Date.now();
  if (now - spent.from >= 60_000) spent = { from: now, count: 0 };
  spent.count += 1;
  // Background jobs look at limitedUntil and wait; visitors get "try again in…".
  if (spent.count >= BUDGET) limitedUntil = Math.max(limitedUntil, spent.from + 60_000);
}
const searchCache = new Lru<{ at: number; hits: SearchHit[] }>(200);
const setCache = new Lru<{ at: number; set: RemoteSet }>(500);

const STATUS_RANK: Record<BeatmapStatus, number> = {
  ranked: 0,
  approved: 1,
  qualified: 2,
  loved: 3,
  pending: 4,
  wip: 5,
  unknown: 6,
  graveyard: 7,
};

export function apiKeyConfigured(): boolean {
  return Boolean(process.env.OSU_CLIENT_ID && process.env.OSU_CLIENT_SECRET);
}

/** osu! API numeric status, used when the text one is missing. */
const NUMERIC_STATUS: Record<string, string> = { "-2": "graveyard", "-1": "wip", "0": "pending", "1": "ranked", "2": "approved", "3": "qualified", "4": "loved" };

function readStatus(row: Record<string, unknown>): ReturnType<typeof normalizeStatus> {
  const text = normalizeStatus(typeof row.status === "string" ? row.status : null);
  if (text !== "unknown") return text;
  const numeric = typeof row.ranked === "number" ? row.ranked : typeof row.status === "number" ? row.status : null;
  return numeric != null ? normalizeStatus(NUMERIC_STATUS[String(numeric)] ?? null) : "unknown";
}

function coverFor(setId: number, cover: unknown): string | null {
  if (cover && typeof cover === "object" && "cover" in cover && typeof cover.cover === "string") {
    return cover.cover;
  }
  if (setId > 0) return `https://assets.ppy.sh/beatmaps/${setId}/covers/cover.jpg`;
  return null;
}

function readBeatmaps(value: unknown): RemoteBeatmap[] {
  if (!Array.isArray(value)) return [];
  const beatmaps: RemoteBeatmap[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = row.id;
    const mode = apiMode(typeof row.mode === "string" ? row.mode : null);
    if (typeof id !== "number" || !mode) continue;
    beatmaps.push({
      id,
      version: typeof row.version === "string" ? row.version : "Difficulty",
      mode,
      stars: typeof row.difficulty_rating === "number" ? row.difficulty_rating : null,
      status: readStatus(row),
      totalLength: typeof row.total_length === "number" ? row.total_length : null,
      checksum: typeof row.checksum === "string" ? row.checksum : null,
      playcount: typeof row.playcount === "number" ? row.playcount : null,
    });
  }
  beatmaps.sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0));
  return beatmaps;
}

function readSet(value: unknown): RemoteSet | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "number") return null;
  return {
    id: row.id,
    title: typeof row.title === "string" ? row.title : "Untitled",
    artist: typeof row.artist === "string" ? row.artist : "Unknown artist",
    creator: typeof row.creator === "string" ? row.creator : "Unknown creator",
    status: readStatus(row),
    cover: coverFor(row.id, row.covers),
    tags: typeof row.tags === "string" ? row.tags : "",
    playCount: typeof row.play_count === "number" ? row.play_count : null,
    beatmaps: readBeatmaps(row.beatmaps),
  };
}

function remember(set: RemoteSet): void {
  setCache.set(String(set.id), { at: Date.now(), set });
}

function readSets(value: unknown): RemoteSet[] {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { beatmapsets?: unknown }).beatmapsets)
      ? (value as { beatmapsets: unknown[] }).beatmapsets
      : [];
  const sets: RemoteSet[] = [];
  for (const item of rows) {
    const set = readSet(item);
    if (!set || set.beatmaps.length === 0) continue;
    remember(set);
    sets.push(set);
  }
  sets.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]);
  return sets;
}

async function mirrorOnce(index: number, path: string, signal?: AbortSignal): Promise<unknown | number> {
  const base = MIRRORS[index]!;
  const timeout = AbortSignal.timeout(6_000);
  const signals = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const start = performance.now();
  let response: Response;
  try {
    response = await remoteFetch(`${base}${path}`, {
      headers: { Accept: "application/json", "User-Agent": "how-much-is-it (osu! pp finder)" },
      signal: signals,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    note(index, 0, performance.now() - start);
    console.warn(`[mirror] ${base}${path} did not answer`);
    return 0;
  }
  if (!response.ok) {
    note(index, response.status, performance.now() - start);
    if (response.status !== 404) console.warn(`[mirror] ${base}${path} answered ${response.status}`);
    return response.status;
  }
  try {
    const json = await readJson(response);
    note(index, response.status, performance.now() - start);
    return json;
  } catch {
    note(index, 502, performance.now() - start);
    return 502;
  }
}

function failure(statuses: number[]): AppError {
  if (statuses.includes(404)) return new AppError("not_found", tr("map.missing"), 404);
  if (statuses.includes(429)) return new AppError("rate_limited", tr("search.limited"), 429);
  return new AppError("unavailable", tr("search.unavailable"), 502);
}

/** Asks each mirror in turn, healthy ones first. */
async function mirrorGet(path: string, signal?: AbortSignal): Promise<unknown> {
  const statuses: number[] = [];
  for (const index of mirrorOrder()) {
    const result = await mirrorOnce(index, path, signal);
    if (typeof result !== "number") return result;
    statuses.push(result);
  }
  throw failure(statuses);
}

/**
 * Text search. catboy lists graveyard sets first, so it is also asked for ranked,
 * approved and loved sets alone; the answers are merged.
 */
async function mirrorSearch(query: string, signal?: AbortSignal): Promise<RemoteSet[]> {
  const statuses: number[] = [];
  for (const index of mirrorOrder()) {
    const base = MIRRORS[index]!;
    const paths = base.includes("catboy")
      ? [
          `/search?${new URLSearchParams({ query, limit: "100" })}`,
          `/search?${new URLSearchParams({ query, status: "1", limit: "100" })}`,
          `/search?${new URLSearchParams({ query, status: "2", limit: "50" })}`,
          `/search?${new URLSearchParams({ query, status: "4", limit: "50" })}`,
        ]
      : [`/search?${new URLSearchParams({ query, amount: "100" })}`];
    const results = await Promise.all(paths.map((path) => mirrorOnce(index, path, signal)));
    const answers = results.filter((result) => typeof result !== "number");
    if (answers.length === 0) {
      statuses.push(...(results as number[]));
      continue;
    }
    const byId = new Map<number, RemoteSet>();
    for (const answer of answers) for (const set of readSets(answer)) byId.set(set.id, set);
    return [...byId.values()];
  }
  throw failure(statuses);
}

async function getToken(): Promise<string> {
  if (!apiKeyConfigured()) {
    throw new AppError(
      "api_key_missing",
      tr("search.osuDenied"),
      400,
    );
  }
  if (token && token.expiresAt > Date.now() + 30_000) return token.access;
  tokenJob ??= requestToken().finally(() => {
    tokenJob = null;
  });
  return tokenJob;
}

async function requestToken(): Promise<string> {
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: process.env.OSU_CLIENT_ID ?? "",
        client_secret: process.env.OSU_CLIENT_SECRET ?? "",
        grant_type: "client_credentials",
        scope: "public",
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError("unavailable", tr("search.osuDown"), 502);
  }

  if (!response.ok) {
    throw new AppError("unavailable", tr("search.osuDenied"), 502);
  }
  const json = (await response.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!json?.access_token || !json.expires_in) {
    throw new AppError("unavailable", tr("search.osuDown"), 502);
  }
  token = { access: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return token.access;
}

async function apiGet(path: string, signal?: AbortSignal, current = false, again = true): Promise<unknown> {
  if (Date.now() < limitedUntil) {
    const seconds = Math.max(1, Math.ceil((limitedUntil - Date.now()) / 1000));
    throw new AppError("rate_limited", tr("search.osuWait", { seconds }), 429);
  }

  const access = await getToken();
  spend();
  const timeout = AbortSignal.timeout(10_000);
  const signals = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${access}`,
        ...(current ? { "x-api-version": API_VERSION } : {}),
      },
      signal: signals,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AppError("unavailable", tr("search.osuDown"), 502);
  }

  if (response.status === 401) {
    // The token was taken back before its time: one more try with a new one.
    if (token?.access === access) token = null;
    if (again) return apiGet(path, signal, current, false);
    throw new AppError("unavailable", tr("search.osuSession"), 502);
  }
  if (response.status === 404) throw new AppError("not_found", tr("map.missing"), 404);
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after")) || 2;
    limitedUntil = Date.now() + retry * 1000;
    throw new AppError("rate_limited", tr("search.osuWait", { seconds: retry }), 429);
  }
  if (!response.ok) throw new AppError("unavailable", tr("search.osuDown"), 502);
  try {
    return await response.json();
  } catch (error) {
    // Cut off half-way, or a maintenance page.
    if (signal?.aborted) throw error;
    throw new AppError("unavailable", tr("search.osuDown"), 502);
  }
}

/**
 * Official star rating of a difficulty with mods, from osu! itself (POST
 * /beatmaps/{id}/attributes). Exact after every rework, unlike precomputed lists.
 */
export async function officialStars(beatmapId: number, mods: readonly string[], ruleset: string, signal?: AbortSignal): Promise<number | null> {
  if (!apiKeyConfigured() || Date.now() < limitedUntil) return null;
  const access = await getToken();
  spend();
  const timeout = AbortSignal.timeout(8_000);
  const response = await fetch(`${API}/beatmaps/${beatmapId}/attributes`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${access}` },
    body: JSON.stringify({ mods: [...mods], ruleset }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 401) token = null;
  if (response.status === 429) {
    limitedUntil = Date.now() + (Number(response.headers.get("retry-after")) || 2) * 1000;
    return null;
  }
  if (!response.ok) return null;
  const json = (await response.json()) as { attributes?: { star_rating?: unknown } };
  const stars = json.attributes?.star_rating;
  return typeof stars === "number" && Number.isFinite(stars) ? stars : null;
}

const setJobs = new Map<number, Promise<RemoteSet>>();

export async function getBeatmapset(id: number, signal?: AbortSignal): Promise<RemoteSet> {
  const cached = setCache.get(String(id));
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.set;
  // Hovering a card then clicking it asks twice for the same set: the second waits for the first.
  const running = setJobs.get(id);
  if (running) {
    try {
      return await running;
    } catch (error) {
      // The first visitor left: this one still wants it.
      if (error instanceof AppError || signal?.aborted) throw error;
    }
  }
  const job = readBeatmapset(id, signal).finally(() => {
    if (setJobs.get(id) === job) setJobs.delete(id);
  });
  setJobs.set(id, job);
  return job;
}

async function readBeatmapset(id: number, signal?: AbortSignal): Promise<RemoteSet> {
  if (apiKeyConfigured()) {
    try {
      const json = await apiGet(`/beatmapsets/${id}`, signal);
      const set = readSet(json);
      if (!set) throw new AppError("unavailable", tr("search.bad"), 502);
      remember(set);
      return set;
    } catch (error) {
      if (error instanceof AppError && error.code === "not_found") throw error;
      if (signal?.aborted) throw error;
    }
  }

  let json: unknown;
  try {
    json = await mirrorGet(`/s/${id}`, signal);
  } catch (error) {
    // One quick retry: the mirror sometimes drops a request, and without the set the page shows no status.
    if (signal?.aborted || (error instanceof AppError && error.code === "not_found")) throw error;
    await new Promise((resolve) => setTimeout(resolve, 300));
    json = await mirrorGet(`/s/${id}`, signal);
  }
  const set = readSet(json);
  if (!set) throw new AppError("unavailable", tr("search.bad"), 502);
  remember(set);
  return set;
}

export function pickBeatmap(set: RemoteSet): RemoteBeatmap {
  const ranked = set.beatmaps.filter((beatmap) => beatmap.status === "ranked" || beatmap.status === "approved");
  const pool = ranked.length > 0 ? ranked : set.beatmaps;
  const picked = pool[0];
  if (!picked) throw new AppError("not_found", tr("map.emptySet"), 404);
  return picked;
}

/**
 * Ranked sets first, then the ones whose title or artist holds every word typed,
 * then the most played: "freedom dive" should open on the set everybody plays.
 */
function bestFirst(sets: RemoteSet[], query: string): RemoteSet[] {
  const wanted = query.toLowerCase().trim();
  const words = wanted.split(/\s+/).filter(Boolean);
  const wordIn = (text: string, word: string) => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(text);
  // How well the set matches: the exact title first (a new set with few plays must not sink
  // under older popular ones), then every word in the title, then in title + artist.
  const fits = (set: RemoteSet) => {
    const title = set.title.toLowerCase();
    const all = `${set.title} ${set.artist} ${set.creator}`.toLowerCase();
    if (title === wanted || `${set.artist} - ${set.title}`.toLowerCase() === wanted) return 0;
    if (words.every((word) => wordIn(title, word))) return 1;
    if (words.every((word) => wordIn(all, word))) return 2;
    if (words.every((word) => all.includes(word))) return 3;
    return 4;
  };
  const tier = (set: RemoteSet) => (STATUS_RANK[set.status] <= 1 ? 0 : STATUS_RANK[set.status] <= 3 ? 1 : 2);
  return [...sets].sort(
    (a, b) => fits(a) - fits(b) || tier(a) - tier(b) || (b.playCount ?? 0) - (a.playCount ?? 0),
  );
}

function toHits(sets: RemoteSet[], limit: number): SearchHit[] {
  return sets.slice(0, limit).map((set) => ({
    beatmapsetId: set.id,
    title: set.title,
    artist: set.artist,
    creator: set.creator,
    status: set.status,
    // Small thumbnail for the dropdown; the beatmap page keeps the large cover.
    cover: `https://assets.ppy.sh/beatmaps/${set.id}/covers/card.jpg`,
    beatmaps: set.beatmaps.map(toChip),
  }));
}

const RANKED = new Set(["ranked", "approved"]);

/** Keeps ranked and approved sets, and only their ranked difficulties. */
function rankedOnly(sets: RemoteSet[]): RemoteSet[] {
  return sets
    .filter((set) => RANKED.has(set.status) || set.beatmaps.some((beatmap) => RANKED.has(beatmap.status)))
    .map((set) => ({ ...set, beatmaps: set.beatmaps.filter((beatmap) => RANKED.has(beatmap.status)) }))
    .filter((set) => set.beatmaps.length > 0);
}

/** Sets shown in the search dropdown. */
const SEARCH_LIMIT = 12;

export async function searchBeatmaps(query: string, signal?: AbortSignal, ranked = false): Promise<SearchHit[]> {
  const key = `${ranked ? "ranked" : "any"}\n${query.trim()}`;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < 20_000) return cached.hits;

  let sets: RemoteSet[] = [];
  if (apiKeyConfigured()) {
    try {
      const params = new URLSearchParams({ q: query.trim(), s: ranked ? "ranked" : "any" });
      const json = (await apiGet(`/beatmapsets/search?${params}`, signal)) as { beatmapsets?: unknown };
      sets = readSets(json.beatmapsets);
    } catch (error) {
      if (signal?.aborted) throw error;
      if (!(error instanceof AppError)) throw error;
    }
  }
  if (sets.length === 0) {
    sets = await mirrorSearch(query.trim(), signal);
  }
  const hits = toHits(bestFirst(ranked ? rankedOnly(sets) : sets, query), SEARCH_LIMIT);
  searchCache.set(key, { at: Date.now(), hits });
  return hits;
}

function toChip(beatmap: RemoteBeatmap): DifficultyChip {
  return {
    id: beatmap.id,
    version: beatmap.version,
    mode: beatmap.mode,
    stars: beatmap.stars,
    status: beatmap.status,
  };
}

export function chipsFrom(set: RemoteSet): DifficultyChip[] {
  return set.beatmaps.map(toChip);
}

/* ---------- pp -> global rank (for "your rank after this play") ---------- */

interface RankRow {
  pp: number;
  rank: number;
}

/** Ranking pages (50 players each, 200 pages = the top 10,000), kept for an hour. */
const rankPages = new Map<string, { at: number; rows: RankRow[] }>();
const RANK_PAGE_TTL = 60 * 60 * 1000;
const RANK_PAGES = 200;

async function rankingPage(page: number, mode: Mode): Promise<RankRow[]> {
  const key = `${mode}:${page}`;
  const kept = rankPages.get(key);
  if (kept && Date.now() - kept.at < RANK_PAGE_TTL) return kept.rows;
  const json = (await apiGet(`/rankings/${mode === "catch" ? "fruits" : mode}/performance?cursor%5Bpage%5D=${page}`)) as {
    ranking?: { pp?: number; global_rank?: number }[];
  };
  const rows = (json.ranking ?? [])
    .map((row, index) => ({ pp: Number(row.pp), rank: Number(row.global_rank) || (page - 1) * 50 + index + 1 }))
    .filter((row) => Number.isFinite(row.pp));
  rankPages.set(key, { at: Date.now(), rows });
  return rows;
}

/**
 * Global osu! rank a player with `pp` would have. Exact (from the rankings) inside the top
 * 10,000; below, estimated on a log-log line through the 10,000th player and the player's
 * own current pp and rank (`anchor`), which fits the pp curve well over short distances.
 */
export async function rankForPp(pp: number, anchor?: { pp: number; rank: number }, mode: Mode = "osu"): Promise<{ rank: number; exact: boolean } | null> {
  if (!apiKeyConfigured() || !(pp > 0)) return null;
  const last = await rankingPage(RANK_PAGES, mode);
  const floor = last[last.length - 1];
  if (!floor) return null;
  if (pp >= floor.pp) {
    // Binary search on pages: rows are sorted by pp, high to low.
    let low = 1;
    let high = RANK_PAGES;
    while (low < high) {
      const mid = (low + high) >> 1;
      const rows = await rankingPage(mid, mode);
      const end = rows[rows.length - 1];
      if (!end || pp >= end.pp) high = mid;
      else low = mid + 1;
    }
    const rows = await rankingPage(low, mode);
    const above = rows.filter((row) => row.pp > pp).length;
    return { rank: (low - 1) * 50 + above + 1, exact: true };
  }
  if (!anchor || !(anchor.pp > 0) || !(anchor.rank > floor.rank) || anchor.pp >= floor.pp) return null;
  // log(rank) = a + b * log(pp) through (floor.pp, floor.rank) and (anchor.pp, anchor.rank).
  const b = (Math.log(anchor.rank) - Math.log(floor.rank)) / (Math.log(anchor.pp) - Math.log(floor.pp));
  if (!Number.isFinite(b) || b >= 0) return null;
  const rank = Math.exp(Math.log(floor.rank) + b * (Math.log(pp) - Math.log(floor.pp)));
  return { rank: Math.max(floor.rank + 1, Math.round(rank)), exact: false };
}

/** The other way round: the pp it takes to be at a rank. Same source, same limits as rankForPp. */
export async function ppAtRank(rank: number, anchor?: { pp: number; rank: number }, mode: Mode = "osu"): Promise<number | null> {
  if (!apiKeyConfigured() || !(rank >= 1)) return null;
  if (rank <= RANK_PAGES * 50) {
    const rows = await rankingPage(Math.ceil(rank / 50), mode);
    return rows[Math.min(rows.length - 1, (rank - 1) % 50)]?.pp ?? null;
  }
  const last = await rankingPage(RANK_PAGES, mode);
  const floor = last[last.length - 1];
  if (!floor || !anchor || !(anchor.pp > 0) || !(anchor.rank > floor.rank) || anchor.pp >= floor.pp) return null;
  const b = (Math.log(anchor.rank) - Math.log(floor.rank)) / (Math.log(anchor.pp) - Math.log(floor.pp));
  if (!Number.isFinite(b) || b >= 0) return null;
  return Math.exp(Math.log(floor.pp) + (Math.log(rank) - Math.log(floor.rank)) / b);
}

/** A GET with the site's own key. `current`: scores in the current format (see osuPlayer.ts). */
export function appGet(path: string, signal?: AbortSignal, current = false): Promise<unknown> {
  return apiGet(path, signal, current);
}

let waited: () => boolean = () => false;

/** Says when visitors are waiting for a queue of calls to osu!: background collections stop meanwhile. */
export function visitorsWait(check: () => boolean): void {
  waited = check;
}

export const visitorsWaiting = () => waited();

/** Whether osu! asked us to slow down right now (background jobs wait it out). */
export function osuLimited(): boolean {
  return Date.now() < limitedUntil;
}
