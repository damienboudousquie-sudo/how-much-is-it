import type { Frame } from "../osr";
import { cursorIn, pressesOf, type Judged, type Moment, type NoteResult } from "./judge";
import { columnOf, fruitsOf } from "./modes";
import type { HitObject, OsuMap } from "./osuFile";

/** The same as judge.ts for taiko, catch and mania: simpler, since only the timing (or the place) counts. */

export interface ModeOptions {
  hr: boolean;
  ez: boolean;
  radius: number;
  totals: { n300: number; n100: number; n50: number; geki: number; katu: number; misses: number; combo: number; score: number };
}

const blank = (o: HitObject): NoteResult => ({ mark: 0, at: o.endTime, hitAt: null, error: null, aim: null, head: false, parts: [], follow: [], turns: 0, doubt: 0 });

/** Judgement → its weight in the accuracy, out of 300. */
type Worth = number;

export function judgeOther(map: OsuMap, frames: readonly Frame[], options: ModeOptions): Judged {
  const { totals } = options;
  let od = map.od;
  if (options.hr) od = Math.min(10, od * 1.4);
  if (options.ez) od *= 0.5;
  const notes = map.objects.map(blank);
  const worth: Worth[] = [];
  let presses: Judged["presses"] = map.mode === 1 ? pressesOf(frames, true) : [];

  if (map.mode === 1) {
    const w300 = 50 - 3 * od;
    const w100 = od <= 5 ? 120 - 8 * od : 80 - 6 * (od - 5);
    const wMiss = od <= 5 ? 135 - 8 * od : 95 - 5 * (od - 5);
    let next = 0;
    const skip = () => {
      while (next < map.objects.length && map.objects[next]!.kind !== "circle") {
        notes[next]!.mark = 300;
        notes[next]!.head = true;
        next++;
      }
    };
    skip();
    for (const press of presses) {
      while (next < map.objects.length && map.objects[next]!.time + wMiss < press.time) {
        notes[next]!.at = map.objects[next]!.time + wMiss;
        next++;
        skip();
      }
      const o = map.objects[next];
      if (!o || o.time - wMiss > press.time) continue;
      const note = notes[next]!;
      // The second key of a big note, or of the note just hit.
      const before = notes[next - 1];
      if (before?.hitAt != null && press.time - before.hitAt < 30 && o.time - w100 > press.time) continue;
      const kat = (o.sound & (2 | 8)) !== 0;
      const right = kat === (press.key === 1 || press.key === 3);
      const error = Math.abs(press.time - o.time);
      note.at = press.time;
      note.mark = right && error <= w300 ? 300 : right && error <= w100 ? 100 : 0;
      if (note.mark) {
        note.hitAt = press.time;
        note.head = true;
      }
      next++;
      skip();
    }
    for (; next < map.objects.length; next++) if (map.objects[next]!.kind === "circle") notes[next]!.at = map.objects[next]!.time + wMiss;
    map.objects.forEach((o, i) => worth.push(o.kind === "circle" ? (notes[i]!.mark === 100 ? 150 : notes[i]!.mark) : -1));
    return build(notes, presses, (i) => (worth[i]! < 0 ? null : { points: worth[i]!, hit: worth[i]! > 0 }), totals.n300 + totals.n100 + totals.misses, totals.misses);
  }

  if (map.mode === 2) {
    // Half the part of the plate that catches, and a hair more for the frames between two cursors.
    const half = options.radius * (106.75 / 64) * 0.8 + 2;
    const fruits = fruitsOf(map, options.hr);
    const marks = { fruit: 300, drop: 100, tiny: 50 } as const;
    const list = fruits.map((fruit): NoteResult => {
      const caught = Math.abs(cursorIn(frames, fruit.time).x - fruit.x) <= half;
      return { ...blank(map.objects[0]!), at: fruit.time, mark: caught ? marks[fruit.kind] : 0, hitAt: caught ? fruit.time : null, head: caught };
    });
    const misses = list.filter((note, i) => !note.mark && fruits[i]!.kind !== "tiny").length;
    const judged = build(list, [], (i) => ({ points: list[i]!.mark ? 300 : 0, hit: list[i]!.mark > 0, small: fruits[i]!.kind === "tiny" }), totals.n300 + totals.n100 + totals.n50 + totals.katu + totals.misses, totals.misses);
    return { ...judged, sure: judged.sure && Math.abs(misses - totals.misses) <= Math.max(2, list.length * 0.01) };
  }

  // mania: the keys are written as one number, a bit per column.
  const keys = Math.max(1, Math.min(18, Math.round(map.cs) || 4));
  const windows: [number, Worth][] = [
    [16, 300],
    [64 - 3 * od, 300],
    [97 - 3 * od, 200],
    [127 - 3 * od, 100],
    [151 - 3 * od, 50],
  ];
  const wMiss = 188 - 3 * od;
  presses = [];
  const held: (Judged["presses"][number] | null)[] = new Array(keys).fill(null);
  for (const frame of frames) {
    const bits = Math.round(frame.x);
    for (let c = 0; c < keys; c++) {
      const down = (bits & (1 << c)) !== 0;
      if (down && !held[c]) presses.push((held[c] = { time: frame.time, key: c, up: Infinity }));
      else if (!down && held[c]) {
        held[c]!.up = frame.time;
        held[c] = null;
      }
    }
  }
  const lanes: number[][] = Array.from({ length: keys }, () => []);
  map.objects.forEach((o, i) => lanes[columnOf(o, keys)]!.push(i));
  const next = new Array<number>(keys).fill(0);
  map.objects.forEach((o, i) => {
    worth[i] = 0;
    notes[i]!.at = o.time + windows[4]![0];
  });
  for (const press of presses) {
    const lane = lanes[press.key]!;
    while (next[press.key]! < lane.length && map.objects[lane[next[press.key]!]!]!.time + windows[4]![0] < press.time) next[press.key]!++;
    const i = lane[next[press.key]!];
    if (i == null) continue;
    const o = map.objects[i]!;
    if (o.time - wMiss > press.time) continue;
    let error = Math.abs(press.time - o.time);
    // A long note is judged on its two ends together.
    if (o.kind === "hold") error = (error + Math.min(wMiss, Math.abs(press.up - o.endTime))) / 2;
    const note = notes[i]!;
    note.at = press.time;
    worth[i] = windows.find(([window]) => error <= window)?.[1] ?? 0;
    note.mark = worth[i]! >= 300 ? 300 : worth[i]! >= 100 ? 100 : worth[i]! > 0 ? 50 : 0;
    if (note.mark) {
      note.hitAt = press.time;
      note.head = true;
    }
    next[press.key]!++;
  }
  const all = totals.geki + totals.n300 + totals.katu + totals.n100 + totals.n50 + totals.misses;
  return build(notes, presses, (i) => ({ points: worth[i]!, hit: worth[i]! > 0 }), all, totals.misses);
}

function build(notes: NoteResult[], presses: Judged["presses"], read: (i: number) => { points: number; hit: boolean; small?: boolean } | null, count: number, misses: number): Judged {
  const order = notes.map((note, i) => ({ note, i })).sort((a, b) => a.note.at - b.note.at);
  const now: Moment = { time: -Infinity, combo: 0, best: 0, n300: 0, n100: 0, n50: 0, misses: 0, breaks: 0, drops: 0, judged: 0, accuracy: 100, score: 0 };
  const moments: Moment[] = [{ ...now }];
  let points = 0;
  for (const { note, i } of order) {
    const value = read(i);
    if (!value) continue;
    now.time = note.at;
    now.judged++;
    points += value.points;
    // Catch: droplets count for the accuracy, never for the combo.
    if (value.small) now.drops += value.hit ? 0 : 1;
    else if (value.hit) now.combo++;
    else {
      now.combo = 0;
      now.misses++;
    }
    if (note.mark === 300) now.n300++;
    else if (note.mark === 100) now.n100++;
    else if (note.mark === 50) now.n50++;
    now.best = Math.max(now.best, now.combo);
    now.accuracy = (points / (300 * now.judged)) * 100;
    moments.push({ ...now });
  }
  // The counters only show when this play-through agrees with the replay's own totals.
  const sure = Math.abs(now.judged - count) <= Math.max(2, count * 0.02) && Math.abs(now.misses - misses) <= Math.max(2, count * 0.01);
  return { notes, presses, moments, combos: [], ends: [], ticks: [], marks: "", sure };
}
