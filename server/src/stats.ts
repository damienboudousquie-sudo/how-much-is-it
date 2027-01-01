import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { STATS_DEPTHS, STATS_LENGTHS, STATS_LISTS, type StatsCount, type StatsDay, type StatsList, type StatsResponse, type StatsRow } from "@osu-pp/shared";
import { repoRoot } from "./env";
import { mark } from "./monitor";
import { onShutdown } from "./shutdown";

/**
 * Visit counts for the owner's stats page. No cookie and no IP is stored: a visitor is a
 * hash of IP + browser with a salt that changes every day, so a person can be counted
 * once per day but never followed from one day to the next. Nothing is stored in the
 * browser for stats. The country comes from the Cloudflare header.
 */

const DIR = join(repoRoot, "cache", "stats");
const BOTS = /bot|crawl|spider|slurp|preview|fetch|monitor|uptime|curl|wget|python|headless|lighthouse|facebookexternalhit|discordbot|telegram|whatsapp|embedly|quora|pinterest|vkshare|w3c_validator/i;
const ACTIVE_MS = 5 * 60 * 1000;
const TIME_ZONE = "Europe/Paris";
const EVENTS = new Set([
  "search",
  "map_open",
  "preview_play",
  "auto_open",
  "pin_farm",
  "pin_done",
  "pin_clear",
  "login_click",
  "feedback_open",
  "feedback_sent",
  "lang_change",
  "foryou_refresh",
  "foryou_mode",
  "foryou_mods",
  "profile_mode",
  "profile_card_download",
  "changelog_open",
  "pin_no",
  "search_shared",
  "compare",
  "player_open",
  "replay_read",
  "replay_skin",
  "replay_video",
  "collection_export",
  "auto_speed",
  "auto_loop",
  "discord_click",
  "account_deleted",
  "mode_change",
  "style_filter",
  "mod_filter",
  "random_draw",
  "random_open",
  "friends_open",
  "friends_allow",
  "friends_sound",
  "worth_set",
]);

interface Day {
  views: number;
  visitors: string[];
  /** Pages seen per visitor (hash), for bounce rate and pages per visit. */
  perVisitor: Record<string, number>;
  /** Seconds spent on the site per visitor (hash), reported when the page is left. */
  seconds: Record<string, number>;
  countries: Record<string, number>;
  sources: Record<string, number>;
  referrers: Record<string, number>;
  campaigns: Record<string, number>;
  pages: Record<string, number>;
  langs: Record<string, number>;
  browserLangs: Record<string, number>;
  browsers: Record<string, number>;
  systems: Record<string, number>;
  devices: Record<string, number>;
  screens: Record<string, number>;
  /** Visitors by hour of arrival, then pages by hour: null on the days before they were counted. */
  hours: number[];
  viewHours: number[] | null;
  signedIn: number;
  maps: Record<string, { title: string; n: number }>;
  events: Record<string, number>;
  /** Commands of the Discord bot, by name. */
  bot: Record<string, number>;
  loadMs: { sum: number; n: number };
}

const days = new Map<string, Day>();
const seen = new Map<string, Set<string>>();
const dirty = new Set<string>();
const active = new Map<string, { at: number; page: string }>();
let salt = { day: "", value: "" };

const dayOf = (at = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(at);
const hourOf = (at = Date.now()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(at));

function emptyDay(): Day {
  return {
    views: 0,
    visitors: [],
    perVisitor: {},
    seconds: {},
    countries: {},
    sources: {},
    referrers: {},
    campaigns: {},
    pages: {},
    langs: {},
    browserLangs: {},
    browsers: {},
    systems: {},
    devices: {},
    screens: {},
    hours: Array(24).fill(0),
    viewHours: Array(24).fill(0),
    signedIn: 0,
    maps: {},
    events: {},
    bot: {},
    loadMs: { sum: 0, n: 0 },
  };
}

const loading = new Map<string, Promise<Day>>();

/** Visits arriving together at midnight or after a restart must share the same day object. */
function load(day: string): Promise<Day> {
  const data = days.get(day);
  if (data) return Promise.resolve(data);
  let job = loading.get(day);
  if (!job) {
    job = readSaved(day).finally(() => loading.delete(day));
    loading.set(day, job);
  }
  return job;
}

async function readSaved(day: string): Promise<Day> {
  let data: Day;
  try {
    const saved = JSON.parse(await readFile(join(DIR, `${day}.json`), "utf8")) as Partial<Day>;
    data = { ...emptyDay(), ...saved };
    // A day begun before pages were counted by hour: some are missing, so none are shown.
    if (!Array.isArray(saved.viewHours) || saved.viewHours.length !== 24) data.viewHours = null;
    if (!Array.isArray(data.hours) || data.hours.length !== 24) data.hours = Array(24).fill(0);
  } catch {
    data = emptyDay();
  }
  days.set(day, data);
  seen.set(day, new Set(data.visitors));
  return data;
}

let saltJob: Promise<string> | null = null;

function daySalt(day: string): Promise<string> {
  if (salt.day === day) return Promise.resolve(salt.value);
  saltJob ??= readSalt(day).finally(() => {
    saltJob = null;
  });
  return saltJob;
}

async function readSalt(day: string): Promise<string> {
  const file = join(DIR, "salt.json");
  try {
    const saved = JSON.parse(await readFile(file, "utf8")) as { day: string; value: string };
    if (saved.day === day) {
      salt = saved;
      return salt.value;
    }
  } catch {
    // New salt below.
  }
  // Yesterday's salt is thrown away: old hashes can no longer be matched to anyone.
  salt = { day, value: randomBytes(16).toString("hex") };
  await mkdir(DIR, { recursive: true });
  await writeFile(file, JSON.stringify(salt));
  return salt.value;
}

/** Different values kept per day and per figure: someone sending made-up ones cannot grow the file for ever. */
const MAX_KEYS = 3000;
const MAX_MAPS = 20_000;
const MAX_VISITORS = 200_000;
const room = (record: object, key: string, max: number) => Object.hasOwn(record, key) || Object.keys(record).length < max;

const bump = (record: Record<string, number>, key: string, by = 1) => {
  if (key === "__proto__" || !room(record, key, MAX_KEYS)) return;
  record[key] = (Object.hasOwn(record, key) ? record[key]! : 0) + by;
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, "").trim().slice(0, max) : "");

const PAGES = new Set(["popular", "random", "friends", "players", "compare", "replay", "foryou", "profile", "pinned", "changelog", "legal", "privacy", "terms", "feedback"]);

/** Short page kind from the address: maps:osu, beatmap, player, pinned, foryou… Never which player. */
export function pageOf(path: string): string {
  const parts = path.replace(/[?#].*$/, "").split("/").filter(Boolean);
  if (parts.length === 0) return "maps:osu";
  if (parts[0] === "b") return "beatmap";
  if (parts[0] === "u") return "player";
  if (parts[0] === "maps") return /^(osu|taiko|catch|mania)$/.test(parts[1] ?? "") ? `maps:${parts[1]}` : "maps:osu";
  return PAGES.has(parts[0]!) ? parts[0]! : "other";
}

function beatmapOf(path: string): string | null {
  return path.match(/^\/b\/(\d{1,10})/)?.[1] ?? null;
}

function sourceOf(referrer: string, ownHost: string): { host: string; page: string } | null {
  if (!referrer) return null;
  try {
    const url = new URL(referrer);
    const host = url.hostname.replace(/^www\./, "");
    if (!host || host === ownHost.replace(/^www\./, "").split(":")[0]) return null;
    return { host: host.slice(0, 60), page: `${host}${url.pathname}`.replace(/\/$/, "").slice(0, 120) };
  } catch {
    return null;
  }
}

function browserOf(ua: string): string {
  if (/OPR\/|Opera|OPT\//.test(ua)) return "Opera";
  if (/Edg\//.test(ua)) return "Edge";
  if (/SamsungBrowser/.test(ua)) return "Samsung Internet";
  if (/YaBrowser/.test(ua)) return "Yandex";
  if (/Vivaldi/.test(ua)) return "Vivaldi";
  if (/Firefox|FxiOS/.test(ua)) return "Firefox";
  if (/Chrome|CriOS|Chromium/.test(ua)) return "Chrome";
  if (/Safari/.test(ua)) return "Safari";
  return "Other";
}

function systemOf(ua: string): string {
  if (/Windows/.test(ua)) return "Windows";
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Linux/.test(ua)) return "Linux";
  return "Other";
}

function deviceOf(ua: string, width: number): string {
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return "tablet";
  if (/Mobi|iPhone|Android/.test(ua)) return "mobile";
  if (width > 0 && width < 760) return "mobile";
  return "desktop";
}

function screenOf(width: number): string {
  if (!width) return "?";
  if (width < 480) return "< 480";
  if (width < 768) return "480–767";
  if (width < 1024) return "768–1023";
  if (width < 1440) return "1024–1439";
  if (width < 1920) return "1440–1919";
  if (width < 2560) return "1920–2559";
  return "≥ 2560";
}

interface HitInput {
  body: unknown;
  ip: string;
  userAgent: string;
  country: string | undefined;
  lang: string;
  host: string;
  signedIn: boolean;
}

function parse(body: unknown): Record<string, unknown> {
  if (typeof body === "string") {
    try {
      return (JSON.parse(body) as Record<string, unknown>) ?? {};
    } catch {
      return {};
    }
  }
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

async function visitorOf(input: HitInput, day: string): Promise<string> {
  return createHash("sha256").update(`${await daySalt(day)}|${input.ip}|${input.userAgent}`).digest("hex").slice(0, 16);
}

/** A page shown. The first page of a visit also carries where the visitor came from. */
export async function recordHit(input: HitInput): Promise<void> {
  if (!input.userAgent || BOTS.test(input.userAgent)) return;
  const raw = parse(input.body);
  const day = dayOf();
  const data = await load(day);
  const visitor = await visitorOf(input, day);
  const set = seen.get(day)!;
  if (!set.has(visitor) && set.size >= MAX_VISITORS) return;
  const path = text(raw.path, 200);
  const page = pageOf(path);
  const width = Math.max(0, Math.min(10000, Number(raw.w) || 0));

  data.views += 1;
  if (data.viewHours) data.viewHours[hourOf()]! += 1;
  mark("views");
  bump(data.pages, page);
  data.perVisitor[visitor] = (data.perVisitor[visitor] ?? 0) + 1;
  const map = beatmapOf(path);
  if (map && room(data.maps, map, MAX_MAPS)) {
    const entry = (data.maps[map] ??= { title: "", n: 0 });
    entry.n += 1;
    const title = text(raw.title, 120);
    if (title) entry.title = title;
  }

  if (!set.has(visitor)) {
    set.add(visitor);
    data.visitors.push(visitor);
    const country = /^[A-Z]{2}$/.test(input.country ?? "") && input.country !== "XX" && input.country !== "T1" ? input.country! : "??";
    const ua = input.userAgent;
    bump(data.countries, country);
    bump(data.langs, (input.lang || "?").slice(0, 5));
    bump(data.browserLangs, text(raw.bl, 12).toLowerCase().split("-")[0] || "?");
    bump(data.browsers, browserOf(ua));
    bump(data.systems, systemOf(ua));
    bump(data.devices, deviceOf(ua, width));
    bump(data.screens, screenOf(width));
    data.hours[hourOf()] += 1;
    if (input.signedIn) data.signedIn += 1;
    const source = sourceOf(text(raw.ref, 300), input.host);
    bump(data.sources, source?.host ?? "direct");
    if (source) bump(data.referrers, source.page);
    const campaign = text(raw.utm, 60);
    if (campaign) bump(data.campaigns, campaign.toLowerCase());
    const load = Number(raw.load);
    if (Number.isFinite(load) && load > 0 && load < 60000) {
      data.loadMs.sum += load;
      data.loadMs.n += 1;
    }
  }
  active.set(visitor, { at: Date.now(), page });
  dirty.add(day);
}

/** Time spent: the browser reports how long the page was visible when it is left. */
export async function recordLeave(input: HitInput): Promise<void> {
  if (!input.userAgent || BOTS.test(input.userAgent)) return;
  const raw = parse(input.body);
  const secondsSpent = Math.round(Number(raw.seconds));
  if (!Number.isFinite(secondsSpent) || secondsSpent <= 0) return;
  const day = dayOf();
  const data = await load(day);
  const visitor = await visitorOf(input, day);
  if (!seen.get(day)?.has(visitor)) return;
  data.seconds[visitor] = Math.min(6 * 3600, (data.seconds[visitor] ?? 0) + Math.min(secondsSpent, 3600));
  active.delete(visitor);
  dirty.add(day);
}

/** Something done on the site (preview played, map pinned…): only a counter per day. */
export async function recordEvent(input: HitInput): Promise<void> {
  if (!input.userAgent || BOTS.test(input.userAgent)) return;
  const name = text(parse(input.body).name, 30);
  if (!EVENTS.has(name)) return;
  const day = dayOf();
  const data = await load(day);
  bump(data.events, name);
  mark("events");
  dirty.add(day);
}

/** Something the server itself saw happen: a sign-in that went through, a command of the Discord bot. */
export async function countHere(list: "events" | "bot", name: string): Promise<void> {
  const day = dayOf();
  bump((await load(day))[list], text(name, 30));
  mark("events");
  dirty.add(day);
}

/** Visitors seen in the last 5 minutes. */
export function onlineNow(now = Date.now()): number {
  let count = 0;
  for (const entry of active.values()) if (entry.at >= now - ACTIVE_MS) count += 1;
  return count;
}

let flushing: Promise<void> = Promise.resolve();

/** One write at a time: the timer and the stats page can ask together. */
function flush(): Promise<void> {
  flushing = flushing.catch(() => undefined).then(writeDirty);
  return flushing;
}

async function writeDirty(): Promise<void> {
  const cutoff = Date.now() - ACTIVE_MS;
  for (const [visitor, entry] of active) if (entry.at < cutoff) active.delete(visitor);
  if (dirty.size > 0) await mkdir(DIR, { recursive: true });
  for (const day of [...dirty]) {
    dirty.delete(day);
    const data = days.get(day);
    if (!data) continue;
    const file = join(DIR, `${day}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(data));
    await rename(`${file}.tmp`, file);
  }
  // Only today stays in memory.
  for (const day of days.keys()) {
    if (day !== dayOf() && !dirty.has(day)) {
      days.delete(day);
      seen.delete(day);
    }
  }
}

setInterval(() => void flush().catch(() => undefined), 30_000).unref();
onShutdown(flush);

/* ---------- the owner's page ---------- */

/** What the page needs of a day, without its visitors: small enough to keep a year in memory. */
interface Digest {
  day: StatsDay;
  lists: Record<StatsList, Record<string, number>>;
  maps: Record<string, { title: string; n: number }>;
  lengths: number[];
  depths: number[];
}

/** More maps than the page shows by far, so that the order over months stays right. */
const DIGEST_MAPS = 1000;
const MAX_ROWS = 60;
const ROWS: Partial<Record<StatsList, number>> = { countries: 250, events: 250 };

const groupOf = (bounds: readonly number[], value: number) => bounds.reduce((found, bound, index) => (value >= bound ? index : found), 0);

const emptyStatsDay = (day: string): StatsDay => ({ day, visits: 0, views: 0, bounces: 0, seconds: 0, timed: 0, signedIn: 0, events: 0, loadMs: 0, loads: 0, hours: Array(24).fill(0), viewHours: null });

function digestOf(day: string, data: Day): Digest {
  const sums: StatsDay = { ...emptyStatsDay(day), visits: data.visitors.length, views: data.views, signedIn: data.signedIn, loadMs: data.loadMs.sum, loads: data.loadMs.n, hours: [...data.hours], viewHours: data.viewHours && [...data.viewHours] };
  const lengths: number[] = STATS_LENGTHS.map(() => 0);
  const depths: number[] = STATS_DEPTHS.map(() => 0);
  for (const visitor of data.visitors) {
    const pages = data.perVisitor[visitor] ?? 1;
    if (pages <= 1) sums.bounces += 1;
    depths[groupOf(STATS_DEPTHS, pages)]! += 1;
  }
  for (const seconds of Object.values(data.seconds)) {
    sums.seconds += seconds;
    sums.timed += 1;
    lengths[groupOf(STATS_LENGTHS, seconds)]! += 1;
  }
  for (const count of Object.values(data.events)) sums.events += count;
  const maps = Object.entries(data.maps);
  return {
    day: sums,
    lists: Object.fromEntries(STATS_LISTS.map((list) => [list, { ...data[list] }])) as Digest["lists"],
    maps: Object.fromEntries(maps.length > DIGEST_MAPS ? maps.sort((a, b) => b[1].n - a[1].n).slice(0, DIGEST_MAPS) : maps.map(([id, entry]) => [id, { ...entry }])),
    lengths,
    depths,
  };
}

const digests = new Map<string, Digest>();

async function digest(day: string, files: Set<string>): Promise<Digest | null> {
  const kept = digests.get(day);
  if (kept) return kept;
  const live = days.get(day);
  if (live) return digestOf(day, live);
  if (!files.has(`${day}.json`)) return null;
  const made = digestOf(day, await load(day));
  // A day gone by no longer changes: nobody waits for its file again.
  if (day < dayOf() && !dirty.has(day)) {
    digests.set(day, made);
    days.delete(day);
    seen.delete(day);
  }
  return made;
}

/** The day `back` days before today, on the calendar: a day has 23 or 25 hours when the clocks change. */
export function dayBefore(back: number, now = Date.now()): string {
  const noon = new Date(`${dayOf(now)}T12:00:00Z`);
  noon.setUTCDate(noon.getUTCDate() - back);
  return noon.toISOString().slice(0, 10);
}

/** Share of a day's visits that had arrived by this time of day. */
export function shareByNow(hours: readonly number[], now = Date.now()): number {
  const total = hours.reduce((sum, value) => sum + value, 0);
  const hour = hourOf(now);
  const inHour = (now % 3_600_000) / 3_600_000;
  if (!total) return (hour + inHour) / 24;
  return (hours.slice(0, hour).reduce((sum, value) => sum + value, 0) + hours[hour]! * inHour) / total;
}

const SUMS = ["visits", "views", "bounces", "seconds", "timed", "signedIn", "events", "loadMs", "loads"] as const;

export async function readStats(span: number): Promise<StatsResponse> {
  await flush();
  const wanted = Math.max(1, Math.min(365, Math.round(Number.isFinite(span) ? span : 30)));
  const files = new Set((await readdir(DIR).catch(() => [] as string[])).filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)));
  const trendDays = wanted > 92 ? 7 : 1;
  const columns = wanted > 1 ? Math.ceil(wanted / trendDays) : 0;

  const series: StatsDay[] = [];
  const before: StatsDay[] = [];
  type Sum = { now: number; before: number; trend: number[] };
  const lists = Object.fromEntries(STATS_LISTS.map((list) => [list, new Map<string, Sum>()])) as Record<StatsList, Map<string, Sum>>;
  const maps = new Map<string, Sum & { title: string }>();
  const lengths: number[] = STATS_LENGTHS.map(() => 0);
  const depths: number[] = STATS_DEPTHS.map(() => 0);
  const sumIn = <T extends Sum>(into: Map<string, T>, key: string, fresh: () => T): T => {
    let sum = into.get(key);
    if (!sum) into.set(key, (sum = fresh()));
    return sum;
  };
  const fresh = (): Sum => ({ now: 0, before: 0, trend: Array(columns).fill(0) });

  // The period before first, to compare: its last day stops at this time of day, like today.
  for (let back = 2 * wanted - 1; back >= 0; back--) {
    const day = dayBefore(back);
    const data = await digest(day, files);
    const earlier = back >= wanted;
    (earlier ? before : series).push(data ? { ...data.day } : emptyStatsDay(day));
    if (!data) continue;
    if (earlier) {
      const share = back === wanted ? shareByNow(data.day.hours) : 1;
      const own = before[before.length - 1]!;
      if (share < 1) for (const key of SUMS) own[key] = Math.round(own[key] * share);
      for (const list of STATS_LISTS) for (const [key, value] of Object.entries(data.lists[list])) sumIn(lists[list], key, fresh).before += value * share;
      for (const [id, entry] of Object.entries(data.maps)) sumIn(maps, id, () => ({ ...fresh(), title: entry.title })).before += entry.n * share;
      continue;
    }
    // The last column is the one of today.
    const column = columns - 1 - Math.floor(back / trendDays);
    const put = (sum: Sum, value: number) => {
      sum.now += value;
      if (columns) sum.trend[column]! += value;
    };
    for (const list of STATS_LISTS) for (const [key, value] of Object.entries(data.lists[list])) put(sumIn(lists[list], key, fresh), value);
    for (const [id, entry] of Object.entries(data.maps)) {
      const sum = sumIn(maps, id, () => ({ ...fresh(), title: "" }));
      put(sum, entry.n);
      if (entry.title) sum.title = entry.title;
    }
    data.lengths.forEach((value, index) => (lengths[index]! += value));
    data.depths.forEach((value, index) => (depths[index]! += value));
  }

  const rows = <T extends Sum>(sums: Map<string, T>, max: number): (StatsRow & { sum: T })[] =>
    [...sums]
      .filter(([, sum]) => sum.now > 0)
      .sort((a, b) => b[1].now - a[1].now)
      .slice(0, max)
      .map(([key, sum]) => ({ key, value: sum.now, before: Math.round(sum.before), trend: sum.trend, sum }));

  // The visitors gone quiet were taken out by the flush above.
  const online: Record<string, number> = {};
  for (const entry of active.values()) bump(online, entry.page);

  return {
    span: wanted,
    days: series,
    before,
    online: active.size,
    onlinePages: Object.entries(online)
      .sort((a, b) => b[1] - a[1])
      .map(([key, value]): StatsCount => ({ key, value })),
    trendDays,
    lists: Object.fromEntries(STATS_LISTS.map((list) => [list, rows(lists[list], ROWS[list] ?? MAX_ROWS).map(({ sum: _sum, ...row }) => row)])) as StatsResponse["lists"],
    maps: rows(maps, MAX_ROWS).map(({ sum, ...row }) => ({ ...row, id: Number(row.key), title: sum.title })),
    lengths,
    depths,
  };
}
