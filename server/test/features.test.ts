import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { TopPlay } from "@osu-pp/shared";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return (root.dir ||= mkdtempSync(join(tmpdir(), "hmi-")));
  },
}));

import { rateKey, visitorOf } from "../src/cloudflare";
import { splitTops } from "../src/compare";
import { plainText, signedByDiscord } from "../src/discord";
import { estimatePast, historyOf, recordDay } from "../src/history";
import { allowed, foreignPage, weightOf } from "../src/limits";
import { arWith } from "../src/mapMeta";
import { fillTemplate, mapPage } from "../src/pages";
import { accuracyOf, asFullCombo, parseReplay } from "../src/replay";
import { pageOf } from "../src/stats";
import type { MapSummary } from "../src/summary";
import { addTo, readCollections, writeCollections } from "../../web/src/collectionDb";
import { readReplay } from "../../web/src/osr";
import { fromQuery, toQuery } from "../../web/src/share";
import { beatmapPath, parseRoute, pathOf } from "../../web/src/route";

const play = (beatmapId: number, pp: number, at?: string): TopPlay => ({ beatmapId, pp, accuracy: 98, mods: [], at });

describe("who is asking", () => {
  it("believes Cloudflare's headers only when the connection comes from Cloudflare", () => {
    const headers = { "cf-connecting-ip": "203.0.113.9", "cf-ipcountry": "fr" };
    expect(visitorOf({ headers: { ...headers, "x-forwarded-for": "1.2.3.4, 172.70.1.1" }, ip: "172.18.0.3" })).toEqual({ ip: "203.0.113.9", country: "FR" });
    expect(visitorOf({ headers: { ...headers, "x-forwarded-for": "198.51.100.7" }, ip: "172.18.0.3" })).toEqual({ ip: "198.51.100.7", country: undefined });
  });

  it("counts an IPv6 customer once", () => {
    expect(rateKey("2001:db8:1:2:aaaa::1")).toBe(rateKey("2001:db8:1:2:bbbb:cccc::2"));
    expect(rateKey("2001:db8:1:2::1")).not.toBe(rateKey("2001:db8:1:3::1"));
    expect(rateKey("203.0.113.9")).toBe("203.0.113.9");
  });

  it("limits heavy requests, then lets them through again a minute later", () => {
    const now = 1_000_000;
    let passed = 0;
    for (let i = 0; i < 100; i++) if (allowed("a", "heavy", now)) passed++;
    expect(passed).toBe(24);
    expect(allowed("b", "heavy", now)).toBe(true);
    expect(allowed("a", "heavy", now + 60_001)).toBe(true);
    expect(weightOf("/api/user/:name")).toBe("heavy");
    expect(weightOf("/api/collection")).toBe("bulk");
    expect(weightOf("/*")).toBeNull();
    // A route nobody thought of listing still has a limit.
    expect(weightOf("/api/something-new")).toBe("normal");
  });
});

describe("requests that change something", () => {
  it("must come from a page of this site", () => {
    const host = "how-much-is-it.com";
    expect(foreignPage({ host, origin: "https://how-much-is-it.com" })).toBe(false);
    expect(foreignPage({ host, origin: "https://how-much-is-it.com", "sec-fetch-site": "same-origin" })).toBe(false);
    expect(foreignPage({ host })).toBe(false);
    expect(foreignPage({ host, origin: "https://evil.example" })).toBe(true);
    expect(foreignPage({ host, origin: "null" })).toBe(true);
    expect(foreignPage({ host, origin: "https://how-much-is-it.com", "sec-fetch-site": "cross-site" })).toBe(true);
  });
});

describe("pages", () => {
  const template = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  const map: MapSummary = {
    id: 5, setId: 6, mode: "osu", title: 'A <b> & "x" $& $1', artist: "Me", creator: "you", version: "Extra", status: "ranked", stars: 6.123, lengthSeconds: 95, bpm: 180, ar: 9,
    maxCombo: 500, style: "jump", pp: [{ combo: "NM", pp: 312.4, stars: 6.123 }, { combo: "DT", pp: 712, stars: 8.5 }], curve: [{ accuracy: 100, pp: 312.4 }], difficulties: [],
  };

  it("shows a picture that is there, of the size it says", () => {
    const meta = (name: string) => new RegExp(`property="${name}" content="([^"]*)"`).exec(template)?.[1];
    const file = readFileSync(new URL(`../../web/public${new URL(meta("og:image")!).pathname}`, import.meta.url));
    expect([file.readUInt32BE(16), file.readUInt32BE(20)].map(String)).toEqual([meta("og:image:width"), meta("og:image:height")]);
    expect(fillTemplate(template, { title: "t", description: "d", path: "/" })).toContain(`content="${meta("og:image")}"`);
  });

  it("gives each map its own title, text, address and picture, safely written", () => {
    const html = fillTemplate(template, mapPage(map, false));
    expect(html).toContain("<title>Me - A &lt;b&gt; &amp; &quot;x&quot; $&amp; $1 [Extra] · 312pp</title>");
    expect(html).toContain('property="og:image" content="https://how-much-is-it.com/og/b/5.png"');
    expect(html).toContain('rel="canonical" href="https://how-much-is-it.com/b/5"');
    expect(html).toMatch(/og:description" content="SS: 312pp · DT 712pp/);
    expect(html).not.toContain("A <b>");
    expect(html).toContain('type="module"');
  });

  it("sends search engines the figures without the app", () => {
    const html = fillTemplate(template, mapPage(map, true));
    expect(html).not.toContain('type="module"');
    expect(html).toContain("<td>712</td>");
  });

  it("counts pages without saying which player was looked at", () => {
    expect(pageOf("/u/peppy")).toBe("player");
    expect(pageOf("/b/12")).toBe("beatmap");
    expect(pageOf("/")).toBe("maps:osu");
    expect(pageOf("/maps/mania")).toBe("maps:mania");
    expect(pageOf("/whatever")).toBe("other");
  });

  it("carries the mods of a map in its address, and nothing else", () => {
    const mods = (search: string) => {
      const route = parseRoute({ pathname: "/b/12", hash: "", search });
      return route.page === "beatmap" ? route.mods : null;
    };
    expect(beatmapPath(12)).toBe("/b/12");
    expect(beatmapPath(12, ["DT", "HD"])).toBe("/b/12?mods=HDDT");
    // Mods that change nothing, and those of a real score the page cannot pick.
    expect(beatmapPath(12, ["NF", "SD", "DC"])).toBe("/b/12?mods=HT");
    expect(mods("?mods=HDDT")).toEqual(["HD", "DT"]);
    expect(mods("?mods=hdxx<script>")).toEqual(["HD"]);
    expect(mods("")).toEqual([]);
    expect(pathOf(parseRoute({ pathname: "/b/12", hash: "", search: "?mods=HDDT" }))).toBe("/b/12");
  });

  it("keeps the old addresses working", () => {
    const at = (pathname: string, hash = "", search = "") => pathOf(parseRoute({ pathname, hash, search }));
    expect(at("/", "#/mania/b/123")).toBe("/b/123");
    expect(at("/", "#/taiko/maps")).toBe("/maps/taiko");
    expect(at("/", "#/foryou")).toBe("/foryou");
    expect(at("/", "", "?b=77")).toBe("/b/77");
    expect(at("/u/%5BCrystal%5D")).toBe("/u/%5BCrystal%5D");
    expect(at("/u/%3Cscript%3E")).toBe("/");
    expect(at("/compare/a/b")).toBe("/compare/a/b");
    expect(at("/terms")).toBe("/terms");
    expect(at("/privacy")).toBe("/privacy");
  });
});

describe("players", () => {
  it("splits two tops into common and own maps", () => {
    const { common, onlyA, onlyB } = splitTops([play(1, 300), play(2, 200)], [play(2, 250), play(3, 100)]);
    expect(common.map((map) => [map.beatmapId, map.a.pp, map.b.pp])).toEqual([[2, 200, 250]]);
    expect([onlyA[0]!.beatmapId, onlyB[0]!.beatmapId]).toEqual([1, 3]);
  });

  it("rebuilds the past from the dates of the top plays", () => {
    const now = Date.parse("2026-12-24T12:00:00Z");
    const top = Array.from({ length: 10 }, (_, i) => play(i + 1, 300 - i, new Date(now - (i + 1) * 30 * 86_400_000).toISOString()));
    const past = estimatePast(top, 3000, now);
    expect(past[0]!.value).toBeLessThan(past[past.length - 1]!.value);
    expect(past[past.length - 1]).toEqual({ day: "2026-12-24", value: 3000 });
    for (let i = 1; i < past.length; i++) expect(past[i]!.value).toBeGreaterThanOrEqual(past[i - 1]!.value);
    expect(estimatePast([play(1, 100)], 100, now)).toEqual([]);
  });

  it("writes one point a day and shows it to its owner only", async () => {
    await Promise.all([recordDay(5, "osu", 1000, 50, "2026-12-01"), recordDay(5, "osu", 1010, 49, "2026-12-01"), recordDay(5, "taiko", 10, null, "2026-12-01")]);
    await recordDay(5, "osu", 1100, 40, "2026-12-02");
    const read = (own: boolean) => historyOf({ userId: 5, mode: "osu", pp: null, top: [], ranks: [], own });
    expect((await read(true)).pp).toEqual([{ day: "2026-12-01", value: 1010 }, { day: "2026-12-02", value: 1100 }]);
    expect((await read(false)).pp).toEqual([]);
  });
});

describe("map figures", () => {
  it("knows how fast an AR feels with the mods", () => {
    expect(arWith(9, [])).toBe(9);
    expect(arWith(9, ["DT"])).toBeCloseTo(10.33, 1);
    expect(arWith(9, ["HR"])).toBe(10);
    expect(arWith(10, ["DT"])).toBe(11);
  });
});

describe("replays", () => {
  const bytes = (over: { mode?: number; mods?: number; version?: number } = {}) => {
    const out: number[] = [];
    const short = (v: number) => out.push(v & 255, v >> 8);
    const int = (v: number) => out.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255);
    const text = (t: string) => out.push(0x0b, t.length, ...[...t].map((c) => c.charCodeAt(0)));
    out.push(over.mode ?? 0);
    int(over.version ?? 20240101);
    text("ab".repeat(16));
    text("me");
    text("0".repeat(32));
    [290, 8, 0, 60, 5, 2].forEach(short);
    int(12345678);
    short(210);
    out.push(0);
    int(over.mods ?? (8 | 64 | 512));
    return new Uint8Array(out).buffer;
  };

  it("reads the judgements and mods of a .osr", () => {
    expect(readReplay(bytes())).toMatchObject({ player: "me", mode: "osu", mods: ["HD", "NC"], lazer: false, n300: 290, n100: 8, misses: 2, combo: 210, checksum: "ab".repeat(16) });
    expect(readReplay(bytes({ version: 30000016 })).lazer).toBe(true);
    expect(() => readReplay(bytes({ mods: 1 << 11 }))).toThrow("auto");
    expect(() => readReplay(new TextEncoder().encode("hello").buffer)).toThrow();
  });

  it("counts accuracy like each mode, and turns misses into hits", () => {
    const score = parseReplay({ checksum: "a".repeat(32), mode: "osu", mods: [], lazer: false, n300: 90, n100: 5, n50: 0, geki: 0, katu: 0, misses: 5, combo: 50 });
    expect(accuracyOf("osu", score)).toBeCloseTo(91.67, 2);
    expect(accuracyOf("osu", asFullCombo("osu", score))).toBeCloseTo(96.67, 2);
    expect(accuracyOf("mania", { n300: 0, n100: 0, n50: 0, geki: 10, katu: 0, misses: 0, lazer: true })).toBe(100);
    expect(() => parseReplay({ checksum: "x", mode: "osu" })).toThrow();
    expect(() => parseReplay({ ...score, n300: -1 })).toThrow();
  });
});

describe("osu! collections", () => {
  it("adds maps to one collection and leaves the others byte for byte", () => {
    const db = { version: 20240820, collections: [{ name: "Été ★", hashes: ["a".repeat(32)] }, { name: "", hashes: [] }] };
    const file = writeCollections(db);
    expect(readCollections(file.buffer)).toEqual(db);
    const { db: next, added } = addTo(readCollections(file.buffer), "farm", ["b".repeat(32), "b".repeat(32), "c".repeat(32)]);
    expect(added).toBe(2);
    expect(next.collections.slice(0, 2)).toEqual(db.collections);
    expect(addTo(next, "farm", ["b".repeat(32)]).added).toBe(0);
    expect(() => readCollections(new Uint8Array([...file, 1]).buffer)).toThrow();
  });
});

describe("shared searches", () => {
  it("survives the trip through an address", () => {
    const search = {
      ppMin: "400", ppMax: "512,5", query: "tv size", styles: ["stream", "tech"] as never, sort: [{ key: "pp", dir: "asc" }, { key: "farm", dir: "desc" }] as never,
      ranges: { stars: { min: "5", max: "" }, bpm: { min: "", max: "" }, ar: { min: "", max: "10" }, length: { min: "", max: "1:30" } },
      filters: { EZ: "off", HD: "on", HR: "any", DT: "on", HT: "off", FL: "off" } as never,
    };
    expect(fromQuery(`?${toQuery(search)}`)).toEqual({ ...search, ppMax: "512.5" });
    expect(fromQuery("?utm_source=x")).toBeNull();
    expect(fromQuery("?pp=1-2&type=nope.jump&mods=ZZHD&sort=bad")).toMatchObject({ styles: ["jump"], filters: { HD: "on", DT: "off" }, sort: [{ key: "farm", dir: "desc" }] });
  });
});

describe("Discord", () => {
  it("only answers requests Discord signed, once", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    process.env.DISCORD_APP_ID = "123456789012345678";
    process.env.DISCORD_PUBLIC_KEY = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
    const stamp = "1700000000";
    const now = 1_700_000_010_000;
    const body = '{"type":1}';
    const signature = sign(null, Buffer.from(stamp + body), privateKey).toString("hex");
    expect(signedByDiscord(signature, stamp, body, now)).toBe(true);
    expect(signedByDiscord(signature, stamp, `${body} `, now)).toBe(false);
    expect(signedByDiscord(signature, stamp, body, now + 3_600_000)).toBe(false);
    expect(signedByDiscord("00".repeat(64), stamp, body, now)).toBe(false);
    expect(signedByDiscord(undefined, undefined, body, now)).toBe(false);
  });

  it("shows names as plain text", () => {
    expect(plainText("[a](b) *x* @everyone")).not.toMatch(/(^|[^\\])[[*]/);
    expect(plainText("@everyone")).not.toBe("@everyone");
  });
});
