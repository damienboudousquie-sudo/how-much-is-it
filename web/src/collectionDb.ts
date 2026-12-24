/**
 * osu!'s collection.db: a version, then named lists of map checksums. Read and written in the
 * browser, so the player's own file never leaves the computer.
 */

export interface Collection {
  name: string;
  hashes: string[];
}

export interface CollectionDb {
  version: number;
  collections: Collection[];
}

/** The version osu! writes at the time of this code; it reads any older one. */
const VERSION = 20240820;

export class CollectionError extends Error {}

export function readCollections(bytes: ArrayBuffer): CollectionDb {
  const view = new DataView(bytes);
  let at = 0;
  const take = (size: number) => {
    const from = at;
    if (from + size > view.byteLength) throw new CollectionError("short");
    at += size;
    return from;
  };
  const int = () => view.getInt32(take(4), true);
  const text = () => {
    const mark = view.getUint8(take(1));
    if (mark === 0) return "";
    if (mark !== 0x0b) throw new CollectionError("text");
    let length = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      const part = view.getUint8(take(1));
      length |= (part & 0x7f) << shift;
      if (!(part & 0x80)) break;
    }
    const from = take(length);
    return new TextDecoder().decode(new Uint8Array(bytes, from, length));
  };
  const version = int();
  const count = int();
  if (version < 20_000_000 || version > 99_999_999 || count < 0 || count > 100_000) throw new CollectionError("header");
  const collections: Collection[] = [];
  for (let index = 0; index < count; index += 1) {
    const name = text();
    const size = int();
    if (size < 0 || size > 10_000_000) throw new CollectionError("size");
    const hashes: string[] = [];
    for (let map = 0; map < size; map += 1) hashes.push(text());
    collections.push({ name, hashes });
  }
  // Bytes left over mean this is not the file it looks like: better refuse than write a broken one.
  if (at !== view.byteLength) throw new CollectionError("tail");
  return { version, collections };
}

export function writeCollections(db: CollectionDb): Uint8Array<ArrayBuffer> {
  const parts: number[] = [];
  const int = (value: number) => parts.push(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff);
  const text = (value: string) => {
    if (!value) return parts.push(0);
    const bytes = new TextEncoder().encode(value);
    parts.push(0x0b);
    let length = bytes.length;
    do {
      const low = length & 0x7f;
      length >>= 7;
      parts.push(length > 0 ? low | 0x80 : low);
    } while (length > 0);
    for (const byte of bytes) parts.push(byte);
    return parts.length;
  };
  int(db.version);
  int(db.collections.length);
  for (const collection of db.collections) {
    text(collection.name);
    int(collection.hashes.length);
    for (const hash of collection.hashes) text(hash);
  }
  return new Uint8Array(parts);
}

/** Puts maps in a named collection: added to the one of that name if there is one, the rest untouched. */
export function addTo(db: CollectionDb | null, name: string, hashes: readonly string[]): { db: CollectionDb; added: number } {
  const next: CollectionDb = { version: db?.version ?? VERSION, collections: (db?.collections ?? []).map((item) => ({ name: item.name, hashes: [...item.hashes] })) };
  let target = next.collections.find((item) => item.name === name);
  if (!target) {
    target = { name, hashes: [] };
    next.collections.push(target);
  }
  const known = new Set(target.hashes);
  const fresh = [...new Set(hashes)].filter((hash) => !known.has(hash));
  target.hashes.push(...fresh);
  return { db: next, added: fresh.length };
}
