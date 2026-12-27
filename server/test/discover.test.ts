import { describe, expect, it, vi } from "vitest";
import { emptyRanges, type DiscoverRequest, type PatternProfile } from "@osu-pp/shared";

const state = vi.hoisted(() => ({ maps: [] as unknown[], loads: 0, partial: false, read: new Set<number>() }));
const profile = { v: 3, objects: 500, bpm: 180, streamShare: 0, burstShare: 0, doubleShare: 0, longestStream: 0, streamSpacing: 0, jumpShare: 0.8, jumpSpacing: 6, speedShare: 0, sliderShare: 0.2, irregularShare: 0, rhythmEntropy: 1, svChanges: 0, drain: 100 } satisfies PatternProfile;

vi.mock("../src/ppDb", () => ({
  coverFor: () => null,
  loadTextMaps: async () => [],
  loadRangeMaps: async () => {
    state.loads += 1;
    return { maps: state.maps, limitedFrom: null, loaded: state.maps.length, expected: state.maps.length, complete: true, partial: state.partial };
  },
}));
vi.mock("../src/patternStore", () => ({
  getProfile: (id: number) => (state.read.has(id) ? profile : undefined),
  analyzeNow: async (ids: number[]) => void ids.forEach((id) => state.read.add(id)),
  analyzeLater: () => undefined,
  forgetProfile: () => undefined,
  rememberProfile: () => null,
}));
vi.mock("../src/stars", () => ({ withOfficialStars: async (hits: unknown) => hits }));

const map = (id: number) => ({ beatmapId: id, beatmapsetId: id, title: `m${id}`, artist: "a", creator: "c", version: "Insane", stars: 5 + (id % 97) / 50, pp: 200 + (id % 100), lengthSeconds: 90 + (id % 120), bpm: 180, ar: 9, mods: "NM", guess: null, hint: 0 });
const ask = (extra: Partial<DiscoverRequest> = {}): DiscoverRequest => ({
  query: "", mode: "osu", styles: [], mods: { EZ: "off", HD: "off", HR: "off", DT: "off", HT: "off", FL: "off" }, ppMin: 200, ppMax: 300, offset: 0, sort: [{ key: "farm", dir: "desc" }], ranges: emptyRanges(), ...extra,
});

describe("search by pp", () => {
  it("gives every map once over the pages, sorted once for all of them", async () => {
    const { discover } = await import("../src/service");
    state.maps = Array.from({ length: 2000 }, (_, index) => map(index + 1));
    state.maps.forEach((item) => state.read.add((item as { beatmapId: number }).beatmapId));
    state.loads = 0;
    const ids: number[] = [];
    const farms: number[] = [];
    for (let offset = 0, more = true; more; ) {
      const page = await discover(ask({ offset }));
      for (const hit of page.results) {
        ids.push(hit.beatmapId);
        farms.push(hit.farm);
        expect(hit).toMatchObject({ style: "jump", estimated: false });
      }
      offset = page.nextOffset;
      more = page.hasMore;
      expect(page.total).toBe(2000);
    }
    expect(new Set(ids).size).toBe(2000);
    expect(farms).toEqual([...farms].sort((a, b) => b - a));
    // Once for the first page, then only past what is kept.
    expect(state.loads).toBeLessThan(12);
  });

  it("does not keep a list the mirror gave only a part of", async () => {
    const { discover } = await import("../src/service");
    state.maps = Array.from({ length: 300 }, (_, index) => map(index + 1));
    state.loads = 0;
    state.partial = true;
    expect((await discover(ask({ ppMin: 202 }))).total).toBe(294);
    state.partial = false;
    state.maps = Array.from({ length: 900 }, (_, index) => map(index + 1));
    expect((await discover(ask({ ppMin: 202 }))).total).toBe(882);
    expect(state.loads).toBe(2);
  });

  it("does not keep a list whose maps are not all read", async () => {
    const { discover } = await import("../src/service");
    state.maps = Array.from({ length: 500 }, (_, index) => map(10_000 + index));
    state.loads = 0;
    await discover(ask({ ppMin: 201 }));
    await discover(ask({ ppMin: 201 }));
    expect(state.loads).toBe(2);
  });

  it("takes in the whole catalogue at once", async () => {
    const { discover } = await import("../src/service");
    state.maps = Array.from({ length: 250_000 }, (_, index) => map(100_000 + index));
    const page = await discover(ask({ ppMin: 199, sort: [{ key: "pp", dir: "desc" }] }));
    expect(page.total).toBe(250_000);
  });
});
