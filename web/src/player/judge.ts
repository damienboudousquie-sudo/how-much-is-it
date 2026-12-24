import type { Frame } from "../osr";
import { pointAt, type HitObject, type OsuMap, type Point } from "./osuFile";

/**
 * Plays an osu! (standard) replay against its map: which note got what, when, how early or
 * late, and the combo at each moment. Replays only store the cursor, the keys and the totals.
 */

export type Mark = 300 | 100 | 50 | 0;

export interface NoteResult {
  mark: Mark;
  /** When the judgement shows (the click, the end of a slider, or when the note expired). */
  at: number;
  /** When it was clicked, and how early (−) or late (+). Null: never. */
  hitAt: number | null;
  error: number | null;
  /** Where the click fell, from the middle of the note, in circle radii. */
  aim: Point | null;
  /** Sliders: whether the head was hit, and each tick, turn and end. */
  head: boolean;
  parts: { time: number; hit: boolean; kind: "tick" | "turn" | "end" }[];
  /** Sliders: when the ball was followed. */
  follow: [number, number][];
  /** Spinners: turns made. */
  turns: number;
  /** How close a miss was to a hit, for repair(): smaller is closer. */
  doubt: number;
}

export interface Moment {
  time: number;
  combo: number;
  best: number;
  n300: number;
  n100: number;
  n50: number;
  misses: number;
  /** Combos lost on a slider without a miss. */
  breaks: number;
  /** Catch: droplets missed. */
  drops: number;
  /** Notes judged so far. */
  judged: number;
  accuracy: number;
  score: number;
}

export interface Judged {
  notes: NoteResult[];
  moments: Moment[];
  /** Every click: when, which key (0–3: K1, K2, M1, M2). */
  presses: { time: number; key: number; up: number }[];
  /** Best combo after each note, in map order, and (osu!lazer) slider ends and ticks hit. */
  combos: number[];
  ends: number[];
  ticks: number[];
  marks: string;
  /** False when too many judgements disagree with the replay's own totals. */
  sure: boolean;
}

export interface JudgeOptions {
  /** Difficulty with HR and EZ applied. */
  od: number;
  preempt: number;
  radius: number;
  rate: number;
  /** osu!lazer rules (slider heads count, another note lock). */
  lazer: boolean;
  /** The note's place once stacked, in the map's own coordinates (not turned over by HR). */
  place: (o: HitObject) => Point;
  shift: (o: HitObject, p: Point) => Point;
  /** What the replay says. */
  totals: { n300: number; n100: number; n50: number; misses: number; combo: number; score: number };
  /** Score multiplier of the mods, for the running score. */
  scoreRate: number;
}

const FOLLOW = 2.4;

/** K1 comes with M1 set, and K2 with M2. In taiko (`alone`) the four are separate keys. */
export function keysOf(bits: number, alone = false): [boolean, boolean, boolean, boolean] {
  const k1 = (bits & 4) !== 0;
  const k2 = (bits & 8) !== 0;
  return [k1, k2, (bits & 1) !== 0 && (alone || !k1), (bits & 2) !== 0 && (alone || !k2)];
}

export function pressesOf(frames: readonly Frame[], alone = false): Judged["presses"] {
  const out: Judged["presses"] = [];
  const held: (Judged["presses"][number] | null)[] = [null, null, null, null];
  for (const frame of frames) {
    keysOf(frame.keys, alone).forEach((down, key) => {
      if (down && !held[key]) out.push((held[key] = { time: frame.time, key, up: Infinity }));
      else if (!down && held[key]) {
        held[key]!.up = frame.time;
        held[key] = null;
      }
    });
  }
  return out;
}

export function indexAt(frames: readonly { time: number }[], time: number): number {
  let lo = 0;
  let hi = frames.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid]!.time <= time) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export function cursorIn(frames: readonly Frame[], time: number): Point {
  const i = indexAt(frames, time);
  const a = frames[Math.max(0, i)];
  if (!a) return { x: 256, y: 192 };
  const b = frames[i + 1];
  if (i < 0 || !b || b.time <= a.time) return a;
  const k = (time - a.time) / (b.time - a.time);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/** Where the ball is on a slider, before stacking. */
export function ballAt(o: HitObject, time: number): Point {
  const e = Math.max(0, Math.min(time, o.endTime) - o.time);
  const slide = Math.min(o.slides - 1, Math.floor(e / (o.slideTime || 1)));
  let f = (e - slide * o.slideTime) / (o.slideTime || 1);
  if (slide % 2 === 1) f = 1 - f;
  return pointAt(o, f * o.length);
}

function partsOf(o: HitObject): { time: number; kind: "tick" | "turn" | "end" }[] {
  const parts: { time: number; kind: "tick" | "turn" | "end" }[] = [];
  for (let s = 0; s < o.slides; s++) {
    if (o.tickDist > 0) {
      const ticks: { time: number; kind: "tick" }[] = [];
      // osu! drops a tick that would fall in the last 10 ms of a slide.
      const last = o.length - (o.length / (o.slideTime || 1)) * 10;
      for (let d = o.tickDist; d < last; d += o.tickDist) {
        const f = s % 2 ? (o.length - d) / o.length : d / o.length;
        ticks.push({ time: o.time + (s + f) * o.slideTime, kind: "tick" });
      }
      parts.push(...ticks.sort((a, b) => a.time - b.time));
    }
    if (s < o.slides - 1) parts.push({ time: o.time + (s + 1) * o.slideTime, kind: "turn" });
  }
  // The end is checked a little early: 36 ms before it, or half way through a very short slider.
  parts.push({ time: Math.max(o.time + (o.endTime - o.time) / 2, o.endTime - 36), kind: "end" });
  return parts;
}

export function judge(map: OsuMap, frames: readonly Frame[], options: JudgeOptions): Judged {
  const { od, radius, lazer, place, shift } = options;
  const objects = map.objects;
  const less = lazer ? 0.5 : 0;
  const w300 = Math.floor(80 - 6 * od) - less;
  const w100 = Math.floor(140 - 8 * od) - less;
  const w50 = Math.floor(200 - 10 * od) - less;
  const inside = (error: number, window: number) => (lazer ? Math.abs(error) <= window : Math.abs(error) < window);
  const markOf = (error: number): Mark => (inside(error, w300) ? 300 : inside(error, w100) ? 100 : inside(error, w50) ? 50 : 0);

  const notes: NoteResult[] = objects.map((o) => ({
    mark: 0,
    at: o.kind === "circle" ? o.time + w50 : o.endTime,
    hitAt: null,
    error: null,
    aim: null,
    head: false,
    parts: [],
    follow: [],
    turns: 0,
    doubt: Infinity,
  }));
  const presses = pressesOf(frames);

  // ---------- clicks ----------
  // "Done" once hit, clicked too early, or expired; a slider holds the lock until its end.
  const clicked = objects.map((o) => o.kind === "spinner");
  let first = 0;
  const expire = (time: number) => {
    while (first < objects.length) {
      const o = objects[first]!;
      if (!clicked[first]) {
        if (o.time + w50 >= time) break;
        clicked[first] = true;
      }
      if (o.endTime > time) break;
      first++;
    }
  };
  for (const press of presses) {
    expire(press.time);
    const cursor = cursorIn(frames, press.time);
    for (let i = first; i < objects.length; i++) {
      const o = objects[i]!;
      if (o.time - options.preempt > press.time) break;
      if (clicked[i]) continue;
      if (o.time + w50 < press.time) {
        clicked[i] = true;
        continue;
      }
      const spot = place(o);
      const distance = Math.hypot(cursor.x - spot.x, cursor.y - spot.y);
      const error = press.time - o.time;
      if (distance > radius) {
        // Just outside: remembered, in case the totals say it was a hit.
        if (Math.abs(error) <= w50) notes[i]!.doubt = Math.min(notes[i]!.doubt, distance / radius - 1 + Math.abs(error) / 1000);
        continue;
      }
      // Note lock: an earlier note still waiting stops this click.
      let locked = false;
      for (let j = first; j < i && !locked; j++) {
        const earlier = objects[j]!;
        if (lazer) locked = !clicked[j] && press.time < earlier.time;
        else if (earlier.kind === "circle") locked = !clicked[j];
        else locked = earlier.endTime + 3 < o.time && press.time < earlier.endTime;
      }
      if (locked || Math.abs(error) >= 400) {
        if (Math.abs(error) <= w50) notes[i]!.doubt = Math.min(notes[i]!.doubt, 0.5 + Math.abs(error) / 1000);
        break;
      }
      if (lazer) for (let j = first; j < i; j++) clicked[j] = true;
      clicked[i] = true;
      const note = notes[i]!;
      const mark = markOf(error);
      note.hitAt = press.time;
      note.error = mark > 0 ? error : null;
      note.aim = { x: (cursor.x - spot.x) / radius, y: (cursor.y - spot.y) / radius };
      note.head = mark > 0;
      if (o.kind === "circle" || lazer) note.mark = mark;
      if (o.kind === "circle") note.at = press.time;
      if (mark === 0) note.doubt = (Math.abs(error) - w50) / 50;
      break;
    }
  }

  // ---------- sliders and spinners ----------
  objects.forEach((o, i) => {
    const note = notes[i]!;
    if (o.kind === "slider") {
      const parts = partsOf(o);
      const times = new Set<number>(parts.map((part) => part.time));
      const from = Math.max(0, indexAt(frames, o.time));
      const moments: number[] = [...times];
      for (let f = from; f < frames.length && frames[f]!.time <= o.endTime; f++) if (frames[f]!.time >= o.time) moments.push(frames[f]!.time);
      moments.push(o.time, o.endTime);
      moments.sort((a, b) => a - b);
      let following = false;
      let since = 0;
      const state = new Map<number, boolean>();
      for (const time of moments) {
        const frame = frames[Math.max(0, indexAt(frames, time))];
        const cursor = cursorIn(frames, time);
        const ball = shift(o, ballAt(o, time));
        const down = frame != null && (frame.keys & 15) !== 0;
        const now: boolean = down && Math.hypot(cursor.x - ball.x, cursor.y - ball.y) <= radius * (following ? FOLLOW : 1);
        if (now && !following) since = time;
        if (!now && following) note.follow.push([since, time]);
        following = now;
        state.set(time, now);
      }
      if (following) note.follow.push([since, o.endTime]);
      note.parts = parts.map((part) => ({ ...part, hit: state.get(part.time) ?? false }));
      if (!lazer) {
        const got = note.parts.filter((part) => part.hit).length + (note.head ? 1 : 0);
        const share = got / (note.parts.length + 1);
        note.mark = share === 1 ? 300 : share >= 0.5 ? 100 : share > 0 ? 50 : 0;
        note.doubt = 1 - share;
      }
      if (lazer) note.at = note.hitAt ?? o.time + w50;
    } else if (o.kind === "spinner") {
      let angle: number | null = null;
      let total = 0;
      for (let f = Math.max(0, indexAt(frames, o.time)); f < frames.length && frames[f]!.time <= o.endTime; f++) {
        const frame = frames[f]!;
        if (frame.time < o.time) continue;
        const now: number = Math.atan2(frame.y - 192, frame.x - 256);
        if (angle != null && (frame.keys & 15) !== 0) {
          let turn = now - angle;
          if (turn > Math.PI) turn -= 2 * Math.PI;
          if (turn < -Math.PI) turn += 2 * Math.PI;
          total += turn;
        }
        angle = now;
      }
      note.turns = Math.abs(total) / (2 * Math.PI);
      const perSecond = od > 5 ? 2.5 + ((3.75 - 2.5) * (od - 5)) / 5 : 2.5 - ((2.5 - 1.5) * (5 - od)) / 5;
      const need = Math.max(1, ((o.endTime - o.time) / 1000) * perSecond * 0.6);
      const share = note.turns / need;
      note.mark = share >= 1 ? 300 : share > 0.9 ? 100 : share > 0.75 ? 50 : 0;
      note.doubt = Math.max(0, 1 - share);
    }
  });

  const sure = repair(notes, options.totals, { w300, w100, w50 });
  return { notes, presses, ...timeline(map, notes, options), sure };
}

/**
 * The replay's own totals are the truth. Where the play-through ends up with a few other
 * judgements, the closest calls are changed until both agree.
 */
function repair(notes: NoteResult[], totals: JudgeOptions["totals"], windows: { w300: number; w100: number; w50: number }): boolean {
  const marks: Mark[] = [300, 100, 50, 0];
  const wanted: Record<Mark, number> = { 300: totals.n300, 100: totals.n100, 50: totals.n50, 0: totals.misses };
  const left = Object.fromEntries(marks.map((mark) => [mark, wanted[mark] - notes.filter((note) => note.mark === mark).length])) as Record<Mark, number>;
  if (marks.reduce<number>((sum, mark) => sum + left[mark], 0) !== 0) return false;
  const off = marks.reduce<number>((sum, mark) => sum + Math.max(0, left[mark]), 0);
  if (off === 0) return true;
  const edge: Record<Mark, number> = { 300: 0, 100: windows.w300, 50: windows.w100, 0: windows.w50 };
  const cost = (note: NoteResult, to: Mark): number => {
    if (note.mark === 0) return 100 * note.doubt + (to === 300 ? 0 : 1);
    if (note.error == null) return 60 + Math.abs(marks.indexOf(to) - marks.indexOf(note.mark)) * 10 - note.doubt;
    const error = Math.abs(note.error);
    const limit = marks.indexOf(to) > marks.indexOf(note.mark) ? edge[to] : edge[note.mark];
    return Math.abs(limit - error) + (to === 0 ? 20 : 0);
  };
  for (let round = 0; round < off; round++) {
    let best: { note: NoteResult; to: Mark; cost: number } | null = null;
    for (const note of notes) {
      if (left[note.mark] >= 0) continue;
      for (const to of marks) {
        if (left[to] <= 0) continue;
        const price = cost(note, to);
        if (!best || price < best.cost) best = { note, to, cost: price };
      }
    }
    if (!best) break;
    left[best.note.mark]++;
    left[best.to]--;
    if (best.to > 0 && best.note.mark === 0) best.note.head = true;
    if (best.to === 0) best.note.head = false;
    best.note.mark = best.to;
  }
  return off <= Math.max(6, notes.length * 0.06);
}

function timeline(map: OsuMap, notes: NoteResult[], options: JudgeOptions): Pick<Judged, "moments" | "combos" | "ends" | "ticks" | "marks"> {
  type Step = { time: number; note: number; gain: "up" | "break" | "none"; mark?: Mark; part?: "tick" | "turn" | "end"; hit?: boolean };
  const steps: Step[] = [];
  map.objects.forEach((o, i) => {
    const note = notes[i]!;
    if (o.kind !== "slider") steps.push({ time: note.at, note: i, gain: note.mark ? "up" : "break", mark: note.mark });
    else {
      const start = note.hitAt ?? note.at;
      const headAt = note.head ? start : Math.min(note.hitAt ?? Infinity, o.time + Math.floor(200 - 10 * options.od));
      steps.push({ time: headAt, note: i, gain: note.head ? "up" : "break", ...(options.lazer ? { mark: note.mark } : {}) });
      for (const part of note.parts) {
        const time = part.kind === "end" ? o.endTime : part.time;
        steps.push({ time, note: i, gain: part.hit ? "up" : part.kind === "end" ? "none" : "break", part: part.kind, hit: part.hit });
      }
      if (!options.lazer) steps.push({ time: o.endTime, note: i, gain: note.mark ? "none" : "break", mark: note.mark });
    }
  });
  steps.sort((a, b) => a.time - b.time || a.note - b.note);

  const total = map.objects.length;
  const drain = Math.max(1, ((map.objects[total - 1]?.endTime ?? 0) - (map.objects[0]?.time ?? 0)) / 1000);
  const base = Math.round(((map.hp + map.cs + map.od + Math.max(0, Math.min(16, (total / drain) * 8))) / 38) * 5);
  const now: Moment = { time: -Infinity, combo: 0, best: 0, n300: 0, n100: 0, n50: 0, misses: 0, breaks: 0, drops: 0, judged: 0, accuracy: 100, score: 0 };
  // osu!lazer: slider ends weigh half a hit and ticks a tenth.
  let extra = 0;
  let extraMax = 0;
  const moments: Moment[] = [{ ...now }];
  const combos = new Array<number>(total).fill(0);
  const ends = new Array<number>(total).fill(0);
  const ticks = new Array<number>(total).fill(0);
  for (const step of steps) {
    now.time = step.time;
    const before = now.combo;
    if (step.gain === "up") now.combo++;
    else if (step.gain === "break") {
      if (before > 0 && step.mark !== 0) now.breaks++;
      now.combo = 0;
    }
    now.best = Math.max(now.best, now.combo);
    if (step.part === "end" && step.hit) ends[step.note]!++;
    if ((step.part === "tick" || step.part === "turn") && step.hit) ticks[step.note]!++;
    if (options.lazer && step.part) {
      const worth = step.part === "end" ? 150 : 30;
      extraMax += worth;
      if (step.hit) extra += worth;
    }
    if (step.mark != null) {
      if (step.mark === 300) now.n300++;
      else if (step.mark === 100) now.n100++;
      else if (step.mark === 50) now.n50++;
      else now.misses++;
      now.judged++;
      now.score += step.mark + (step.mark * Math.max(0, before - 1) * base * options.scoreRate) / 25;
    } else if (step.gain === "up") now.score += step.part === "tick" ? 10 : 30;
    const seen = 300 * (now.n300 + now.n100 + now.n50 + now.misses) + extraMax;
    if (seen > 0) now.accuracy = ((300 * now.n300 + 100 * now.n100 + 50 * now.n50 + extra) / seen) * 100;
    combos[step.note] = Math.max(combos[step.note]!, now.best);
    moments.push({ ...now });
  }
  // The running score always lands on the replay's own.
  const last = moments[moments.length - 1]!.score;
  if (last > 0 && options.totals.score > 0) for (const moment of moments) moment.score = Math.round((moment.score / last) * options.totals.score);
  // Running totals, in map order.
  for (let i = 1; i < total; i++) {
    combos[i] = Math.max(combos[i]!, combos[i - 1]!);
    ends[i]! += ends[i - 1]!;
    ticks[i]! += ticks[i - 1]!;
  }
  // Nor can the best combo go past the one the replay gives.
  const top = options.totals.combo;
  for (let i = 0; i < total; i++) combos[i] = Math.min(combos[i]!, top);
  if (total) combos[total - 1] = top;
  const letters: Record<Mark, string> = { 300: "3", 100: "1", 50: "5", 0: "0" };
  return { moments, combos, ends, ticks, marks: notes.map((note) => letters[note.mark]).join("") };
}
