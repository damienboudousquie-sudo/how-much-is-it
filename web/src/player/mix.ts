/** The sound of a video, made piece by piece: the song at the speed of the mods, and the hitsounds on top. */

export type Channels = readonly Float32Array[];

/** Gives the next samples of the song, one array per ear. */
export type Reader = (frames: number) => [Float32Array, Float32Array];

const ears = (song: Channels): [Float32Array, Float32Array] => [song[0]!, song[1] ?? song[0]!];
const pair = (frames: number): [Float32Array, Float32Array] => [new Float32Array(frames), new Float32Array(frames)];

/** The song as it is, from sample `from` (before 0: silence first). */
function plain(song: Channels, from: number): Reader {
  const source = ears(song);
  let at = Math.round(from);
  return (frames) => {
    const out = pair(frames);
    const skip = Math.max(0, -at);
    if (skip < frames) source.forEach((channel, i) => out[i]!.set(channel.subarray(at + skip, at + frames), skip));
    at += frames;
    return out;
  };
}

/** Faster or slower with its pitch, as Nightcore and Daycore do. */
function pitched(song: Channels, from: number, speed: number): Reader {
  const source = ears(song);
  let at = 0;
  return (frames) => {
    const out = pair(frames);
    source.forEach((channel, i) => {
      const to = out[i]!;
      for (let k = 0; k < frames; k++) {
        const place = from + (at + k) * speed;
        const n = Math.floor(place);
        if (n < 1 || n + 2 >= channel.length) continue;
        const f = place - n;
        const [a, b, c, d] = [channel[n - 1]!, channel[n]!, channel[n + 1]!, channel[n + 2]!];
        to[k] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
      }
    });
    at += frames;
    return out;
  };
}

const HOP = 0.015;
/** The song plays on by itself until it is this far from where it should be, in seconds… */
const HOLD = 0.006;
/** …then the piece that follows best is taken, no further than this. */
const SEARCH = 0.01;
/** The search is made on a rough copy of the song, this many times shorter, then refined. */
const ROUGH = 6;

/**
 * Faster or slower at the same pitch, as DT and HT do: short pieces of the song laid over one
 * another, each taken where it follows best from the one before, near its real place.
 */
function stretched(song: Channels, from: number, speed: number, rate: number): Reader {
  const source = ears(song);
  const length = source[0].length;
  const hop = Math.round(HOP * rate);
  const reach = Math.round(SEARCH * rate);
  const hold = Math.round(HOLD * rate);
  const rough = new Float32Array(Math.ceil(length / ROUGH));
  for (let i = 0; i < length; i++) rough[Math.floor(i / ROUGH)]! += (source[0][i]! + source[1][i]!) / (2 * ROUGH);
  const rise = Float32Array.from({ length: hop }, (_, i) => Math.sin(((i + 0.5) / hop) * (Math.PI / 2)) ** 2);

  /** How alike two pieces are, `count` samples from `a` and from `b`. */
  const alike = (data: (i: number) => number, a: number, b: number, count: number, step = 1) => {
    let both = 0;
    let own = 1e-9;
    for (let i = 0; i < count; i += step) {
      const y = data(b + i);
      both += data(a + i) * y;
      own += y * y;
    }
    return both / Math.sqrt(own);
  };
  const low = (i: number) => rough[i] ?? 0;
  const high = (i: number) => (source[0][i] ?? 0) + (source[1][i] ?? 0);
  const best = (wanted: number, follow: number): number => {
    if (Math.abs(follow - wanted) <= hold) return follow;
    // Between two that fit, the one the song will drift back from: it stays on time on the whole.
    const lean = (at: number) => 1 + (0.1 * (speed > 1 ? 1 : -1) * (at - wanted)) / reach;
    const pick = (list: number[], score: (at: number) => number) => {
      let found = list[0]!;
      let top = -Infinity;
      for (const at of list) {
        const value = score(at);
        if (value > top) [top, found] = [value, at];
      }
      return found;
    };
    const span = Math.floor(reach / ROUGH);
    const middle = Math.round(wanted / ROUGH);
    const near = pick(Array.from({ length: span * 2 + 1 }, (_, i) => middle - span + i), (at) => alike(low, Math.round(follow / ROUGH), at, Math.floor(hop / ROUGH)) * lean(at * ROUGH)) * ROUGH;
    return pick(Array.from({ length: ROUGH * 2 + 1 }, (_, i) => near - ROUGH + i), (at) => alike(high, follow, at, hop, 2));
  };

  let piece = 0;
  let last = 0;
  let tail = pair(hop);
  let ready = pair(0);
  const more = (): [Float32Array, Float32Array] => {
    // The middle of the piece is what must be on time.
    const wanted = Math.round(from + piece * hop * speed) - hop;
    const at = piece === 0 ? wanted : best(wanted, last + hop);
    const out = pair(hop);
    const next = pair(hop);
    source.forEach((channel, c) => {
      for (let i = 0; i < hop; i++) {
        out[c]![i] = tail[c]![i]! + (channel[at + i] ?? 0) * rise[i]!;
        next[c]![i] = (channel[at + hop + i] ?? 0) * rise[hop - 1 - i]!;
      }
    });
    tail = next;
    last = at;
    piece += 1;
    return out;
  };
  // The first piece only opens: what it gives comes before the start.
  more();
  return (frames) => {
    const out = pair(frames);
    let done = 0;
    while (done < frames) {
      if (ready[0].length === 0) ready = more();
      const count = Math.min(frames - done, ready[0].length);
      for (const c of [0, 1] as const) out[c].set(ready[c].subarray(0, count), done);
      ready = [ready[0].subarray(count), ready[1].subarray(count)];
      done += count;
    }
    return out;
  };
}

/** The song from its sample `from`, `speed` times faster. */
export function songReader(song: Channels, from: number, speed: number, keepPitch: boolean, rate: number): Reader {
  if (Math.abs(speed - 1) < 1e-4) return plain(song, from);
  return keepPitch ? stretched(song, from, speed, rate) : pitched(song, from, speed);
}

export interface Hit {
  /** Sample of the video it starts at. */
  at: number;
  gain: number;
  sound: Channels;
}

/** Room left for the hitsounds over a loud song. */
const ROOM = 0.8;
/** Loud peaks are rounded, not cut. */
const soft = (value: number): number => {
  const size = Math.abs(value);
  return size <= 0.8 ? value : Math.sign(value) * (0.8 + 0.2 * Math.tanh((size - 0.8) / 0.2));
};

/** Song and hitsounds together, from the first sample on. `end`: where it is silent again, after a fade. */
export function mixer(song: Reader | null, songGain: number, hits: readonly Hit[], end: number, fade: number): Reader {
  const left = [...hits].sort((a, b) => a.at - b.at);
  let playing: Hit[] = [];
  let at = 0;
  return (frames) => {
    const out = song?.(frames) ?? pair(frames);
    for (const channel of out) for (let i = 0; i < frames; i++) channel[i]! *= songGain;
    while (left.length && left[0]!.at < at + frames) playing.push(left.shift()!);
    for (const { at: start, gain, sound } of playing) {
      ears(sound).forEach((channel, c) => {
        const to = Math.min(frames, start + channel.length - at);
        for (let i = Math.max(0, start - at); i < to; i++) out[c]![i]! += channel[at + i - start]! * gain;
      });
    }
    playing = playing.filter((hit) => hit.at + hit.sound[0]!.length > at + frames);
    for (const channel of out) {
      for (let i = 0; i < frames; i++) channel[i] = soft(channel[i]! * ROOM) * Math.max(0, Math.min(1, (end - at - i) / fade));
    }
    at += frames;
    return out;
  };
}
