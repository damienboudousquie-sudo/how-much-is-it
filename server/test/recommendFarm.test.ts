import { describe, expect, it, vi } from "vitest";
import type { DiscoverHit, DiscoverRequest, PatternProfile, TopPlay, UserProfile } from "@osu-pp/shared";

const top = Array.from({ length: 100 }, (_, i) => ({ beatmapId: i + 1, pp: 400 - i * 0.2, accuracy: 98, mods: [], misses: 0 })) as unknown as TopPlay[];
const stream: PatternProfile = {
  v: 3, objects: 1400, bpm: 180, streamShare: 0.5, burstShare: 0.3, doubleShare: 0.01, longestStream: 40, streamSpacing: 1.2, jumpShare: 0.1, jumpSpacing: 5, speedShare: 0,
  sliderShare: 0.2, irregularShare: 0, rhythmEntropy: 1.3, svChanges: 5, drain: 200, chainSpacing: 1.1, cutShare: 0, kickShare: 0.02, speedChange: 0.25, flowShare: 0.56,
};
const tech: PatternProfile = { ...stream, doubleShare: 0.07, svChanges: 40, cutShare: 0.05, kickShare: 0.2, flowShare: 0.35 };
const state = vi.hoisted(() => ({ techTop: false, hits: [] as unknown[] }));

vi.mock("../src/account", () => ({ playerData: async () => null }));
vi.mock("../src/neighbors", () => ({ neighbourScores: () => new Map(), comboKey: () => "NM" }));
vi.mock("../src/patternStore", () => ({ getProfile: () => (state.techTop ? tech : stream) }));
vi.mock("../src/pp", () => ({
  calculatePlay: async (input: { beatmapId: number }) => ({ score: { pp: input.beatmapId <= 100 ? 400 - input.beatmapId * 0.2 : 420 }, stats: { bpm: 180, lengthSeconds: 200, stars: 6, ar: 9 } }),
}));
vi.mock("../src/service", () => ({
  discover: async (input: DiscoverRequest) => ({
    results: (state.hits as DiscoverHit[]).filter((hit) => hit.pp >= input.ppMin && hit.pp <= input.ppMax),
    hasMore: false,
    nextOffset: 0,
    catalog: null,
  }),
}));

const hit = (beatmapId: number, farm: number, tags: string[]) =>
  ({ beatmapId, beatmapsetId: beatmapId, mode: "osu", mods: [], pp: 420, stars: 6, lengthSeconds: 200, bpm: 180, farm, creator: `c${beatmapId}`, title: "t", artist: "a", version: "v", style: "stream", tags }) as unknown as DiscoverHit;

/** How often the maps with an id from 2000 on come out, over many refreshes. */
async function shareOfSecond(): Promise<number> {
  const { recommendFor } = await import("../src/recommend");
  let second = 0;
  let all = 0;
  for (let turn = 0; turn < 60; turn += 1) {
    const answer = await recommendFor({ profile: { id: 7 } as UserProfile, top, marks: {}, mode: "osu", ranks: [] }, new Set(), 10);
    all += answer.results.length;
    second += answer.results.filter((item) => item.beatmapId >= 2000).length;
  }
  expect(all).toBe(600);
  return second / all;
}

describe("maps for you", () => {
  it("shows a map with a low farm value much less often", async () => {
    state.techTop = false;
    state.hits = [...Array.from({ length: 15 }, (_, i) => hit(1000 + i, 90, [])), ...Array.from({ length: 15 }, (_, i) => hit(2000 + i, 30, []))];
    expect(await shareOfSecond()).toBeLessThan(0.4);
  });

  it("keeps tech streams for the players who have some in their top", async () => {
    state.hits = [...Array.from({ length: 15 }, (_, i) => hit(1000 + i, 70, [])), ...Array.from({ length: 15 }, (_, i) => hit(2000 + i, 70, ["tech"]))];
    state.techTop = false;
    const plain = await shareOfSecond();
    state.techTop = true;
    const same = await shareOfSecond();
    expect(plain).toBeLessThan(0.35);
    expect(same).toBeGreaterThan(plain + 0.08);
  });
});
