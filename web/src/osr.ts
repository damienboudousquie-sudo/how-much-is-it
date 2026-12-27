import type { Mode, ReplayRequest } from "@osu-pp/shared";
import { unlzma } from "./player/lzma";

/**
 * Reads an osu! replay (.osr): mode, map checksum, player, judgements, mods, and what the
 * player needs to show it (cursor, keys, health). Everything happens in the browser.
 */

export interface ReplayFile extends ReplayRequest {
  player: string;
  score: number;
  /** When it was played (ms since 1970). */
  playedAt: number;
  /** Health along the play: time, then 0 to 1. osu!lazer does not write it. */
  life: [number, number][];
  /** The cursor and the keys, still packed: see replayFrames. */
  packed: Uint8Array;
}

/** Where the cursor was and which keys were down, from one moment of the map on. */
export interface Frame {
  time: number;
  x: number;
  y: number;
  keys: number;
}

const MODES: Mode[] = ["osu", "taiko", "catch", "mania"];

/** Mod bits as the file stores them. NC also sets DT, PF also sets SD. */
const MOD_BITS: [number, string][] = [
  [1 << 1, "EZ"], [1 << 3, "HD"], [1 << 4, "HR"], [1 << 9, "NC"], [1 << 6, "DT"], [1 << 8, "HT"], [1 << 10, "FL"],
  [1 << 0, "NF"], [1 << 5, "SD"], [1 << 12, "SO"],
];

/** ScoreV2 counts its total another way. */
const SCORE_V2 = 1 << 29;

/** Autoplay, Autopilot, Relax and Cinema give no pp. */
const NO_PP = (1 << 11) | (1 << 13) | (1 << 7) | (1 << 22);

export class ReplayError extends Error {}

class Reader {
  private at = 0;
  constructor(private readonly view: DataView) {}

  private take(size: number): number {
    const from = this.at;
    if (from + size > this.view.byteLength) throw new ReplayError("short");
    this.at += size;
    return from;
  }
  byte = () => this.view.getUint8(this.take(1));
  short = () => this.view.getUint16(this.take(2), true);
  int = () => this.view.getInt32(this.take(4), true);
  long = () => this.view.getBigInt64(this.take(8), true);
  bytes(length: number): Uint8Array {
    if (length <= 0) return new Uint8Array(0);
    return new Uint8Array(this.view.buffer, this.view.byteOffset + this.take(length), length);
  }
  get left(): number {
    return this.view.byteLength - this.at;
  }

  /** osu! strings: 0, or 0x0b then a length in 7-bit groups, then UTF-8. */
  text(max = 4096): string {
    const mark = this.byte();
    if (mark === 0) return "";
    if (mark !== 0x0b) throw new ReplayError("text");
    let length = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      const part = this.byte();
      length |= (part & 0x7f) << shift;
      if (!(part & 0x80)) break;
    }
    if (length > max) throw new ReplayError("text");
    const from = this.take(length);
    return new TextDecoder().decode(new Uint8Array(this.view.buffer, this.view.byteOffset + from, length));
  }
}

export function readReplay(bytes: ArrayBuffer): ReplayFile {
  const reader = new Reader(new DataView(bytes));
  const mode = MODES[reader.byte()];
  const version = reader.int();
  if (!mode || version < 20_000_000) throw new ReplayError("header");
  const checksum = reader.text().toLowerCase();
  const player = reader.text();
  reader.text();
  const [n300, n100, n50, geki, katu, misses] = [reader.short(), reader.short(), reader.short(), reader.short(), reader.short(), reader.short()] as [number, number, number, number, number, number];
  const score = reader.int();
  const combo = reader.short();
  reader.byte(); // perfect
  const bits = reader.int();
  if (!/^[0-9a-f]{32}$/.test(checksum)) throw new ReplayError("checksum");
  if (bits & NO_PP) throw new ReplayError("auto");
  let mods = MOD_BITS.filter(([bit]) => bits & bit).map(([, mod]) => mod);
  if (mods.includes("NC")) mods = mods.filter((mod) => mod !== "DT");
  // osu!lazer writes its own version numbers, far above any osu!stable date.
  const lazer = version >= 30_000_000;
  // Older or cut files may stop here: the pp still work, only the play cannot be shown.
  let life: [number, number][] = [];
  let playedAt = 0;
  let packed: Uint8Array = new Uint8Array(0);
  let extra: LazerInfo | null = null;
  try {
    life = readLife(reader.text(4_000_000));
    // .NET ticks: 100 ns since the year 1.
    playedAt = Number(reader.long() / 10_000n) - 62_135_596_800_000;
    packed = reader.bytes(reader.int()).slice();
    if (lazer && reader.left > 12) {
      reader.long();
      extra = readLazer(reader.bytes(reader.int()));
    }
  } catch {
    // Kept as far as it could be read.
  }
  if (extra?.mods) {
    if (extra.mods.some((mod) => ["AT", "CN", "RX", "AP"].includes(mod.acronym))) throw new ReplayError("auto");
    mods = extra.mods.map((mod) => mod.acronym);
  }
  const speed = extra?.mods?.map((mod) => mod.settings?.speed_change).find((value) => typeof value === "number");
  const stat = (name: string): [number, number] | undefined => {
    const max = extra?.maximum_statistics?.[name] ?? 0;
    return max > 0 ? [Math.min(max, extra?.statistics?.[name] ?? 0), max] : undefined;
  };
  const tails = stat("slider_tail_hit");
  const ticks = stat("large_tick_hit");
  return {
    player,
    checksum,
    mode,
    mods,
    lazer,
    n300,
    n100,
    n50,
    geki,
    katu,
    misses,
    combo,
    ...(speed != null && speed >= 0.5 && speed <= 2 ? { rate: speed } : {}),
    ...(tails ? { tails } : {}),
    ...(ticks ? { ticks } : {}),
    ...(!lazer && score !== 0 && !(bits & SCORE_V2) ? { legacyScore: score >>> 0 } : {}),
    score: score >>> 0,
    playedAt: Number.isFinite(playedAt) && playedAt > 0 ? playedAt : 0,
    life,
    packed,
  };
}

/** What osu!lazer adds at the end of the file: its own mods (with their settings) and judgements. */
interface LazerInfo {
  mods?: { acronym: string; settings?: { speed_change?: number } }[];
  statistics?: Record<string, number>;
  maximum_statistics?: Record<string, number>;
}

function readLazer(packed: Uint8Array): LazerInfo | null {
  const raw = JSON.parse(new TextDecoder().decode(unlzma(packed, 2_000_000))) as LazerInfo;
  if (raw.mods && !(Array.isArray(raw.mods) && raw.mods.every((mod) => typeof mod?.acronym === "string" && /^[A-Z0-9]{2}$/.test(mod.acronym)))) delete raw.mods;
  return raw;
}

function readLife(text: string): [number, number][] {
  return text
    .split(",")
    .map((part): [number, number] => {
      const [time, value] = part.split("|");
      return [Number(time), Math.max(0, Math.min(1, Number(value)))];
    })
    .filter(([time, value]) => Number.isFinite(time) && Number.isFinite(value));
}

/** The cursor and the keys all along the play, in map time. */
export function replayFrames(file: ReplayFile): Frame[] {
  if (file.packed.length === 0) return [];
  const text = new TextDecoder().decode(unlzma(file.packed));
  const frames: Frame[] = [];
  let time = 0;
  for (const part of text.split(",")) {
    if (!part) continue;
    const [w, x, y, z] = part.split("|").map(Number) as [number, number, number, number];
    // The last row holds the seed, not a moment of the play.
    if (w === -12345) continue;
    if (![w, x, y, z].every(Number.isFinite)) continue;
    time += w;
    // The first rows place the cursor off the screen before the start.
    if (y === -500 && frames.length < 3) continue;
    const last = frames[frames.length - 1];
    if (last && time < last.time) continue;
    frames.push({ time, x, y, keys: z });
  }
  return frames;
}
