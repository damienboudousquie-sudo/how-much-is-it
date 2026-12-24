import { beforeEach, describe, expect, it, vi } from "vitest";

const found = vi.hoisted(() => ({ sets: [] as unknown[] }));
vi.mock("../src/osuApi", () => ({ searchBeatmaps: async () => found.sets, getBeatmapset: async () => null, pickBeatmap: () => null }));

import { picksAsked, picksFor } from "../src/discord/mapChoice";

const set = (beatmapsetId: number, title: string, creator: string, status: string, maps: [number, string, number, string?][]) => ({
  beatmapsetId, title, artist: "Artist", creator, status, cover: null,
  beatmaps: maps.map(([id, version, stars, mode]) => ({ id, version, stars, mode: mode ?? "osu", status })),
});

describe("a map asked by its title", () => {
  beforeEach(() => {
    found.sets = [
      set(1, "Yomi Yori", "Seni", "graveyard", Array.from({ length: 23 }, (_, i): [number, string, number] => [100 + i, `Diff ${i}`, i / 3])),
      set(2, "Yomi Yori Kikoyu, Koukoku no Tou to Honoo no Shoujo.", "DoKito", "ranked", [[200, "Kuroi Rakuen", 9.4], [201, "Hard", 3.5]]),
      set(3, "Something Else", "Nobody", "ranked", [[300, "Insane", 5]]),
      set(4, "Yomi Yori", "Drummer", "loved", [[400, "Oni", 6, "taiko"]]),
    ];
  });

  it("offers ranked maps first, the hardest first, and only what matches", async () => {
    const picks = await picksFor("yomi yori");
    expect(picks.slice(0, 3).map((item) => item.id)).toEqual([200, 201, 400]);
    expect(picks.some((item) => item.id === 300)).toBe(false);
    expect(picks.length).toBeLessThanOrEqual(25);
    expect(picks[3]!.stars).toBeGreaterThan(picks[4]!.stars);
  });

  it("reads the difficulty when it is typed, spaces left out, and the mode", async () => {
    expect((await picksFor("yomi yori kuroi rakuen")).map((item) => item.id)).toEqual([200]);
    expect((await picksFor("yomiyori")).some((item) => item.id === 200)).toBe(true);
    expect((await picksFor("yomi yori", "taiko")).map((item) => item.id)).toEqual([400]);
  });

  it("asks nothing for a link or a number", async () => {
    const asked = (map?: string) => ({ discordId: "1", channel: "1", guild: undefined, options: { map } });
    expect(await picksAsked(asked("https://osu.ppy.sh/b/1003"))).toBeNull();
    expect(await picksAsked(asked("1003"))).toBeNull();
    expect(await picksAsked(asked())).toBeNull();
    expect((await picksAsked(asked("yomi yori")))!.length).toBeGreaterThan(1);
  });
});
