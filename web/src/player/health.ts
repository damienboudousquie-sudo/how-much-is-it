import type { Judged } from "./judge";
import type { OsuMap } from "./osuFile";

/**
 * The health bar along a play, for the replays that do not hold it (osu!lazer, and most of
 * those downloaded from the website). Health drains so that a perfect play never falls under
 * a floor set by the map's HP, and each hit gives some back: the way osu!lazer does it.
 */

const GAIN: Record<number, number> = { 300: 0.05, 100: 0.025, 50: 0.0025, 0: -0.1 };
const PART = 0.02;

interface Step {
  time: number;
  gain: number;
}

export function lifeOf(map: OsuMap, judged: Judged, hp: number): [number, number][] {
  if (map.objects.length === 0) return [];
  const floor = hp > 5 ? 0.7 - ((0.7 - 0.3) * (hp - 5)) / 5 : 0.95 - ((0.95 - 0.7) * hp) / 5;
  const best: Step[] = map.objects.flatMap((o, i): Step[] => [
    { time: o.endTime, gain: GAIN[300]! },
    ...(judged.notes[i]?.parts ?? []).slice(0, -1).map((part) => ({ time: part.time, gain: PART })),
  ]);
  best.sort((a, b) => a.time - b.time);
  const from = Math.max(0, map.objects[0]!.time - 200);
  /** Time spent between two moments, breaks left out. */
  const spent = (a: number, b: number) => map.breaks.reduce((left, [start, end]) => left - Math.max(0, Math.min(b, end) - Math.max(a, start)), b - a);
  const lowest = (drain: number) => {
    let life = 1;
    let low = 1;
    let last = from;
    for (const step of best) {
      life -= Math.max(0, spent(last, step.time)) * drain;
      low = Math.min(low, life);
      if (low < 0) return low;
      life = Math.min(1, life + step.gain);
      last = step.time;
    }
    return low;
  };
  let slow = 0;
  let fast = 0.01;
  for (let i = 0; i < 22; i++) {
    const middle = (slow + fast) / 2;
    if (lowest(middle) > floor) slow = middle;
    else fast = middle;
  }
  // Hits give back more than time takes, so the bar climbs again after a few misses.
  slow = Math.min(slow, ((0.6 + 0.03 * Math.min(10, hp)) * best.reduce((sum, step) => sum + step.gain, 0)) / Math.max(1, spent(from, best[best.length - 1]!.time)));

  const played: Step[] = map.objects.flatMap((_o, i): Step[] => {
    const note = judged.notes[i];
    if (!note) return [];
    return [{ time: note.at, gain: GAIN[note.mark] ?? 0 }, ...note.parts.slice(0, -1).map((part) => ({ time: part.time, gain: part.hit ? PART : -PART }))];
  });
  played.sort((a, b) => a.time - b.time);
  const out: [number, number][] = [[from, 1]];
  let life = 1;
  let last = from;
  for (const step of played) {
    // The play was passed: the bar never empties, however low it gets.
    life = Math.max(0.02, life - Math.max(0, spent(last, step.time)) * slow);
    out.push([step.time, life]);
    life = Math.max(0.02, Math.min(1, life + step.gain));
    out.push([step.time, life]);
    last = step.time;
  }
  return out;
}
