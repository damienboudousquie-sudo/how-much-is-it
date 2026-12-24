import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoPlayer, earlyBy } from "../src/player/engine";
import { parseOsu } from "../src/player/osuFile";
import type { Skin } from "../src/player/skin";
import { wavOf } from "../src/player/song";

const osu = (version: number) => `osu file format v${version}

[General]
Mode: 0
SampleSet: Soft

[Difficulty]
CircleSize:4
ApproachRate:9
OverallDifficulty:8
SliderMultiplier:1
SliderTickRate:1

[TimingPoints]
0,500,4,2,1,60,1,0

[HitObjects]
${Array.from({ length: 8 }, (_, i) => `100,100,${2000 + i * 500},1,0`).join("\n")}
`;

describe("the song as plain sound", () => {
  it("writes a WAV file any browser reads", () => {
    const view = new DataView(wavOf([new Float32Array([0, 1, -1, 2]), new Float32Array([0.5, -0.5, 0, -2])], 44_100));
    const text = (at: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));
    expect([text(0), text(8), text(12), text(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint32(28, true), view.getUint16(34, true)]).toEqual([1, 2, 44_100, 176_400, 16]);
    expect(view.getUint32(4, true)).toBe(view.byteLength - 8);
    expect(view.getUint32(40, true)).toBe(16);
    expect(Array.from({ length: 8 }, (_, i) => view.getInt16(44 + i * 2, true))).toEqual([0, 16_384, 32_767, -16_383, -32_768, 0, 32_767, -32_768]);
  });

  it("knows how late the beat comes in the file", () => {
    expect(parseOsu(osu(14)).songLag).toBe(22);
    expect(parseOsu(osu(128)).songLag).toBe(22);
    expect(parseOsu(osu(3)).songLag).toBe(62);
  });

  it("makes up for Chrome only when the song is slowed with its pitch kept", () => {
    expect(earlyBy(1, true, true)).toBe(0);
    expect(earlyBy(1.5, true, true)).toBe(0);
    expect(earlyBy(0.75, false, true)).toBe(0);
    expect(earlyBy(0.75, true, false)).toBe(0);
    expect(earlyBy(0.75, true, true)).toBeCloseTo(28.6, 1);
  });
});

/** A browser reduced to its clocks: the sound card is 40 ms behind, a picture lasts 16 ms. */
describe("hitsounds and song together", () => {
  let now = 0;
  let paint: ((time: number) => void) | null = null;
  let started: { at: number; stopped: boolean }[] = [];
  let song: FakeSong;

  class FakeSong {
    currentTime = 0;
    playbackRate = 1;
    preservesPitch = true;
    volume = 1;
    paused = true;
    readyState = 4;
    ended?: () => void;
    constructor() {
      song = this;
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    addEventListener(_: string, act: () => void) {
      this.ended = act;
    }
  }
  class FakeContext {
    state = "running";
    destination = {};
    get currentTime() {
      return (now + 40) / 1000;
    }
    getOutputTimestamp() {
      return { contextTime: now / 1000, performanceTime: now };
    }
    decodeAudioData = () => Promise.resolve({});
    createGain = () => ({ gain: { value: 1 }, connect: () => undefined });
    createBufferSource = () => {
      const sound = { at: -1, stopped: false };
      return {
        connect: (to: unknown) => to,
        start: (at: number) => {
          sound.at = at * 1000;
          started.push(sound);
        },
        stop: () => (sound.stopped = true),
      };
    };
    close = () => Promise.resolve();
  }

  const skin = { sounds: { "soft-hitnormal": new ArrayBuffer(100) }, sprites: {}, colours: ["rgb(1,2,3)"] } as unknown as Skin;
  const run = (ms: number) => {
    for (let gone = 0; gone < ms; gone += 16) {
      now += 16;
      if (song && !song.paused) song.currentTime += (16 * song.playbackRate) / 1000;
      const act = paint!;
      act(now);
    }
  };
  const open = async () => {
    const context = new Proxy({}, { get: (_, key) => (key === "canvas" ? {} : () => new Proxy({}, { get: () => () => undefined })), set: () => true });
    const canvas = { getContext: () => context, getBoundingClientRect: () => ({ width: 640, height: 480 }), clientWidth: 640, clientHeight: 480, width: 640, height: 480 };
    vi.stubGlobal("document", { createElement: () => ({ ...canvas }) });
    const player = new AutoPlayer(canvas as unknown as HTMLCanvasElement, parseOsu(osu(14)), skin, () => undefined);
    // What is drawn is tested in a real browser.
    (player as unknown as { draw: () => void }).draw = () => undefined;
    player.unlockAudio();
    await Promise.resolve();
    await Promise.resolve();
    expect(await player.playMusic("song", true)).toBe(true);
    return player;
  };
  /** When the beat of the note at `time` is heard, from where the song is now. */
  const beat = (time: number) => now + (time + 22 - song.currentTime * 1000) / song.playbackRate;
  const kept = () => started.filter((sound) => !sound.stopped);

  beforeEach(() => {
    now = 1000;
    started = [];
    vi.stubGlobal("Audio", FakeSong);
    vi.stubGlobal("AudioContext", FakeContext);
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("performance", { now: () => now });
    vi.stubGlobal("requestAnimationFrame", (act: (time: number) => void) => ((paint = act), 1));
    vi.stubGlobal("cancelAnimationFrame", () => (paint = null));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("are heard at the same moment, and the picture shows it", async () => {
    const player = await open();
    run(1600);
    expect(kept().length).toBeGreaterThan(0);
    for (const [i, sound] of kept().entries()) expect(sound.at).toBeCloseTo(beat(2000 + i * 500), 3);
    // Seen one picture later.
    expect(player.time).toBeCloseTo(song.currentTime * 1000 - 22 + 16, 0);
  });

  it("play once each, through a pause and another speed", async () => {
    const player = await open();
    // Both come while a hitsound is on its way.
    run(1408);
    player.togglePlay();
    expect(started.filter((sound) => sound.stopped)).toHaveLength(1);
    run(304);
    player.togglePlay();
    run(512);
    player.setSpeed(0.5);
    expect(started.filter((sound) => sound.stopped)).toHaveLength(2);
    run(1200);
    const reached = song.currentTime * 1000 - 22;
    const due = Array.from({ length: 8 }, (_, i) => 2000 + i * 500).filter((time) => time <= reached).length;
    const heard = kept().filter((sound) => sound.at <= now).length;
    expect(heard).toBe(due);
  });

  it("wait for wireless headphones, and the map goes on when the song is too short", async () => {
    const player = await open();
    player.setSoundDelay(200);
    run(1000);
    expect(player.time).toBeCloseTo(song.currentTime * 1000 - 22 + 16 - 200, 0);
    song.paused = true;
    song.ended!();
    const before = player.time;
    run(480);
    expect(player.time - before).toBeCloseTo(480, 0);
    player.seek(0);
    expect(song.paused).toBe(false);
    expect(song.currentTime).toBeCloseTo((500 + 200 + 22) / 1000, 3);
  });

  it("stop when the player is closed while the song starts", async () => {
    const player = await open();
    const waiting = player.playMusic("song", true);
    player.destroy();
    expect(await waiting).toBe(false);
    expect(song.paused).toBe(true);
  });
});
