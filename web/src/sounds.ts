import clearUrl from "./sfx/clear.m4a?url&no-inline";
import newsUrl from "./sfx/news.m4a?url&no-inline";
import passedUrl from "./sfx/passed.m4a?url&no-inline";
import tapUrl from "./sfx/tap.m4a?url&no-inline";
import { readJson, writeJson } from "./storage";

/**
 * The little sounds of the friends page: new top plays, a friend who passed the player,
 * a card put away, everything seen. Files of their own (never inlined: the page may only
 * fetch from the site), asked for once the friends are on screen.
 */

const KEY = "osu-pp-lookup:friends-sounds";
const FILES = { news: newsUrl, passed: passedUrl, clear: clearUrl, tap: tapUrl };
type Name = keyof typeof FILES;

/** The files are as loud as they can be, all at the same level: this brings them down to a page's. */
const VOLUME = 0.3;
/** Heard later than this, a sound would be about something already past. */
const TOO_LATE_MS = 1000;
/** New top plays come once the sound of a friend passing the player has died away. */
const AFTER_PASSED_S = 0.45;

interface Sound {
  buffer: AudioBuffer;
  /** Where it really starts, in seconds: the files open on 40 ms of blank, or the encoder eats the attack. */
  from: number;
}

let on = readJson<boolean>(KEY, true) !== false;
let context: AudioContext | null = null;
let output: GainNode | null = null;
const sounds = new Map<Name, Promise<Sound>>();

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
      output.connect(context.destination);
    }
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    return { context, output };
  } catch {
    return null;
  }
}

/** Seconds of blank before the first sample that can be heard. */
export function blankBefore(samples: Float32Array, rate: number): number {
  const first = samples.findIndex((sample) => Math.abs(sample) > 0.003);
  return Math.max(0, first / rate - 0.001);
}

async function read(name: Name): Promise<Sound> {
  const answer = await fetch(FILES[name]);
  if (!answer.ok) throw new Error(`Sound ${name}: ${answer.status}`);
  // Read apart from what plays, so that it can be ready before the first click.
  const buffer = await new OfflineAudioContext(2, 1, 48_000).decodeAudioData(await answer.arrayBuffer());
  return { buffer, from: blankBefore(buffer.getChannelData(0), buffer.sampleRate) };
}

function sound(name: Name): Promise<Sound> {
  let known = sounds.get(name);
  if (!known) {
    known = read(name);
    sounds.set(name, known);
    // Not there this time: asked for again the next.
    known.catch(() => sounds.delete(name));
  }
  return known;
}

/** Gets the sounds ready, so that the first one is heard at once. */
export function loadSounds(): void {
  if (!on || typeof OfflineAudioContext === "undefined") return;
  for (const name of Object.keys(FILES) as Name[]) sound(name).catch(() => undefined);
}

function play(name: Name, after = 0): void {
  // Opened now, not once the file is there: a click only counts for so long.
  const speaker = open();
  if (!speaker) return;
  const asked = performance.now();
  sound(name)
    .then(({ buffer, from }) => {
      const waited = performance.now() - asked;
      if (!on || waited > TOO_LATE_MS) return;
      const source = speaker.context.createBufferSource();
      source.buffer = buffer;
      source.connect(speaker.output);
      source.start(speaker.context.currentTime + Math.max(0, after - waited / 1000), from);
    })
    .catch(() => undefined);
}

/** New top plays. */
export const playNews = () => play("news");

/** Everything has been seen. */
export const playClear = () => play("clear");

/** A card put away. */
export const playTap = () => play("tap");

/** What has just arrived, friends who passed the player first. False when the browser lets nothing be heard yet. */
export function playArrivals(passed: number, news: number): boolean {
  if (!open()) return false;
  if (passed > 0) play("passed");
  if (news > 0) play("news", passed > 0 ? AFTER_PASSED_S : 0);
  return true;
}
