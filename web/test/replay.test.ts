import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ReplayError, readReplay, replayFrames, type Frame } from "../src/osr";
import { judge, keysOf, type JudgeOptions } from "../src/player/judge";
import { judgeOther } from "../src/player/judgeModes";
import { unlzma } from "../src/player/lzma";
import { fruitsOf } from "../src/player/modes";
import { parseOsu, stackNotes } from "../src/player/osuFile";
import { Zip } from "../src/player/zip";

/** "0|256|-500|0,-1|256|-500|0,100|100|100|0,900|100|100|5,60|100|100|0,440|200|200|10,50|200|200|0,-12345|0|0|42", packed as osu! does. */
const PACKED = Buffer.from("XQAAIAD//////////wAYHwJDUQO0AFVX2FOrBI1oAoqR+iIXhT6axL/kw4cH5OS0oKgyFOHGRBvwVfFvGs4PnD0OGt7//90zAAA=", "base64");

const osu = (mode: number, objects: string[], extra = "") => `osu file format v14

[General]
Mode: ${mode}
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:8
ApproachRate:9
SliderMultiplier:1
SliderTickRate:1

[TimingPoints]
0,500,4,2,1,60,1,0
${extra}
[HitObjects]
${objects.join("\n")}
`;

function file(options: { bits?: number; version?: number } = {}): ArrayBuffer {
  const out: number[] = [];
  const byte = (value: number) => out.push(value & 255);
  const short = (value: number) => (byte(value), byte(value >> 8));
  const int = (value: number) => (short(value), short(value >> 16));
  const text = (value: string) => (byte(0x0b), byte(value.length), [...value].forEach((sign) => byte(sign.charCodeAt(0))));
  byte(0);
  int(options.version ?? 20_240_820);
  text("0123456789abcdef0123456789ABCDEF");
  text("Someone");
  text("0".repeat(32));
  [2, 0, 0, 0, 0, 0].forEach(short);
  int(600);
  short(2);
  byte(1);
  int(options.bits ?? 0);
  text("0|1,1000|0.5");
  for (let i = 0; i < 8; i++) byte(0);
  int(PACKED.length);
  out.push(...PACKED);
  for (let i = 0; i < 8; i++) byte(0);
  return new Uint8Array(out).buffer;
}

describe("replay files", () => {
  it("unpacks what osu! packed", () => {
    expect(new TextDecoder().decode(unlzma(PACKED))).toMatch(/^0\|256\|-500\|0,.*-12345\|0\|0\|42$/);
    expect(() => unlzma(PACKED.subarray(0, 30))).toThrow();
  });

  it("reads the counts, the health and the cursor", () => {
    const replay = readReplay(file({ bits: 8 | 64 | 512 }));
    expect(replay).toMatchObject({ mode: "osu", player: "Someone", checksum: "0123456789abcdef0123456789abcdef", mods: ["HD", "NC"], n300: 2, combo: 2, lazer: false });
    expect(replay.life).toEqual([[0, 1], [1000, 0.5]]);
    const frames = replayFrames(replay);
    expect(frames.map((frame) => frame.time)).toEqual([99, 999, 1059, 1499, 1549]);
    expect(frames[1]).toEqual({ time: 999, x: 100, y: 100, keys: 5 });
  });

  it("gives the total score of osu!stable, from which osu! finds the slider breaks", () => {
    expect(readReplay(file())).toMatchObject({ legacyScore: 600 });
    // ScoreV2 and osu!lazer count theirs another way.
    expect(readReplay(file({ bits: 1 << 29 }))).not.toHaveProperty("legacyScore");
    expect(readReplay(file({ version: 30_000_016 }))).not.toHaveProperty("legacyScore");
  });

  it("refuses what is not a player's replay", () => {
    expect(() => readReplay(new TextEncoder().encode("hello there").buffer as ArrayBuffer)).toThrow(ReplayError);
    expect(() => readReplay(file({ bits: 1 << 11 }))).toThrow("auto");
  });
});

describe("judging a replay", () => {
  const totals = { n300: 0, n100: 0, n50: 0, misses: 0, combo: 0, score: 0 };
  const options = (patch: Partial<JudgeOptions["totals"]>): JudgeOptions => ({ od: 8, preempt: 600, radius: 36.48, rate: 1, lazer: false, place: (o) => o, shift: (_o, p) => p, totals: { ...totals, ...patch }, scoreRate: 1 });

  it("finds each hit, its timing and the miss", () => {
    const map = parseOsu(osu(0, ["100,100,1000,5,0", "200,200,1500,1,0", "300,300,2000,1,0"]));
    const frames: Frame[] = [
      { time: 0, x: 100, y: 100, keys: 0 },
      { time: 1010, x: 100, y: 100, keys: 5 },
      { time: 1060, x: 100, y: 100, keys: 0 },
      { time: 1550, x: 200, y: 200, keys: 10 },
      { time: 1600, x: 200, y: 200, keys: 0 },
      { time: 2400, x: 200, y: 200, keys: 0 },
    ];
    const judged = judge(map, frames, options({ n300: 1, n100: 1, misses: 1, combo: 2 }));
    expect(judged.marks).toBe("310");
    expect(judged.notes.map((note) => note.error)).toEqual([10, 50, null]);
    expect(judged.presses.map((press) => press.key)).toEqual([0, 1]);
    expect(judged.moments.at(-1)).toMatchObject({ n300: 1, n100: 1, misses: 1, best: 2, combo: 0 });
    expect(judged.sure).toBe(true);
  });

  it("always ends on the replay's own totals", () => {
    const map = parseOsu(osu(0, ["100,100,1000,5,0", "200,200,1500,1,0"]));
    const frames: Frame[] = [{ time: 0, x: 100, y: 100, keys: 0 }, { time: 1000, x: 100, y: 100, keys: 1 }, { time: 1032, x: 200, y: 200, keys: 0 }, { time: 1531, x: 200, y: 200, keys: 1 }, { time: 1600, x: 200, y: 200, keys: 0 }];
    expect(judge(map, frames, options({ n300: 1, n100: 1, combo: 2 })).marks).toBe("31");
  });

  it("follows a slider to its end, or not", () => {
    const map = parseOsu(osu(0, ["100,100,1000,6,0,L|200:100,1,100"]));
    const slider = map.objects[0]!;
    expect(slider.endTime).toBe(1500);
    const run = (last: number) => judge(map, [{ time: 0, x: 100, y: 100, keys: 0 }, { time: 1000, x: 100, y: 100, keys: 1 }, { time: last, x: 100 + (last - 1000) / 5, y: 100, keys: 1 }, { time: last + 1, x: 400, y: 300, keys: 0 }, { time: 1600, x: 400, y: 300, keys: 0 }], options(last > 1400 ? { n300: 1 } : { n100: 1 }));
    expect(run(1500).marks).toBe("3");
    expect(run(1200).marks).toBe("1");
  });

  it("reads the keys", () => {
    expect(keysOf(5)).toEqual([true, false, false, false]);
    expect(keysOf(5, true)).toEqual([true, false, true, false]);
    expect(keysOf(2)).toEqual([false, false, false, true]);
  });

  it("stacks notes on the same spot", () => {
    const map = parseOsu(osu(0, ["100,100,1000,5,0", "100,100,1100,1,0", "100,100,1200,1,0", "300,300,2000,1,0"]));
    stackNotes(map, 600);
    expect(map.objects.map((o) => o.stack)).toEqual([2, 1, 0, 0]);
  });
});

describe("the other modes", () => {
  const totals = { n300: 0, n100: 0, n50: 0, geki: 0, katu: 0, misses: 0, combo: 0, score: 0 };
  const press = (time: number, keys: number, x = 256): Frame[] => [{ time, x, y: 0, keys }, { time: time + 20, x, y: 0, keys: 0 }];

  it("taiko: the colour counts", () => {
    const map = parseOsu(osu(1, ["256,192,1000,5,0", "256,192,1500,1,8", "256,192,2000,1,0"]));
    const judged = judgeOther(map, [{ time: 0, x: 0, y: 0, keys: 0 }, ...press(1000, 1), ...press(1500, 2), ...press(2000, 2)], { hr: false, ez: false, radius: 36, totals: { ...totals, n300: 2, misses: 1 } });
    expect(judged.notes.map((note) => note.mark)).toEqual([300, 300, 0]);
    expect(judged.sure).toBe(true);
  });

  it("catch: fruits under the plate, droplets apart", () => {
    const map = parseOsu(osu(2, ["100,192,1000,5,0", "300,192,2000,1,0", "100,192,3000,2,0,L|200:192,1,100"]));
    const fruits = fruitsOf(map);
    expect(fruits.filter((fruit) => fruit.kind === "fruit")).toHaveLength(4);
    expect(fruits.some((fruit) => fruit.kind === "tiny")).toBe(true);
    const judged = judgeOther(map, [{ time: 0, x: 100, y: 0, keys: 0 }, { time: 2000, x: 100, y: 0, keys: 0 }, { time: 3000, x: 100, y: 0, keys: 0 }, { time: 3500, x: 200, y: 0, keys: 0 }], { hr: false, ez: false, radius: 36, totals: { ...totals, n300: 3, misses: 1 } });
    expect(judged.moments.at(-1)).toMatchObject({ n300: 3, misses: 1, best: 2 });
  });

  it("mania: each column on its own", () => {
    const map = parseOsu(osu(3, ["64,192,1000,5,0", "448,192,1000,1,0", "192,192,1500,1,0"]));
    const judged = judgeOther(map, [{ time: 0, x: 0, y: 0, keys: 0 }, { time: 1005, x: 9, y: 0, keys: 0 }, { time: 1050, x: 0, y: 0, keys: 0 }, { time: 1600, x: 2, y: 0, keys: 0 }, { time: 1650, x: 0, y: 0, keys: 0 }], { hr: false, ez: false, radius: 36, totals: { ...totals, geki: 2, n100: 1 } });
    expect(judged.notes.map((note) => note.mark)).toEqual([300, 300, 100]);
    expect(judged.sure).toBe(true);
  });
});

describe("skins", () => {
  it("opens a zip, packed or not, and refuses a lying one", async () => {
    const build = (size?: number) => {
      const files = [{ name: "skin.ini", data: Buffer.from("[General]"), method: 0 }, { name: "a/hit.txt", data: Buffer.from("x".repeat(500)), method: 8 }];
      const parts: Buffer[] = [];
      const central: Buffer[] = [];
      let at = 0;
      for (const { name, data, method } of files) {
        const body = method ? deflateRawSync(data) : data;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(name.length, 26);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(method, 10);
        entry.writeUInt32LE(body.length, 20);
        entry.writeUInt32LE(size ?? data.length, 24);
        entry.writeUInt16LE(name.length, 28);
        entry.writeUInt32LE(at, 42);
        parts.push(local, Buffer.from(name), body);
        central.push(entry, Buffer.from(name));
        at += 30 + name.length + body.length;
      }
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(files.length, 10);
      end.writeUInt32LE(at, 16);
      return new Zip(new Uint8Array(Buffer.concat([...parts, ...central, end])));
    };
    const zip = build();
    expect(zip.entries.map((entry) => entry.name)).toEqual(["skin.ini", "a/hit.txt"]);
    expect(new TextDecoder().decode(await zip.read(zip.entries[0]!))).toBe("[General]");
    expect((await zip.read(zip.entries[1]!)).length).toBe(500);
    await expect(build(10).read(build(10).entries[1]!)).rejects.toThrow("size");
    expect(() => new Zip(new Uint8Array(100))).toThrow();
  });
});
