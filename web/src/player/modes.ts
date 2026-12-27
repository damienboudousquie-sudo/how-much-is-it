import type { NoteResult } from "./judge";
import { pointAt, type HitObject, type OsuMap } from "./osuFile";

/**
 * Auto play for the three other modes, drawn on the same canvas as osu! (standard): taiko
 * (a drum lane scrolling to the left), catch (fruits falling into a catcher that never
 * misses) and mania (notes falling into the keys). Stateless: each frame is drawn from the
 * map and the time alone, so seeking and the music clock just work.
 */

const PINK = "#ff66aa";
const DON = "#eb452c";
const KAT = "#448dab";
const ROLL = "#fcb806";

export interface ModeView {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  colours: string[];
}

/** What a real player did, when a replay is shown instead of auto. */
export interface Played {
  /** One result per note (per fruit in catch), in map order. */
  notes: readonly NoteResult[];
  presses: readonly { time: number; key: number; up: number }[];
  /** Keys down now (mania: a bit per column). */
  keys: number;
  /** Where the plate is (catch). */
  x: number;
}

/** The press that lights the drum at `t`: the last one of the 120 ms before. */
function pressAt(presses: Played["presses"], t: number): Played["presses"][number] | null {
  let lo = 0;
  let hi = presses.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (presses[mid]!.time <= t) lo = mid + 1;
    else hi = mid;
  }
  const last = presses[lo - 1];
  return last && t - last.time < 120 ? last : null;
}

function comboAt(map: OsuMap, t: number): number {
  let combo = 0;
  for (const o of map.objects) {
    if (o.time > t) break;
    if (o.kind !== "spinner") combo += 1;
  }
  return combo;
}

function drawCombo(v: ModeView, combo: number, x: number, y: number, size: number): void {
  if (combo <= 0) return;
  const { ctx } = v;
  ctx.save();
  ctx.font = `800 ${Math.round(size)}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillText(`${combo}x`, x, y);
  ctx.restore();
}

/* ---------- taiko ---------- */

/** Scroll time of an object across the lane: the BPM and slider velocity there. */
function scrollTime(map: OsuMap, time: number): number {
  let beat = 500;
  let sv = 1;
  for (const tp of map.timing) {
    if (tp.time > time + 1) break;
    if (tp.uninherited) {
      beat = tp.beatLength;
      sv = 1;
    } else if (tp.beatLength < 0) sv = Math.min(10, Math.max(0.1, -100 / tp.beatLength));
  }
  // Four beats across the lane at 1.4 slider multiplier and SV 1.
  return (beat * 3.2 * 1.4) / (map.sliderMultiplier * sv);
}

interface Scroll {
  of: Map<HitObject, number>;
  longest: number;
}

const scrollCache = new WeakMap<OsuMap, Scroll>();

/** Scroll times never change: read once per map, not for every note of every frame. */
function scrollOf(map: OsuMap): Scroll {
  let kept = scrollCache.get(map);
  if (!kept) {
    kept = { of: new Map(), longest: 0 };
    for (const o of map.objects) {
      const window = scrollTime(map, o.time);
      kept.of.set(o, window);
      kept.longest = Math.max(kept.longest, window);
    }
    scrollCache.set(map, kept);
  }
  return kept;
}

const resultCache = new WeakMap<readonly NoteResult[], Map<HitObject, NoteResult>>();

function resultsOf(map: OsuMap, notes: readonly NoteResult[]): Map<HitObject, NoteResult> {
  let kept = resultCache.get(notes);
  if (!kept) resultCache.set(notes, (kept = new Map(map.objects.map((o, i) => [o, notes[i]!]))));
  return kept;
}

export function drawTaiko(v: ModeView, map: OsuMap, t: number, play?: Played): void {
  const { ctx, width: W, height: H } = v;
  ctx.clearRect(0, 0, W, H);
  const laneH = Math.min(H * 0.26, W * 0.17);
  const laneY = H * 0.45;
  const hitX = Math.max(laneH * 1.6, W * 0.22);
  const r = laneH * 0.26;

  // Lane and hit target.
  ctx.fillStyle = "rgba(255,255,255,0.06)";
  ctx.fillRect(0, laneY - laneH / 2, W, laneH);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(0, laneY - laneH / 2, hitX - laneH * 0.62, laneH);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2 * v.dpr;
  ctx.beginPath();
  ctx.arc(hitX, laneY, r * 1.12, 0, Math.PI * 2);
  ctx.stroke();

  const scroll = scrollOf(map);
  const visible: HitObject[] = [];
  const results = play ? resultsOf(map, play.notes) : null;
  for (const o of map.objects) {
    if (o.time - scroll.longest > t) break;
    // A slow note can be on screen before the faster ones ahead of it: skip, do not stop.
    if (o.time - scroll.of.get(o)! > t || o.endTime + (play ? 700 : 120) < t) continue;
    visible.push(o);
  }
  // Drum flash on the latest hit.
  let lastHit: HitObject | null = null;
  for (const o of map.objects) {
    if (o.time > t) break;
    lastHit = o;
  }
  const press = play ? pressAt(play.presses, t) : null;
  if (press) {
    ctx.fillStyle = press.key === 1 || press.key === 3 ? "rgba(68,141,171,0.5)" : "rgba(235,69,44,0.5)";
    ctx.beginPath();
    ctx.arc(hitX, laneY, r * 1.12 * (1 + (t - press.time) / 400), 0, Math.PI * 2);
    ctx.fill();
  }
  if (!play && lastHit && t - lastHit.time < 120 && lastHit.kind === "circle") {
    const kat = (lastHit.sound & (2 | 8)) !== 0;
    ctx.fillStyle = kat ? "rgba(68,141,171,0.45)" : "rgba(235,69,44,0.45)";
    ctx.beginPath();
    ctx.arc(hitX, laneY, r * 1.12 * (1 + (t - lastHit.time) / 400), 0, Math.PI * 2);
    ctx.fill();
  }

  const xOf = (time: number, o: HitObject) => hitX + ((time - t) / scroll.of.get(o)!) * (W - hitX);
  for (let i = visible.length - 1; i >= 0; i--) {
    const o = visible[i];
    const big = (o.sound & 4) !== 0;
    const radius = big ? r * 1.45 : r;
    if (o.kind === "slider") {
      // Drumroll: a yellow bar from start to end.
      const x1 = Math.max(hitX, xOf(o.time, o));
      const x2 = xOf(o.endTime, o);
      if (x2 < hitX) continue;
      ctx.fillStyle = ROLL;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(x2, laneY, radius * 0.8, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(x1, laneY + radius * 0.8);
      ctx.arc(x1, laneY, radius * 0.8, Math.PI / 2, -Math.PI / 2);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      continue;
    }
    if (o.kind === "spinner") {
      // Denden: a big circle that shrinks at the target while it lasts.
      if (t < o.time) {
        const x = xOf(o.time, o);
        ctx.fillStyle = "#d6d6d6";
        ctx.beginPath();
        ctx.arc(x, laneY, r * 1.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (t <= o.endTime) {
        const k = 1 - (t - o.time) / Math.max(1, o.endTime - o.time);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 4 * v.dpr;
        ctx.beginPath();
        ctx.arc(hitX, laneY + laneH * 1.4, laneH * (0.3 + 0.7 * k), 0, Math.PI * 2);
        ctx.stroke();
      }
      continue;
    }
    const result = results?.get(o);
    if (result ? result.hitAt != null && result.hitAt <= t : o.time < t) continue;
    const x = xOf(o.time, o);
    if (x > W + radius || x < -radius) continue;
    // A missed note goes on, faded.
    const missed = result != null && result.at <= t;
    ctx.globalAlpha = missed ? 0.35 : 1;
    const kat = (o.sound & (2 | 8)) !== 0;
    ctx.fillStyle = kat ? KAT : DON;
    ctx.beginPath();
    ctx.arc(x, laneY, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(2, radius * 0.16);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (!play) drawCombo(v, comboAt(map, t), (hitX - laneH * 0.62) / 2, laneY, laneH * 0.3);
}

/* ---------- catch ---------- */

export interface Fruit {
  time: number;
  x: number;
  kind: "fruit" | "drop" | "tiny";
  /** Next to a whole fruit. */
  size: number;
  colour: number;
}

/** osu!'s own dice: droplets (and, with HR, fruits) are thrown off their line by it, the same way each time. */
class Dice {
  private x = 1337;
  private y = 842502087;
  private z = 3579807591;
  private w = 273326509;
  private bits = 0;
  private used = 32;
  private whole(): number {
    const t = (this.x ^ (this.x << 11)) >>> 0;
    this.x = this.y;
    this.y = this.z;
    this.z = this.w;
    this.w = (this.w ^ (this.w >>> 19) ^ t ^ (t >>> 8)) >>> 0;
    return this.w;
  }
  next(from = 0, to = 1): number {
    return from + ((this.whole() & 0x7fffffff) / 0x80000000) * (to - from);
  }
  flip(): boolean {
    if (this.used === 32) {
      this.bits = this.whole();
      this.used = 1;
    } else {
      this.used++;
      this.bits >>>= 1;
    }
    return (this.bits & 1) === 1;
  }
}

const fruitCache = new WeakMap<OsuMap, Map<boolean, Fruit[]>>();

/** Fruits, drops and droplets of a catch map, sorted by time (spinners' bananas left out). HR moves some of them. */
export function fruitsOf(map: OsuMap, hr = false): Fruit[] {
  const kept = fruitCache.get(map)?.get(hr);
  if (kept) return kept;
  const out: Fruit[] = [];
  const dice = new Dice();
  let last: { x: number; time: number } | null = null;
  for (const o of map.objects) {
    if (o.kind === "spinner") {
      let gap = o.endTime - o.time;
      while (gap > 100) gap /= 2;
      if (gap > 0) for (let at = o.time; at <= o.endTime; at += gap) for (let i = 0; i < 4; i++) dice.next();
    } else if (o.kind === "circle") {
      let x = o.x;
      if (hr) {
        if (!last || o.time - last.time > 1000) last = { x, time: o.time };
        else {
          const move = x - last.x;
          const wait = Math.trunc(o.time - last.time);
          if (move === 0) {
            const right = dice.flip();
            const by = Math.min(20, Math.trunc(dice.next(0, Math.max(0, wait / 4))));
            x += right ? (x + by <= 512 ? by : -by) : x - by >= 0 ? -by : by;
          } else {
            if (Math.abs(move) < Math.trunc(wait / 3) && (move > 0 ? x + move < 512 : x + move > 0)) x += move;
            last = { x, time: o.time };
          }
        }
      }
      out.push({ time: o.time, x, kind: "fruit", size: 1, colour: o.colour });
    } else if (o.kind === "slider" && o.path.length > 0) {
      const at = (time: number) => {
        const passed = Math.max(0, Math.min(o.endTime, time) - o.time) / (o.slideTime || 1);
        const pass = Math.min(o.slides - 1, Math.floor(passed));
        const f = passed - pass;
        return pointAt(o, (pass % 2 ? 1 - f : f) * o.length).x;
      };
      const end = o.points[o.points.length - 1] ?? o;
      last = { x: end.x, time: o.time };
      const events: { time: number; kind: Fruit["kind"] | "last" }[] = [{ time: o.time, kind: "fruit" }];
      for (let s = 0; s < o.slides; s++) {
        const ticks: number[] = [];
        const edge = o.length - (o.length / (o.slideTime || 1)) * 10;
        if (o.tickDist > 0) for (let d = o.tickDist; d < edge; d += o.tickDist) ticks.push(s % 2 ? 1 - d / o.length : d / o.length);
        ticks.sort((a, b) => a - b).forEach((f) => events.push({ time: o.time + (s + f) * o.slideTime, kind: "drop" }));
        // An old osu! habit: the last stretch is cut in two, 36 ms before the end.
        if (s === o.slides - 1) events.push({ time: Math.max(o.time + (o.endTime - o.time) / 2, o.endTime - 36), kind: "last" });
        events.push({ time: o.time + (s + 1) * o.slideTime, kind: "fruit" });
      }
      events.forEach((event, i) => {
        const before = events[i - 1];
        const wait = before ? Math.trunc(event.time) - Math.trunc(before.time) : 0;
        if (before && wait > 80) {
          let gap = wait;
          while (gap > 100) gap /= 2;
          for (let t = gap; t < wait; t += gap) {
            const x = at(before.time + t);
            const by = Math.max(-x, Math.min(512 - x, Math.trunc(dice.next(-20, 20))));
            out.push({ time: before.time + t, x: x + by, kind: "tiny", size: 0.35, colour: o.colour });
          }
        }
        if (event.kind === "last") return;
        if (event.kind === "drop") dice.next();
        out.push({ time: event.time, x: at(event.time), kind: event.kind, size: event.kind === "drop" ? 0.6 : 1, colour: o.colour });
      });
    }
  }
  out.sort((a, b) => a.time - b.time);
  const byMod = fruitCache.get(map) ?? new Map<boolean, Fruit[]>();
  fruitCache.set(map, byMod.set(hr, out));
  return out;
}

export function drawCatch(v: ModeView, map: OsuMap, t: number, preempt: number, play?: Played, hr = false): void {
  const { ctx, width: W, height: H } = v;
  ctx.clearRect(0, 0, W, H);
  const fieldW = Math.min(W * 0.92, H * 1.25);
  const left = (W - fieldW) / 2;
  const scale = fieldW / 512;
  const catchY = H * 0.86;
  const fruitR = Math.max(6, (54.4 - 4.48 * map.cs) * scale * 0.55);
  const fruits = fruitsOf(map, hr);

  // Catcher: right under the fruit being caught, moving straight between fruits.
  let lo = 0;
  let hi = fruits.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fruits[mid].time <= t) lo = mid + 1;
    else hi = mid;
  }
  const prev = fruits[lo - 1];
  const next = fruits[lo];
  let cx = 256;
  if (prev && next) cx = prev.x + (next.x - prev.x) * Math.min(1, (t - prev.time) / Math.max(1, next.time - prev.time));
  else if (next) cx = next.x;
  else if (prev) cx = prev.x;
  if (play) cx = play.x;
  // Fruits that were dropped go on falling past the plate.
  const dropped: Fruit[] = [];
  if (play) for (let i = lo - 1; i >= 0 && t - fruits[i].time < 400; i--) if (play.notes[i]?.hitAt == null) dropped.push(fruits[i]);

  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = v.dpr;
  ctx.strokeRect(left, 0, fieldW, H);

  for (let i = lo; i < fruits.length; i++) {
    const f = fruits[i];
    if (f.time - preempt > t) break;
    const k = 1 - (f.time - t) / preempt;
    const y = catchY * k;
    const x = left + f.x * scale;
    ctx.fillStyle = v.colours[f.colour % v.colours.length] ?? PINK;
    ctx.beginPath();
    ctx.arc(x, y, fruitR * f.size, 0, Math.PI * 2);
    ctx.fill();
    if (f.size >= 1) {
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = Math.max(1.5, fruitR * 0.12);
      ctx.stroke();
    }
  }

  for (const f of dropped) {
    ctx.globalAlpha = 0.5 * (1 - (t - f.time) / 400);
    ctx.fillStyle = v.colours[f.colour % v.colours.length] ?? PINK;
    ctx.beginPath();
    ctx.arc(left + f.x * scale, catchY * (1 + (t - f.time) / preempt), fruitR * f.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Plate.
  const plateW = fruitR * 4.2;
  const x = left + cx * scale;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(x - plateW / 2, catchY + fruitR * 0.6, plateW, fruitR * 0.55, fruitR * 0.3);
  ctx.fill();
  ctx.fillStyle = PINK;
  ctx.fillRect(x - plateW * 0.08, catchY + fruitR * 1.15, plateW * 0.16, fruitR * 0.9);
  // Fruits just caught sit on the plate for a moment.
  for (let i = lo - 1; i >= 0 && t - fruits[i].time < 160; i--) {
    const f = fruits[i];
    if (f.size < 1 || dropped.includes(f)) continue;
    const off = (f.x - cx) * scale * 0.25;
    ctx.globalAlpha = 1 - (t - f.time) / 160;
    ctx.fillStyle = v.colours[f.colour % v.colours.length] ?? PINK;
    ctx.beginPath();
    ctx.arc(x + Math.max(-plateW / 2.5, Math.min(plateW / 2.5, off)), catchY + fruitR * 0.2, fruitR * 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (!play) drawCombo(v, comboAt(map, t), W / 2, H * 0.28, Math.min(W, H) * 0.08);
}

/* ---------- mania ---------- */

/** The column of a mania note. */
export function columnOf(o: HitObject, keys: number): number {
  return Math.max(0, Math.min(keys - 1, Math.floor((o.x * keys) / 512)));
}

export function drawMania(v: ModeView, map: OsuMap, t: number, rate: number, play?: Played): void {
  const { ctx, width: W, height: H } = v;
  ctx.clearRect(0, 0, W, H);
  const keys = Math.max(1, Math.min(18, Math.round(map.cs) || 4));
  const colW = Math.min((W * 0.86) / keys, H * 0.11);
  const left = (W - colW * keys) / 2;
  const hitY = H * 0.88;
  // Scroll: notes take ~650 ms (at 1x) to fall to the keys.
  const fall = 650 * rate;
  const column = (o: HitObject) => columnOf(o, keys);
  const colour = (c: number) => {
    const mid = (keys - 1) / 2;
    if (keys % 2 === 1 && c === mid) return "#f2c94c";
    return (c < mid ? c : keys - 1 - c) % 2 === 0 ? "#ffffff" : PINK;
  };

  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.fillRect(left, 0, colW * keys, H);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = v.dpr;
  for (let c = 0; c <= keys; c++) {
    ctx.beginPath();
    ctx.moveTo(left + c * colW, 0);
    ctx.lineTo(left + c * colW, H);
    ctx.stroke();
  }

  const pressed = new Array<number>(keys).fill(0);
  const noteH = Math.max(6, colW * 0.32);
  if (play) for (let c = 0; c < keys; c++) if (play.keys & (1 << c)) pressed[c] = 1;
  for (let i = 0; i < map.objects.length; i++) {
    const o = map.objects[i];
    if (o.time - fall > t) break;
    if (o.endTime + 400 < t) continue;
    const c = column(o);
    const result = play?.notes[i];
    if (result && result.hitAt == null && o.time < t) {
      // Missed: it goes on past the keys, faded.
      const y = hitY - ((o.time - t) / fall) * hitY;
      const top = o.kind === "hold" ? hitY - ((o.endTime - t) / fall) * hitY : y - noteH;
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = colour(c);
      if (top < H) ctx.fillRect(left + c * colW + 3, Math.max(0, top), colW - 6, Math.min(H, y) - Math.max(0, top));
      ctx.globalAlpha = 1;
      continue;
    }
    if (o.kind === "hold") {
      if (o.endTime < t) continue;
      if (!play && o.time <= t) pressed[c] = 1;
      const yHead = o.time <= t ? hitY : hitY - ((o.time - t) / fall) * hitY;
      const yTail = hitY - ((o.endTime - t) / fall) * hitY;
      ctx.fillStyle = colour(c);
      ctx.globalAlpha = 0.45;
      ctx.fillRect(left + c * colW + colW * 0.18, Math.max(0, yTail), colW * 0.64, yHead - Math.max(0, yTail));
      ctx.globalAlpha = 1;
      ctx.fillRect(left + c * colW + 3, yHead - noteH, colW - 6, noteH);
      continue;
    }
    if (result ? result.hitAt != null && result.hitAt <= t : o.time < t) {
      if (!play && t - o.time < 90) pressed[c] = Math.max(pressed[c], 1 - (t - o.time) / 90);
      continue;
    }
    const y = hitY - ((o.time - t) / fall) * hitY;
    ctx.fillStyle = colour(c);
    ctx.fillRect(left + c * colW + 3, y - noteH, colW - 6, noteH);
  }

  // Keys.
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.fillRect(left, hitY, colW * keys, Math.max(2, v.dpr * 2));
  for (let c = 0; c < keys; c++) {
    const x = left + c * colW;
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(x + 3, hitY + 6, colW - 6, H - hitY - 10);
    if (pressed[c] > 0) {
      const g = ctx.createLinearGradient(0, hitY, 0, hitY - H * 0.3);
      g.addColorStop(0, `rgba(255,102,170,${0.55 * pressed[c]})`);
      g.addColorStop(1, "rgba(255,102,170,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x, hitY - H * 0.3, colW, H * 0.3);
      ctx.fillStyle = `rgba(255,255,255,${0.7 * pressed[c]})`;
      ctx.fillRect(x + 3, hitY + 6, colW - 6, H - hitY - 10);
    }
  }
  if (!play) drawCombo(v, comboAt(map, t), W / 2, H * 0.3, Math.min(W, H) * 0.06);
}
