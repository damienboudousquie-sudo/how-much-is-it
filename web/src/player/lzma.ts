/** Unpacks the LZMA data of a replay file (.osr keeps the cursor and the keys that way). */

const TOP = 1 << 24;

class RangeDecoder {
  private range = 0xffffffff;
  private code = 0;
  constructor(
    private readonly data: Uint8Array,
    private at: number,
  ) {
    this.at += 1;
    for (let i = 0; i < 4; i++) this.code = ((this.code << 8) | this.next()) >>> 0;
  }

  private next(): number {
    if (this.at >= this.data.length) throw new Error("lzma: short");
    return this.data[this.at++]!;
  }

  private shift(): void {
    if (this.range < TOP) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.next()) >>> 0;
    }
  }

  bit(probs: Uint16Array, index: number): number {
    const p = probs[index]!;
    const bound = (this.range >>> 11) * p;
    let value: number;
    if (this.code < bound) {
      this.range = bound;
      probs[index] = p + ((2048 - p) >> 5);
      value = 0;
    } else {
      this.range -= bound;
      this.code -= bound;
      probs[index] = p - (p >> 5);
      value = 1;
    }
    this.shift();
    return value;
  }

  direct(count: number): number {
    let value = 0;
    for (; count > 0; count--) {
      this.range >>>= 1;
      const on = this.code >= this.range ? 1 : 0;
      if (on) this.code -= this.range;
      value = value * 2 + on;
      this.shift();
    }
    return value;
  }

  tree(probs: Uint16Array, offset: number, bits: number): number {
    let m = 1;
    for (let i = 0; i < bits; i++) m = (m << 1) | this.bit(probs, offset + m);
    return m - (1 << bits);
  }

  reverse(probs: Uint16Array, offset: number, bits: number): number {
    let m = 1;
    let value = 0;
    for (let i = 0; i < bits; i++) {
      const on = this.bit(probs, offset + m);
      m = (m << 1) | on;
      value |= on << i;
    }
    return value;
  }
}

const fresh = (size: number) => new Uint16Array(size).fill(1024);

class LengthDecoder {
  private readonly choice = fresh(2);
  private readonly low = fresh(16 * 8);
  private readonly mid = fresh(16 * 8);
  private readonly high = fresh(256);
  read(rc: RangeDecoder, pos: number): number {
    if (!rc.bit(this.choice, 0)) return rc.tree(this.low, pos * 8, 3);
    if (!rc.bit(this.choice, 1)) return 8 + rc.tree(this.mid, pos * 8, 3);
    return 16 + rc.tree(this.high, 0, 8);
  }
}

/** The ".lzma" format: 13 bytes of header, then the stream. `limit`: the largest result accepted. */
export function unlzma(data: Uint8Array, limit = 64 * 1024 * 1024): Uint8Array<ArrayBuffer> {
  if (data.length < 18) throw new Error("lzma: header");
  let props = data[0]!;
  if (props >= 225) throw new Error("lzma: header");
  const lc = props % 9;
  props = (props / 9) | 0;
  const lp = props % 5;
  const pb = (props / 5) | 0;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const lowSize = view.getUint32(5, true);
  const highSize = view.getUint32(9, true);
  const known = !(lowSize === 0xffffffff && highSize === 0xffffffff);
  const size = known ? highSize * 2 ** 32 + lowSize : -1;
  if (size > limit) throw new Error("lzma: too big");

  let out = new Uint8Array(known ? size : 1 << 20);
  let at = 0;
  const put = (byte: number) => {
    if (at === out.length) {
      if (known || at >= limit) throw new Error("lzma: too big");
      const more = new Uint8Array(Math.min(limit, out.length * 2));
      more.set(out);
      out = more;
    }
    out[at++] = byte;
  };

  const rc = new RangeDecoder(data, 13);
  const literal = fresh(0x300 << (lc + lp));
  const isMatch = fresh(12 * 16);
  const isRep = fresh(12);
  const isRep0 = fresh(12);
  const isRep1 = fresh(12);
  const isRep2 = fresh(12);
  const isRep0Long = fresh(12 * 16);
  const slots = fresh(4 * 64);
  const special = fresh(1 + 128 - 14);
  const align = fresh(16);
  const matchLength = new LengthDecoder();
  const repLength = new LengthDecoder();
  let state = 0;
  let [r0, r1, r2, r3] = [0, 0, 0, 0];
  const posMask = (1 << pb) - 1;
  const litMask = (1 << lp) - 1;

  while (!known || at < size) {
    const pos = at & posMask;
    if (!rc.bit(isMatch, state * 16 + pos)) {
      const before = at > 0 ? out[at - 1]! : 0;
      const base = 0x300 * (((at & litMask) << lc) + (before >> (8 - lc)));
      let symbol = 1;
      if (state >= 7) {
        let match = out[at - r0 - 1]!;
        do {
          const matchBit = (match >> 7) & 1;
          match = (match << 1) & 0xff;
          const on = rc.bit(literal, base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | on;
          if (matchBit !== on) break;
        } while (symbol < 0x100);
      }
      while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(literal, base + symbol);
      put(symbol & 0xff);
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let length: number;
    if (rc.bit(isRep, state)) {
      if (at === 0) throw new Error("lzma: data");
      if (!rc.bit(isRep0, state)) {
        if (!rc.bit(isRep0Long, state * 16 + pos)) {
          state = state < 7 ? 9 : 11;
          if (r0 >= at) throw new Error("lzma: data");
          put(out[at - r0 - 1]!);
          continue;
        }
      } else {
        let distance: number;
        if (!rc.bit(isRep1, state)) distance = r1;
        else {
          if (!rc.bit(isRep2, state)) distance = r2;
          else {
            distance = r3;
            r3 = r2;
          }
          r2 = r1;
        }
        r1 = r0;
        r0 = distance;
      }
      length = repLength.read(rc, pos);
      state = state < 7 ? 8 : 11;
    } else {
      r3 = r2;
      r2 = r1;
      r1 = r0;
      length = matchLength.read(rc, pos);
      state = state < 7 ? 7 : 10;
      const slot = rc.tree(slots, Math.min(length, 3) * 64, 6);
      if (slot < 4) r0 = slot;
      else {
        const bits = (slot >> 1) - 1;
        r0 = (2 | (slot & 1)) * 2 ** bits;
        if (slot < 14) r0 += rc.reverse(special, r0 - slot, bits);
        else r0 += rc.direct(bits - 4) * 16 + rc.reverse(align, 0, 4);
      }
      if (r0 === 0xffffffff) break;
    }
    if (r0 >= at) throw new Error("lzma: data");
    for (let i = length + 2; i > 0 && (!known || at < size); i--) put(out[at - r0 - 1]!);
  }
  return out.slice(0, at);
}
