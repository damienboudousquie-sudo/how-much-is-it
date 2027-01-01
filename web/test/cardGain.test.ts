import { describe, expect, it } from "vitest";
import { ppGain, WORTH_ACCS, type WorthMap } from "@osu-pp/shared";
import { ssGain, ssPp } from "../src/worthStore";

// The best play is at 390 pp, none at 400.
const top = Array.from({ length: 100 }, (_, i) => ({ beatmapId: i + 1, pp: 390 - i }));
const gainFor = (beatmapId: number, pp: number) => ppGain(top, beatmapId, pp);
const map: WorthMap = { beatmapId: 1000, mods: [], rate: null, stars: 6, objects: 800, pp: [WORTH_ACCS.map((accuracy) => 418 - (100 - accuracy) * 30)] };

describe("the green gain of a map card", () => {
  it("is the one of the exact SS pp, not of the ones the list came with", () => {
    const { gain, late } = ssGain({ beatmapId: 1000, pp: 399 }, ssPp(map), true, gainFor);
    expect(late).toBe(false);
    expect(gain).toBe(gainFor(1000, 418));
    // Never under what a lesser score brings on the last line of the same card.
    expect(gain).toBeGreaterThan(gainFor(1000, 418 - 60));
  });

  it("waits for the exact pp, unless they cannot be calculated", () => {
    expect(ssGain({ beatmapId: 1000, pp: 399 }, ssPp(undefined), true, gainFor)).toEqual({ gain: gainFor(1000, 399), late: true });
    expect(ssGain({ beatmapId: 1000, pp: 399 }, ssPp(null), true, gainFor)).toEqual({ gain: gainFor(1000, 399), late: false });
  });

  it("is the one the suggestions bring in another mode, and nothing elsewhere", () => {
    expect(ssGain({ beatmapId: 1000, pp: 399, gain: 12 }, ssPp(map), false, gainFor)).toEqual({ gain: 12, late: false });
    expect(ssGain({ beatmapId: 1000, pp: 399 }, ssPp(map), false, gainFor).gain).toBe(0);
  });
});
