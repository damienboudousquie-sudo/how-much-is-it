import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareWorth, worthReady } from "../src/worthStore";

const map = (beatmapId: number) => ({ beatmapId, mode: "osu" as const, mods: ["HD"] });
const maps = (from: number, count: number) => Array.from({ length: count }, (_, index) => map(from + index));

/** The maps asked for, one list per request; `late`: those the server has not finished yet, once each. */
let asked: number[][];
let late: Set<number>;

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  late = new Set();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("fetch", async (address: string) => {
    const ids = new URL(address, "http://site").searchParams.get("maps")!.split(",").map((name) => Number(name.split("-")[0]));
    asked.push(ids);
    const missing = ids.filter((id) => late.delete(id));
    const answer = { missing, maps: ids.filter((id) => !missing.includes(id)).map((beatmapId) => ({ beatmapId, mods: ["HD"], rate: null, stars: 6, objects: 500, pp: [] })) };
    return new Response(JSON.stringify(answer), { headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("pp of the maps behind \"Show more\"", () => {
  it("are here before the maps are shown, twenty per request", async () => {
    const giveUp = prepareWorth(maps(100, 30));
    expect(worthReady(map(100))).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked.map((ids) => ids.length)).toEqual([20, 10]);
    expect(maps(100, 30).every(worthReady)).toBe(true);
    giveUp();
  });

  it("are asked for again when the server had not finished", async () => {
    late = new Set([201]);
    const giveUp = prepareWorth(maps(200, 3));
    await vi.advanceTimersByTimeAsync(700);
    expect(maps(200, 3).map(worthReady)).toEqual([true, false, true]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked).toEqual([[200, 201, 202], [201]]);
    expect(worthReady(map(201))).toBe(true);
    giveUp();
  });

  it("are left alone when the visitor moves on, unless another list wants them", async () => {
    const first = prepareWorth(maps(300, 4));
    const second = prepareWorth(maps(302, 4));
    first();
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked).toEqual([[302, 303, 304, 305]]);
    second();
    prepareWorth(maps(302, 4))();
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked).toHaveLength(1);
  });
});
