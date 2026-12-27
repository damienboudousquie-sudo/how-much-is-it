import { describe, expect, it } from "vitest";
import { accuracyFor, bestAccuracy, ppForGain, ppGain, usualAccuracy, WORTH_ACCS, worthKey, worthPp, type TopPlay, type WorthMap } from "@osu-pp/shared";
import { readWanted } from "../src/worth";

/** 300 pp for an SS, 4 pp less per 1 % lost, 40 pp less per miss. */
const map: WorthMap = {
  beatmapId: 1,
  mods: [],
  rate: null,
  stars: 6,
  objects: 500,
  pp: [0, 1, 2, 3].map((misses) => WORTH_ACCS.map((accuracy) => 300 - (100 - accuracy) * 4 - misses * 40)),
};
const play = (beatmapId: number, pp: number, accuracy = 98): TopPlay => ({ beatmapId, pp, accuracy, mods: [] });
const top = Array.from({ length: 100 }, (_, i) => play(1000 + i, 290 - i));

describe("is it worth it?", () => {
  it("reads the pp between two accuracies of the grid", () => {
    expect(worthPp(map, 100, 0)).toBe(300);
    expect(worthPp(map, 97.5, 0)).toBeCloseTo(290, 5);
    expect(worthPp(map, 98, 1)).toBeCloseTo(252, 5);
    // Under 90 %, the last known value.
    expect(worthPp(map, 40, 0)).toBe(260);
  });

  it("knows that a miss makes the best accuracies impossible", () => {
    expect(bestAccuracy(map, 0)).toBe(100);
    expect(bestAccuracy(map, 1)).toBe(99.8);
    expect(bestAccuracy({ objects: 0 }, 1)).toBe(0);
    expect(worthPp(map, 100, 1)).toBeNull();
  });

  it("finds the smallest accuracy that gives enough pp", () => {
    for (const misses of [0, 1, 2, 3]) {
      for (const pp of [150, 230, 251.3, 281, 299]) {
        const accuracy = accuracyFor(map, misses, pp);
        if (accuracy == null) {
          expect(worthPp(map, bestAccuracy(map, misses), misses)!).toBeLessThan(pp);
          continue;
        }
        expect(worthPp(map, accuracy, misses)!).toBeGreaterThanOrEqual(pp);
        if (accuracy > 90) expect(worthPp(map, accuracy - 0.1, misses)!).toBeLessThan(pp);
      }
    }
    expect(accuracyFor(map, 0, 301)).toBeNull();
    expect(accuracyFor(map, 0, 100)).toBe(90);
    expect(accuracyFor({ ...map, objects: 5 }, 3, 1)).toBeNull();
  });

  it("finds the pp a map must give to gain something, an old score on it included", () => {
    const pp = ppForGain(top, 1, 1);
    expect(ppGain(top, 1, pp)).toBeGreaterThanOrEqual(1);
    expect(ppGain(top, 1, pp - 0.2)).toBeLessThan(1);
    // Already 290 pp on that map: only a better score counts.
    expect(ppForGain(top, 1000, 1)).toBeGreaterThan(290);
  });

  it("takes the middle accuracy of the best plays as the usual one", () => {
    expect(usualAccuracy([])).toBeNull();
    expect(usualAccuracy([97, 98, 99, 96, 95.04].map((accuracy, i) => play(i, 300 - i, accuracy)))).toBe(97);
    // The 51st play and the next ones do not count.
    expect(usualAccuracy([...Array.from({ length: 50 }, (_, i) => play(i, 300, 98.44)), ...Array.from({ length: 50 }, (_, i) => play(100 + i, 100, 91))])).toBe(98.4);
  });

  it("names a map and its mods the same way whatever their order", () => {
    expect(worthKey(5, ["DT", "HD"])).toBe("5-HDDT");
    expect(worthKey(5, ["HD", "NC"])).toBe("5-HDDT");
    expect(worthKey(5, [])).toBe("5-NM");
    expect(worthKey(5, ["DT"], 1.3)).toBe("5-DT-1.3");
  });

  it("reads the maps asked for, and nothing else", () => {
    expect(readWanted("129891-HDDT,53-NM,7-DT-1.3,8-DT-1.5")).toEqual([
      { beatmapId: 129891, mods: ["HD", "DT"], rate: null },
      { beatmapId: 53, mods: [], rate: null },
      { beatmapId: 7, mods: ["DT"], rate: 1.3 },
      { beatmapId: 8, mods: ["DT"], rate: null },
    ]);
    for (const bad of [undefined, "", "abc", "1", "0-NM", "1-H", "1-HDD", "1-hd", "1-DT-9", "1-DT-0.1", Array.from({ length: 21 }, (_, i) => `${i + 1}-NM`).join(",")]) {
      expect(() => readWanted(bad), String(bad)).toThrow();
    }
  });
});
