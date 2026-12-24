import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openBeatmap, primeBeatmap } from "../src/beatmapCache";
import { calculateHits } from "../src/pp";
import { askedCombos, listFor } from "../src/recommend";
import { accuracyOf, parseLive, parseReplay, ppCurve } from "../src/replay";
import { readSkins } from "../src/skins";

const checksum = "a".repeat(32);

describe("replay page", () => {
  it("reads the notes sent for the pp along the play", () => {
    const body = { checksum, mode: "osu", mods: ["HD", "<b>"], lazer: false, marks: "3310", combos: [1, 2, 3, 3] };
    expect(parseLive(body)).toMatchObject({ mods: ["HD"], marks: "3310", combos: [1, 2, 3, 3] });
    expect(() => parseLive({ ...body, marks: "33x0" })).toThrow();
    expect(() => parseLive({ ...body, combos: [1, 2] })).toThrow();
    expect(() => parseLive({ ...body, marks: "3".repeat(20_001), combos: Array(20_001).fill(1) })).toThrow();
  });

  it("ends the pp curve on the pp of the whole score", async () => {
    primeBeatmap(42, new Uint8Array(readFileSync(new URL("./fixtures/tiny.osu", import.meta.url))));
    const map = openBeatmap(42, "osu");
    const count = map.nObjects;
    const marks = `${"3".repeat(count - 1)}1`;
    const curve = await ppCurve(map, ["HD", "CL"], marks, Array.from({ length: count }, (_, i) => i + 1));
    expect(curve.step).toBe(1);
    expect(curve.pp).toHaveLength(count);
    const whole = await calculateHits(42, "osu", ["HD", "CL"], { hits: { n300: count - 1, n100: 1, n50: 0 }, combo: count, misses: 0 });
    expect(curve.pp.at(-1)).toBeCloseTo(whole, 0);
  });

  it("counts slider ends and ticks on osu!lazer", () => {
    const score = { n300: 10, n100: 0, n50: 0, geki: 0, katu: 0, misses: 0 };
    expect(accuracyOf("osu", { ...score, lazer: true, tails: [3, 4], ticks: [5, 5] })).toBeCloseTo(((3000 + 450 + 150) / (3000 + 600 + 150)) * 100, 6);
    const body = { checksum, mode: "osu", mods: [], ...score, combo: 10 };
    expect(parseReplay({ ...body, lazer: true, tails: [3, 4], rate: 1.2 })).toMatchObject({ tails: [3, 4], rate: 1.2 });
    expect(parseReplay({ ...body, lazer: false, tails: [3, 4], rate: 9 })).not.toHaveProperty("tails");
    expect(() => parseReplay({ ...body, lazer: true, tails: [5, 4] })).toThrow();
  });

  it("keeps only o!rdr's own skins, most used first", () => {
    const row = (id: number, patch = {}) => ({ id, skin: `s${id}`, presentationName: `Skin ${id}`, author: "Unknown", url: `https://dl.issou.best/ordr/skins/${id}.osk`, lowResPreview: `https://dl.issou.best/ordr/skins/${id}.png`, timesUsed: id, ...patch });
    const list = readSkins({ skins: [row(1), row(2), row(3, { url: "https://evil.example/x.osk" }), row(4, { url: "https://dl.issou.best/ordr/skins/x.exe" }), row(5, { lowResPreview: "javascript:alert(1)" }), "x", null] });
    expect(list.map((skin) => skin.id)).toEqual([2, 1]);
    expect(list[0]).toEqual({ id: 2, name: "Skin 2", author: "", file: "https://dl.issou.best/ordr/skins/2.osk", preview: "https://dl.issou.best/ordr/skins/2.png" });
    expect(readSkins({ error: "x" })).toEqual([]);
  });
});

describe("mods asked for in Maps for you", () => {
  it("reads the mods like the main search: with, either, without", () => {
    expect(askedCombos("NM", undefined)).toEqual(["NM"]);
    expect(askedCombos("dthd", "")).toEqual(["HDDT"]);
    expect(askedCombos("HD", "DTHR")?.sort()).toEqual(["HD", "HDDT", "HDHR", "HDHRDT"]);
    expect(askedCombos("", "HD")?.sort()).toEqual(["HD", "NM"]);
    // Impossible together: no combination, so an empty list rather than anything else.
    expect(askedCombos("EZHR", "")).toEqual([]);
    for (const nothing of ["", "XX", undefined, ["HD"]]) expect(askedCombos(nothing, undefined)).toBeNull();
  });

  it("looks in a list that is ready", () => {
    expect(listFor(["HD", "DT"], "osu")).toEqual({ mods: ["HD", "DT"], factor: 1, rate: 1 });
    expect(listFor(["HD", "HR", "DT"], "osu")).toMatchObject({ mods: ["HD", "DT"], factor: 1.38 });
    expect(listFor(["EZ"], "osu")).toMatchObject({ mods: [], factor: 0.77 });
    expect(listFor(["HD", "HT"], "osu")).toMatchObject({ mods: ["HD"], rate: 0.75 });
    expect(listFor(["FL"], "osu").factor).toBeGreaterThan(1);
  });
});
