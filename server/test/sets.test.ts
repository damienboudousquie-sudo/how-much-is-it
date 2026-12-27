import { describe, expect, it, vi } from "vitest";
import type { DiscoverHit } from "@osu-pp/shared";

const state = vi.hoisted(() => ({ asked: [] as number[][], slow: false }));
vi.mock("../src/stars", () => ({ withOfficialStars: async (hits: DiscoverHit[]) => hits.map((hit) => ({ ...hit, stars: 6.5 })) }));
vi.mock("../src/mapMeta", () => ({
  mapInfos: async (ids: number[]) => {
    state.asked.push(ids);
    if (state.slow) await new Promise(() => undefined);
    return new Map(ids.filter((id) => id !== 3).map((id) => [id, { id, setId: id * 10 }]));
  },
}));

import { completed, withSets } from "../src/sets";

const hit = (beatmapId: number, beatmapsetId: number | null) => ({ beatmapId, beatmapsetId, cover: beatmapsetId ? "own" : null, stars: 5, mods: [] }) as unknown as DiscoverHit;

describe("maps the lists give without their set", () => {
  it("get their set and their picture from osu!, asked only for them", async () => {
    const list = await completed([hit(1, 7), hit(2, null), hit(3, null)]);
    expect(state.asked).toEqual([[2, 3]]);
    expect(list.map((item) => [item.beatmapsetId, item.stars])).toEqual([[7, 6.5], [20, 6.5], [null, 6.5]]);
    expect(list.map((item) => item.cover)).toEqual(["own", "https://assets.ppy.sh/beatmaps/20/covers/card.jpg", null]);
    state.asked.length = 0;
    await completed([hit(1, 7)]);
    expect(state.asked).toEqual([]);
  });

  it("do not hold the list back", async () => {
    state.slow = true;
    const start = Date.now();
    expect((await withSets([hit(2, null)], 50))[0]!.beatmapsetId).toBeNull();
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
