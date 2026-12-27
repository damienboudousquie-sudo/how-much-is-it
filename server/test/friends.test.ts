import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TopPlay } from "@osu-pp/shared";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return root.dir;
  },
}));

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const score = (id: number, pp: number, days: number, mods: string[] = []) => ({
  pp,
  accuracy: 0.98,
  mods: mods.map((acronym) => ({ acronym })),
  beatmap: { id, version: "Extra", difficulty_rating: 6 },
  beatmapset: { id: id * 10, title: `Map ${id}`, artist: "Artist" },
  statistics: { great: 500, miss: 1 },
  ended_at: ago(days),
});
const relation = (id: number, mutual: boolean, pp: number, extra: object = {}) => ({
  target_id: id,
  relation_type: "friend",
  mutual,
  target: { id, username: `friend${id}`, avatar_url: `https://a.ppy.sh/${id}`, country_code: "FR", is_online: id === 11, statistics: { pp, global_rank: 1000 + id } },
  ...extra,
});

interface World {
  friends?: () => Response;
  tops?: Record<number, unknown[]>;
  allowed?: boolean;
}

const calls: { path: string; version: string | null }[] = [];

async function start(world: World) {
  root.dir = mkdtempSync(join(tmpdir(), "hmi-"));
  mkdirSync(join(root.dir, "cache", "accounts"), { recursive: true });
  const session = { userId: 7, accessToken: "mine", refreshToken: "r", expiresAt: Date.now() + DAY, createdAt: Date.now(), ...(world.allowed === false ? {} : { friends: true }) };
  writeFileSync(join(root.dir, "cache/accounts/sessions.json"), JSON.stringify({ sid: session }));
  writeFileSync(join(root.dir, "cache/accounts/player-7.json"), JSON.stringify({ profile: { id: 7, username: "me", pp: 5000 }, marks: {}, top: [], topAt: 0 }));
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (address: string, init?: RequestInit) => {
      const url = String(address);
      if (url.includes("/oauth/token")) return json({ access_token: "site", refresh_token: "b", expires_in: 86400 });
      const path = url.replace("https://osu.ppy.sh/api/v2", "");
      calls.push({ path, version: new Headers(init?.headers).get("x-api-version") });
      if (path === "/me") return json({ id: 7, username: "me", playmode: "osu", cover_url: "https://assets.ppy.sh/c.jpg", statistics: { pp: 5000, global_rank: 9000 } });
      if (path === "/friends") return world.friends?.() ?? json([]);
      const user = Number(/^\/users\/(\d+)\/scores\/best/.exec(path)?.[1]);
      return world.tops?.[user] ? json(world.tops[user]) : json({}, 404);
    }),
  );
  vi.resetModules();
  return { friends: await import("../src/friends"), account: await import("../src/account"), optOut: await import("../src/optOut") };
}

/** Asks again, like the page does, until every top has been read. */
async function settled<T extends { pending: number }>(ask: () => Promise<T>): Promise<T> {
  for (;;) {
    const answer = await ask();
    if (answer.pending === 0) return answer;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

beforeEach(() => {
  process.env.OSU_CLIENT_ID = "1";
  process.env.OSU_CLIENT_SECRET = "x";
  process.env.PUBLIC_URL = "https://site.test";
});

describe("friends", () => {
  const tops = {
    7: [score(1, 300, 40), score(2, 280, 1), score(3, 260, 90)],
    11: [score(1, 320, 1, ["HD", "CL"]), score(2, 290, 5), score(3, 250, 1), score(4, 240, 60)],
    12: [score(3, 270, 45), score(9, 200, 3)],
    13: [score(1, 500, 2)],
  };

  it("shows new top plays and who went past the player, the friends who follow back first", async () => {
    const { friends } = await start({ friends: () => json([relation(12, false, 9000), relation(11, true, 4000)]), tops });
    const page = await settled(() => friends.friendsPage("sid"));
    expect(page.friends.map((friend) => [friend.id, friend.mutual, friend.online])).toEqual([
      [11, true, true],
      [12, false, false],
    ]);
    // Map 2: set before the player's own score. Map 3 by 12: too long ago. Only map 1 counts.
    expect(page.passed.map((play) => [play.friend, play.beatmapId, play.pp, play.mine.pp])).toEqual([[11, 1, 320, 300]]);
    expect(page.passed[0]!.mods).toEqual(["HD"]);
    expect(page.news.map((play) => play.beatmapId).sort()).toEqual([1, 2, 3, 9]);
    expect(page.news.find((play) => play.beatmapId === 1)).toMatchObject({ place: 1, friend: 11, setId: 10, title: "Map 1" });
    expect(page.news.find((play) => play.beatmapId === 1)!.gain).toBeGreaterThan(0);
    expect(calls.find((call) => call.path === "/friends")!.version).toBe("20241022");
  });

  it("reads each top once, however many pages are opened", async () => {
    const { friends } = await start({ friends: () => json([relation(11, true, 4000), relation(12, true, 3000)]), tops });
    await settled(() => friends.friendsPage("sid"));
    await Promise.all([friends.friendsPage("sid"), friends.friendsPage("sid", { quiet: true }), friends.friendsOnMap("sid", 1, "osu")]);
    expect(calls.filter((call) => call.path.startsWith("/users/11/")).length).toBe(1);
    expect(calls.filter((call) => call.path === "/friends").length).toBe(1);
  });

  it("ranks the friends on a map, in the player's mode only", async () => {
    const { friends } = await start({ friends: () => json([relation(11, true, 4000), relation(12, true, 3000), relation(13, false, 9000)]), tops });
    const map = await settled(() => friends.friendsOnMap("sid", 1, "osu"));
    expect(map.scores.map((play) => play.friend)).toEqual([13, 11]);
    expect(map.friends.map((friend) => friend.id)).toEqual([11, 13]);
    expect((await friends.friendsOnMap("sid", 1, "mania")).scores).toEqual([]);
  });

  it("asks for the permission instead of failing when the sign-in is older than this page", async () => {
    const { friends, account } = await start({ allowed: false, friends: () => json([relation(11, true, 4000)]), tops });
    expect(await friends.friendsPage("sid")).toMatchObject({ state: "permission", friends: [], pending: 0 });
    expect((await friends.friendsOnMap("sid", 1, "osu")).state).toBe("permission");
    expect(calls.some((call) => call.path === "/friends")).toBe(false);
    // And nobody is signed out for that.
    expect(await account.me("sid")).toMatchObject({ signedIn: true, friends: false });
  });

  it("does the same when osu! refuses the list", async () => {
    const { friends, account } = await start({ friends: () => json({ error: "forbidden" }, 403), tops });
    expect((await friends.friendsPage("sid")).state).toBe("permission");
    expect((await account.me("sid")).signedIn).toBe(true);
  });

  it("leaves out blocked players, and the ones who asked to be forgotten", async () => {
    const { friends, optOut } = await start({ friends: () => json([relation(11, true, 4000), relation(12, true, 1, { relation_type: "block" }), relation(13, true, 9000)]), tops });
    await optOut.optOut(13);
    const page = await settled(() => friends.friendsPage("sid"));
    expect(page.friends.map((friend) => friend.id)).toEqual([11]);
    expect(page.news.every((play) => play.friend === 11)).toBe(true);
  });

  it("goes on when a friend's account is gone, and refuses signed-out visitors", async () => {
    const { friends } = await start({ friends: () => json([relation(99, true, 1)]), tops });
    expect((await settled(() => friends.friendsPage("sid"))).news).toEqual([]);
    await expect(friends.friendsPage(undefined)).rejects.toMatchObject({ status: 401 });
  });

  it("comes back to the page that asked for the sign-in, and to no other site", async () => {
    const { account } = await start({});
    expect(account.returnPath("/friends")).toBe("/friends");
    for (const bad of ["https://evil.test", "//evil.test", "/api/auth/logout", undefined, 5]) expect(account.returnPath(bad)).toBe("/");
    expect(account.returnFromCookie(account.returnCookie("/friends").split(";")[0])).toBe("/friends");
    expect(account.returnCookie("/")).toContain("Max-Age=0");
    expect(new URL(account.loginRedirect().url).searchParams.get("scope")).toBe("identify public friends.read");
  });
});

describe("a friend's total", () => {
  it("is not taken from another mode", async () => {
    const { friends } = await start({});
    const plays = friends.friendPlays(
      5,
      Array.from({ length: 100 }, (_, i) => ({ beatmapId: i + 1, pp: 300 - i, accuracy: 98, mods: [], at: ago(3) })),
    );
    const friend = { id: 5, username: "f", avatarUrl: null, country: null, mutual: true, online: false, pp: 6000, rank: 5000 };
    expect(friends.inMode(friend, plays)).toMatchObject({ pp: 6000, rank: 5000 });
    expect(friends.inMode({ ...friend, pp: 12_000 }, plays)).toMatchObject({ pp: 5599, rank: null });
    expect(friends.inMode(friend, [])).toMatchObject({ pp: null, rank: null });
  });
});

describe("a top play as a news line", () => {
  it("gives its place and what it added", async () => {
    const { friends } = await start({});
    const top: TopPlay[] = [300, 290, 280].map((pp, i) => ({ beatmapId: i + 1, pp, accuracy: 98, mods: [], at: ago(i === 1 ? 2 : 400) }));
    const plays = friends.friendPlays(5, top);
    const news = friends.newPlays(plays);
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ beatmapId: 2, place: 2 });
    // 300 + 290 × 0.95 + 280 × 0.9025, against 300 + 280 × 0.95.
    expect(news[0]!.gain).toBeCloseTo(262.2, 1);
    // Plays without a date (old saves) are left out rather than shown as new.
    expect(friends.friendPlays(5, [{ beatmapId: 1, pp: 1, accuracy: null, mods: [] }])).toEqual([]);
  });
});
