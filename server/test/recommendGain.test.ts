import { describe, expect, it, vi } from "vitest";
import { ppGain, type DiscoverHit, type TopPlay, type UserProfile } from "@osu-pp/shared";

/** SS pp of the maps: the player gets 80 % of it on those of their top. */
const SHARE = 0.8;
const top = Array.from({ length: 100 }, (_, i) => ({ beatmapId: i + 1, pp: 390 - i, accuracy: 96, mods: [], misses: 2 })) as unknown as TopPlay[];
const ssOf = (id: number) => (id <= 100 ? top[id - 1]!.pp / SHARE : 400 + (id % 20));

vi.mock("../src/account", () => ({ playerData: async () => null }));
vi.mock("../src/neighbors", () => ({ neighbourScores: () => new Map(), comboKey: () => "NM" }));
vi.mock("../src/patternStore", () => ({ getProfile: () => undefined }));
vi.mock("../src/pp", () => ({
  calculatePlay: async (input: { beatmapId: number; accuracy: number }) => ({
    score: { pp: ssOf(input.beatmapId) * (input.accuracy === 100 ? 1 : 0.95) },
    stats: { bpm: 180, lengthSeconds: 100, stars: 6, ar: 9 },
  }),
}));
vi.mock("../src/service", () => ({
  discover: async () => ({
    // The catalogue lags behind: its pp are not ours.
    results: Array.from({ length: 40 }, (_, i) => ({ beatmapId: 1000 + i, beatmapsetId: 1000 + i, mode: "taiko", mods: [], pp: 405, stars: 6, lengthSeconds: 100, bpm: 180, farm: 60, creator: "c", title: "t", artist: "a", version: "v" }) as unknown as DiscoverHit),
    hasMore: false,
    nextOffset: 0,
    catalog: null,
  }),
}));

describe("maps for you", () => {
  it("shows the gain that goes with the pp of the card", async () => {
    const { recommendFor } = await import("../src/recommend");
    const answer = await recommendFor({ profile: { id: 7 } as UserProfile, top, marks: {}, mode: "taiko", ranks: [] });
    expect(answer.ratio).toBeCloseTo(SHARE, 2);
    expect(answer.results.length).toBeGreaterThan(10);
    for (const hit of answer.results) {
      expect(hit.pp).toBe(ssOf(hit.beatmapId));
      expect(hit.gain).toBe(ppGain(top, hit.beatmapId, hit.pp));
      // No play at 400 yet: such a map brings far more than one pp.
      expect(hit.gain).toBeGreaterThan(20);
    }
  });
});
