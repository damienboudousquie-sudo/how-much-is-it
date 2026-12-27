import { beforeEach, describe, expect, it, vi } from "vitest";

/** Files that take long to come, except for the first one. */
const slow = 4000;
let quick = 1;
const top = Array.from({ length: 5 }, (_, i) => ({ beatmapId: i + 1, pp: 300, accuracy: 98, mods: [], title: `Top ${i}`, version: "Extra" }));
const deleted: ((userId: number) => void)[] = [];

vi.mock("../src/account", () => ({
  onDelete: (job: (userId: number) => void) => deleted.push(job),
  playerData: vi.fn(async () => ({ profile: { id: 7 }, mode: "osu", top, marks: {} })),
}));
vi.mock("../src/mapStyle", () => ({ getProfileStyle: () => ({ main: "jump", tags: [] }) }));
vi.mock("../src/patternStore", () => ({ analyzeNow: async () => 0 }));
vi.mock("../src/stars", () => ({ withOfficialStars: async (hits: unknown) => hits }));
vi.mock("../src/ppDb", () => ({
  coverFor: () => null,
  loadRangeMaps: async () => ({ maps: Array.from({ length: 40 }, (_, i) => ({ beatmapId: 100 + i, beatmapsetId: i, title: `Map ${i}`, artist: "", creator: "", version: "", pp: 320, stars: 6, lengthSeconds: 100, bpm: 180 })) }),
}));
vi.mock("../src/recommend", () => ({
  comboOf: () => [],
  listFor: () => ({ mods: [], factor: 1, rate: 1 }),
  ssInfo: async (beatmapId: number) => {
    if (beatmapId >= 100 && quick-- <= 0) await new Promise((resolve) => setTimeout(resolve, slow));
    return { pp: 320, stars: 6, length: 100, bpm: 180, ar: 9 };
  },
}));

describe("random draws that take their time", () => {
  let random: typeof import("../src/random");
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    quick = 1;
    random = await import("../src/random");
  });
  const ask = async (skip: number[] = []) => {
    const answer = random.randomMaps("sid", new Set(skip));
    await vi.advanceTimersByTimeAsync(1600);
    return (await answer).picks.map((pick) => pick.hit.beatmapId);
  };

  it("are there for the next request instead of being lost", async () => {
    const first = await ask();
    expect(first).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    const next = await ask(first);
    expect(next.length).toBeGreaterThanOrEqual(4);
    expect(next).not.toContain(first[0]);
    expect(new Set(next).size).toBe(next.length);
  });

  it("are forgotten with the account", async () => {
    const first = await ask();
    await vi.advanceTimersByTimeAsync(5000);
    for (const job of deleted) job(7);
    quick = 1;
    expect(await ask(first)).toHaveLength(1);
  });
});
