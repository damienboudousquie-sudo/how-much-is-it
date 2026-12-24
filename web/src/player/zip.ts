/** Reads a .osk skin (a zip file) in the browser, one entry at a time: only what the player draws is unpacked. */

export interface ZipEntry {
  name: string;
  method: number;
  packed: number;
  size: number;
  at: number;
}

const MAX_ENTRY = 40 * 1024 * 1024;

export class Zip {
  readonly entries: ZipEntry[] = [];
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array<ArrayBuffer>) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66_000); i--) {
      if (this.view.getUint32(i, true) === 0x06054b50) {
        end = i;
        break;
      }
    }
    if (end < 0) throw new Error("zip: end");
    const count = this.view.getUint16(end + 10, true);
    let at = this.view.getUint32(end + 16, true);
    const utf8 = new TextDecoder("utf-8");
    const latin = new TextDecoder("latin1");
    for (let i = 0; i < count && at + 46 <= bytes.length; i++) {
      if (this.view.getUint32(at, true) !== 0x02014b50) break;
      const flags = this.view.getUint16(at + 8, true);
      const nameLength = this.view.getUint16(at + 28, true);
      const raw = bytes.subarray(at + 46, at + 46 + nameLength);
      this.entries.push({
        name: (flags & 0x800 ? utf8 : latin).decode(raw).replace(/\\/g, "/"),
        method: this.view.getUint16(at + 10, true),
        packed: this.view.getUint32(at + 20, true),
        size: this.view.getUint32(at + 24, true),
        at: this.view.getUint32(at + 42, true),
      });
      at += 46 + nameLength + this.view.getUint16(at + 30, true) + this.view.getUint16(at + 32, true);
    }
  }

  async read(entry: ZipEntry): Promise<Uint8Array<ArrayBuffer>> {
    if (entry.size > MAX_ENTRY || entry.at + 30 > this.bytes.length || this.view.getUint32(entry.at, true) !== 0x04034b50) throw new Error("zip: entry");
    const from = entry.at + 30 + this.view.getUint16(entry.at + 26, true) + this.view.getUint16(entry.at + 28, true);
    const packed = this.bytes.slice(from, from + entry.packed);
    if (entry.method === 0) return packed;
    if (entry.method !== 8) throw new Error("zip: method");
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    // Never more than what the entry says it holds, whatever the data.
    const out = new Uint8Array(entry.size);
    let at = 0;
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > out.length) throw new Error("zip: size");
      out.set(value, at);
      at += value.length;
    }
    return out.slice(0, at);
  }
}
