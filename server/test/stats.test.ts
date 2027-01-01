import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return root.dir;
  },
}));

const load = () => import("../src/stats");

beforeEach(() => {
  root.dir = mkdtempSync(join(tmpdir(), "hmi-stats-"));
  mkdirSync(join(root.dir, "cache", "stats"), { recursive: true });
  vi.resetModules();
});

/** A day of ten visitors, as the files have them. */
const day = (over: object = {}) => ({
  views: 30,
  visitors: ["aaaa000000000001", "aaaa000000000002", "aaaa000000000003", "aaaa000000000004"],
  perVisitor: { aaaa000000000001: 1, aaaa000000000002: 2, aaaa000000000003: 5, aaaa000000000004: 22 },
  seconds: { aaaa000000000001: 5, aaaa000000000002: 100, aaaa000000000003: 3600 },
  countries: { FR: 3, US: 1 },
  sources: { direct: 4 },
  referrers: {},
  campaigns: {},
  pages: { beatmap: 20, "maps:osu": 10 },
  langs: { fr: 4 },
  browserLangs: { fr: 4 },
  browsers: { Chrome: 4 },
  systems: { Windows: 4 },
  devices: { desktop: 4 },
  screens: { "1920–2559": 4 },
  hours: Array.from({ length: 24 }, (_, hour) => (hour < 4 ? 1 : 0)),
  signedIn: 2,
  maps: { 100: { title: "A - B [C]", n: 12 } },
  events: { search: 8 },
  loadMs: { sum: 4000, n: 4 },
  ...over,
});
const save = async (back: number, data: object) => {
  const { dayBefore } = await load();
  writeFileSync(join(root.dir, "cache", "stats", `${dayBefore(back)}.json`), JSON.stringify(data));
};

const hit = (ip: string, path: string) => ({ body: { path, w: 1920, bl: "fr-FR", ref: "https://osu.ppy.sh/community", load: 500, title: "A - B [C]" }, ip, userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130", country: "FR", lang: "fr", host: "how-much-is-it.com", signedIn: false });

describe("the owner's visit figures", () => {
  it("adds up days exactly, with the period before beside them", async () => {
    await save(1, day());
    await save(2, day({ viewHours: Array(24).fill(1), bot: { map: 3 } }));
    await save(8, day({ events: { search: 4 }, countries: { FR: 4 } }));
    const { readStats } = await load();
    const stats = await readStats(7);
    expect(stats.days).toHaveLength(7);
    expect(stats.before).toHaveLength(7);
    expect(stats.days[5]).toMatchObject({ visits: 4, views: 30, bounces: 1, seconds: 3705, timed: 3, signedIn: 2, events: 8, loadMs: 4000, loads: 4, viewHours: null });
    expect(stats.days[4]!.viewHours).toEqual(Array(24).fill(1));
    expect(stats.days[0]).toMatchObject({ visits: 0, views: 0 });
    expect(stats.lists.events).toEqual([{ key: "search", value: 16, before: 4, trend: [0, 0, 0, 0, 8, 8, 0] }]);
    expect(stats.lists.countries).toEqual([
      { key: "FR", value: 6, before: 4, trend: [0, 0, 0, 0, 3, 3, 0] },
      { key: "US", value: 2, before: 0, trend: [0, 0, 0, 0, 1, 1, 0] },
    ]);
    expect(stats.lists.bot).toMatchObject([{ key: "map", value: 3 }]);
    expect(stats.maps).toEqual([{ key: "100", id: 100, title: "A - B [C]", value: 24, before: 12, trend: [0, 0, 0, 0, 12, 12, 0] }]);
    expect(stats.lengths).toEqual([2, 0, 0, 2, 0, 0, 2]);
    expect(stats.depths).toEqual([2, 2, 2, 0, 0, 2]);
    // The same again once the days gone by are kept in memory.
    expect(await readStats(7)).toEqual(stats);
  });

  it("never sends anything about one visitor", async () => {
    await save(1, day());
    const { readStats, recordHit } = await load();
    await recordHit(hit("203.0.113.9", "/b/100"));
    const text = JSON.stringify(await readStats(30));
    expect(text).not.toContain("aaaa0000");
    expect(text).not.toContain("203.0.113.9");
  });

  it("counts a visit as it happens: pages, hours, where they are", async () => {
    const { countHere, onlineNow, readStats, recordEvent, recordHit } = await load();
    await recordHit(hit("203.0.113.9", "/b/100"));
    await recordHit(hit("203.0.113.9", "/"));
    await recordHit(hit("203.0.113.10", "/random"));
    await recordEvent({ ...hit("203.0.113.9", ""), body: { name: "search" } });
    // Only the server says that a sign-in went through.
    await recordEvent({ ...hit("203.0.113.9", ""), body: { name: "login_done" } });
    await countHere("events", "login_done");
    await countHere("bot", "map");
    const stats = await readStats(1);
    expect(stats.days).toMatchObject([{ visits: 2, views: 3, bounces: 1, events: 2 }]);
    expect(stats.days[0]!.viewHours!.reduce((a, b) => a + b)).toBe(3);
    expect(stats.days[0]!.hours.reduce((a, b) => a + b)).toBe(2);
    expect(stats.online).toBe(2);
    expect(onlineNow()).toBe(2);
    expect(stats.onlinePages).toEqual(expect.arrayContaining([{ key: "maps:osu", value: 1 }, { key: "random", value: 1 }]));
    expect(stats.lists.events).toEqual(expect.arrayContaining([{ key: "login_done", value: 1, before: 0, trend: [] }]));
    expect(stats.lists.bot).toEqual([{ key: "map", value: 1, before: 0, trend: [] }]);
  });

  it("compares today with yesterday at the same time", async () => {
    const { shareByNow } = await load();
    const noon = Date.parse("2026-06-10T10:00:00Z"); // 12:00 in Paris
    expect(shareByNow(Array(24).fill(1), noon)).toBeCloseTo(0.5, 5);
    expect(shareByNow(Array.from({ length: 24 }, (_, hour) => (hour < 12 ? 2 : 0)), noon)).toBe(1);
    expect(shareByNow(Array.from({ length: 24 }, (_, hour) => (hour === 12 ? 4 : 0)), noon + 15 * 60_000)).toBeCloseTo(0.25, 5);
    // Nobody that day: the clock alone decides.
    expect(shareByNow(Array(24).fill(0), noon)).toBeCloseTo(0.5, 5);
  });

  it("goes week by week past three months, whole weeks back from today", async () => {
    await save(1, day());
    await save(7, day());
    const { readStats } = await load();
    const stats = await readStats(365);
    expect(stats.trendDays).toBe(7);
    const { trend } = stats.lists.events[0]!;
    expect(trend).toHaveLength(53);
    expect(trend.slice(-2)).toEqual([8, 8]);
    expect(stats.days).toHaveLength(365);
    expect((await readStats(Number.NaN)).span).toBe(30);
    expect((await readStats(99999)).span).toBe(365);
  });
});
