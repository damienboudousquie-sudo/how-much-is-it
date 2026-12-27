/** Minimal .osu reader for the auto player (all four modes): hit objects, timing, colours. */

export interface Point {
  x: number;
  y: number;
}

export interface TimingPoint {
  time: number;
  beatLength: number;
  uninherited: boolean;
  sampleSet: number;
  volume: number;
}

export interface HitObject {
  /** "hold": an osu!mania long note (endTime = its end). */
  kind: "circle" | "slider" | "spinner" | "hold";
  x: number;
  y: number;
  time: number;
  endTime: number;
  newCombo: boolean;
  comboSkip: number;
  sound: number;
  // sliders
  curve: string;
  points: Point[];
  slides: number;
  length: number;
  edges: number[] | null;
  path: Point[];
  cum: number[];
  slideTime: number;
  tickDist: number;
  beat: number;
  // filled by prepare()
  combo: number;
  colour: number;
  stack: number;
}

export interface OsuMap {
  /** 0 osu!, 1 taiko, 2 catch, 3 mania (the map's own mode). */
  mode: number;
  title: string;
  artist: string;
  version: string;
  creator: string;
  /** Rests of the map: from, to. */
  breaks: [number, number][];
  previewTime: number;
  /** How much later than its notes the song's beats come in the file, in ms. */
  songLag: number;
  sampleSet: string;
  stackLeniency: number;
  cs: number;
  ar: number;
  od: number;
  sliderMultiplier: number;
  tickRate: number;
  hp: number;
  /** The map's own combo colours, in the order osu! uses them. */
  colours: string[];
  timing: TimingPoint[];
  objects: HitObject[];
  start: number;
  duration: number;
}

/**
 * Mappers time their notes by ear, with the ticks of the editor, and osu! plays those a little
 * late: measured on ranked maps, the beat comes this much after its note in the song's file.
 */
const SONG_LAG = 22;
/** The very first maps (before format 5) are this much further off: osu! makes up for it too. */
const OLD_MAP_LAG = 40;

export function parseOsu(text: string): OsuMap {
  let section = "";
  const meta: Record<string, string> = {};
  const diff: Record<string, string> = {};
  const timing: TimingPoint[] = [];
  const colours: string[] = [];
  const objects: HitObject[] = [];
  const breaks: [number, number][] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1);
      continue;
    }
    if (section === "General" || section === "Metadata" || section === "Difficulty") {
      const at = line.indexOf(":");
      if (at > 0) (section === "Difficulty" ? diff : meta)[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    } else if (section === "Events") {
      const [, from, to] = line.match(/^(?:2|Break)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/) ?? [];
      if (from && to && Number(to) > Number(from)) breaks.push([Number(from), Number(to)]);
    } else if (section === "Colours") {
      const [, index, value] = line.match(/^Combo(\d)\s*:\s*([\d\s,]+)/) ?? [];
      const parts = value?.split(",").map(Number);
      if (index && parts && parts.length >= 3) colours[Number(index) - 1] = `rgb(${parts.slice(0, 3).join(",")})`;
    } else if (section === "TimingPoints") {
      const p = line.split(",");
      if (p.length < 2 || !Number.isFinite(Number(p[0]))) continue;
      timing.push({
        time: Number(p[0]),
        beatLength: Number(p[1]),
        uninherited: p.length < 7 ? true : p[6] === "1",
        sampleSet: Number(p[3] ?? 0),
        volume: Number(p[5] ?? 100),
      });
    } else if (section === "HitObjects") {
      const p = line.split(",");
      if (p.length < 4 || ![p[0], p[1], p[2]].every((value) => Number.isFinite(Number(value)))) continue;
      const type = Number(p[3]);
      const base: HitObject = {
        kind: "circle",
        x: Number(p[0]),
        y: Number(p[1]),
        time: Number(p[2]),
        endTime: Number(p[2]),
        newCombo: (type & 4) !== 0,
        comboSkip: (type >> 4) & 7,
        sound: Number(p[4] ?? 0),
        curve: "",
        points: [],
        slides: 1,
        length: 0,
        edges: null,
        path: [],
        cum: [],
        slideTime: 0,
        tickDist: 0,
        beat: 500,
        combo: 0,
        colour: 0,
        stack: 0,
      };
      if (type & 2) {
        const [kind, ...pts] = (p[5] ?? "L").split("|");
        base.kind = "slider";
        base.curve = kind;
        base.points = [{ x: base.x, y: base.y }, ...pts.map((item) => {
          const [x, y] = item.split(":");
          return { x: Number(x), y: Number(y) };
        })];
        // The game takes no more than this many.
        base.slides = Math.min(9000, Math.max(1, Math.floor(Number(p[6])) || 1));
        base.length = Math.max(0, Number(p[7]) || 0);
        base.edges = p[8] ? p[8].split("|").map(Number) : null;
      } else if (type & 128) {
        // osu!mania long note: the end time leads the extras field ("end:sampleset:…").
        base.kind = "hold";
        base.endTime = Math.max(base.time, Number((p[5] ?? "").split(":")[0]) || base.time);
      } else if (type & 8) {
        base.kind = "spinner";
        base.x = 256;
        base.y = 192;
        base.endTime = Math.max(base.time, Number(p[5]) || base.time);
      }
      objects.push(base);
    }
  }
  const map: OsuMap = {
    mode: Number(meta.Mode ?? 0) || 0,
    title: meta.Title ?? "",
    artist: meta.Artist ?? "",
    version: meta.Version ?? "",
    creator: meta.Creator ?? "",
    breaks,
    previewTime: Number(meta.PreviewTime ?? -1),
    songLag: SONG_LAG + (Number(/file format v(\d+)/.exec(text.slice(0, 60))?.[1] ?? 14) < 5 ? OLD_MAP_LAG : 0),
    sampleSet: meta.SampleSet ?? "Normal",
    stackLeniency: Number(meta.StackLeniency ?? 0.7),
    cs: Number(diff.CircleSize ?? 4),
    ar: Number(diff.ApproachRate ?? diff.OverallDifficulty ?? 8),
    sliderMultiplier: Number(diff.SliderMultiplier ?? 1.4),
    od: Number(diff.OverallDifficulty ?? 5),
    tickRate: Number(diff.SliderTickRate ?? 1),
    hp: Number(diff.HPDrainRate ?? 5),
    // Combo1 comes last: the first note takes the second colour.
    colours: colours.filter(Boolean).length ? [...colours.filter(Boolean).slice(1), colours.filter(Boolean)[0]!] : [],
    timing,
    objects,
    start: 0,
    duration: 0,
  };
  prepare(map);
  return map;
}

/** The timing point in force at this moment (-1: none yet). */
export function timingAt(timing: readonly TimingPoint[], time: number): number {
  let lo = 0;
  let hi = timing.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (timing[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function prepare(map: OsuMap): void {
  // In order, the tempo before the speed of the sliders when both change at once, as in the game.
  map.timing.sort((a, b) => a.time - b.time || Number(b.uninherited) - Number(a.uninherited));
  // Notes placed before the first timing point use its BPM, as in the game.
  const firstBeat = map.timing.find((tp) => tp.uninherited && tp.beatLength > 0)?.beatLength ?? 500;
  /** Tempo and slider speed from each timing point on. */
  const paces: { beat: number; sv: number }[] = [];
  for (const tp of map.timing) {
    const beat = paces.at(-1)?.beat ?? firstBeat;
    // Some maps hold a tempo that is not a number: the one before goes on.
    if (tp.uninherited) paces.push({ beat: tp.beatLength > 0 ? Math.min(60_000, Math.max(6, tp.beatLength)) : beat, sv: 1 });
    else paces.push({ beat, sv: tp.beatLength < 0 ? Math.min(10, Math.max(0.1, -100 / tp.beatLength)) : 1 });
  }
  let combo = 0;
  let colour = -1;
  for (const o of map.objects) {
    if (o.newCombo || colour < 0) {
      colour += 1 + (colour < 0 ? 0 : o.comboSkip);
      combo = 0;
    }
    if (o.kind !== "spinner") combo += 1;
    o.combo = combo;
    o.colour = colour;
    if (o.kind === "slider") {
      const { beat, sv } = paces[timingAt(map.timing, o.time)] ?? { beat: firstBeat, sv: 1 };
      const velocity = map.sliderMultiplier * 100 * sv;
      o.beat = beat;
      o.slideTime = (o.length / velocity) * beat;
      o.endTime = o.time + o.slideTime * o.slides;
      o.tickDist = velocity / (map.tickRate || 1);
      buildPath(o);
    }
  }
  const last = map.objects[map.objects.length - 1];
  map.duration = last ? last.endTime + 800 : 1000;
  map.start = map.objects.length ? Math.max(0, map.objects[0].time - 1500) : 0;
}

// ---------- slider paths ----------

function bezier(pts: Point[]): Point[] {
  const out: Point[] = [];
  const n = Math.max(8, Math.min(64, pts.length * 12));
  // The same two lists for every point: a big slider has hundreds of thousands of steps.
  const xs = new Float64Array(pts.length);
  const ys = new Float64Array(pts.length);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    for (let j = 0; j < pts.length; j++) {
      xs[j] = pts[j].x;
      ys[j] = pts[j].y;
    }
    for (let k = pts.length - 1; k > 0; k--) {
      for (let j = 0; j < k; j++) {
        xs[j] += (xs[j + 1] - xs[j]) * t;
        ys[j] += (ys[j + 1] - ys[j]) * t;
      }
    }
    out.push({ x: xs[0], y: ys[0] });
  }
  return out;
}

function arc(a: Point, b: Point, c: Point): Point[] | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-3) return null;
  const sq = (p: Point) => p.x * p.x + p.y * p.y;
  const ux = (sq(a) * (b.y - c.y) + sq(b) * (c.y - a.y) + sq(c) * (a.y - b.y)) / d;
  const uy = (sq(a) * (c.x - b.x) + sq(b) * (a.x - c.x) + sq(c) * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - ux, a.y - uy);
  const t0 = Math.atan2(a.y - uy, a.x - ux);
  const t1 = Math.atan2(b.y - uy, b.x - ux);
  const t2 = Math.atan2(c.y - uy, c.x - ux);
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccw = norm(t1 - t0) < norm(t2 - t0);
  const sweep = ccw ? norm(t2 - t0) : -norm(t0 - t2);
  const n = Math.max(8, Math.ceil((Math.abs(sweep) * r) / 6));
  // Three points almost in line: a circle as big as a planet. The game draws a plain curve then.
  if (!(n <= 1000)) return null;
  const out: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + (sweep * i) / n;
    out.push({ x: ux + r * Math.cos(t), y: uy + r * Math.sin(t) });
  }
  return out;
}

function catmull(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    for (let s = 0; s < 12; s++) {
      const t = s / 12;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function buildPath(o: HitObject): void {
  const pts = o.points;
  let raw: Point[] = [];
  if (o.curve === "P" && pts.length === 3) raw = arc(pts[0], pts[1], pts[2]) ?? bezier(pts);
  else if (o.curve === "L") raw = pts;
  else if (o.curve === "C") raw = catmull(pts);
  else {
    let seg: Point[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      seg.push(pts[i]);
      const next = pts[i + 1];
      if (next && next.x === pts[i].x && next.y === pts[i].y) {
        raw.push(...bezier(seg));
        seg = [];
      }
    }
    if (seg.length > 1) raw.push(...bezier(seg));
  }
  if (raw.length === 0) raw = [pts[0]];
  // Cut (or extend) the path to the slider's real length.
  const path: Point[] = [raw[0]];
  let total = 0;
  for (let i = 1; i < raw.length && total < o.length; i++) {
    const a = path[path.length - 1];
    const b = raw[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d < 1e-6) continue;
    if (total + d >= o.length) {
      const k = (o.length - total) / d;
      path.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
      total = o.length;
      break;
    }
    path.push(b);
    total += d;
  }
  if (total < o.length && path.length > 1) {
    const a = path[path.length - 2];
    const b = path[path.length - 1];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const extra = o.length - total;
    path.push({ x: b.x + ((b.x - a.x) / d) * extra, y: b.y + ((b.y - a.y) / d) * extra });
  }
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  o.path = path;
  o.cum = cum;
}

export function pointAt(o: HitObject, dist: number): Point {
  const { path, cum } = o;
  if (path.length === 0) return { x: o.x, y: o.y };
  if (dist <= 0) return path[0];
  const end = cum[cum.length - 1];
  if (dist >= end) return path[path.length - 1];
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= dist) lo = mid;
    else hi = mid;
  }
  const k = (dist - cum[lo]) / (cum[hi] - cum[lo] || 1);
  return { x: path[lo].x + (path[hi].x - path[lo].x) * k, y: path[lo].y + (path[hi].y - path[lo].y) * k };
}

/** osu!'s own stacking: notes on the same spot shift up and to the left. */
export function stackNotes(map: OsuMap, preempt: number): void {
  const objs = map.objects;
  for (const o of objs) o.stack = 0;
  if (map.mode !== 0) return;
  const window = preempt * map.stackLeniency;
  const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 3;
  const tail = (o: HitObject): Point => (o.kind === "slider" ? pointAt(o, o.slides % 2 ? o.length : 0) : o);
  for (let i = objs.length - 1; i > 0; i--) {
    let top = objs[i];
    if (top.stack !== 0 || top.kind === "spinner") continue;
    const slider = top.kind === "slider";
    for (let n = i - 1; n >= 0; n--) {
      const o = objs[n];
      if (o.kind === "spinner") continue;
      if (top.time - (slider ? o.time : o.endTime) > window) break;
      if (!slider && o.kind === "slider" && near(tail(o), top)) {
        // Notes under the end of a slider go down instead: the slider stays where it is.
        const by = top.stack - o.stack + 1;
        for (let j = n + 1; j <= i; j++) if (near(tail(o), objs[j])) objs[j].stack -= by;
        break;
      }
      if (near(slider ? tail(o) : o, top)) {
        o.stack = top.stack + 1;
        top = o;
      }
    }
  }
}
