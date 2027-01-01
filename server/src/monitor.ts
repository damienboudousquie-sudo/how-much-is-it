import { subscribe } from "node:diagnostics_channel";
import { readFileSync } from "node:fs";
import { readFile, readdir, rm, stat, statfs } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { MonitorAlert, MonitorPoint, MonitorProblem, MonitorRange, MonitorResponse, MonitorTally } from "@osu-pp/shared";
import { writeWhole } from "./disk";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { onShutdown } from "./shutdown";

/**
 * How the server is doing, for the owner's stats page: a line of figures per minute. Only
 * totals are kept, by route as it is declared ("/api/user/:name"), never an address, a
 * visitor or what was asked for.
 *
 * The last three hours are kept minute by minute, then every five minutes in one file per
 * day (UTC), for three months.
 */

const CACHE = join(repoRoot, "cache");
const DIR = join(CACHE, "monitor");
const MINUTE = 60_000;
const SLOT = 5 * MINUTE;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const KEEP_MINUTES = 180;
const KEEP_DAYS = 90;
const MAX_KEYS = 120;
const MAX_PROBLEMS = 60;
/** What osu! asks of those who use its API, in calls per minute. */
const OSU_PACE = 60;

/** Times by size, 30 % apart: enough to know a median or a 95th centile without keeping each one. */
type Times = Record<string, number>;
const STEP = Math.log(1.3);
export const binOf = (ms: number): number => (ms <= 1 ? 0 : Math.min(42, Math.ceil(Math.log(ms) / STEP)));

/** The time under which `share` of the answers fall, or null without any. */
export function centile(times: Times, share: number): number | null {
  const bins = Object.entries(times)
    .map(([bin, count]) => [Number(bin), count] as const)
    .sort((a, b) => a[0] - b[0]);
  const total = bins.reduce((sum, [, count]) => sum + count, 0);
  if (!total) return null;
  let left = share * total;
  for (const [bin, count] of bins) {
    if (left <= count) {
      const low = bin === 0 ? 0 : Math.exp((bin - 1) * STEP);
      return low + (Math.exp(bin * STEP) - low) * (left / count);
    }
    left -= count;
  }
  return Math.exp(bins[bins.length - 1]![0] * STEP);
}

interface Tally {
  n: number;
  bad: number;
  ms: number;
  max: number;
  t: Times;
}
type Tallies = Record<string, Tally>;

/** A stretch of time: a minute, five, an hour… `m` is how many minutes of it were measured. */
interface Stretch {
  m: number;
  n: number;
  e5: number;
  e4: number;
  e429: number;
  t: Times;
  views: number;
  events: number;
  osu: number;
  out: number;
  outBad: number;
  /** Added up over the minutes, to be divided by `m`. */
  cpu: number;
  machine: number;
  /** The highest. */
  online: number;
  mem: number;
  used: number;
  lag: number;
  /** The last one. */
  left: number;
}

const stretch = (): Stretch => ({ m: 0, n: 0, e5: 0, e4: 0, e429: 0, t: {}, views: 0, events: 0, osu: 0, out: 0, outBad: 0, cpu: 0, machine: 0, online: 0, mem: 0, used: 0, lag: 0, left: 0 });

const ADDED = ["m", "n", "e5", "e4", "e429", "views", "events", "osu", "out", "outBad", "cpu", "machine"] as const;
const HIGHEST = ["online", "mem", "used", "lag"] as const;

const addTimes = (into: Times, from: Times) => {
  for (const [bin, count] of Object.entries(from)) into[bin] = (into[bin] ?? 0) + count;
};

/** Later stretches must come last: the maps left to read are those of the last one. */
function add(into: Stretch, from: Stretch): void {
  for (const key of ADDED) into[key] += from[key];
  for (const key of HIGHEST) into[key] = Math.max(into[key], from[key]);
  into.left = from.left;
  addTimes(into.t, from.t);
}

function addTallies(into: Tallies, from: Tallies | undefined): void {
  for (const [key, tally] of Object.entries(from ?? {})) {
    const own = (into[key] ??= { n: 0, bad: 0, ms: 0, max: 0, t: {} });
    own.n += tally.n;
    own.bad += tally.bad;
    own.ms += tally.ms;
    own.max = Math.max(own.max, tally.max);
    addTimes(own.t, tally.t);
  }
}

function count(into: Tallies, key: string, ms: number, bad: boolean): void {
  if (!Object.hasOwn(into, key) && (key === "__proto__" || Object.keys(into).length >= MAX_KEYS)) return;
  addTallies(into, { [key]: { n: 1, bad: bad ? 1 : 0, ms: Math.round(ms), max: Math.round(ms), t: { [binOf(ms)]: 1 } } });
}

interface Minute {
  at: number;
  sum: Stretch;
  routes: Tallies;
  hosts: Tallies;
}

interface DayFile {
  /** By five minutes of the day (0 to 287), then by hour. */
  slots: Record<string, Stretch>;
  routes: Record<string, Tallies>;
  hosts: Record<string, Tallies>;
  problems: MonitorProblem[];
  browser: MonitorProblem[];
}

const emptyDay = (): DayFile => ({ slots: {}, routes: {}, hosts: {}, problems: [], browser: [] });
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const fileOf = (day: string) => join(DIR, `${day}.json`);

let minutes: Minute[] = [];
let now: Minute = { at: Math.floor(Date.now() / MINUTE) * MINUTE, sum: stretch(), routes: {}, hosts: {} };
let today = { day: dayOf(Date.now()), data: emptyDay() };
let changed = false;

/* ---------- what is counted ---------- */

/** The page that shows these figures and Docker's own check would mostly count themselves. */
const UNCOUNTED = new Set(["/api/stats", "/api/monitor", "/api/health"]);
/** Counters sent by the pages: answered at once, they would make everything look fast. */
const UNTIMED = new Set(["/api/hit", "/api/leave", "/api/event", "/api/problem"]);

/** A request answered. `route` is its pattern; files and pages are counted together. */
export function recordRequest(route: string | undefined, status: number, ms: number, html: boolean): void {
  if (route && UNCOUNTED.has(route)) return;
  const api = route?.startsWith("/api/") || route?.startsWith("/og/");
  const sum = now.sum;
  sum.n += 1;
  if (status >= 500) sum.e5 += 1;
  else if (status === 429) sum.e429 += 1;
  else if (status >= 400) sum.e4 += 1;
  if (api && !UNTIMED.has(route!)) sum.t[binOf(ms)] = (sum.t[binOf(ms)] ?? 0) + 1;
  count(now.routes, api ? route! : status === 404 ? "404" : html ? "page" : "file", ms, status >= 500);
}

/** A page seen or a feature used: counted here too, for the last minutes. */
export function mark(what: "views" | "events"): void {
  now.sum[what] += 1;
}

const clean = (text: string, max: number) => text.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max);

function noteProblem(list: MonitorProblem[], where: string, message: string): void {
  const found = list.find((problem) => problem.where === where && problem.message === message);
  if (found) {
    found.count += 1;
    found.last = Date.now();
  } else {
    // The ones met once make room first.
    if (list.length >= MAX_PROBLEMS) list.splice(list.reduce((worst, problem, index) => (problem.count <= list[worst]!.count ? index : worst), 0), 1);
    list.push({ where, message, count: 1, last: Date.now() });
  }
  changed = true;
}

/** An answer 5xx: the route and the error's message, or its code when the message is written for the visitor, in their language. */
export function recordProblem(route: string | undefined, error: unknown): void {
  const message = error instanceof AppError ? `${error.code} (${error.status})` : error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  noteProblem(today.data.problems, route ?? "?", clean(message, 200));
}

/** An error of the page in a visitor's browser: the message and the kind of page, nothing else. */
export function recordBrowserProblem(page: string, message: unknown): void {
  const text = typeof message === "string" ? clean(message.replace(/https?:\/\/[^\s)]+\//g, "").replace(/\?[^\s:)]*/g, ""), 200) : "";
  if (text) noteProblem(today.data.browser, page, text);
}

/** Every call to another site goes through fetch, which announces them: no call can be forgotten. */
function watchCalls(): void {
  const started = new WeakMap<object, number>();
  const hostOf = (request: { origin?: unknown; path?: unknown }) => {
    const host = new URL(String(request.origin)).host;
    return host === "osu.ppy.sh" && String(request.path).startsWith("/api/") ? `${host}/api` : host;
  };
  /** An error in here would stop the server: a call that cannot be read is left out. */
  const safely = (read: (message: unknown) => void) => (message: unknown) => {
    try {
      read(message);
    } catch {
      // Not counted.
    }
  };
  const done = (request: object, bad: boolean) => {
    const from = started.get(request);
    if (from == null) return;
    started.delete(request);
    now.sum.out += 1;
    if (bad) now.sum.outBad += 1;
    count(now.hosts, hostOf(request), performance.now() - from, bad);
  };
  subscribe(
    "undici:request:create",
    safely((message) => {
      const { request } = message as { request: { origin?: unknown; path?: unknown } };
      started.set(request, performance.now());
      if (hostOf(request) === "osu.ppy.sh/api") now.sum.osu += 1;
    }),
  );
  subscribe(
    "undici:request:headers",
    safely((message) => {
      const { request, response } = message as { request: object; response: { statusCode: number } };
      const status = response.statusCode;
      done(request, status >= 500 || status === 429 || status === 403 || status === 401);
    }),
  );
  subscribe(
    "undici:request:error",
    safely((message) => {
      const { request, error } = message as { request: object; error?: { name?: string } };
      // Given up by the site itself (another source was quicker): nobody's fault.
      if (error?.name === "AbortError") started.delete(request);
      else done(request, true);
    }),
  );
}

/* ---------- minute by minute ---------- */

const DELAY_STEP = 20;
const delay = monitorEventLoopDelay({ resolution: DELAY_STEP });
let cpuAt = { time: performance.now(), own: process.cpuUsage(), all: os.cpus() };

const ticksOf = (cpus: os.CpuInfo[]) =>
  cpus.reduce(
    (sum, { times }) => {
      const busy = times.user + times.nice + times.sys + times.irq;
      return { busy: sum.busy + busy, all: sum.all + busy + times.idle };
    },
    { busy: 0, all: 0 },
  );

const MB = 1024 * 1024;

function measure(sum: Stretch, gauges: Gauges): void {
  const own = process.cpuUsage(cpuAt.own);
  const time = performance.now();
  const all = os.cpus();
  const [before, after] = [ticksOf(cpuAt.all), ticksOf(all)];
  sum.m = 1;
  sum.cpu = Math.min(1, (own.user + own.system) / 1000 / Math.max(1, time - cpuAt.time) / Math.max(1, all.length));
  sum.machine = after.all > before.all ? (after.busy - before.busy) / (after.all - before.all) : 0;
  cpuAt = { time, own: process.cpuUsage(), all };
  sum.mem = Math.round(process.memoryUsage.rss() / MB);
  sum.used = Math.round((os.totalmem() - os.freemem()) / MB);
  // What the timer itself waits is part of each measure.
  sum.lag = Math.max(0, Math.round(delay.max / 1e6) - DELAY_STEP) || 0;
  delay.reset();
  sum.online = gauges.online();
  sum.left = gauges.toRead();
}

const round = (value: number) => Math.round(value * 1e4) / 1e4;

/** Ends the minute under way and puts it with the others. */
function closeMinute(gauges: Gauges, at = Date.now()): void {
  const ended = now;
  measure(ended.sum, gauges);
  ended.sum.cpu = round(ended.sum.cpu);
  ended.sum.machine = round(ended.sum.machine);
  now = { at: Math.floor(at / MINUTE) * MINUTE, sum: stretch(), routes: {}, hosts: {} };
  minutes.push(ended);
  minutes = minutes.filter((minute) => minute.at > at - KEEP_MINUTES * MINUTE);
  const day = dayOf(ended.at);
  if (day !== today.day) {
    past.set(today.day, summed(today.data));
    void save().catch(() => undefined);
    today = { day, data: emptyDay() };
  }
  const slot = String(Math.floor((ended.at % DAY) / SLOT));
  const hour = String(Math.floor((ended.at % DAY) / HOUR));
  add((today.data.slots[slot] ??= stretch()), ended.sum);
  addTallies((today.data.routes[hour] ??= {}), ended.routes);
  addTallies((today.data.hosts[hour] ??= {}), ended.hosts);
  changed = true;
}

/** The minutes go with the day: both are read back after a restart. */
async function save(): Promise<void> {
  if (!changed) return;
  changed = false;
  await writeWhole(fileOf(today.day), JSON.stringify(today.data));
  await writeWhole(join(DIR, "minutes.json"), JSON.stringify(minutes));
}

async function forgetOld(): Promise<void> {
  const oldest = dayOf(Date.now() - KEEP_DAYS * DAY);
  for (const name of await readdir(DIR).catch(() => [] as string[])) {
    if (/^\d{4}-\d{2}-\d{2}\.json$/.test(name) && name.slice(0, 10) < oldest) await rm(join(DIR, name), { force: true });
  }
}

interface Gauges {
  /** Visitors on the site now, and maps still to be read again. */
  online: () => number;
  toRead: () => number;
}

let started = false;
let gaugesNow: Gauges = { online: () => 0, toRead: () => 0 };

const parsed = <T>(read: () => string, fallback: T): T => {
  try {
    return { ...fallback, ...(JSON.parse(read()) as T) };
  } catch {
    return fallback;
  }
};

/** Starts to measure. What was kept before the last restart is taken up again. */
export function startMonitor(gauges: Gauges): void {
  if (started) return;
  started = true;
  gaugesNow = gauges;
  today = { day: dayOf(Date.now()), data: parsed(() => readFileSync(fileOf(dayOf(Date.now())), "utf8"), emptyDay()) };
  const { list } = parsed(() => `{"list":${readFileSync(join(DIR, "minutes.json"), "utf8")}}`, { list: [] as Minute[] });
  minutes = Array.isArray(list) ? list.filter((minute) => minute.at > Date.now() - KEEP_MINUTES * MINUTE) : [];
  watchCalls();
  delay.enable();
  const next = () => {
    setTimeout(() => {
      closeMinute(gauges);
      next();
      // A little after the minute: a timer can be early by a hair, which would count it twice.
    }, MINUTE - (Date.now() % MINUTE) + 50).unref();
  };
  next();
  setInterval(() => void save().catch(() => undefined), 5 * MINUTE).unref();
  setInterval(() => void forgetOld().catch(() => undefined), 6 * HOUR).unref();
  void forgetOld().catch(() => undefined);
  onShutdown(() => {
    closeMinute(gauges);
    return save();
  });
}

/* ---------- the answer ---------- */

/** A day gone by, by hour: it no longer changes, and the page asks again every few seconds. */
interface Past {
  hours: Record<string, Stretch>;
  routes: Tallies;
  hosts: Tallies;
  problems: MonitorProblem[];
  browser: MonitorProblem[];
}

function summed(data: DayFile): Past {
  const hours: Record<string, Stretch> = {};
  for (const slot of Object.keys(data.slots).map(Number).sort((a, b) => a - b)) add((hours[Math.floor(slot / 12)] ??= stretch()), data.slots[slot]!);
  const routes: Tallies = {};
  const hosts: Tallies = {};
  for (const tallies of Object.values(data.routes)) addTallies(routes, tallies);
  for (const tallies of Object.values(data.hosts)) addTallies(hosts, tallies);
  return { hours, routes, hosts, problems: data.problems, browser: data.browser };
}

const past = new Map<string, Past>();

const readDay = async (day: string): Promise<DayFile | null> => {
  if (day === today.day) return today.data;
  const text = await readFile(fileOf(day), "utf8").catch(() => null);
  return text == null ? null : parsed(() => text, emptyDay());
};

async function pastDay(day: string): Promise<Past | null> {
  if (day === today.day) return summed(today.data);
  if (!past.has(day)) {
    const data = await readDay(day);
    if (!data) return null;
    past.set(day, summed(data));
    if (past.size > KEEP_DAYS + 2) past.delete(past.keys().next().value!);
  }
  return past.get(day)!;
}

const pointOf = (at: number, sum: Stretch | undefined, step: number): MonitorPoint => {
  if (!sum?.m) {
    return { at, minutes: 0, requests: null, errors: null, refused: null, limited: null, p50: null, p95: null, views: null, events: null, online: null, cpu: null, machine: null, memory: null, memoryUsed: null, lag: null, osu: null, calls: null, callsFailed: null, toRead: null };
  }
  const time = (share: number) => {
    const ms = centile(sum.t, share);
    return ms == null ? null : Math.round(ms);
  };
  return {
    at,
    minutes: Math.min(sum.m, step / MINUTE),
    requests: sum.n,
    errors: sum.e5,
    refused: sum.e4,
    limited: sum.e429,
    p50: time(0.5),
    p95: time(0.95),
    views: sum.views,
    events: sum.events,
    online: sum.online,
    cpu: round(sum.cpu / sum.m),
    machine: round(sum.machine / sum.m),
    memory: sum.mem,
    memoryUsed: sum.used,
    lag: sum.lag,
    osu: round(sum.osu / sum.m),
    calls: sum.out,
    callsFailed: sum.outBad,
    toRead: sum.left,
  };
};

const listOf = (tallies: Tallies): MonitorTally[] =>
  Object.entries(tallies)
    .map(([key, tally]) => ({ key, count: tally.n, failed: tally.bad, avg: Math.round(tally.ms / tally.n), p95: Math.min(tally.max, Math.round(centile(tally.t, 0.95) ?? 0)), max: tally.max }))
    .sort((a, b) => b.count - a.count);

function joined(lists: MonitorProblem[][]): MonitorProblem[] {
  const found = new Map<string, MonitorProblem>();
  for (const problem of lists.flat()) {
    const key = `${problem.where}|${problem.message}`;
    const own = found.get(key);
    if (own) {
      own.count += problem.count;
      own.last = Math.max(own.last, problem.last);
    } else found.set(key, { ...problem });
  }
  return [...found.values()].sort((a, b) => b.last - a.last).slice(0, MAX_PROBLEMS);
}

/** What deserves a look, from the last quarter of an hour. */
export function alertsOf(recent: { sum: Stretch; hosts: Tallies }[], machine: { used: number; total: number; disk: { free: number; total: number } | null }): MonitorAlert[] {
  const alerts: MonitorAlert[] = [];
  const all = stretch();
  const hosts: Tallies = {};
  for (const minute of recent) {
    add(all, minute.sum);
    addTallies(hosts, minute.hosts);
  }
  const errors = all.n ? all.e5 / all.n : 0;
  if (all.e5 >= 5 && errors > 0.02) alerts.push({ key: "errors", level: errors > 0.1 ? "bad" : "warn", value: errors });
  const answers = Object.values(all.t).reduce((sum, value) => sum + value, 0);
  const middle = centile(all.t, 0.5) ?? 0;
  if (answers >= 20 && middle > 1000) alerts.push({ key: "slow", level: middle > 3000 ? "bad" : "warn", value: Math.round(middle) });
  const held = recent.filter((minute) => minute.sum.lag >= 500).length;
  if (held >= 3) alerts.push({ key: "lag", level: all.lag >= 3000 ? "bad" : "warn", value: all.lag });
  const memory = machine.total ? machine.used / machine.total : 0;
  if (memory > 0.9) alerts.push({ key: "memory", level: memory > 0.96 ? "bad" : "warn", value: memory });
  if (machine.disk?.total) {
    const full = 1 - machine.disk.free / machine.disk.total;
    if (full > 0.9) alerts.push({ key: "disk", level: full > 0.96 ? "bad" : "warn", value: full });
  }
  const pace = all.m ? all.osu / all.m : 0;
  if (pace > OSU_PACE) alerts.push({ key: "osu", level: pace > 2 * OSU_PACE ? "bad" : "warn", value: Math.round(pace) });
  for (const [name, tally] of Object.entries(hosts)) {
    if (tally.n >= 10 && tally.bad / tally.n >= 0.5) alerts.push({ key: "host", level: "warn", value: tally.bad / tally.n, name });
  }
  return alerts.sort((a, b) => Number(b.level === "bad") - Number(a.level === "bad"));
}

let folders: { at: number; list: { name: string; bytes: number; files: number }[] | null; job: Promise<void> | null } = { at: 0, list: null, job: null };

async function sizeOf(path: string): Promise<{ bytes: number; files: number }> {
  const total = { bytes: 0, files: 0 };
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  for (let from = 0; from < entries.length; from += 64) {
    const parts = await Promise.all(
      entries.slice(from, from + 64).map(async (entry) => {
        const full = join(path, entry.name);
        if (entry.isDirectory()) return sizeOf(full);
        const info = await stat(full).catch(() => null);
        return { bytes: info?.size ?? 0, files: info ? 1 : 0 };
      }),
    );
    for (const part of parts) {
      total.bytes += part.bytes;
      total.files += part.files;
    }
  }
  return total;
}

/** Measured at most every ten minutes, while nobody waits: there can be many files. */
function folderSizes(): typeof folders.list {
  if (!folders.job && Date.now() - folders.at > 10 * MINUTE) {
    folders.job = (async () => {
      const entries = await readdir(CACHE, { withFileTypes: true }).catch(() => []);
      const list = [];
      for (const entry of entries) if (entry.isDirectory()) list.push({ name: entry.name, ...(await sizeOf(join(CACHE, entry.name))) });
      folders = { at: Date.now(), list: list.sort((a, b) => b.bytes - a.bytes), job: null };
    })().catch(() => {
      folders = { ...folders, at: Date.now(), job: null };
    });
  }
  return folders.list;
}

const STEPS: Record<MonitorRange, number> = { "1h": MINUTE, "24h": SLOT, "7d": HOUR, "30d": 4 * HOUR, "90d": 24 * HOUR };
const DAYS: Partial<Record<MonitorRange, number>> = { "7d": 7, "30d": 30, "90d": 90 };

export async function readMonitor(range: MonitorRange): Promise<Omit<MonitorResponse, "state">> {
  const at = Date.now();
  const step = STEPS[range];
  const sums = new Map<number, Stretch>();
  const routes: Tallies = {};
  const hosts: Tallies = {};
  const problems: MonitorProblem[][] = [];
  const browser: MonitorProblem[][] = [];
  const put = (time: number, sum: Stretch) => {
    const start = Math.floor(time / step) * step;
    let own = sums.get(start);
    if (!own) sums.set(start, (own = stretch()));
    add(own, sum);
  };
  // The minute under way is left out: half a minute would look like a drop.
  const to = now.at;
  let from: number;

  if (range === "1h") {
    from = to - HOUR;
    for (const minute of minutes) {
      if (minute.at < from) continue;
      put(minute.at, minute.sum);
      addTallies(routes, minute.routes);
      addTallies(hosts, minute.hosts);
    }
    for (const day of new Set([dayOf(from), dayOf(at)])) {
      const data = await readDay(day);
      problems.push((data?.problems ?? []).filter((problem) => problem.last >= from));
      browser.push((data?.browser ?? []).filter((problem) => problem.last >= from));
    }
  } else if (range === "24h") {
    from = Math.floor((to - DAY) / SLOT + 1) * SLOT;
    for (const day of new Set([dayOf(from), dayOf(at)])) {
      const data = await readDay(day);
      if (!data) continue;
      const start = Date.parse(day);
      for (const slot of Object.keys(data.slots).map(Number).sort((a, b) => a - b)) if (start + slot * SLOT >= from) put(start + slot * SLOT, data.slots[slot]!);
      for (const [into, kept] of [[routes, data.routes], [hosts, data.hosts]] as const) {
        for (const [hour, tallies] of Object.entries(kept)) if (start + Number(hour) * HOUR > from - HOUR) addTallies(into, tallies);
      }
      problems.push(data.problems.filter((problem) => problem.last >= from));
      browser.push(data.browser.filter((problem) => problem.last >= from));
    }
  } else {
    // Whole days: the lists are kept by day.
    from = Date.parse(dayOf(at)) - (DAYS[range]! - 1) * DAY;
    for (let start = from; start <= at; start += DAY) {
      const data = await pastDay(dayOf(start));
      if (!data) continue;
      for (const [hour, sum] of Object.entries(data.hours)) put(start + Number(hour) * HOUR, sum);
      addTallies(routes, data.routes);
      addTallies(hosts, data.hosts);
      problems.push(data.problems);
      browser.push(data.browser);
    }
  }

  const points: MonitorPoint[] = [];
  const whole = stretch();
  let first: number | null = null;
  for (let start = Math.floor(from / step) * step; start < to; start += step) {
    const sum = sums.get(start);
    if (sum) {
      add(whole, sum);
      if (sum.m) first ??= start;
    }
    points.push(pointOf(start, sum, step));
  }
  // Before the first figure, nothing was measured: that is not time off. The first stretch may have begun half-way.
  const lived = first == null ? 0 : (to - (Math.min(first + step, to) - Math.min(step, sums.get(first)!.m * MINUTE))) / MINUTE;

  const disk = await statfs(CACHE).then(
    (info) => ({ free: info.bavail * info.bsize, total: info.blocks * info.bsize }),
    () => null,
  );
  const memory = process.memoryUsage();
  const total = os.totalmem();
  const used = total - os.freemem();
  const p50 = centile(whole.t, 0.5);
  const p95 = centile(whole.t, 0.95);
  return {
    at,
    range,
    step,
    points,
    routes: listOf(routes),
    hosts: listOf(hosts),
    problems: joined(problems),
    browserProblems: joined(browser),
    alerts: alertsOf(minutes.filter((minute) => minute.at >= now.at - 15 * MINUTE), { used, total, disk }),
    uptime: lived > 0 ? Math.min(1, whole.m / lived) : null,
    p50: p50 == null ? null : Math.round(p50),
    p95: p95 == null ? null : Math.round(p95),
    system: {
      startedAt: at - Math.round(process.uptime() * 1000),
      node: process.version,
      cpus: os.cpus().length,
      load: os.loadavg(),
      memory: { site: memory.rss, heap: memory.heapUsed, used, total },
      disk,
      folders: folderSizes(),
    },
  };
}

/** For tests: ends the minute under way at once. */
export const endMinute = (at?: number): void => closeMinute(gaugesNow, at);
