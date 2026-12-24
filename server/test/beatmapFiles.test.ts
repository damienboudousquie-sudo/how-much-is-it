import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return (root.dir ||= mkdtempSync(join(tmpdir(), "hmi-")));
  },
}));

import { fetchBeatmapText, loadBeatmapFile, primeBeatmap, refreshIfChanged } from "../src/beatmapCache";
import { drainMs } from "../src/osuFile";
import { calculatePlay } from "../src/pp";

const bytes = new Uint8Array(readFileSync(new URL("./fixtures/tiny.osu", import.meta.url)));
const md5 = (data: Uint8Array) => createHash("md5").update(data).digest("hex");

afterEach(() => vi.unstubAllGlobals());

describe("map files", () => {
  it("measures the time really played, without the breaks", () => {
    const text = "osu file format v14\n[Events]\n2,3000,5000\n[HitObjects]\n0,0,1000,1,0\n0,0,6000,1,0\n256,192,7000,12,0,9000,0:0\n";
    expect(drainMs(text)).toBe(6000);
  });

  it("gives a length when the caller has none (profile, Maps for you)", async () => {
    primeBeatmap(77, bytes);
    const play = { beatmapId: 77, mode: "osu" as const, mods: [] as string[], clockRate: null, accuracy: 100, combo: null, misses: 0 };
    const normal = (await calculatePlay(play, "osu", 0, true)).stats.lengthSeconds;
    const fast = (await calculatePlay({ ...play, mods: ["DT"] }, "osu", 0, true)).stats.lengthSeconds;
    expect(normal).toBeGreaterThan(0);
    expect(fast).toBeCloseTo(normal / 1.5, 5);
  });

  it("does not call a map missing because a mirror lacks it", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response("", { status: String(url).includes("osu.ppy.sh") ? 503 : 404 })));
    for (let id = 900; id < 903; id++) await expect(fetchBeatmapText(id)).rejects.toMatchObject({ code: "unavailable" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(fetchBeatmapText(910)).rejects.toMatchObject({ code: "not_found" });
  });

  it("downloads a map again when its mapper changed it", async () => {
    primeBeatmap(78, bytes);
    const newer = new TextEncoder().encode(`${new TextDecoder().decode(bytes)}\n// v2`);
    const get = vi.fn(async () => new Response(newer));
    vi.stubGlobal("fetch", get);
    expect(await refreshIfChanged(78, md5(bytes))).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(await refreshIfChanged(78, md5(newer))).toBe(true);
    expect(md5((await loadBeatmapFile(78)).bytes)).toBe(md5(newer));
  });
});
