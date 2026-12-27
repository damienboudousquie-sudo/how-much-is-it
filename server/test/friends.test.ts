import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { weightedPp, type TopPlay } from "@osu-pp/shared";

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

/** The friends whose top was asked for, in order (7 is the player). */
const read = () => calls.map((call) => Number(/^\/users\/(\d+)\/scores/.exec(call.path)?.[1])).filter((id) => id > 0 && id !== 7);

/** Asks again, like the page does, until every top has been read. */
async function settled<T extends { pending: number }>(ask: () => Promise<T>): Promise<T> {
  for (;;) {
    const answer = await ask();
    if (answer.pending === 0) return answer;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

beforeEach(() => {
  vi.restoreAllMocks();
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

  it("keeps the tops over a restart, and only reads again the friends who came back to osu!", async () => {
    const seen = (id: number, days: number) => ({ target: { id, username: `friend${id}`, is_online: false, last_visit: ago(days), statistics: { pp: 4000 } } });
    const list = [relation(11, true, 4000, seen(11, 2)), relation(12, true, 3000, seen(12, 2)), relation(13, true, 2000, seen(13, 90))];
    const world = { friends: () => json(list), tops };
    const { friends } = await start(world);
    const first = await friends.friendsPage("sid");
    // Away for three months: read as well, but nothing on the page waits for them.
    expect([first.pending, first.missing]).toEqual([3, 2]);
    const before = await settled(() => friends.friendsPage("sid"));
    await vi.waitFor(() => expect(readdirSync(join(root.dir, "cache/friend-tops")).sort()).toEqual(["osu-11.json", "osu-12.json", "osu-13.json"]));
    expect(readFileSync(join(root.dir, "cache/friend-tops/osu-11.json"), "utf8")).not.toContain("friend");

    // Two hours later the site starts again; friend 12 has been back since.
    calls.length = 0;
    list[1] = relation(12, true, 3000, { target: { ...seen(12, 2).target, last_visit: new Date(Date.now() + 7_200_000).toISOString() } });
    const later = Date.now() + 2 * 3_600_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    vi.resetModules();
    const again = await import("../src/friends");
    const page = await again.friendsPage("sid");
    expect([page.pending, page.missing]).toEqual([1, 0]);
    expect(page.news.map((play) => play.beatmapId)).toEqual(before.news.map((play) => play.beatmapId));
    expect(page.passed).toEqual(before.passed);
    // On a map, what is known is the answer.
    expect(await again.friendsOnMap("sid", 1, "osu")).toMatchObject({ pending: 0, scores: [{ friend: 13 }, { friend: 11 }] });
    await settled(() => again.friendsPage("sid"));
    expect(read()).toEqual([12]);
  });

  it("reads the friends seen last first", async () => {
    const seen = (id: number, days: number) => relation(id, true, 4000, { target: { id, username: `friend${id}`, last_visit: ago(days), statistics: { pp: 4000 } } });
    const { friends } = await start({ friends: () => json([seen(21, 60), seen(22, 20), seen(23, 0.1), relation(24, true, 100), seen(25, 3)]), tops });
    await settled(() => friends.friendsPage("sid"));
    expect(read()).toEqual([23, 25, 24, 22, 21]);
  });

  it("deletes the file of a player who asks to be forgotten", async () => {
    const { friends, account } = await start({ friends: () => json([relation(11, true, 4000)]), tops });
    await settled(() => friends.friendsPage("sid"));
    const files = await import("../src/topFiles");
    await files.saveTop("osu", 7, { at: Date.now(), plays: [] });
    expect(await files.readTop("osu", 7)).not.toBeNull();
    await account.deleteAccount("sid");
    await vi.waitFor(async () => expect(await files.readTop("osu", 7)).toBeNull());
    expect(await files.readTop("osu", 11)).not.toBeNull();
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

  it("says that a refresh is on its way until it has arrived", async () => {
    const { friends } = await start({ friends: () => json([relation(11, true, 4000), relation(12, true, 3000)]), tops });
    await settled(() => friends.friendsPage("sid"));
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
      if (String(address).includes("/users/1")) await new Promise((resolve) => setTimeout(resolve, 150));
      return real(address, init);
    });
    const later = Date.now() + 10 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    expect((await friends.friendsPage("sid", { fresh: true })).pending).toBe(2);
    // The next requests of the page do not ask for a refresh: they must wait for it all the same.
    expect((await friends.friendsPage("sid")).pending).toBeGreaterThan(0);
    await settled(() => friends.friendsPage("sid"));
    expect(calls.filter((call) => call.path.startsWith("/users/11/")).length).toBe(2);
  });

  it("leaves a friend who cannot be read alone for a while, with the pp osu! gives", async () => {
    let down = true;
    const { friends } = await start({ friends: () => json([relation(11, true, 4000)]), tops });
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (address: string, init?: RequestInit) => {
      if (!down || !String(address).includes("/users/11/")) return real(address, init);
      calls.push({ path: "/users/11/", version: null });
      return Promise.resolve(json({}, 500));
    });
    const page = await settled(() => friends.friendsPage("sid"));
    expect(page.friends[0]).toMatchObject({ id: 11, pp: 4000 });
    const tried = calls.filter((call) => call.path.startsWith("/users/11/")).length;
    expect((await friends.friendsPage("sid", { fresh: true })).pending).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(calls.filter((call) => call.path.startsWith("/users/11/")).length).toBe(tried);
    // Three minutes later, even for the menu.
    down = false;
    const later = Date.now() + 3 * 60_000 + 1000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    expect((await friends.friendsPage("sid", { quiet: true })).pending).toBe(1);
    expect((await settled(() => friends.friendsPage("sid"))).news.length).toBeGreaterThan(0);
  });

  it("reads the friends of an open page before the ones of the menu", async () => {
    const many = Array.from({ length: 12 }, (_, i) => relation(100 + i, true, 5000 - i));
    let list = many;
    const { friends } = await start({ friends: () => json(list), tops });
    await friends.friendsPage("sid", { quiet: true });
    list = [relation(11, true, 4000)];
    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    await friends.friendsPage("sid", { fresh: true });
    await vi.waitFor(() => expect(calls.some((call) => call.path.startsWith("/users/11/"))).toBe(true), { timeout: 3000 });
    expect(calls.filter((call) => call.path.startsWith("/users/1") && !call.path.startsWith("/users/11/")).length).toBeLessThan(4);
  });

  it("falls back on the list of before when osu! is down, without asking at every request", async () => {
    let down = false;
    const { friends } = await start({ friends: () => (down ? json({}, 500) : json([relation(11, true, 4000)])), tops });
    await settled(() => friends.friendsPage("sid"));
    down = true;
    const later = Date.now() + 11 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    for (let i = 0; i < 4; i += 1) expect((await friends.friendsPage("sid")).friends).toHaveLength(1);
    expect(calls.filter((call) => call.path === "/friends").length).toBe(2);
  });

  it("does not keep a list that arrives after the account was deleted", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { friends, account } = await start({ friends: () => json([]), tops });
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (address: string, init?: RequestInit) =>
      String(address).endsWith("/friends") ? (calls.push({ path: "/friends", version: null }), new Promise<Response>((resolve) => (answer = resolve))) : real(address, init),
    );
    const asked = friends.friendsPage("sid").catch(() => null);
    await vi.waitFor(() => expect(calls.some((call) => call.path === "/friends")).toBe(true));
    await account.deleteAccount("sid");
    answer(json([relation(11, true, 4000)]));
    await asked;
    expect(friends.listKept(7)).toBe(false);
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

describe("when a top is read again", () => {
  it("goes by the friend's last visit, once a day at least", async () => {
    const { due } = (await start({})).friends;
    const now = Date.now();
    const [minutes, ttl] = [60_000, 25 * 60_000];
    const top = (age: number) => ({ at: now - age * minutes });
    expect(due(undefined, null, ttl, now)).toBe(true);
    expect(due(top(20), now, ttl, now)).toBe(false);
    expect(due(top(30), now, ttl, now)).toBe(true);
    // They hide their visits: as before.
    expect(due(top(30), null, ttl, now)).toBe(true);
    // Not back since, then back, then just before the reading (their last play may not have been counted).
    expect(due(top(600), now - 700 * minutes, ttl, now)).toBe(false);
    expect(due(top(600), now - 500 * minutes, ttl, now)).toBe(true);
    expect(due(top(600), now - 605 * minutes, ttl, now)).toBe(true);
    expect(due(top(25 * 60), now - 40 * 1440 * minutes, ttl, now)).toBe(true);
    expect(due({ ...top(600), retryAt: now + 1 }, now, ttl, now)).toBe(false);
  });
});

describe("a friend's total", () => {
  it("is not taken from another mode", async () => {
    const { friends } = await start({});
    const plays = friends.friendPlays(
      5,
      Array.from({ length: 100 }, (_, i) => ({ beatmapId: i + 1, pp: 300 - i, accuracy: 98, mods: [], at: ago(3) })),
    );
    const sum = weightedPp(plays.map((play) => play.pp));
    const friend = { id: 5, username: "f", avatarUrl: null, country: null, mutual: true, online: false, pp: 6000, rank: 5000 };
    expect(friends.inMode(friend, sum)).toMatchObject({ pp: 6000, rank: 5000 });
    expect(friends.inMode({ ...friend, pp: 12_000 }, sum)).toMatchObject({ pp: 5599, rank: null });
    expect(friends.inMode(friend, 0)).toMatchObject({ pp: null, rank: null });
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

describe("the newest plays", () => {
  it("leaves room for the friends who follow back, and for the last play of each one", async () => {
    const { friends } = await start({});
    const play = (friend: number, days: number) => ({ friend, beatmapId: friend * 1000 + days, setId: null, title: "", artist: "", version: "", stars: null, pp: 1, accuracy: null, mods: [], misses: 0, at: ago(days) });
    const plays = [play(3, 12), play(2, 9), play(2, 10), play(3, 13), ...Array.from({ length: 6 }, (_, i) => play(1, i + 1))];
    const kept = friends.newestOf(plays, new Set([2]), 3, true).map((item) => [item.friend, item.beatmapId % 1000]);
    expect(kept).toEqual([[1, 1], [1, 2], [1, 3], [2, 9], [2, 10], [3, 12]]);
    expect(friends.newestOf(plays, new Set([2]), 3)).toHaveLength(5);
  });
});
