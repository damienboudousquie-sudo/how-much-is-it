import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return (root.dir ||= mkdtempSync(join(tmpdir(), "bands-")));
  },
}));

let loadRangeMaps: (typeof import("../src/ppDb"))["loadRangeMaps"];
let loadTextMaps: (typeof import("../src/ppDb"))["loadTextMaps"];

const { setTimeout: later } = globalThis;
/** Time goes by, with a real moment at each step for the disk to answer. */
async function pass(ms: number): Promise<void> {
  for (let gone = 0; gone < ms; gone += 500) {
    await new Promise((resolve) => later(resolve, 5));
    await vi.advanceTimersByTimeAsync(500);
  }
}

/** The answer of a search, however long the disk takes. */
async function settled<T>(job: Promise<T>): Promise<T> {
  let over = false;
  const end = () => void (over = true);
  job.then(end, end);
  for (let step = 0; step < 400 && !over; step += 1) await pass(100);
  return job;
}

describe("lists of maps by pp", () => {
  // Each test has its own clock: what the last one left (a mirror to be left alone until…) must not stay.
  beforeEach(async () => {
    vi.resetModules();
    ({ loadRangeMaps, loadTextMaps } = await import("../src/ppDb"));
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("a list that failed is not asked for again by every search, and says it is not whole", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let up = false;
    const get = vi.fn(async () =>
      up
        ? new Response(JSON.stringify({ total: 1, maps: [{ id: 5, beatmap_id: 5, pp: 210, mods: "NM", difficulty_rating: 5 }] }))
        : new Response("", { status: 503 }),
    );
    vi.stubGlobal("fetch", get);
    const input = { mode: "osu" as const, mods: "NM", ppMin: 205, ppMax: 215 };
    const first = loadRangeMaps(input, 600_000).catch((error: unknown) => error);
    expect(await settled(first)).toMatchObject({ code: "unavailable" });
    const asked = get.mock.calls.length;
    // The page says so at once, instead of waiting for three more attempts.
    await expect(loadRangeMaps(input)).rejects.toMatchObject({ code: "unavailable" });
    expect(get).toHaveBeenCalledTimes(asked);
    up = true;
    await pass(16_000);
    expect(await settled(loadRangeMaps(input, 600_000))).toMatchObject({ complete: true, partial: false });
    expect(get.mock.calls.length).toBeGreaterThan(asked);
  });

  /** A mirror with `total` maps in each list. `answer` may refuse a page. */
  function mirror(total: number, answer: (offset: number) => Response | null) {
    const asked: number[] = [];
    vi.stubGlobal("fetch", async (address: string) => {
      const params = new URL(address).searchParams;
      const offset = Number(params.get("offset"));
      asked.push(offset);
      const maps = Array.from({ length: Math.min(200, total - offset) }, (_, index) => ({ beatmap_id: offset + index + 1, pp: Number(params.get("min_pp")) + 1, stars: 5 }));
      return answer(offset) ?? new Response(JSON.stringify({ total, maps }));
    });
    return asked;
  }

  it("a page refused does not throw away the others: only that one is asked again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let up = false;
    const asked = mirror(2000, (offset) => (offset === 600 && !up ? new Response("", { status: 503, headers: { "retry-after": "5" } }) : null));
    const input = { mode: "osu" as const, mods: "HR", ppMin: 305, ppMax: 315 };
    const first = await settled(loadRangeMaps(input, 600_000));
    // All the rest is shown meanwhile, and the page that does not come is said to be missing.
    expect(first).toMatchObject({ partial: true, loaded: 1800 });
    up = true;
    await pass(16_000);
    expect(await settled(loadRangeMaps(input, 600_000))).toMatchObject({ partial: false, loaded: 2000 });
    for (let offset = 0; offset < 2000; offset += 200) if (offset !== 600) expect(asked.filter((one) => one === offset)).toHaveLength(1);
  });

  // Each case has its own list: the one before is on the disk.
  it.each([
    [403, "HD"],
    [500, "FL"],
    [503, "HT"],
  ])("words the mirror refuses (%i) do not stop the lists of the others", async (status, mods) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const lists = mirror(300, () => null);
    const list = globalThis.fetch;
    let typed = 0;
    vi.stubGlobal("fetch", async (address: string) => {
      if (!address.includes("/search?")) return list(address);
      typed += 1;
      return new Response("", { status });
    });
    const input = { mode: "osu" as const, mods };
    for (const query of ["one", "two", "three"]) await expect(settled(loadTextMaps({ ...input, query }))).rejects.toMatchObject({ code: "unavailable" });
    expect(typed).toBeGreaterThanOrEqual(3);
    // At once: no rest to wait for.
    const asked = loadRangeMaps({ ...input, ppMin: 505, ppMax: 515 }, 2000);
    await pass(1000);
    expect(lists).toEqual([0, 200]);
    expect(await settled(asked)).toMatchObject({ loaded: 300, complete: true });
  });

  it("one search the mirror refuses does not stop another", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", async (address: string) =>
      address.includes("bad") ? new Response("", { status: 403 }) : new Response(JSON.stringify({ total: 1, maps: [{ beatmap_id: 7, pp: 300, stars: 6 }] })),
    );
    const input = { mode: "osu" as const, mods: "HD" };
    await expect(settled(loadTextMaps({ ...input, query: "bad" }))).rejects.toMatchObject({ code: "unavailable" });
    const good = loadTextMaps({ ...input, query: "good" });
    await pass(500);
    expect(await settled(good)).toHaveLength(1);
  });

  it("a list of some days ago is still shown when the mirror no longer answers", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mirror(300, () => null);
    const input = { mode: "osu" as const, mods: "EZ", ppMin: 405, ppMax: 415 };
    expect(await settled(loadRangeMaps(input, 600_000))).toMatchObject({ loaded: 300 });
    await pass(1000);
    // After a restart, nothing is left in memory.
    vi.resetModules();
    const again = await import("../src/ppDb");
    vi.setSystemTime(Date.now() + 6 * 24 * 60 * 60 * 1000);
    mirror(300, () => new Response("", { status: 503 }));
    expect(await settled(again.loadRangeMaps(input, 600_000))).toMatchObject({ loaded: 300, complete: true, partial: false });
  });
});
