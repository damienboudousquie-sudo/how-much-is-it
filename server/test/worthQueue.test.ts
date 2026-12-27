import { beforeEach, describe, expect, it, vi } from "vitest";

const started: number[] = [];
let release: (() => void)[] = [];
vi.mock("../src/pp", () => ({
  calculateGrid: vi.fn((beatmapId: number) => {
    started.push(beatmapId);
    return new Promise((resolve) => release.push(() => resolve({ beatmapId, mods: [], rate: null, stars: 5, objects: 100, pp: [] })));
  }),
}));

const maps = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ beatmapId: from + i, mods: [], rate: null }));
const flush = async () => {
  for (let i = 0; i < 400; i += 1) {
    release.splice(0).forEach((go) => go());
    await vi.advanceTimersByTimeAsync(1);
  }
};

describe("maps waiting to be calculated", () => {
  let worth: typeof import("../src/worth");
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    started.length = 0;
    release = [];
    worth = await import("../src/worth");
  });

  /** Asks without waiting for more than the time a request gets. */
  async function ask(visitor: string, wanted: ReturnType<typeof maps>) {
    const answer = worth.worthOf("osu", wanted, visitor);
    await vi.advanceTimersByTimeAsync(1600);
    return answer;
  }

  it("keeps a visitor to a few maps on their way, and says the others are missing", async () => {
    for (let i = 0; i < 20; i += 1) expect((await ask("flood", maps(1 + i * 20, 20))).missing).toHaveLength(20);
    expect(worth.onTheirWay()).toBe(worth.MAX_EACH);
    // Somebody else still gets a place.
    await ask("person", maps(9000, 10));
    expect(worth.onTheirWay()).toBe(worth.MAX_EACH + 10);
  });

  it("never holds more than a fixed number of maps, whoever asks", async () => {
    for (let i = 0; i < 40; i += 1) await ask(`visitor ${i}`, maps(1 + i * 20, 20));
    expect(worth.onTheirWay()).toBeLessThanOrEqual(worth.MAX_ALL);
  });

  it("counts the maps, not the requests, within a minute", async () => {
    for (let i = 0; i < 40; i += 1) {
      const answer = worth.worthOf("osu", maps(1 + i * 20, 20), "patient");
      await flush();
      await answer;
    }
    expect(started.length).toBe(240);
  });

  it("drops the maps nobody asks for any more, and calculates them when asked again", async () => {
    await ask("gone", maps(1, 20));
    expect(started).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(20_000);
    await flush();
    expect(started).toHaveLength(6);
    expect(worth.onTheirWay()).toBe(0);
    const again = worth.worthOf("osu", maps(1, 20), "gone");
    await flush();
    expect((await again).maps).toHaveLength(20);
  });

  it("goes on with the maps the page keeps asking for", async () => {
    await ask("here", maps(1, 20));
    for (let i = 0; i < 12; i += 1) await ask("here", maps(1, 20));
    const last = worth.worthOf("osu", maps(1, 20), "here");
    await flush();
    expect((await last).maps).toHaveLength(20);
    expect(started).toHaveLength(20);
  });
});
