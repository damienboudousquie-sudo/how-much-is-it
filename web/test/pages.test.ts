import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscoverHit } from "@osu-pp/shared";
import { formatBpm, formatCount, formatPp, formatRate, formatStars, setNumberLocale } from "../src/format";
import { ticks } from "../src/History";
import { Kept } from "../src/kept";
import { addPage, updateShown } from "../src/results";
import { follow } from "../src/drag";
import { gradeOf, type GradedPlay } from "../src/player/grade";
import { parseOsu, timingAt } from "../src/player/osuFile";

const hit = (beatmapId: number, more: Partial<DiscoverHit> = {}): DiscoverHit => ({
  beatmapId, beatmapsetId: beatmapId, mode: "osu", title: "", artist: "", version: "", creator: "", status: "ranked", cover: null,
  stars: 5, pp: 300, lengthSeconds: 90, bpm: 180, ar: 9, mods: [], style: null, tags: [], farm: 50, estimated: false, ...more,
});

describe("the list of maps", () => {
  it("adds a page without showing a map twice", () => {
    const list = addPage([hit(1), hit(2, { mods: ["DT"] })], [hit(2), hit(2, { mods: ["DT"] }), hit(3)]);
    expect(list.map((item) => `${item.beatmapId}${item.mods.join("")}`)).toEqual(["1", "2DT", "2", "3"]);
  });

  it("keeps its order while the server is still reading maps", () => {
    const before = [hit(1), hit(2), hit(3)];
    const after = updateShown(before, [hit(3, { farm: 90, style: "stream" }), hit(1), hit(9)]);
    expect(after.map((item) => [item.beatmapId, item.farm, item.style])).toEqual([[1, 50, null], [2, 50, null], [3, 90, "stream"]]);
    // The cards that say the same thing are the same ones: they are not drawn again.
    expect(after[0]).toBe(before[0]);
  });
});

describe("answers kept in the tab", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("are dropped once old, or when there are too many", () => {
    const kept = new Kept<number>(1000, 2);
    kept.set("a", 1);
    expect(kept.get("a")).toBe(1);
    vi.advanceTimersByTime(1001);
    expect(kept.get("a")).toBeNull();
    kept.set("a", 1);
    kept.set("b", 2);
    kept.set("c", 3);
    expect([kept.get("a"), kept.get("b"), kept.get("c")]).toEqual([null, 2, 3]);
  });
});

describe("numbers", () => {
  it("are written in the language of the site, whichever came before", () => {
    setNumberLocale("en");
    expect([formatPp(1234.56), formatPp(1234.56, 2), formatStars(5), formatCount(97790), formatBpm(180.04), formatBpm(181.25), formatRate(1.5)]).toEqual(["1,235", "1,234.56", "5.00", "97,790", "180", "181.3", "1.50×"]);
    setNumberLocale("de");
    expect([formatPp(1234.56, 2), formatStars(5)]).toEqual(["1.234,56", "5,00"]);
    setNumberLocale("en");
  });

  it("are never the same twice on the side of a chart", () => {
    for (const [low, high] of [[4000, 4001.2], [1, 3], [10_000, 12_345], [7000.2, 7000.9]] as const) {
      const lines = ticks(low, high);
      expect(new Set(lines).size, `${low}-${high}`).toBe(lines.length);
    }
  });
});

describe("dragging", () => {
  it("stops when the pointer is let go, and when the browser takes it away", () => {
    for (const end of ["pointerup", "pointercancel"]) {
      const target = new EventTarget();
      vi.stubGlobal("window", target);
      const [moved, over] = [vi.fn(), vi.fn()];
      follow(moved, over);
      target.dispatchEvent(new Event("pointermove"));
      target.dispatchEvent(new Event(end));
      target.dispatchEvent(new Event("pointermove"));
      target.dispatchEvent(new Event("pointerup"));
      expect(moved, end).toHaveBeenCalledTimes(1);
      expect(over, end).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    }
  });
});

describe("grades", () => {
  const play = (more: Partial<GradedPlay>): GradedPlay => ({ mode: "osu", lazer: false, accuracy: 100, n300: 100, n100: 0, n50: 0, misses: 0, ...more });

  it("count the 300s on osu!stable, and go by the accuracy on osu!lazer", () => {
    // 94 % of 300s without a miss: S on stable, but 96 % of accuracy on lazer is an S too, and 94.9 % an A.
    expect(gradeOf(play({}))).toBe("SS");
    expect(gradeOf(play({ n300: 94, n100: 6, accuracy: 96 }))).toBe("S");
    expect(gradeOf(play({ n300: 94, n100: 5, misses: 1, accuracy: 95.7 }))).toBe("A");
    expect(gradeOf(play({ lazer: true, n300: 89, n100: 11, accuracy: 95 }))).toBe("S");
    expect(gradeOf(play({ lazer: true, n300: 94, n100: 5, misses: 1, accuracy: 95.7 }))).toBe("A");
    expect(gradeOf(play({ lazer: true, n300: 93, n100: 7, accuracy: 94.9 }))).toBe("A");
    expect(gradeOf(play({ lazer: true, accuracy: 69.9 }))).toBe("D");
  });

  it("exist in osu!catch and osu!mania too", () => {
    expect([100, 98.5, 98, 94, 90, 80].map((accuracy) => gradeOf(play({ mode: "catch", accuracy })))).toEqual(["SS", "S", "A", "B", "C", "D"]);
    expect(gradeOf(play({ mode: "catch", lazer: true, accuracy: 98 }))).toBe("S");
    expect([100, 96, 91, 81, 71, 60].map((accuracy) => gradeOf(play({ mode: "mania", accuracy })))).toEqual(["SS", "S", "A", "B", "C", "D"]);
  });
});

describe("maps made to break things", () => {
  const map = (timing: string[], objects: string[]) =>
    parseOsu(`osu file format v14\n\n[General]\nMode: 0\n\n[Difficulty]\nSliderMultiplier:1\nSliderTickRate:1\n\n[TimingPoints]\n${timing.join("\n")}\n\n[HitObjects]\n${objects.join("\n")}\n`);

  it("a tempo or a slider that is not a number does not spread", () => {
    const read = map(["0,500,4,2,1,60,1,0", "900,NaN,4,2,1,60,1,0", "950,NaN,4,2,1,60,0,0", "abc,1,1"], ["100,100,1000,2,0,L|200:100,1,100", "10,10,2000,2,0,L|20:10,99999999,abc", "x,1,3000,1,0", "256,192,4000,12,0,3000"]);
    expect(read.timing.length).toBe(3);
    expect(read.objects.map((o) => o.time)).toEqual([1000, 2000, 4000]);
    expect(read.objects[0]).toMatchObject({ slideTime: 500, endTime: 1500 });
    expect(read.objects[1]).toMatchObject({ slides: 9000, length: 0 });
    expect(read.objects[2]!.endTime).toBe(4000);
    expect(Number.isFinite(read.duration)).toBe(true);
  });

  it("three points almost in line are not a circle of a hundred million points", () => {
    const start = performance.now();
    const [o] = map(["0,500,4,2,1,60,1,0"], ["0,0,1000,2,0,P|100000:0|50000:0.0000005,1,100"]).objects;
    expect(o!.path.length).toBeLessThan(1100);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("the slider speed set at the same moment as a tempo counts, whatever their order", () => {
    for (const timing of [["0,500,4,2,1,60,1,0", "0,-50,4,2,1,60,0,0"], ["0,-50,4,2,1,60,0,0", "0,500,4,2,1,60,1,0"]]) {
      expect(map(timing, ["0,0,1000,2,0,L|200:0,1,200"]).objects[0]!.slideTime).toBe(500);
    }
    const timing = [0, 100, 100, 300].map((time) => ({ time, beatLength: 500, uninherited: true, sampleSet: 0, volume: 100 }));
    expect([-1, 0, 99, 100, 299, 300].map((time) => timingAt(timing, time))).toEqual([-1, 0, 0, 2, 2, 3]);
  });
});
