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

import { loadRangeMaps } from "../src/ppDb";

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
  beforeEach(() => void vi.useFakeTimers());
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
});
