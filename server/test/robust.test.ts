import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return root.dir;
  },
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  root.dir = mkdtempSync(join(tmpdir(), "hmi-robust-"));
  process.env.OSU_CLIENT_ID = "1";
  process.env.OSU_CLIENT_SECRET = "x";
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

describe("files", () => {
  it("keeps the last of several writes made together, and leaves nothing behind", async () => {
    const { writeWhole } = await import("../src/disk");
    const file = join(root.dir, "cache", "a.json");
    await Promise.all(Array.from({ length: 12 }, (_, index) => writeWhole(file, `v${index}`)));
    expect(readFileSync(file, "utf8")).toBe("v11");
    expect(readdirSync(join(root.dir, "cache"))).toEqual(["a.json"]);
  });

  it("forgets two players who leave at the same moment", async () => {
    const { optOut, optedOut } = await import("../src/optOut");
    await Promise.all([optOut(1), optOut(2), optOut(3)]);
    expect([1, 2, 3].every(optedOut)).toBe(true);
    expect(JSON.parse(readFileSync(join(root.dir, "cache", "opted-out.json"), "utf8"))).toEqual([1, 2, 3]);
  });

  it("erases files past their age, then the oldest ones over the limit", async () => {
    const { trimDir } = await import("../src/disk");
    const put = (name: string, ageDays: number) => {
      writeFileSync(join(root.dir, name), "x".repeat(100));
      const at = Date.now() / 1000 - ageDays * 86_400;
      utimesSync(join(root.dir, name), at, at);
    };
    put("old", 10);
    put("mid", 2);
    put("new", 0);
    await trimDir(root.dir, 1000, 4 * 86_400_000);
    expect(readdirSync(root.dir).sort()).toEqual(["mid", "new"]);
    await trimDir(root.dir, 150);
    expect(readdirSync(root.dir)).toEqual(["new"]);
  });

  it("never gives two songs of a set the same file", async () => {
    const { songFile } = await import("../src/audio");
    expect(songFile(1, "audio.mp3")).toBe("1-audio.mp3");
    expect(songFile(1, "春.mp3")).not.toBe(songFile(1, "秋.mp3"));
    expect(songFile(1, `${"a".repeat(90)}1.mp3`)).not.toBe(songFile(1, `${"a".repeat(90)}2.mp3`));
  });
});

describe("osu! answers", () => {
  const set = { id: 5, title: "T", artist: "A", creator: "C", status: "ranked", beatmaps: [{ id: 50, mode: "osu", version: "X", difficulty_rating: 5, status: "ranked" }] };

  it("asks once for a set wanted twice at the same time", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).includes("/oauth/token")) return json({ access_token: "t", expires_in: 3600 });
      calls.push(String(url));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return json(set);
    });
    const { getBeatmapset } = await import("../src/osuApi");
    const [a, b] = await Promise.all([getBeatmapset(5), getBeatmapset(5)]);
    expect(a.title).toBe("T");
    expect(b).toBe(a);
    expect(calls).toHaveLength(1);
  });

  it("tries again with a new token when osu! took the old one back", async () => {
    let tokens = 0;
    vi.stubGlobal("fetch", async (url: string, init?: { headers?: Record<string, string> }) => {
      if (String(url).includes("/oauth/token")) return json({ access_token: `t${++tokens}`, expires_in: 3600 });
      return init?.headers?.Authorization === "Bearer t1" ? json({}, 401) : json(set);
    });
    const { appGet } = await import("../src/osuApi");
    expect(await appGet("/beatmapsets/5")).toMatchObject({ id: 5 });
    expect(tokens).toBe(2);
  });

  it("says osu! is down, not that the site is broken, when an answer is cut off", async () => {
    vi.stubGlobal("fetch", async (url: string) => (String(url).includes("/oauth/token") ? json({ access_token: "t", expires_in: 3600 }) : new Response('{"id": 5, "ti')));
    const { appGet } = await import("../src/osuApi");
    await expect(appGet("/beatmapsets/5")).rejects.toMatchObject({ code: "unavailable", status: 502 });
  });
});

describe("collected tops", () => {
  const top = (from: number, pp = 300) => Array.from({ length: 50 }, (_, index) => ({ beatmapId: from + index, mods: ["HD"], pp: pp - index })) as never;

  it("keeps the index right when a player comes back with another top, or leaves", async () => {
    const { addPlayer, forgetPlayer, neighbourScores } = await import("../src/neighbors");
    for (let id = 1; id <= 220; id += 1) addPlayer("osu", id, top(1000 + (id % 5)));
    const mine = top(1000);
    expect(neighbourScores("osu", 9999, mine).has("1054:HD")).toBe(false);
    expect(neighbourScores("osu", 9999, mine).has("1053:HD")).toBe(true);
    // One of them now has other maps: they appear without building everything again.
    addPlayer("osu", 1, [...(top(1000) as { beatmapId: number }[]).slice(0, 49), { beatmapId: 7777, mods: ["HD"], pp: 400 }] as never);
    expect(neighbourScores("osu", 9999, mine).has("7777:HD")).toBe(true);
    forgetPlayer(1);
    expect(neighbourScores("osu", 9999, mine).has("7777:HD")).toBe(false);
  });

  it("writes every player down", async () => {
    const { addPlayer, forgetPlayer } = await import("../src/neighbors");
    for (let id = 1; id <= 700; id += 1) addPlayer("taiko", id, top(1000));
    forgetPlayer(700);
    const file = join(root.dir, "cache", "who-plays", "taiko.json");
    for (let wait = 0; wait < 100 && !existsSync(file); wait += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    const saved = JSON.parse(readFileSync(file, "utf8")) as { players: Record<string, { plays: unknown[] }> };
    expect(Object.keys(saved.players)).toHaveLength(699);
    expect(saved.players["1"]!.plays).toHaveLength(50);
  });

  it("counts who has a map in their top, at the level where it is the most common", async () => {
    const { addPlayer, farmKey, topShares } = await import("../src/neighbors");
    const play = (beatmapId: number, mods: string[], pp: number) => ({ beatmapId, mods, pp });
    const filler = (id: number, pp: number) => Array.from({ length: 20 }, (_, index) => play(100_000 + id * 20 + index, [], pp - index));
    for (let id = 1; id <= 999; id += 1) {
      const strong = id > 500;
      // Half of the strong players have map 1 with DT, some of them with HD on top; weak ones have map 2.
      const own = strong ? (id % 2 ? [play(1, id % 4 === 1 ? ["HD", "DT"] : ["DT"], 600)] : []) : id % 10 === 0 ? [play(2, [], 200)] : [];
      addPlayer("osu", id, [...own, ...filler(id, strong ? 590 : 190)] as never);
    }
    // Too few players to say that nobody has a map.
    expect(topShares("osu")).toBeNull();
    addPlayer("osu", 1000, filler(1000, 590) as never);
    await vi.waitFor(() => expect(topShares("osu")).not.toBeNull());
    const shares = topShares("osu")!;
    expect(shares.get(farmKey(1, "HDDT"))).toBeGreaterThan(0.45);
    expect(shares.get(farmKey(1, "DT"))).toBe(shares.get("1:DT"));
    expect(shares.get(farmKey(2, "HD"))).toBeCloseTo(0.1, 1);
    expect(shares.has("1:NM")).toBe(false);
    // One player alone with a map is not a farm map.
    expect(shares.has(`${100_000 + 20 * 7}:NM`)).toBe(false);
  });

  it("reads Daycore as Half Time", async () => {
    const { comboKey } = await import("../src/neighbors");
    const { comboOf } = await import("../src/recommend");
    expect(comboKey(["HD", "DC"])).toBe("HDHT");
    expect(comboOf(["DC"])).toEqual(["HT"]);
  });
});

describe("answers in a bearable time", () => {
  it("goes on without what is not there at the deadline, and takes what is ready even after it", async () => {
    const { within } = await import("../src/recommend");
    const never = new Promise<number>(() => undefined);
    const start = Date.now();
    expect(await within(start + 50, never)).toBeNull();
    expect(Date.now() - start).toBeLessThan(1000);
    expect(await within(start - 1000, Promise.resolve(7))).toBe(7);
  });

  it("sends the texts of the visitor's language with the page", async () => {
    const { browserLang } = await import("../src/pages");
    expect(["fr-FR,fr;q=0.9,en;q=0.8", "xx,de;q=0.4", "PT-br", "zh-CN,zh;q=0.9", "it,nl", "", undefined].map((header) => browserLang(header))).toEqual(["fr", "de", "pt", "zh", "en", "en", "en"]);
  });
});

describe("figures and addresses", () => {
  it("counts days on the calendar when the clocks change", async () => {
    const { dayBefore } = await import("../src/stats");
    // France: 25 hours on 25 October 2026, 23 on 29 March 2026.
    const autumn = Date.parse("2026-10-26T22:30:00Z");
    expect([0, 1, 2].map((back) => dayBefore(back, autumn))).toEqual(["2026-10-26", "2026-10-25", "2026-10-24"]);
    const spring = Date.parse("2026-03-30T22:30:00Z");
    expect([0, 1, 2].map((back) => dayBefore(back, spring))).toEqual(["2026-03-31", "2026-03-30", "2026-03-29"]);
  });

  it("comes back after a sign-in to a page of the site only", async () => {
    const { returnPath } = await import("../src/account");
    for (const path of ["/friends", "/b/129891", "/profile"]) expect(returnPath(path)).toBe(path);
    for (const path of ["//evil.test", "/b/1/../x", "/b/12345678901", "https://evil.test", "/api/me", "/b/", 5, "/friends\n"]) expect(returnPath(path)).toBe("/");
  });

  it("leaves out what would break a picture", async () => {
    const { esc } = await import("../src/og");
    expect(esc("a\u0002b <c> \ud83c x 😀")).toBe("ab &lt;c&gt;  x 😀");
  });
});
