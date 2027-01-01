import type { StatsDay, StatsResponse } from "@osu-pp/shared";

/** The sums and scales behind the owner's charts: no drawing here. */

export type Metric = "visits" | "views" | "events" | "perVisit" | "time" | "bounce" | "signedIn" | "load";
export type Grain = "hour" | "day" | "week";
/** What a figure counts, for round values on the axis. */
export type Unit = "count" | "decimal" | "share" | "seconds" | "ms" | "megabytes";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* ---------- scales ---------- */

const SECONDS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];

/** Round values from 0 to just above `max`. */
export function scale(max: number, unit: Unit = "count", count = 4): number[] {
  if (unit === "megabytes") {
    // Doubling, so that the gigabytes are round too.
    const step = 2 ** Math.ceil(Math.log2(Math.max(max, 4) / (count + 0.5)));
    return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, index) => index * step);
  }
  const least = unit === "count" || unit === "ms" ? 1 : unit === "seconds" ? 4 : unit === "share" ? 0.01 : 0.1;
  const raw = Math.max(max, least) / count;
  let step: number;
  if (unit === "seconds") step = SECONDS.find((value) => value >= raw * 0.999) ?? Math.ceil(raw / 3600) * 3600;
  else {
    const power = 10 ** Math.floor(Math.log10(raw));
    step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((value) => value >= raw * 0.999) ?? raw;
    // Visitors and pages are whole: a step under 1 would write the same number twice.
    if (unit === "count" || unit === "ms") step = step < 1 ? 1 : step === 2.5 ? 3 : step;
  }
  const top = Math.ceil(Math.max(max, least) / step - 1e-9);
  return Array.from({ length: top + 1 }, (_, index) => Number((index * step).toPrecision(12)));
}

export interface TimeMark {
  index: number;
  kind: "hour" | "day" | "month";
}

/** Where to write the time under a chart: round hours, then days, then months, `room` labels at most. */
export function timeMarks(at: readonly number[], room: number): TimeMark[] {
  if (at.length < 2) return at.map((_, index) => ({ index, kind: "day" }));
  const step = at[1]! - at[0]!;
  const local = at.map((time) => {
    const date = new Date(time);
    return { minutes: date.getHours() * 60 + date.getMinutes(), day: Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY), month: date.getFullYear() * 12 + date.getMonth() };
  });
  const fits = (marks: TimeMark[]) => marks.length > 1 && marks.length <= Math.max(2, room);
  if (step < DAY - HOUR) {
    for (const every of [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720]) {
      if (every * MINUTE < step) continue;
      const marks = local.flatMap((time, index): TimeMark[] => (time.minutes % every === 0 ? [{ index, kind: time.minutes === 0 ? "day" : "hour" }] : []));
      if (fits(marks)) return marks;
    }
  }
  // The first point of each day: with a point every four hours, none may fall on midnight.
  const starts = local.flatMap((time, index) => (index === 0 ? (step >= DAY - HOUR || time.minutes === 0 ? [index] : []) : time.day !== local[index - 1]!.day ? [index] : []));
  const last = local[local.length - 1]!.day;
  if (step < 2 * DAY) {
    for (const every of [1, 2, 3, 7, 14]) {
      const marks = starts.filter((index) => (last - local[index]!.day) % every === 0).map((index): TimeMark => ({ index, kind: "day" }));
      if (fits(marks)) return marks;
    }
  }
  const months = starts.filter((index) => index > 0 && local[index]!.month !== local[index - 1]!.month);
  for (const every of [1, 2, 3, 6]) {
    const marks = months.filter((index) => local[index]!.month % every === 0).map((index): TimeMark => ({ index, kind: "month" }));
    if (fits(marks)) return marks;
  }
  const gap = Math.max(1, Math.ceil(at.length / Math.max(2, room)));
  return at.flatMap((_, index): TimeMark[] => ((at.length - 1 - index) % gap === 0 ? [{ index, kind: "day" }] : []));
}

/* ---------- visits ---------- */

type Sums = Pick<StatsDay, "visits" | "views" | "bounces" | "seconds" | "timed" | "signedIn" | "events" | "loadMs" | "loads">;
const SUMS = ["visits", "views", "bounces", "seconds", "timed", "signedIn", "events", "loadMs", "loads"] as const;

const none = (): Sums => ({ visits: 0, views: 0, bounces: 0, seconds: 0, timed: 0, signedIn: 0, events: 0, loadMs: 0, loads: 0 });

export function total(days: readonly Sums[]): Sums {
  const sums = none();
  for (const day of days) for (const key of SUMS) sums[key] += day[key];
  return sums;
}

const ratio = (part: number, whole: number) => (whole ? part / whole : null);

/** A figure worked out from sums, so that a week's average is not the average of its days. */
export function measure(metric: Metric, sums: Sums): number | null {
  switch (metric) {
    case "visits":
    case "views":
    case "events":
      return sums[metric];
    case "perVisit":
      return ratio(sums.views, sums.visits);
    case "time":
      return ratio(sums.seconds, sums.timed);
    case "bounce":
      return ratio(sums.bounces, sums.visits);
    case "signedIn":
      return ratio(sums.signedIn, sums.visits);
    case "load":
      return ratio(sums.loadMs, sums.loads);
  }
}

export const UNITS: Record<Metric, Unit> = { visits: "count", views: "count", events: "count", perVisit: "decimal", time: "seconds", bounce: "share", signedIn: "share", load: "ms" };
/** Counted by hour too; the other figures are only known by day. */
export const BY_HOUR = ["visits", "views"] as const;
export const byHour = (metric: Metric): metric is (typeof BY_HOUR)[number] => metric === "visits" || metric === "views";

export const startOf = (day: string, hour = 0): number => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date!, hour).getTime();
};

/** The hour it is for the server, which counts its days in Paris time. */
export const parisHour = (now = Date.now()): number => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(now));

export interface Bucket {
  at: number;
  /** First and last day in it. */
  from: string;
  to: string;
  value: number | null;
}

/**
 * The days as the chart shows them. Weeks are counted back from the last day, so that the
 * period before lines up. `hour` is the one it is now: hours to come are not zeros.
 */
export function buckets(days: readonly StatsDay[], metric: Metric, grain: Grain, hour: number | null): Bucket[] {
  if (grain === "hour" && byHour(metric)) {
    return days.flatMap((day, index) => {
      const hours = metric === "visits" ? day.hours : day.viewHours;
      const end = hour != null && index === days.length - 1 ? hour : 23;
      return Array.from({ length: 24 }, (_, h): Bucket => ({ at: startOf(day.day, h), from: day.day, to: day.day, value: h > end ? null : (hours?.[h] ?? null) }));
    });
  }
  if (grain !== "week") return days.map((day) => ({ at: startOf(day.day), from: day.day, to: day.day, value: measure(metric, day) }));
  const weeks: Bucket[] = [];
  for (let end = days.length; end > 0; end -= 7) {
    const week = days.slice(Math.max(0, end - 7), end);
    weeks.unshift({ at: startOf(week[0]!.day), from: week[0]!.day, to: week[week.length - 1]!.day, value: measure(metric, total(week)) });
  }
  return weeks;
}

/**
 * From the first day with visitors: before that there was no site, and its zeros would spoil averages and curves.
 * For the same reason, nothing is compared with a period the site only lived a part of.
 */
export function sinceStart(stats: StatsResponse): StatsResponse {
  const lived = (day: StatsDay) => day.visits > 0 || day.views > 0;
  const first = stats.days.findIndex(lived);
  const begun = stats.before.findIndex(lived);
  const whole = begun >= 0 && begun <= stats.before.length / 10;
  const kept = Math.max(Math.min(7, stats.days.length), first < 0 ? 0 : stats.days.length - first);
  if (kept === stats.days.length && whole) return stats;
  const columns = Math.ceil(kept / stats.trendDays);
  const cut = <T extends { before: number; trend: number[] }>(rows: T[]): T[] => rows.map((row) => ({ ...row, before: whole ? row.before : 0, trend: row.trend.slice(-columns) }));
  return { ...stats, days: stats.days.slice(-kept), before: whole ? stats.before : [], lists: Object.fromEntries(Object.entries(stats.lists).map(([list, rows]) => [list, cut(rows)])) as StatsResponse["lists"], maps: cut(stats.maps) };
}

/** The same for the server: from its first figure. */
export function sinceMeasured<T extends { minutes: number }>(points: T[]): T[] {
  const first = points.findIndex((point) => point.minutes > 0);
  return first <= 0 ? points : points.slice(Math.min(first, Math.max(0, points.length - 12)));
}

/** Average by weekday (Monday first) and hour, over the days where hours were counted. Null: never lived. */
export function heat(days: readonly StatsDay[], metric: "visits" | "views", hour: number): (number | null)[][] {
  const sums = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ sum: 0, n: 0 })));
  days.forEach((day, index) => {
    const hours = metric === "visits" ? day.hours : day.viewHours;
    if (!hours) return;
    const weekday = (new Date(`${day.day}T12:00:00Z`).getUTCDay() + 6) % 7;
    const end = index === days.length - 1 ? hour : 23;
    for (let h = 0; h <= end; h++) {
      sums[weekday]![h]!.sum += hours[h] ?? 0;
      sums[weekday]![h]!.n += 1;
    }
  });
  return sums.map((row) => row.map(({ sum, n }) => (n ? sum / n : null)));
}

/** Change from the period before, as a share. Null when there is nothing to compare with. */
export function change(now: number | null, before: number | null): number | null {
  if (now == null || !before) return null;
  const share = (now - before) / before;
  return Number.isFinite(share) ? share : null;
}

/** A list's days, per 100 visits of the same days: more visitors alone must not look like more use. */
export function perHundred(trend: readonly number[], days: readonly StatsDay[], trendDays: number): (number | null)[] {
  return trend.map((value, index) => {
    const end = days.length - (trend.length - 1 - index) * trendDays;
    const visits = days.slice(Math.max(0, end - trendDays), end).reduce((sum, day) => sum + day.visits, 0);
    return visits ? (value / visits) * 100 : null;
  });
}

/** First day of each column of a list's trend. */
export const trendStarts = (days: readonly StatsDay[], columns: number, trendDays: number): string[] =>
  Array.from({ length: columns }, (_, index) => days[Math.max(0, days.length - (columns - index) * trendDays)]!.day);

export const sum = (values: readonly (number | null)[]): number => values.reduce<number>((all, value) => all + (value ?? 0), 0);
export const highest = (values: readonly (number | null)[]): number | null => values.reduce<number | null>((most, value) => (value == null ? most : Math.max(most ?? value, value)), null);
export const latest = (values: readonly (number | null)[]): number | null => {
  for (let index = values.length - 1; index >= 0; index--) if (values[index] != null) return values[index]!;
  return null;
};
export function average(values: readonly (number | null)[]): number | null {
  const known = values.filter((value): value is number => value != null);
  return known.length ? sum(known) / known.length : null;
}

/** When the server was off: not measured, after a moment that was. */
export function stops(points: readonly { minutes: number }[]): boolean[] {
  const first = points.findIndex((point) => point.minutes > 0);
  return points.map((point, index) => first >= 0 && index > first && point.minutes === 0);
}

/**
 * One line per row, ready for a spreadsheet: a cell never starts a formula.
 * A spreadsheet set to French cuts at semicolons, not commas: what could open a second cell goes too.
 */
export function csv(rows: readonly (readonly (string | number | null)[])[]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const text = cell == null ? "" : String(cell).replace(/;/g, ",").replace(/\s+/g, " ");
          const safe = typeof cell === "string" && /^\s*[=+\-@＝＋－＠]/.test(text) ? `'${text}` : text;
          return /[",]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
        })
        .join(","),
    )
    .join("\n");
}
