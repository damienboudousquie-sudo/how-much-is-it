import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pace, type Turn } from "../src/pace";

const someone = () => ({ wanted: true, over: false });
const ahead = () => ({ wanted: false, over: false });

/** The turns given so far, in order. */
async function asked(pace: Pace, askers: { wanted: boolean; over: boolean }[]) {
  const given: { index: number; turn: Turn | null }[] = [];
  askers.forEach((asker, index) => void pace.turn(asker).then((turn) => given.push({ index, turn })));
  await vi.advanceTimersByTimeAsync(0);
  return given;
}

describe("how many questions a site is asked at once", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("starts at half, and goes up to the most while the site answers well", async () => {
    const pace = new Pace(8);
    const given = await asked(pace, Array.from({ length: 200 }, someone));
    expect(given).toHaveLength(4);
    let most = 0;
    for (let done = 0; done < 150; done += 1) {
      given[done]!.turn!.ok();
      await vi.advanceTimersByTimeAsync(0);
      most = Math.max(most, given.length - done - 1);
    }
    expect(most).toBe(8);
  });

  it("told it is busy: asks nothing for the time given, then half as much", async () => {
    const pace = new Pace(8);
    const given = await asked(pace, Array.from({ length: 20 }, someone));
    // The four sent together are refused together: that is one refusal, not four.
    for (const { turn } of given.slice(0, 4)) turn!.busy(5000);
    await vi.advanceTimersByTimeAsync(4900);
    expect(given).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(200);
    expect(given).toHaveLength(6);
    expect(pace.refusals).toBe(4);
  });

  it("without a time given, rests longer and longer, until an answer", async () => {
    const pace = new Pace(2);
    const rests: number[] = [];
    const given = await asked(pace, Array.from({ length: 9 }, ahead));
    for (let index = 0; index < 4; index += 1) {
      given[index]!.turn!.busy(null);
      rests.push(pace.state().restMs);
      await vi.advanceTimersByTimeAsync(rests[index]!);
    }
    expect(rests).toEqual([2000, 4000, 8000, 16_000]);
    given[4]!.turn!.ok();
    await vi.advanceTimersByTimeAsync(0);
    given[5]!.turn!.busy(null);
    expect(pace.state().restMs).toBe(2000);
  });

  it("what someone waits for goes first, even when it was first loaded ahead", async () => {
    const pace = new Pace(8);
    const later = Array.from({ length: 6 }, ahead);
    const given = await asked(pace, later);
    // Ahead of time: two at once, which leaves room.
    expect(given.map(({ index }) => index)).toEqual([0, 1]);
    later[5]!.wanted = true;
    pace.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(given.map(({ index }) => index)).toEqual([0, 1, 5]);
  });

  it("nobody is kept waiting for a site that wants a long rest, nor for what is given up", async () => {
    const pace = new Pace(2);
    const [first] = await asked(pace, [someone()]);
    first!.turn!.busy(60_000);
    expect(await asked(pace, [someone()])).toEqual([{ index: 0, turn: null }]);
    const asker = ahead();
    const given = await asked(pace, [asker]);
    expect(given).toEqual([]);
    asker.over = true;
    pace.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(given).toEqual([{ index: 0, turn: null }]);
  });
});
