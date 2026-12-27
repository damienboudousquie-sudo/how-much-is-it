import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { trimDir } from "./disk";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { fetchBeatmapText } from "./beatmapCache";
import { tr } from "./locale";
import { readBytes, remoteFetch } from "./remote";

/**
 * The full song of a map, for the auto player. Mirrors only serve whole .osz archives, so
 * the archive is downloaded once, the song is pulled out of it and kept on disk; the
 * archive itself is not kept.
 */

const DIR = join(repoRoot, "cache", "audio");
const MAX_ARCHIVE = 80 * 1024 * 1024;
const MAX_CACHE = 3 * 1024 * 1024 * 1024;
const SOURCES = [
  (setId: number) => `https://osu.direct/api/d/${setId}?noVideo=1`,
  (setId: number) => `https://catboy.best/d/${setId}n`,
  (setId: number) => `https://api.nerinyan.moe/d/${setId}?nv=1`,
];

const TYPES: Record<string, string> = { mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4" };
const inflight = new Map<string, Promise<Buffer>>();
let downloads = 0;
const queue: (() => void)[] = [];

/** Songs waiting for their turn, at most: past this the visitor is told at once. */
const MAX_WAITING = 20;

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (queue.length >= MAX_WAITING) throw new AppError("rate_limited", tr("request.tooMany"), 429);
  if (downloads >= 2) await new Promise<void>((resolve) => queue.push(resolve));
  downloads += 1;
  try {
    return await work();
  } finally {
    downloads -= 1;
    queue.shift()?.();
  }
}

function field(text: string, name: string): string | null {
  const match = text.match(new RegExp(`^${name}\\s*:\\s*(.+)$`, "mi"));
  return match ? match[1].trim() : null;
}

/** Reads one file out of a zip archive (stored or deflated), by name, ignoring case. */
export function unzipOne(zip: Buffer, wanted: string): Buffer | null {
  try {
    return readEntry(zip, wanted);
  } catch {
    // An archive that lies about its sizes or offsets.
    return null;
  }
}

function readEntry(zip: Buffer, wanted: string): Buffer | null {
  const target = wanted.replace(/\\/g, "/").toLowerCase();
  // End of central directory: last 22 bytes plus up to 64 KB of comment.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && at + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) return null;
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8").replace(/\\/g, "/").toLowerCase();
    at += 46 + nameLength + extraLength + commentLength;
    if (name !== target) continue;
    if (zip.readUInt32LE(local) !== 0x04034b50) return null;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_ARCHIVE });
    return null;
  }
  return null;
}

async function downloadArchive(setId: number): Promise<Buffer> {
  let lastStatus = 0;
  for (const source of SOURCES) {
    try {
      const response = await remoteFetch(source(setId), { signal: AbortSignal.timeout(60_000), headers: { "user-agent": "how-much-is-it (osu! pp finder)" } });
      lastStatus = response.status;
      if (!response.ok) continue;
      const bytes = await readBytes(response, MAX_ARCHIVE);
      if (!bytes || bytes.length < 100) continue;
      return bytes;
    } catch {
      // Try the next mirror.
    }
  }
  if (lastStatus === 404) throw new AppError("not_found", "Song not found on the mirrors.", 404);
  throw new AppError("unavailable", "The mirrors did not send the song.", 502);
}

/** Two songs of a set must not share a file: "春.mp3" and "秋.mp3" would both be "_.mp3". */
export function songFile(setId: number, name: string): string {
  const safe = name.replace(/[^a-z0-9._-]/gi, "_").slice(0, 80);
  const mark = safe === name ? "" : `${createHash("sha1").update(name).digest("hex").slice(0, 10)}-`;
  return `${setId}-${mark}${safe}`;
}

export async function mapAudio(beatmapId: number, setHint: number | null): Promise<{ bytes: Buffer; type: string }> {
  const text = await fetchBeatmapText(beatmapId);
  const audioName = field(text, "AudioFilename");
  // Some files say -1 (or nothing): then the set the page knows.
  const named = Number(field(text, "BeatmapSetID") ?? 0);
  const setId = named > 0 ? named : (setHint ?? 0);
  if (!audioName || !Number.isInteger(setId) || setId <= 0) throw new AppError("not_found", "This map does not name its song.", 404);
  const ext = (audioName.split(".").pop() ?? "mp3").toLowerCase();
  const type = TYPES[ext] ?? "application/octet-stream";
  const file = join(DIR, songFile(setId, audioName));
  const cached = await readFile(file).catch(() => null);
  if (cached) return { bytes: cached, type };

  let pending = inflight.get(file);
  if (!pending) {
    pending = slot(async () => {
      const archive = await downloadArchive(setId);
      const song = unzipOne(archive, audioName);
      if (!song) throw new AppError("not_found", "The song is missing from the archive.", 404);
      await mkdir(DIR, { recursive: true });
      // Under another name first: a second listener must not be sent half a song.
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, song);
      await rename(temp, file);
      void trimDir(DIR, MAX_CACHE).catch(() => undefined);
      return song;
    }).finally(() => inflight.delete(file));
    inflight.set(file, pending);
  }
  return { bytes: await pending, type };
}
