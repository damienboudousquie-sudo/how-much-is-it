import { describe, expect, it } from "vitest";
import { fits, targetOf, type Target } from "../src/random";

const target: Target = { pp: 300, stars: 6, length: 100, bpm: 180, style: "jump" };
const map = { pp: 290, stars: 6.1, lengthSeconds: 110, bpm: 185 };

describe("random maps at the player's level", () => {
  it("counts a choke on a much harder map for what was really scored", () => {
    const info = { pp: 600, stars: 8, length: 90, bpm: 200 };
    const choke = targetOf({ pp: 276, stars: 8, mods: [] }, info, "stream");
    expect(choke.pp).toBeCloseTo(300, 5);
    expect(choke.stars!).toBeLessThan(6.5);
    // A clean score is worth the map itself, never more.
    expect(targetOf({ pp: 600, stars: 8, mods: [] }, info, "stream")).toMatchObject({ pp: 600, stars: 8, length: 90, bpm: 200 });
  });

  it("does without the map's file, except for its stars once there are mods", () => {
    expect(targetOf({ pp: 276, stars: 6, mods: [] }, null, null)).toMatchObject({ stars: 6, length: null });
    expect(targetOf({ pp: 276, stars: 4, mods: ["DT"] }, null, null).stars).toBeNull();
  });

  it("keeps maps of the same level, type, speed and length", () => {
    expect(fits(map, "jump", target, 0)).toBe(true);
    expect(fits({ ...map, pp: 340 }, "jump", target, 0)).toBe(false);
    expect(fits({ ...map, stars: 7 }, "jump", target, 2)).toBe(false);
    expect(fits(map, "stream", target, 0)).toBe(false);
    expect(fits({ ...map, lengthSeconds: 400 }, "jump", target, 0)).toBe(false);
    expect(fits({ ...map, bpm: 260 }, "jump", target, 0)).toBe(false);
  });

  it("lets go of the length and speed first, then of the type, never of the level", () => {
    expect(fits({ ...map, lengthSeconds: 400, bpm: 260 }, "jump", target, 1)).toBe(true);
    expect(fits(map, "stream", target, 1)).toBe(false);
    expect(fits(map, "stream", target, 2)).toBe(true);
    expect(fits({ ...map, pp: 150 }, "jump", target, 2)).toBe(false);
  });
});
