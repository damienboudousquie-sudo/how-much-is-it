import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const FIELDS = [
  "objects", "bpm", "streamShare", "burstShare", "doubleShare", "longestStream", "streamSpacing", "jumpShare",
  "jumpSpacing", "speedShare", "sliderShare", "irregularShare", "rhythmEntropy", "svChanges", "drain",
];
/** A row with only what the tests look at: the BPM, the objects for how dense it is, and the share of jumps. */
const row = (id: number, bpm: number, objects = 400, jumps = 0.8) => [id, objects, bpm, 0, 0, 0, 0, 0, jumps, 5, 0, 0.3, 0, 1.5, 0, 100];

/** Every 1/4 is a full jump, on a song written at 89 BPM. */
function wideSlowMap(): string {
  const step = 60_000 / 178 / 2;
  const circles = Array.from({ length: 300 }, (_, index) => `${index % 2 ? 450 : 60},${index % 4 < 2 ? 80 : 300},${Math.round(1000 + index * step)},1,0,0:0:0:0:`);
  return ["osu file format v14", "[General]", "Mode: 0", "[Difficulty]", "CircleSize:4", "SliderMultiplier:1.4", "[TimingPoints]", `0,${60_000 / 89},4,2,0,100,1,0`, "[HitObjects]", ...circles].join("\n");
}

const files = new Map<number, string | Error>();
const asked: number[] = [];
/** When the sources of the files are ready again. */
let backAt = 0;

/** A fresh server on its own folder. */
async function start(seed: object, own?: object) {
  const root = mkdtempSync(join(tmpdir(), "patterns-"));
  mkdirSync(join(root, "data"));
  mkdirSync(join(root, "cache"));
  writeFileSync(join(root, "data", "patterns-seed.json.gz"), gzipSync(JSON.stringify(seed)));
  if (own) writeFileSync(join(root, "cache", "patterns-v3.json.gz"), gzipSync(JSON.stringify(own)));
  vi.resetModules();
  vi.doMock("../src/env", () => ({ repoRoot: root }));
  vi.doMock("../src/beatmapCache", () => ({
    fetchBeatmapText: async (id: number) => {
      asked.push(id);
      if (Date.now() < backAt) throw new (await import("../src/errors")).AppError("rate_limited", "wait", 429);
      const file = files.get(id);
      if (typeof file === "string") return file;
      // Imported here: the store under test has its own copy of the class.
      throw file ?? new (await import("../src/errors")).AppError("not_found", "gone", 404);
    },
    sourcesBackAt: () => backAt,
  }));
  return import("../src/patternStore");
}

beforeEach(() => {
  files.clear();
  asked.length = 0;
  backAt = 0;
});

describe("when the sources of the files ask for a rest", () => {
  it("leaves them alone, then reads every map that was waiting", async () => {
    const store = await start({ v: 3, fields: FIELDS, rows: [] });
    const ids = Array.from({ length: 60 }, (_, index) => 100 + index);
    for (const id of ids) files.set(id, wideSlowMap());
    backAt = Date.now() + 2500;
    store.analyzeEventually(ids);
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Those already on their way, and no other.
    expect(asked.length).toBeLessThanOrEqual(16);
    // A search does not wait for what cannot come in time.
    const before = Date.now();
    expect(await store.analyzeNow([500, 501], 1000)).toBe(2);
    expect(Date.now() - before).toBeLessThan(500);
    files.set(500, wideSlowMap());
    await vi.waitFor(() => expect(ids.every((id) => store.getProfile(id))).toBe(true), { timeout: 4000 });
    expect(store.getProfile(500)?.bpm).toBe(178);
  });
});

describe("maps read before the last change", () => {
  const seed = { v: 3, fields: FIELDS, rows: [row(1, 89, 200), row(2, 180), row(3, 120, 900), [4, 0]] };

  it("reads the slow ones again, densest first, and keeps their old type meanwhile", async () => {
    files.set(1, wideSlowMap());
    const store = await start(seed);
    expect(store.getProfile(1)?.bpm).toBe(89);
    expect(store.staleCount()).toBe(2);
    expect(store.analyzeStale()).toBe(2);
    await vi.waitFor(() => expect(store.staleCount()).toBe(0));
    expect(asked).toEqual([3, 1]);
    expect(store.getProfile(1)?.bpm).toBe(178);
    expect(store.getProfile(1)?.jumpShare).toBeGreaterThan(0.9);
    // Gone from osu! since: what was known stays.
    expect(store.getProfile(3)?.bpm).toBe(120);
    expect(store.analyzeStale()).toBe(0);
  });

  it("does not start over after a restart", async () => {
    files.set(1, wideSlowMap());
    const store = await start(seed);
    store.rememberProfile(1, wideSlowMap());
    expect(store.staleCount()).toBe(1);
    const saved = JSON.parse(gunzipSync(await store.exportPacked()).toString("utf8"));
    const again = await start(seed, saved);
    expect(again.getProfile(1)?.bpm).toBe(178);
    expect(again.staleCount()).toBe(1);
    expect(again.analyzeStale()).toBe(1);
    await vi.waitFor(() => expect(again.staleCount()).toBe(0));
    expect(asked).toEqual([3]);
  });

  it("tries again later when the download failed", async () => {
    files.set(1, new Error("network"));
    files.set(3, new Error("network"));
    const store = await start(seed);
    store.analyzeStale();
    await vi.waitFor(() => expect(asked.length).toBe(2));
    await vi.waitFor(() => expect(store.scanBacklog()).toBe(0));
    expect(store.staleCount()).toBe(2);
    expect(store.getProfile(1)?.bpm).toBe(89);
    expect(store.analyzeStale()).toBe(2);
  });

  it("reads again the maps that may be Tech or Alt, not the jump maps nor the easy ones", async () => {
    const store = await start({ v: 3, rev: 2, stale: [], fields: FIELDS, rows: [row(1, 180, 400, 0.2), row(2, 180, 400, 0.8), row(3, 180, 150, 0.2)] });
    files.set(1, wideSlowMap());
    // Not measured yet is not the same as none.
    expect(store.getProfile(1)?.cutShare).toBeUndefined();
    expect(store.staleCount()).toBe(1);
    const saved = JSON.parse(gunzipSync(await store.exportPacked()).toString("utf8"));
    const again = await start({ v: 3, rev: 2, fields: FIELDS, rows: [] }, saved);
    expect(again.getProfile(1)?.cutShare).toBeUndefined();
    expect(again.getProfile(1)?.drain).toBe(100);
    expect(again.analyzeStale()).toBe(1);
    await vi.waitFor(() => expect(again.staleCount()).toBe(0));
    expect(asked).toEqual([1]);
    expect(again.getProfile(1)?.cutShare).toBeTypeOf("number");
    expect(again.getProfile(1)?.flowShare).toBeTypeOf("number");
  });

  it("leaves files written since alone", async () => {
    const store = await start({ v: 3, rev: 2, stale: [], fields: FIELDS, rows: [row(1, 89), row(2, 180)] });
    expect(store.staleCount()).toBe(0);
    expect(store.getProfile(1)?.bpm).toBe(89);
  });
});
