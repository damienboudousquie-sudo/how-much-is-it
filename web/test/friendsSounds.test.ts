import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What was started: which file, when, and from where in it. */
let started: { file: string; at: number; from: number }[] = [];
let asked: string[] = [];
let clicked = true;
let clock = 0;
let answers: (file: string) => Promise<unknown>;

const nameOf = (url: string) => /(\w+)\.m4a/.exec(url)![1]!;
const settled = () => new Promise((done) => setTimeout(done, 5));

class FakeAudio {
  state = "running";
  currentTime = 10;
  destination = {};
  createGain = () => ({ gain: { value: 1 }, connect: (next: unknown) => next });
  createBufferSource = () => {
    const source = { buffer: null as unknown as { file: string }, connect: () => undefined, start: (at: number, from: number) => void started.push({ file: source.buffer.file, at, from }) };
    return source;
  };
}

class FakeReader {
  // 10 ms of blank, then the sound.
  decodeAudioData = async (file: string) => ({ file, sampleRate: 1000, getChannelData: () => new Float32Array(50).fill(0.5, 10) });
}

beforeEach(() => {
  vi.resetModules();
  started = [];
  asked = [];
  clicked = true;
  clock = 0;
  answers = async (file) => ({ ok: true, arrayBuffer: async () => file });
  vi.stubGlobal("AudioContext", FakeAudio);
  vi.stubGlobal("OfflineAudioContext", FakeReader);
  vi.stubGlobal("navigator", { userActivation: { get hasBeenActive() { return clicked; } } });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal("fetch", (url: string) => (asked.push(nameOf(url)), answers(nameOf(url))));
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the sounds of the friends page", () => {
  it("plays a friend passing first, then the new top plays, without the blank of the file", async () => {
    const { playArrivals } = await import("../src/sounds");
    playArrivals(1, 4);
    await settled();
    expect(started.map((sound) => sound.file)).toEqual(["passed", "news"]);
    expect(started[0]!.at).toBe(10);
    expect(started[1]!.at).toBeCloseTo(10.45);
    expect(started[0]!.from).toBeCloseTo(0.009);
  });

  it("fetches each file once", async () => {
    const { loadSounds, playClear, playTap } = await import("../src/sounds");
    loadSounds();
    loadSounds();
    playTap();
    playTap();
    playClear();
    await settled();
    expect(asked.sort()).toEqual(["clear", "news", "passed", "tap"]);
    expect(started.map((sound) => sound.file).sort()).toEqual(["clear", "tap", "tap"]);
  });

  it("stays silent before the first click, and when turned off", async () => {
    const { loadSounds, playNews, setSounds } = await import("../src/sounds");
    clicked = false;
    playNews();
    clicked = true;
    setSounds(false);
    playNews();
    loadSounds();
    await settled();
    expect(asked).toEqual([]);
    expect(started).toEqual([]);
  });

  it("drops a sound that comes too late", async () => {
    const { playNews } = await import("../src/sounds");
    playNews();
    clock = 3000;
    await settled();
    expect(started).toEqual([]);
    playNews();
    await settled();
    expect(started).toHaveLength(1);
  });

  it("asks again for a file that did not come", async () => {
    const { playTap } = await import("../src/sounds");
    answers = async () => ({ ok: false, status: 502 });
    playTap();
    await settled();
    expect(started).toEqual([]);
    answers = async (file) => ({ ok: true, arrayBuffer: async () => file });
    playTap();
    await settled();
    expect(started).toHaveLength(1);
  });
});
