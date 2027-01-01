import { describe, expect, it } from "vitest";
import { STATS_LISTS, type StatsDay, type StatsResponse } from "@osu-pp/shared";
import { buckets, change, csv, heat, measure, perHundred, scale, sinceMeasured, sinceStart, startOf, stops, timeMarks, total, trendStarts } from "../src/stats/figures";
import { formats } from "../src/stats/format";
import { wordsFor } from "../src/stats/words";

const day = (date: string, over: Partial<StatsDay> = {}): StatsDay => ({ day: date, visits: 10, views: 30, bounces: 4, seconds: 600, timed: 5, signedIn: 2, events: 20, loadMs: 5000, loads: 10, hours: Array(24).fill(1), viewHours: Array(24).fill(2), ...over });
const days = (count: number, last = "2026-12-31") => Array.from({ length: count }, (_, index) => day(new Date(Date.parse(last) - (count - 1 - index) * 86_400_000).toISOString().slice(0, 10)));

describe("the scale of a chart", () => {
  it("goes up by round steps to just above the highest value", () => {
    expect(scale(87)).toEqual([0, 25, 50, 75, 100]);
    expect(scale(1180)).toEqual([0, 500, 1000, 1500]);
    expect(scale(0.37, "share")).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
    expect(scale(290, "seconds")).toEqual([0, 120, 240, 360]);
    expect(scale(3912, "megabytes")).toEqual([0, 1024, 2048, 3072, 4096]);
  });

  it("never writes the same whole number twice, nor an empty scale", () => {
    for (let max = 0; max < 60; max++) {
      const values = scale(max);
      expect(values.every(Number.isInteger)).toBe(true);
      expect(values[values.length - 1]).toBeGreaterThanOrEqual(Math.max(1, max));
      expect(values.length).toBeLessThanOrEqual(6);
    }
  });
});

describe("the times under a chart", () => {
  const every = (step: number, count: number, from = startOf("2026-12-30", 7)) => Array.from({ length: count }, (_, index) => from + index * step);

  it("fits the room there is, whatever the step", () => {
    for (const [step, count] of [[60_000, 60], [300_000, 288], [3_600_000, 168], [14_400_000, 180], [43_200_000, 180], [86_400_000, 30], [86_400_000, 90], [7 * 86_400_000, 53]] as const) {
      for (const room of [4, 8, 16]) {
        const marks = timeMarks(every(step, count), room);
        expect(marks.length, `${step} × ${count} in ${room}`).toBeGreaterThan(1);
        expect(marks.length, `${step} × ${count} in ${room}`).toBeLessThanOrEqual(room + 1);
      }
    }
  });

  it("names midnight by its day", () => {
    const at = every(3_600_000, 24);
    const midnight = timeMarks(at, 12).find((mark) => mark.kind === "day");
    expect(new Date(at[midnight!.index]!).getHours()).toBe(0);
  });
});

describe("figures over several days", () => {
  it("works averages out from the sums, not from other averages", () => {
    const two = total([day("2026-12-30", { visits: 1, views: 1 }), day("2026-12-31", { visits: 9, views: 99 })]);
    expect(measure("perVisit", two)).toBe(10);
    expect(measure("bounce", total([]))).toBeNull();
  });

  it("counts weeks back from today, the first one may be shorter", () => {
    const weeks = buckets(days(30), "visits", "week", null);
    expect(weeks.map((week) => week.value)).toEqual([20, 70, 70, 70, 70]);
    expect(weeks[4]).toMatchObject({ from: "2026-12-25", to: "2026-12-31" });
  });

  it("leaves the hours to come empty, and those never counted", () => {
    const hours = buckets([day("2026-12-30", { viewHours: null }), day("2026-12-31")], "views", "hour", 9);
    expect(hours).toHaveLength(48);
    expect(hours.slice(0, 24).every((hour) => hour.value === null)).toBe(true);
    expect(hours.slice(24).filter((hour) => hour.value !== null)).toHaveLength(10);
  });

  it("averages each hour of the week over the days that had it", () => {
    const rows = heat(days(8), "visits", 9);
    // Thursday 31 December is there twice, but today stops at 9.
    expect(rows[3]![9]).toBe(1);
    expect(rows[3]![10]).toBe(1);
    const one = heat([day("2026-12-31")], "visits", 9);
    expect(one[3]![9]).toBe(1);
    expect(one[3]![10]).toBeNull();
    expect(one[0]![0]).toBeNull();
  });

  it("compares and brings back to 100 visits", () => {
    expect(change(12, 10)).toBeCloseTo(0.2);
    expect(change(12, 0)).toBeNull();
    expect(change(null, 10)).toBeNull();
    expect(perHundred([5, 20], days(2), 1)).toEqual([50, 200]);
    expect(perHundred([5, 70], days(9), 7)).toEqual([25, 100]);
    expect(trendStarts(days(9), 2, 7)).toEqual(["2026-12-23", "2026-12-25"]);
  });

  it("knows a stop from the time before the first figure", () => {
    expect(stops([{ minutes: 0 }, { minutes: 5 }, { minutes: 0 }, { minutes: 5 }])).toEqual([false, false, true, false]);
    expect(stops([{ minutes: 0 }])).toEqual([false]);
  });
});

describe("a site younger than the period", () => {
  const none = { visits: 0, views: 0, events: 0, bounces: 0, seconds: 0, timed: 0, signedIn: 0, loadMs: 0, loads: 0 };
  const young = (span: number, lived: number, trendDays: number): StatsResponse => {
    const all = days(span).map((one, index) => (index < span - lived ? { ...one, ...none } : one));
    const row = { key: "search", value: 5, before: 3, trend: Array.from({ length: Math.ceil(span / trendDays) }, (_, index) => index) };
    return { span, trendDays, days: all, before: all, lists: { events: [row] }, maps: [row] } as unknown as StatsResponse;
  };

  it("starts at the first visitors, curves and days alike", () => {
    const month = sinceStart(young(30, 12, 1));
    expect(month.days).toHaveLength(12);
    expect(month.lists.events[0]!.trend).toEqual([18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
    // The period before was hardly lived: nothing to compare with.
    expect(month.before).toEqual([]);
    expect(month.lists.events[0]!.before).toBe(0);
    const year = sinceStart(young(365, 30, 7));
    expect(year.days).toHaveLength(30);
    expect(year.maps[0]!.trend).toEqual([48, 49, 50, 51, 52]);
    expect(buckets(year.days, "visits", "week", null)).toHaveLength(5);
  });

  it("keeps a week to look at, and everything when all was lived", () => {
    expect(sinceStart(young(30, 2, 1)).days).toHaveLength(7);
    expect(sinceStart(young(30, 0, 1)).days).toHaveLength(7);
    const full = young(30, 30, 1);
    expect(sinceStart(full)).toBe(full);
    expect(full.lists.events[0]!.before).toBe(3);
    const today = young(1, 1, 1);
    expect(sinceStart(today)).toBe(today);
    expect(sinceStart(young(1, 0, 1)).days).toHaveLength(1);
  });

  it("does the same for the server's figures", () => {
    const points = (off: number, on: number) => [...Array(off).fill({ minutes: 0 }), ...Array(on).fill({ minutes: 1 })];
    expect(sinceMeasured(points(200, 88))).toHaveLength(88);
    expect(sinceMeasured(points(287, 1))).toHaveLength(12);
    expect(sinceMeasured(points(0, 60))).toHaveLength(60);
    expect(sinceMeasured(points(60, 0))).toHaveLength(60);
  });
});

describe("the file to download", () => {
  it("keeps commas, quotes and would-be formulas as text", () => {
    expect(csv([["a", 1, null], ['say "hi", you', "=SUM(A1)", -2]])).toBe('a,1,\n"say ""hi"", you",\'=SUM(A1),-2');
  });

  it("lets no cell start a formula, whatever the spreadsheet cuts at", () => {
    for (const text of ["promo;=1+1", "promo\t=1+1", "promo\n=1+1", "promo\r\n=1+1", " =1+1", "\t@A1", "\r-1+1", "＝1+1", ";=1+1", "x\";=1+1"])
      for (const cut of [/[;\n\r]/, /[\t\n\r]/, /[\n\r]/])
        for (const cell of csv([["list", text, 3], [text, 1]]).split(cut)) expect(cell, JSON.stringify(text)).not.toMatch(/^[\s"]*[=+\-@＝＋－＠]/);
  });
});

describe("the words of the page", () => {
  it("writes times and sizes the same way everywhere", () => {
    const f = formats("fr");
    expect(f.seconds(299)).toBe("4 min 59");
    expect(f.seconds(60)).toBe("1 min");
    expect(f.ms(840)).toBe("840 ms");
    expect(f.ms(1240)).toBe("1,2 s");
    expect(f.megabytes(4096)).toBe("4 Go");
    expect(f.long(3 * 86_400_000 + 4 * 3_600_000)).toBe("3 j 4 h");
    expect(f.share(0.034)).toBe("3,4 %");
    expect(f.month(startOf("2026-09-26", 7))).toBe("sept.");
    expect(f.month(startOf("2027-01-02", 7))).toBe("janv. 2027");
  });

  it("names every list in both languages", () => {
    for (const lang of ["fr", "en", "ja"]) for (const list of STATS_LISTS) expect(wordsFor(lang).lists[list], `${lang} ${list}`).toBeTruthy();
    expect(Object.keys(wordsFor("fr").events).sort()).toEqual(Object.keys(wordsFor("en").events).sort());
    expect(Object.keys(wordsFor("fr").pages).sort()).toEqual(Object.keys(wordsFor("en").pages).sort());
  });
});
