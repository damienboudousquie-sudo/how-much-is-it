import { describe, expect, it } from "vitest";
import { notSeen, withSeen } from "../src/seen";

describe("friends' plays already seen", () => {
  it("never announces a play older than the first look, however late its friend is read", () => {
    const since = 1000;
    const seen = new Set(["1:5:1500"]);
    expect(notSeen(["1:5:1500", "2:6:900", "2:7:1200"], seen, since)).toEqual(["2:7:1200"]);
  });

  it("keeps the plays still on the page when the list is cut", () => {
    const old = "1:1:10";
    const seen = new Set([old, ...Array.from({ length: 50 }, (_, i) => `2:${i}:20`)]);
    const saved = withSeen(seen, new Set([old, "3:1:30"]), 20);
    expect(saved).toHaveLength(20);
    expect(saved.slice(-2)).toEqual([old, "3:1:30"]);
    expect(notSeen([old], new Set(saved), 0)).toEqual([]);
  });
});
