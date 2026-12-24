import { describe, expect, it } from "vitest";
import { lifeOf } from "../src/player/health";
import type { Judged } from "../src/player/judge";
import type { OsuMap } from "../src/player/osuFile";

/** 200 circles, two a second, with a break of ten seconds in the middle. */
const objects = Array.from({ length: 200 }, (_, i) => ({ time: 1000 + i * 500 + (i >= 100 ? 10_000 : 0), endTime: 1000 + i * 500 + (i >= 100 ? 10_000 : 0) }));
const map = { objects, breaks: [[51_000, 60_500]] } as unknown as OsuMap;
const played = (mark: (i: number) => number) => ({ notes: objects.map((o, i) => ({ at: o.time, mark: mark(i), parts: [] })) }) as unknown as Judged;
const lowest = (line: [number, number][]) => Math.min(...line.map(([, life]) => life));

describe("the health bar of a replay that does not hold it", () => {
  it("stays high on a perfect play, lower with a harder HP", () => {
    const easy = lifeOf(map, played(() => 300), 2);
    const hard = lifeOf(map, played(() => 300), 8);
    expect(lowest(easy)).toBeGreaterThan(0.8);
    expect(lowest(hard)).toBeGreaterThan(0.4);
    expect(lowest(hard)).toBeLessThan(lowest(easy));
    expect(Math.max(...hard.map(([, life]) => life))).toBeLessThanOrEqual(1);
  });

  it("drops with misses, comes back, and never empties", () => {
    const line = lifeOf(map, played((i) => (i >= 40 && i < 46 ? 0 : 300)), 6);
    const at = (time: number) => line.filter(([t]) => t <= time).at(-1)![1];
    expect(at(1000 + 46 * 500)).toBeLessThan(at(1000 + 39 * 500) - 0.3);
    expect(at(1000 + 90 * 500)).toBeGreaterThan(at(1000 + 46 * 500));
    expect(lowest(lifeOf(map, played(() => 0), 6))).toBeCloseTo(0.02, 5);
  });

  it("does not drain during a break", () => {
    const line = lifeOf(map, played(() => 300), 8);
    const before = line.filter(([t]) => t < 51_000).at(-1)![1];
    const after = line.find(([t]) => t > 60_500)![1];
    expect(before - after).toBeLessThan(0.25);
  });

  it("has nothing to say about an empty map", () => {
    expect(lifeOf({ objects: [], breaks: [] } as unknown as OsuMap, { notes: [] } as unknown as Judged, 5)).toEqual([]);
  });
});
