import { describe, expect, it } from "vitest";
import { mixer, songReader } from "../src/player/mix";

const RATE = 48_000;

/** A quiet chord with a drum every `every` seconds. */
function song(seconds: number, every: number): Float32Array[] {
  const out = new Float32Array(seconds * RATE);
  for (let i = 0; i < out.length; i++) out[i] = 0.05 * Math.sin((2 * Math.PI * 220 * i) / RATE) + 0.05 * Math.sin((2 * Math.PI * 330 * i) / RATE);
  for (let at = every; at < seconds; at += every) for (let i = 0; i < 9600; i++) out[Math.round(at * RATE) + i]! += 0.8 * Math.exp(-i / 2000) * Math.sin(i / 12);
  return [out, out];
}

/** Read in uneven parts, as a video asks for it. */
function read(reader: ReturnType<typeof songReader>, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let at = 0, k = 0; at < out.length; k++) {
    const count = Math.min(out.length - at, 1000 + (k % 7) * 1111);
    out.set(reader(count)[0], at);
    at += count;
  }
  return out;
}

/** Where the drums start, in seconds. */
function drums(data: Float32Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < data.length; i++) if (Math.abs(data[i]!) > 0.3 && (!out.length || i / RATE - out.at(-1)! > 0.2)) out.push(i / RATE);
  return out;
}

/** The strongest note between 100 and 700 Hz. */
function pitch(data: Float32Array): number {
  let [top, found] = [0, 0];
  for (let hz = 100; hz <= 700; hz += 2) {
    let [re, im] = [0, 0];
    for (let i = 0; i < 24_000; i++) {
      re += data[i]! * Math.cos((2 * Math.PI * hz * i) / RATE);
      im += data[i]! * Math.sin((2 * Math.PI * hz * i) / RATE);
    }
    const size = Math.hypot(re, im);
    if (size > top) [top, found] = [size, hz];
  }
  return found;
}

describe("the song of a video", () => {
  it("is left as it is without a speed mod, silence first when it starts late", () => {
    const source = song(3, 1);
    expect(read(songReader(source, 12_345, 1, true, RATE), 1)).toEqual(source[0]!.slice(12_345, 12_345 + RATE));
    const late = read(songReader(source, -4800, 1, true, RATE), 0.5);
    expect(late.slice(0, 4800).every((value) => value === 0)).toBe(true);
    expect(late.slice(4800)).toEqual(source[0]!.slice(0, late.length - 4800));
    // Past its end: silence.
    expect(read(songReader(source, 3 * RATE - 100, 1, true, RATE), 0.1).slice(100).every((value) => value === 0)).toBe(true);
  });

  it.each([1.5, 1.3, 0.75, 0.5])("keeps every beat in its place at %s×, pitch kept", (speed) => {
    const out = read(songReader(song(24, 0.75), 2 * RATE, speed, true, RATE), 12);
    const beats = Array.from({ length: 31 }, (_, i) => ((i + 1) * 0.75 - 2) / speed).filter((at) => at > 0.05 && at < 11.9);
    const heard = drums(out);
    for (const beat of beats) {
      const nearest = Math.min(...heard.map((at) => Math.abs(at - beat)));
      expect(nearest, `beat at ${beat.toFixed(3)} s`).toBeLessThan(0.02);
    }
    // None drifts one way.
    const drift = beats.map((beat) => heard.reduce((best, at) => (Math.abs(at - beat) < Math.abs(best) ? at - beat : best), 1)).reduce((a, b) => a + b, 0) / beats.length;
    expect(Math.abs(drift)).toBeLessThan(0.012);
  });

  it("keeps the notes with DT, and raises them with Nightcore", () => {
    const quiet = song(6, 100);
    expect([220, 330]).toContain(pitch(read(songReader(quiet, RATE, 1.5, true, RATE), 0.5)));
    expect([330, 496, 494]).toContain(pitch(read(songReader(quiet, RATE, 1.5, false, RATE), 0.5)));
    // Nothing breaks up: as loud all along.
    const out = read(songReader(quiet, RATE, 1.5, true, RATE), 3);
    const loud = (from: number) => Math.sqrt(out.slice(from, from + 2400).reduce((sum, value) => sum + value * value, 0) / 2400);
    for (let at = 0; at + 2400 < out.length; at += 2400) expect(loud(at)).toBeGreaterThan(0.035);
  });
});

describe("the hitsounds of a video", () => {
  const tick = [Float32Array.from({ length: 100 }, () => 0.5)];

  it("start on their sample, whatever the parts asked for", () => {
    const out = read(mixer(null, 1, [{ at: 9000, gain: 0.5, sound: tick }, { at: 990, gain: 1, sound: tick }], RATE * 10, 1000), 0.5);
    const from = out.findIndex((value) => value !== 0);
    expect(from).toBe(990);
    expect(out[990]).toBeCloseTo(0.4);
    expect(out[1089]).toBeCloseTo(0.4);
    expect(out[1090]).toBe(0);
    expect(out[9000]).toBeCloseTo(0.2);
    expect(out[9100]).toBe(0);
  });

  it("never go past the limit, and fade out at the end", () => {
    const loud = Array.from({ length: 12 }, () => ({ at: 0, gain: 1, sound: [new Float32Array(RATE).fill(0.9)] }));
    const out = read(mixer(null, 1, loud, RATE, 4800), 1);
    expect(Math.max(...out)).toBeLessThanOrEqual(1);
    expect(out[RATE - 1]).toBeLessThan(0.001);
    expect(out[RATE - 2400]).toBeCloseTo(out[0]! / 2, 1);
  });
});
