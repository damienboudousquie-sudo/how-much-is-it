import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { farmHint, farmScores, guessedScores, lengthScore, matchesAnyStyle, matchesStyleScores, primaryStyle, secondaryStyles, styleScores, typeFit } from "@osu-pp/shared";
import { analyzePatterns } from "../src/patterns";

/** Builds a minimal osu! standard map from [x, y, time] circles at one BPM. */
function osuFile(bpm: number, circles: [number, number, number][], extra = ""): string {
  const beat = 60_000 / bpm;
  return [
    "osu file format v14",
    "[General]",
    "Mode: 0",
    "[Difficulty]",
    "CircleSize:4",
    "SliderMultiplier:1.4",
    "[TimingPoints]",
    `0,${beat},4,2,0,100,1,0`,
    "[HitObjects]",
    ...circles.map(([x, y, time]) => `${x},${y},${Math.round(time)},1,0,0:0:0:0:`),
    extra,
  ].join("\n");
}

function streams(bpm: number, count: number): [number, number, number][] {
  const quarter = 60_000 / bpm / 4;
  return Array.from({ length: count }, (_, index) => [200 + (index % 16) * 12, 200, 1000 + index * quarter]);
}

function jumps(bpm: number, count: number): [number, number, number][] {
  const half = 60_000 / bpm / 2;
  return Array.from({ length: count }, (_, index) => [index % 2 === 0 ? 60 : 450, index % 4 < 2 ? 80 : 300, 1000 + index * half]);
}

describe("pattern analysis", () => {
  it("reads a full 1/4 map as a stream map", () => {
    const profile = analyzePatterns(osuFile(180, streams(180, 400)))!;
    expect(profile.streamShare).toBeGreaterThan(0.9);
    expect(profile.longestStream).toBe(400);
    const scores = styleScores(profile);
    expect(primaryStyle(scores)).toBe("stream");
    expect(matchesStyleScores(scores, "jump")).toBe(false);
  });

  it("reads spaced 1/2 as jumps even when notes per beat look like a stream", () => {
    const profile = analyzePatterns(osuFile(200, jumps(200, 400)))!;
    expect(profile.jumpShare).toBeGreaterThan(0.9);
    expect(profile.streamShare).toBe(0);
    expect(primaryStyle(styleScores(profile))).toBe("jump");
  });

  it("keeps fast 1/2 jumps as jumps, not speed (DT aim maps)", () => {
    const scores = styleScores(analyzePatterns(osuFile(260, jumps(260, 400)))!);
    expect(primaryStyle(scores)).toBe("jump");
    expect(matchesStyleScores(scores, "speed")).toBe(false);
  });

  it("tags fast streams speed, and counts DT in the speed", () => {
    const fastStreams = styleScores(analyzePatterns(osuFile(250, streams(250, 400)))!);
    expect(primaryStyle(fastStreams)).toBe("stream");
    expect(secondaryStyles(fastStreams)).toEqual(["speed"]);
    expect(matchesStyleScores(fastStreams, "speed")).toBe(true);
    expect(matchesStyleScores(fastStreams, "stream")).toBe(true);
    const plain = analyzePatterns(osuFile(170, streams(170, 400)))!;
    expect(secondaryStyles(styleScores(plain))).toEqual([]);
    expect(secondaryStyles(styleScores(plain, undefined, 1.5))).toEqual(["speed"]);
  });

  it("puts jumps mixed with bursts in hybrid, and narrows with a secondary tag", () => {
    const profile = {
      v: 3, objects: 900, bpm: 190, streamShare: 0.07, burstShare: 0.26, doubleShare: 0.02, longestStream: 9,
      streamSpacing: 1.2, jumpShare: 0.4, jumpSpacing: 5, speedShare: 0, sliderShare: 0.22, irregularShare: 0.01,
      rhythmEntropy: 1.7, svChanges: 3, drain: 150,
    };
    const scores = styleScores(profile);
    expect(primaryStyle(scores)).toBe("hybrid");
    expect(matchesAnyStyle(scores, ["jump"])).toBe(false);
    expect(matchesAnyStyle(scores, ["hybrid"])).toBe(true);
    expect(matchesAnyStyle(scores, ["hybrid", "tech"])).toBe(matchesStyleScores(scores, "tech"));
  });

  it("treats 1/8 streams at half BPM as 1/4 streams", () => {
    const quarter = 60_000 / 100 / 8;
    const circles: [number, number, number][] = Array.from({ length: 300 }, (_, index) => [200 + (index % 10) * 10, 200, 1000 + index * quarter]);
    const profile = analyzePatterns(osuFile(100, circles))!;
    expect(profile.bpm).toBe(200);
    expect(profile.irregularShare).toBeLessThan(0.05);
    // 200 BPM streams once rescaled: plain streams, speed starts around 240.
    expect(primaryStyle(styleScores(profile))).toBe("stream");
  });

  it("reads the wide 1/4 of a slow song as jumps, and leaves its tight ones as a stream", () => {
    // 89 BPM on paper, 178 as it is played: every 1/4 is a full jump (Despacito).
    const wide = analyzePatterns(osuFile(89, jumps(178, 400)))!;
    expect(wide.bpm).toBe(178);
    expect(wide.jumpShare).toBeGreaterThan(0.9);
    expect(primaryStyle(styleScores(wide))).toBe("jump");
    // A slow stream map, often played with DT.
    const tight = analyzePatterns(osuFile(128, streams(128, 400)))!;
    expect(tight.bpm).toBe(128);
    expect(primaryStyle(styleScores(tight))).toBe("stream");
    // Spaced streams at a usual BPM are not touched.
    expect(analyzePatterns(osuFile(170, jumps(340, 400)))!.bpm).toBe(170);
  });

  it("keeps mixed maps out of jump and stream", () => {
    const base = {
      v: 3, objects: 800, bpm: 190, streamShare: 0, burstShare: 0, doubleShare: 0.02, longestStream: 9,
      streamSpacing: 1.2, jumpShare: 0.6, jumpSpacing: 6, speedShare: 0, sliderShare: 0.3, irregularShare: 0.01,
      rhythmEntropy: 1.6, svChanges: 3, drain: 120,
    };
    const lists = (change: Partial<typeof base>) => {
      const scores = styleScores({ ...base, ...change });
      return (["jump", "stream", "hybrid"] as const).filter((style) => matchesStyleScores(scores, style));
    };
    expect(lists({})).toEqual(["jump"]);
    // Sliders do not make a jump map a mix.
    expect(lists({ jumpShare: 0.56, sliderShare: 0.48 })).toEqual(["jump"]);
    // A few bursts neither (Angel Of Darkness [Another++]).
    expect(lists({ jumpShare: 0.543, streamShare: 0.037, burstShare: 0.12, sliderShare: 0.19 })).toEqual(["jump"]);
    // As many bursts as that, yes (Guilty Grimoire).
    expect(lists({ jumpShare: 0.55, streamShare: 0.03, burstShare: 0.34 })).toEqual(["hybrid"]);
    // Bursts alone, with jumps in between: a mix, not a stream map (Sidetracked Day [HyperPigeon's Insane]).
    expect(lists({ jumpShare: 0.33, streamShare: 0.03, burstShare: 0.6 })).toEqual(["hybrid"]);
    // Long streams carry it: a stream map, jumps or not (FREEDOM DiVE).
    expect(lists({ jumpShare: 0.3, streamShare: 0.45, burstShare: 0.12 })).toEqual(["stream"]);
  });

  it("tells streams that stop and turn from streams that run", () => {
    // Foolish Hero [Jean-Mi's Hi-Tech Ninja], then a plain stream map with the same share of streams.
    const foolish = {
      v: 3, objects: 1465, bpm: 175, streamShare: 0.24, burstShare: 0.393, doubleShare: 0.074, longestStream: 17, streamSpacing: 1.31,
      jumpShare: 0.118, jumpSpacing: 5.69, speedShare: 0, sliderShare: 0.341, irregularShare: 0, rhythmEntropy: 1.44, svChanges: 45, drain: 208,
      chainSpacing: 1.13, cutShare: 0.06, kickShare: 0.23, speedChange: 0.42, flowShare: 0.38,
    };
    const plain = { ...foolish, doubleShare: 0.01, svChanges: 6, cutShare: 0, kickShare: 0.03, flowShare: 0.56 };
    const [tech, run] = [styleScores(foolish), styleScores(plain)];
    expect(primaryStyle(tech)).toBe("stream");
    expect(secondaryStyles(tech)).toEqual(["tech"]);
    expect(secondaryStyles(run)).toEqual([]);
    expect(matchesStyleScores(tech, "stream")).toBe(true);
    expect(matchesStyleScores(tech, "tech")).toBe(true);
    expect(matchesStyleScores(run, "tech")).toBe(false);
    // After the plain ones among streams, not when tech is what is looked for.
    expect(typeFit(tech, ["stream"], 1)).toBeLessThan(typeFit(run, ["stream"], 1) * 0.6);
    expect(typeFit(tech, ["tech"], 1)).toBeGreaterThan(0.8);
    // Not read again yet: no guess.
    const { cutShare: _cut, kickShare: _kick, flowShare: _flow, ...old } = foolish;
    expect(secondaryStyles(styleScores(old))).toEqual([]);
  });

  it("measures cuts, kick sliders and flow", () => {
    const quarter = 60_000 / 180 / 4;
    const straight = analyzePatterns(osuFile(180, streams(180, 320)))!;
    expect(straight.cutShare).toBeLessThan(0.07);
    expect(straight.kickShare).toBe(0);
    // Every fourth note of the stream is somewhere else.
    const cut = analyzePatterns(osuFile(180, Array.from({ length: 320 }, (_, index) => [120 + (index % 4) * 10 + (index % 8 < 4 ? 0 : 200), 200, 1000 + index * quarter])))!;
    expect(cut.streamShare).toBeGreaterThan(0.9);
    expect(cut.cutShare).toBeGreaterThan(0.2);
    // 1/4 sliders, each followed by the next one a 1/4 later.
    const kicks = Array.from({ length: 200 }, (_, index) => `${100 + (index % 5) * 60},200,${Math.round(1000 + index * 2 * quarter)},2,0,L|${135 + (index % 5) * 60}:200,1,35`);
    const kick = analyzePatterns(osuFile(180, [], kicks.join("\n")))!;
    expect(kick.kickShare).toBeGreaterThan(0.9);
    expect(kick.streamShare).toBe(0);
  });

  it("tags alternating maps by their spacing, not by their BPM", () => {
    const base = {
      v: 3, objects: 1000, bpm: 155, streamShare: 0.12, burstShare: 0.3, doubleShare: 0.1, longestStream: 12, streamSpacing: 1.3, jumpShare: 0.15, jumpSpacing: 5,
      speedShare: 0, sliderShare: 0.43, irregularShare: 0.01, rhythmEntropy: 1.8, svChanges: 9, drain: 200, chainSpacing: 1.4, cutShare: 0.01, kickShare: 0.19, speedChange: 0.42, flowShare: 0.25,
    };
    expect(secondaryStyles(styleScores(base))).toContain("alt");
    expect(secondaryStyles(styleScores({ ...base, chainSpacing: 0.7, kickShare: 0.05, bpm: 190 }))).not.toContain("alt");
  });

  it("skips non-standard maps", () => {
    expect(analyzePatterns(osuFile(180, streams(180, 100)).replace("Mode: 0", "Mode: 3"))).toBeNull();
  });

  it("does not crash on the tiny fixture", () => {
    const text = readFileSync(new URL("./fixtures/tiny.osu", import.meta.url), "utf8");
    expect(() => analyzePatterns(text)).not.toThrow();
  });
});

describe("farm", () => {
  it("spots TV sizes and farm mappers", () => {
    expect(farmHint({ title: "Harumachi Clover (TV Size)", creator: "Sotarks", tags: "" })).toBe(1);
    expect(farmHint({ title: "Freedom Dive", creator: "Nakagawa-Kanon", tags: "" })).toBe(0);
  });

  it("prefers short drain", () => {
    expect(lengthScore(90)).toBe(1);
    expect(lengthScore(400)).toBeLessThan(lengthScore(180));
  });

  it("does not hold back short DT cuts", () => {
    expect(lengthScore(30)).toBe(1);
    expect(lengthScore(5)).toBeLessThan(lengthScore(15));
  });

  it("allows much longer stream maps than jump maps", () => {
    expect(lengthScore(339, ["stream"])).toBeGreaterThan(0.9);
    expect(lengthScore(339)).toBeLessThan(0.5);
    expect(lengthScore(339, ["jump", "stream"])).toBe(lengthScore(339, ["stream"]));
  });

  it("ranks a short low-star jump map above a long stream map worth the same pp", () => {
    const jump = { pp: 400, stars: 6.2, lengthSeconds: 85, hint: 0.5, scores: { ...guessedScores(null), jump: 1, stream: 0 } };
    const stream = { pp: 400, stars: 6.8, lengthSeconds: 280, hint: 0, scores: { ...guessedScores(null), jump: 0.1, stream: 1 } };
    const [jumpScore, streamScore] = farmScores([jump, stream], []);
    expect(jumpScore).toBeGreaterThan(streamScore!);
  });

  it("raises the maps players have in their top, and leaves the others as they were", () => {
    const map = (topShare?: number | null) => ({ pp: 450, stars: 6.5, lengthSeconds: 300, hint: 0, scores: { ...guessedScores(null), hybrid: 1, jump: 0, stream: 0 }, topShare });
    const [unknown, nobody, some, many, most] = farmScores([map(), map(0), map(0.05), map(0.15), map(0.4)], []);
    expect(nobody).toBe(unknown);
    expect(some).toBeGreaterThan(nobody!);
    expect(many! - nobody!).toBeGreaterThanOrEqual(33);
    expect(most).toBe(many);
    expect(Math.max(...farmScores([{ ...map(1), stars: 5, hint: 1, lengthSeconds: 90 }, map()], []))).toBeLessThanOrEqual(100);
  });

  it("lets stream maps in as the pp rise, behind jump maps", () => {
    const jump = { ...guessedScores(null), jump: 1, stream: 0, hybrid: 0 };
    const stream = { ...guessedScores(null), jump: 0, stream: 1, hybrid: 0 };
    expect(typeFit(stream, [], null, 500)).toBe(typeFit(stream, [], null, 0));
    expect(typeFit(stream, [], null, 625)).toBeGreaterThan(typeFit(stream, [], null, 560));
    expect(typeFit(stream, [], null, 800)).toBeGreaterThan(0.7);
    expect(typeFit(stream, [], null, 800)).toBeLessThan(typeFit(jump, [], null, 800));
    // Once a type is picked, the pp change nothing.
    expect(typeFit(stream, ["stream"], null, 800)).toBe(typeFit(stream, ["stream"], null, 100));
    expect(typeFit(stream, ["jump"], null, 800)).toBeLessThan(0.2);
  });

  it("judges the length by the type of the map when none is picked", () => {
    const map = (scores: object, lengthSeconds: number) => ({ pp: 700, stars: 7, lengthSeconds, hint: 0, scores: { ...guessedScores(null), jump: 0, stream: 0, hybrid: 0, ...scores } });
    const [shortStream, longStream, shortJump, longJump] = farmScores([map({ stream: 1 }, 120), map({ stream: 1 }, 290), map({ jump: 1 }, 120), map({ jump: 1 }, 290)], []);
    // Same pp for more time costs both the same; five minutes cost the jump map more.
    expect(shortJump! - longJump!).toBeGreaterThan(shortStream! - longStream! + 5);
  });
});
