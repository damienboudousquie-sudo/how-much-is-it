import { readJson, writeJson } from "./storage";

/**
 * The little sounds of the friends page, played by the browser itself (no file to download):
 * soft wooden notes going up like an osu! combo for new top plays, two notes falling when a
 * friend passes the player, a light sparkle once everything has been seen.
 */

const KEY = "osu-pp-lookup:friends-sounds";
const VOLUME = 0.16;
/** Major pentatonic: any two of these notes sound right together. */
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

let on = readJson<boolean>(KEY, true) !== false;
let context: AudioContext | null = null;
let output: GainNode | null = null;

export const soundsOn = () => on;

export function setSounds(next: boolean): void {
  on = next;
  writeJson(KEY, next);
}

/** Null when the sounds are off, or before the visitor's first click: browsers refuse any sound until then. */
function open(): { context: AudioContext; output: GainNode } | null {
  if (!on || typeof AudioContext === "undefined") return null;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return null;
  try {
    if (!context || !output) {
      context = new AudioContext();
      output = context.createGain();
      output.gain.value = VOLUME;
      const soften = context.createBiquadFilter();
      soften.type = "lowpass";
      soften.frequency.value = 5200;
      output.connect(soften).connect(context.destination);
    }
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    return { context, output };
  } catch {
    return null;
  }
}

/** One struck bar: a pure tone that dies away, with a short, higher tap on top. */
function note(at: number, pitch: number, { level = 1, length = 0.42, slideTo = pitch } = {}): void {
  const { context: audio, output: out } = open() ?? {};
  if (!audio || !out) return;
  const start = audio.currentTime + 0.03 + at;
  const partial = (frequency: number, target: number, peak: number, seconds: number, type: OscillatorType) => {
    const tone = audio.createOscillator();
    const shape = audio.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(frequency, start);
    if (target !== frequency) tone.frequency.exponentialRampToValueAtTime(target, start + seconds * 0.6);
    shape.gain.setValueAtTime(0.0001, start);
    shape.gain.exponentialRampToValueAtTime(peak, start + 0.006);
    shape.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    tone.connect(shape).connect(out);
    tone.start(start);
    tone.stop(start + seconds + 0.02);
  };
  partial(pitch, slideTo, level, length, "sine");
  partial(pitch * 3.98, slideTo * 3.98, level * 0.22, length * 0.22, "sine");
}

/** New top plays: one note each, going up, six at most. */
export function playNews(count: number): void {
  const notes = Math.min(6, Math.max(1, count));
  for (let index = 0; index < notes; index += 1) note(index * 0.085, SCALE[index]!, { level: 0.75 + index * 0.05 });
}

/** A friend passed the player: two notes falling, more cheeky than sad. */
export function playPassed(after = 0): void {
  note(after, 783.99, { level: 0.9, length: 0.28 });
  note(after + 0.13, 523.25, { level: 0.95, length: 0.5, slideTo: 493.88 });
}

/** Everything has been seen. */
export function playClear(): void {
  [783.99, 1046.5, 1318.51, 1567.98].forEach((pitch, index) => note(index * 0.055, pitch, { level: 0.5, length: 0.5 }));
}

/** A card put away. */
export function playTap(): void {
  note(0, 659.25, { level: 0.5, length: 0.16 });
}

/** What has just arrived, friends who passed the player first. */
export function playArrivals(passed: number, news: number): void {
  if (passed > 0) playPassed();
  if (news > 0) window.setTimeout(() => playNews(news), passed > 0 ? 420 : 0);
}
