import type { Mode, ReplayRequest } from "@osu-pp/shared";

/**
 * Reads the start of an osu! replay (.osr): mode, map checksum, player, judgements, mods.
 * Everything happens in the browser; the file is not sent anywhere.
 */

export interface ReplayFile extends ReplayRequest {
  player: string;
}

const MODES: Mode[] = ["osu", "taiko", "catch", "mania"];

/** Mod bits as the file stores them. NC also sets DT, PF also sets SD. */
const MOD_BITS: [number, string][] = [
  [1 << 1, "EZ"], [1 << 3, "HD"], [1 << 4, "HR"], [1 << 9, "NC"], [1 << 6, "DT"], [1 << 8, "HT"], [1 << 10, "FL"],
  [1 << 0, "NF"], [1 << 5, "SD"], [1 << 12, "SO"],
];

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

  /** osu! strings: 0, or 0x0b then a length in 7-bit groups, then UTF-8. */
  text(): string {
    const mark = this.byte();
    if (mark === 0) return "";
    if (mark !== 0x0b) throw new ReplayError("text");
    let length = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      const part = this.byte();
      length |= (part & 0x7f) << shift;
      if (!(part & 0x80)) break;
    }
    if (length > 4096) throw new ReplayError("text");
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
  reader.int(); // score
  const combo = reader.short();
  reader.byte(); // perfect
  const bits = reader.int();
  if (!/^[0-9a-f]{32}$/.test(checksum)) throw new ReplayError("checksum");
  if (bits & NO_PP) throw new ReplayError("auto");
  const mods = MOD_BITS.filter(([bit]) => bits & bit).map(([, mod]) => mod);
  return {
    player,
    checksum,
    mode,
    mods: mods.includes("NC") ? mods.filter((mod) => mod !== "DT") : mods,
    // osu!lazer writes its own version numbers, far above any osu!stable date.
    lazer: version >= 30_000_000,
    n300,
    n100,
    n50,
    geki,
    katu,
    misses,
    combo,
  };
}
