import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return (root.dir ||= mkdtempSync(join(tmpdir(), "hmi-bot-")));
  },
}));

import { LANGS } from "@osu-pp/shared";
import { tooFast } from "../src/discord";
import { chartSvg, steps } from "../src/discord/chart";
import { COMMANDS, describe as said, GROUPS } from "../src/discord/commands";
import { cut, cutLines, link, listRow, mapLink, mapName, readMods, table } from "../src/discord/kit";
import { dropLink, dropOldLinks, forgetLinks, linkedIn, linkOf, setLink } from "../src/discord/links";
import { withMods } from "../src/discord/mapAnswers";
import { commandNames, help, matchCosts } from "../src/discord/moreAnswers";
import { neededCount, neededPlay } from "../src/discord/playerAnswers";
import { fcAccuracy, toPlay, weighted } from "../src/discord/scores";
import { TEXTS } from "../src/discord/texts";
import { bindLang } from "../src/locale";

interface Shape {
  name: string;
  description: string;
  name_localizations?: Record<string, string>;
  description_localizations?: Record<string, string>;
  options?: (Shape & { required?: boolean; choices?: unknown[]; autocomplete?: boolean })[];
}

describe("the bot's commands", () => {
  it("stay within what Discord accepts", () => {
    const check = (item: Shape) => {
      expect(item.name).toMatch(/^[a-z0-9_-]{1,32}$/);
      for (const text of [item.description, ...Object.values(item.description_localizations ?? {})]) {
        expect(text.length, `${item.name}: ${text}`).toBeGreaterThan(0);
        expect(text.length, `${item.name}: ${text}`).toBeLessThanOrEqual(100);
      }
    };
    expect(COMMANDS.length).toBeLessThanOrEqual(100);
    expect(new Set(commandNames).size).toBe(COMMANDS.length);
    let size = 0;
    for (const command of COMMANDS as Shape[]) {
      check(command);
      const options = command.options ?? [];
      expect(options.length).toBeLessThanOrEqual(25);
      expect(new Set(options.map((option) => option.name)).size).toBe(options.length);
      let optional = false;
      for (const option of options) {
        check(option);
        expect(option.choices?.length ?? 0).toBeLessThanOrEqual(25);
        if (option.choices) expect(option.autocomplete).toBeFalsy();
        // Discord wants the required ones first.
        if (!option.required) optional = true;
        else expect(optional, `${command.name} ${option.name}`).toBe(false);
      }
      size = Math.max(size, JSON.stringify([command.name, command.description, options.map((option) => [option.name, option.description, option.choices])]).length);
    }
    expect(size).toBeLessThan(8000);
  });

  it("are all in /help, in every language", () => {
    for (const lang of LANGS) {
      for (const command of COMMANDS) expect(said(command, lang)).toBeTruthy();
    }
    const listed = JSON.stringify(help());
    for (const name of commandNames) {
      expect(listed).toContain(`\`/${name}\``);
      expect(GROUPS.has(name)).toBe(true);
      expect(JSON.stringify(help(name).embeds)).toContain(`"/${name}"`);
    }
    expect(JSON.stringify(help("/pp").embeds)).toContain("accuracy");
    // An unknown name shows the list again.
    expect(JSON.stringify(help("nothing").embeds)).toBe(JSON.stringify(help().embeds));
  });

  it("has every text in ten languages, with the same blanks", () => {
    for (const [key, row] of Object.entries(TEXTS as Record<string, readonly string[]>)) {
      expect(row.length, key).toBe(10);
      const blanks = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join();
      for (const text of row) {
        expect(text.length, key).toBeGreaterThan(0);
        expect(blanks(text), `${key}: ${text}`).toBe(blanks(row[0]!));
      }
    }
  });
});

describe("the bot's maths", () => {
  it("works out the play needed for a total", () => {
    const old = Array.from({ length: 100 }, (_, i) => 400 - i * 2);
    const base = weighted(old);
    const value = neededPlay(old, 50)!;
    const after = (more: number[]) => weighted([...old, ...more].sort((a, b) => b - a).slice(0, 100));
    expect(after([value]) - base).toBeCloseTo(50, 0);
    const count = neededCount(old, 200, 420)!;
    expect(after(Array(count).fill(420)) - base).toBeGreaterThanOrEqual(200);
    expect(after(Array(count - 1).fill(420)) - base).toBeLessThan(200);
    // A play that is too small never gets there.
    expect(neededCount(old, 200, 150)).toBeNull();
  });

  it("rates a match", () => {
    const costs = matchCosts([
      [{ user: 1, score: 600 }, { user: 2, score: 400 }],
      [{ user: 1, score: 900 }, { user: 2, score: 300 }],
      [{ user: 1, score: 700 }, { user: 3, score: 700 }],
      // Someone alone on a map proves nothing.
      [{ user: 2, score: 700 }, { user: 3, score: 0 }],
    ]);
    expect(costs.map((item) => item.user)).toEqual([1, 3, 2]);
    expect(costs[0]).toMatchObject({ played: 3 });
    expect(costs[0]!.cost).toBeCloseTo((1.2 + 1.5 + 1) / 3, 5);
    expect(costs[1]!.cost).toBeCloseTo((1 / 3) ** (1 / 3), 5);
    expect(matchCosts([])).toEqual([]);
  });

  it("knows what the mods do to a map", () => {
    expect(withMods({ ar: 9, od: 8, cs: 4, hp: 5 }, ["HD"])).toEqual({ ar: 9, od: 8, cs: 4, hp: 5 });
    const fast = withMods({ ar: 9, od: 8 }, ["DT"]);
    expect(fast.ar).toBeCloseTo(10.33, 2);
    expect(fast.od).toBeCloseTo(9.78, 1);
    expect(withMods({ ar: 9, cs: 4 }, ["HR"])).toEqual({ ar: 10, cs: 5.2 });
    expect(withMods({ ar: 9 }, ["EZ"]).ar).toBeCloseTo(4.5, 5);
  });

  it("draws round numbers beside a graph", () => {
    const lines = steps(9120, 12800);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) expect(line % 500).toBe(0);
    expect(chartSvg({ title: "<b>&", values: [5, 5, 5], labels: ["a", "b", "c"], kind: "line", upside: false, format: String })).not.toContain("<b>");
  });

  it("reads an osu! score, misses given back for the full combo", () => {
    const play = toPlay({ pp: null, accuracy: 0.97, mods: [{ acronym: "HD" }], passed: true, rank: "A", max_combo: 300, statistics: { great: 480, ok: 10, meh: 0, miss: 10 }, beatmap: { id: 5, version: "X" }, beatmapset: { id: 6, title: "T", artist: "A" } } as never, "osu")!;
    expect(play).toMatchObject({ mapId: 5, setId: 6, mods: ["HD"], misses: 10, passed: true, pp: null });
    expect(play.accuracy).toBeCloseTo(97, 5);
    expect(fcAccuracy(play)).toBeCloseTo(99, 5);
    expect(toPlay({} as never, "osu")).toBeNull();
  });

  it("reads mods however they are written", () => {
    bindLang("en");
    expect(readMods("+hddt", "osu").sort()).toEqual(["DT", "HD"]);
    expect(readMods("hd, dt", "osu").sort()).toEqual(["DT", "HD"]);
    expect(readMods("nm", "osu")).toEqual([]);
    expect(readMods(undefined, "osu")).toEqual([]);
    expect(cut("abcdef", 4)).toBe("abc…");
    expect(cutLines("one\ntwo\nthree", 9)).toBe("one\ntwo");
    expect(cutLines("one two three", 5)).toBe("one…");
  });
});

describe("what is written in a list", () => {
  /** How Discord reads a link; anything else shows its whole address. */
  const LINK = /^\[(?:\[[^\]]*\]|[^[\]]|\](?=[^[]*\]))*\]\(https:\/\/[^)\s]+\)$/;

  it("keeps links whole whatever the names", () => {
    const names = [
      ["Valley of the Vale", "Ascending from Fallen Elegance, the Reign of the Kingdom Roams Free Forevermore"],
      ["A Title Far Too Long to Fit (feat. Someone Else) -Extended Mix-", "A Very Long Collab Name's Extra Hard Expert [DT Edition]"],
      ["[Toy] _under_ *star* | pipe", "~Tilde~ [x] (y)"],
      ["][", "]["],
      ["Short", "Insane"],
      ["", ""],
    ] as const;
    for (const [title, version] of names) {
      const name = mapName({ title, version });
      expect(name.length).toBeLessThanOrEqual(50);
      expect(name).toMatch(/^[^[\]]*\[[^[\]]*\]$/);
      expect(mapLink({ mapId: 12, title, version })).toMatch(LINK);
    }
    expect(mapName({ title: "Short", version: "Insane" })).toBe("Short [Insane]");
    for (const player of ["[Toy]", "a]b", "[x", "-[ x ]-", "plain_name"]) expect(link(player, "https://how-much-is-it.com/u/1")).toMatch(LINK);
  });

  it("gives every line of a list the same shape", () => {
    expect(listRow(3, "name", ["a", null, "b"], ["c", "", "d"])).toBe("**#3 name**\na  b\n-# c · d");
    const rows = table([["", "Aireu", "TYROOOO"], ["Pp", "15 200", "10 499"], ["ランク", "#210", "#9 120"]]).split("\n").slice(1, -1);
    expect(rows).toEqual(["         Aireu  TYROOOO", "Pp      15 200   10 499", "ランク    #210   #9 120"]);
  });
});

describe("linked accounts", () => {
  it("keeps the two ids and the servers, and forgets on request", async () => {
    await setLink("111111", 42, "Someone", "999999");
    await setLink("111111", 42, "Someone", "888888");
    await setLink("222222", 42, "Someone", undefined);
    await setLink("333333", 43, "Other", "999999");
    expect(linkOf("111111")).toMatchObject({ osu: 42, name: "Someone", guilds: ["999999", "888888"] });
    expect(linkedIn("999999").map((item) => item.discord).sort()).toEqual(["111111", "333333"]);
    expect(Object.keys(JSON.parse(readFileSync(join(root.dir, "cache", "discord-links.json"), "utf8")))).toHaveLength(3);
    await dropOldLinks(Date.now() + 700 * 86_400_000);
    expect(linkOf("333333")).toBeDefined();
    await forgetLinks(42);
    expect(linkOf("111111")).toBeUndefined();
    expect(linkOf("222222")).toBeUndefined();
    expect(await dropLink("333333")).toBe(true);
    expect(await dropLink("333333")).toBe(false);
    await setLink("444444", 44, "Gone", undefined);
    await dropOldLinks(Date.now() + 731 * 86_400_000);
    expect(linkOf("444444")).toBeUndefined();
    expect(JSON.parse(readFileSync(join(root.dir, "cache", "discord-links.json"), "utf8"))).toEqual({});
  });
});

describe("pace", () => {
  it("lets a dozen through per half minute and person", () => {
    const results = Array.from({ length: 13 }, () => tooFast("777", 1000));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(tooFast("778", 1000)).toBe(false);
    expect(tooFast("777", 40_000)).toBe(false);
  });
});
