import { createHash } from "node:crypto";
import { modRate, sanitizeMods, scoreMods, worthMods, type Mode, type TopPlay } from "@osu-pp/shared";
import { Performance, type PerformanceArgs } from "rosu-pp-js";
import { beforeAll, describe, expect, it } from "vitest";
import { openBeatmap, primeBeatmap } from "../src/beatmapCache";
import { toPlay } from "../src/discord/scores";
import { calculateFullCombo, calculateHits, calculatePlay } from "../src/pp";
import { parseReplay } from "../src/replay";
import { fullComboOf } from "../src/profile";

/** The pp of a real score: nothing osu! takes into account may get lost on the way to the calculator. */

const ID = { osu: 9001, mania: 9002, taiko: 9003 };
const CIRCLES = 240;

/** Circles and sliders (or notes and long notes) one after the other, far enough apart to give some pp. */
function map(mode: number): Uint8Array {
  const lines: string[] = [];
  for (let i = 0; i < CIRCLES; i++) {
    const at = 1000 + i * 170;
    if (mode === 3) {
      const x = [64, 192, 320, 448][(i * 3) % 4]!;
      lines.push(i % 3 === 0 ? `${x},192,${at},128,0,${at + 150}:0:0:0:0:` : `${x},192,${at},1,0,0:0:0:0:`);
    } else {
      const [x, y] = [i % 2 ? 420 : 90, 60 + ((i * 67) % 260)];
      lines.push(mode === 0 && i % 6 === 0 ? `${x},${y},${at},2,0,L|${x + 40}:${y},1,40` : `${x},${y},${at},1,${mode === 1 && i % 3 === 0 ? 8 : 0},0:0:0:0:`);
    }
  }
  return new TextEncoder().encode(
    `osu file format v14\n\n[General]\nMode: ${mode}\n\n[Metadata]\nTitle:Test\nArtist:Test\nCreator:Test\nVersion:${mode}\n\n[Difficulty]\nHPDrainRate:5\nCircleSize:4\nOverallDifficulty:8\nApproachRate:9\nSliderMultiplier:1.6\nSliderTickRate:1\n\n[TimingPoints]\n0,340,4,2,1,60,1,0\n\n[HitObjects]\n${lines.join("\n")}\n`,
  );
}

/** What the calculator itself answers when it is told everything. */
function told(mode: Mode, id: number, args: PerformanceArgs): number {
  const perf = new Performance(args);
  const attrs = perf.calculate(openBeatmap(id, mode));
  const { pp } = attrs;
  attrs.free();
  perf.free();
  return pp;
}
const named = (...mods: string[]) => mods.map((acronym) => ({ acronym }));

beforeAll(() => {
  primeBeatmap(ID.osu, map(0));
  primeBeatmap(ID.mania, map(3));
  primeBeatmap(ID.taiko, map(1));
});

describe("mods of a real score", () => {
  it("keeps every mod that changes the pp", () => {
    expect(scoreMods(["CL", "HD", "NF", "SD", "MR"], "osu")).toEqual(["NF", "HD", "CL"]);
    expect(scoreMods(["SO", "TD"], "osu")).toEqual(["SO", "TD"]);
    expect(scoreMods(["SO", "TD", "HD"], "taiko")).toEqual(["HD"]);
    expect(scoreMods(["DC"], "taiko")).toEqual(["DC"]);
    for (const mode of ["taiko", "mania"] as const) expect(scoreMods(["HD", "CL"], mode)).toEqual(["HD", "CL"]);
  });

  it("reads Daycore as Half Time where only the usual mods exist", () => {
    expect(modRate(["DC"])).toBe(0.75);
    expect(sanitizeMods(["DC", "HD"], "osu")).toEqual(["HD", "HT"]);
    expect(worthMods(["DC", "HD"])).toEqual(["HD", "HT"]);
  });

  it("offers Classic where it changes the pp", () => {
    expect(sanitizeMods(["CL"], "taiko")).toEqual(["CL"]);
    expect(sanitizeMods(["CL"], "mania")).toEqual(["CL"]);
    expect(sanitizeMods(["CL"], "catch")).toEqual([]);
  });
});

describe("pp of a real score", () => {
  it("counts an osu!mania score of osu!stable by its rules", async () => {
    const hits = { nGeki: 150, n300: 70, nKatu: 12, n100: 4, n50: 1 };
    const stable = told("mania", ID.mania, { mods: named("CL"), lazer: false, ...hits, misses: 3 });
    expect(stable).not.toBeCloseTo(told("mania", ID.mania, { mods: [], lazer: true, ...hits, misses: 3 }), 1);
    expect(await calculateHits(ID.mania, "mania", ["CL"], { hits, combo: 100, misses: 3 })).toBeCloseTo(stable, 6);
  });

  it("counts Hidden in osu!taiko as osu!stable does", async () => {
    const hits = { n300: 230, n100: 10, n50: 0 };
    const stable = told("taiko", ID.taiko, { mods: named("HD", "CL"), lazer: false, ...hits, misses: 0, combo: CIRCLES });
    expect(stable).not.toBeCloseTo(told("taiko", ID.taiko, { mods: named("HD"), lazer: true, ...hits, misses: 0, combo: CIRCLES }), 1);
    expect(await calculateHits(ID.taiko, "taiko", ["HD", "CL"], { hits, combo: CIRCLES, misses: 0 })).toBeCloseTo(stable, 6);
    const page = await calculatePlay({ beatmapId: ID.taiko, mode: "taiko", mods: ["HD", "CL"], clockRate: null, accuracy: 100, combo: null, misses: 0 }, "taiko", 1);
    expect(page.score.pp).toBeCloseTo(told("taiko", ID.taiko, { mods: named("HD", "CL"), lazer: false, accuracy: 100 }), 6);
  });

  it("does not forget Daycore nor No Fail", async () => {
    const hits = { n300: 225, n100: 5, n50: 0 };
    const play = { hits, combo: 80, misses: 10 };
    const half = await calculateHits(ID.osu, "osu", ["HT"], play);
    expect(await calculateHits(ID.osu, "osu", ["DC"], play)).toBeCloseTo(half, 6);
    const plain = await calculateHits(ID.osu, "osu", [], play);
    expect(half).toBeLessThan(plain);
    expect(await calculateHits(ID.osu, "osu", ["NF"], play)).toBeLessThan(plain);
  });

  it("uses the total score of osu!stable to find the slider breaks", async () => {
    const hits = { n300: 236, n100: 3, n50: 0 };
    const args = { mods: named("CL"), lazer: false, ...hits, misses: 1, combo: 60 };
    const legacyScore = 400_000;
    const exact = told("osu", ID.osu, { ...args, legacyTotalScore: legacyScore });
    expect(exact).not.toBeCloseTo(told("osu", ID.osu, args), 1);
    expect(await calculateHits(ID.osu, "osu", ["CL"], { hits, combo: 60, misses: 1, legacyScore })).toBeCloseTo(exact, 6);
    // Only osu!stable counts its score that way.
    const lazer = await calculateHits(ID.osu, "osu", [], { hits, combo: 60, misses: 1 });
    expect(await calculateHits(ID.osu, "osu", [], { hits, combo: 60, misses: 1, legacyScore })).toBeCloseTo(lazer, 6);
  });
});

describe("the same score as a full combo", () => {
  const sliders = CIRCLES / 6;

  it("keeps the 100s and the missed slider ends of an osu!lazer score", async () => {
    const play: TopPlay = {
      beatmapId: ID.osu, pp: 1, accuracy: 96, mods: ["HD"], misses: 2, combo: 90, n300: 228, n100: 10, n50: 0, classic: false,
      stats: { great: 228, ok: 10, miss: 2, slider_tail_hit: sliders - 5 },
    };
    const exact = told("osu", ID.osu, { mods: named("HD"), lazer: true, n300: 230, n100: 10, n50: 0, misses: 0, sliderEndHits: sliders - 5 });
    expect((await fullComboOf(play, "osu"))!.pp).toBeCloseTo(exact, 6);
  });

  it("is exact on osu!stable, in osu! and osu!mania", async () => {
    const osu: TopPlay = { beatmapId: ID.osu, pp: 1, accuracy: 97, mods: [], misses: 1, combo: 90, n300: 230, n100: 9, n50: 0, classic: true, stats: { great: 230, ok: 9, miss: 1 } };
    expect((await fullComboOf(osu, "osu"))!.pp).toBeCloseTo(told("osu", ID.osu, { mods: named("CL"), lazer: false, n300: 231, n100: 9, n50: 0, misses: 0 }), 6);
    const mania: TopPlay = { beatmapId: ID.mania, pp: 1, accuracy: 97, mods: [], misses: 4, combo: 90, classic: true, stats: { perfect: 150, great: 80, good: 5, ok: 1, meh: 0, miss: 4 } };
    expect((await fullComboOf(mania, "mania"))!.pp).toBeCloseTo(told("mania", ID.mania, { mods: named("CL"), lazer: false, nGeki: 154, n300: 80, nKatu: 5, n100: 1, n50: 0, misses: 0 }), 6);
  });

  it("counts the misses as hits when osu! leaves out the counts at zero", async () => {
    const play: TopPlay = { beatmapId: ID.osu, pp: 1, accuracy: 97.5, mods: [], misses: 5, combo: 90, n300: 235, classic: true, stats: { great: 235, miss: 5 } };
    expect((await fullComboOf(play, "osu"))!.pp).toBeCloseTo(told("osu", ID.osu, { mods: named("CL"), lazer: false, accuracy: 100 }), 6);
  });

  it("falls back on the accuracy when the judgements are unknown", async () => {
    const play: TopPlay = { beatmapId: ID.osu, pp: 1, accuracy: 98, mods: [], classic: true };
    const typed = await calculatePlay({ beatmapId: ID.osu, mode: "osu", mods: ["CL"], clockRate: null, accuracy: 98, combo: null, misses: 0 }, "osu", 1);
    expect((await fullComboOf(play, "osu"))!.pp).toBeCloseTo(typed.score.pp, 6);
  });

  it("gives the figures of the map with it", async () => {
    const full = await calculateFullCombo(ID.osu, "osu", ["CL"], { hits: { n300: CIRCLES, n100: 0, n50: 0 } });
    expect(full.stats.maxCombo).toBeGreaterThan(CIRCLES);
    expect(full.score.pp).toBeCloseTo(told("osu", ID.osu, { mods: named("CL"), lazer: false, accuracy: 100 }), 6);
    expect(full.score.combo).toBe(full.stats.maxCombo);
  });
});

describe("where the total score comes from", () => {
  const body = { checksum: createHash("md5").update("x").digest("hex"), mode: "osu", mods: [], n300: 10, n100: 0, n50: 0, geki: 0, katu: 0, misses: 1, combo: 5 };

  it("reads it in an osu!stable replay only", () => {
    expect(parseReplay({ ...body, lazer: false, legacyScore: 3_000_000_000 })).toMatchObject({ legacyScore: 3_000_000_000 });
    expect(parseReplay({ ...body, lazer: true, legacyScore: 5000 })).not.toHaveProperty("legacyScore");
    for (const wrong of [-1, 0, 1.5, 2 ** 40, "5"]) expect(parseReplay({ ...body, lazer: false, legacyScore: wrong })).not.toHaveProperty("legacyScore");
  });

  it("reads it in the scores of the bot", () => {
    const score = { beatmap: { id: 5 }, mods: [{ acronym: "CL" }], total_score: 900_000, legacy_total_score: 12_345_678 };
    expect(toPlay(score, "osu")).toMatchObject({ legacyScore: 12_345_678 });
    expect(toPlay({ ...score, legacy_total_score: 0 }, "osu")!.legacyScore).toBeUndefined();
  });
});
