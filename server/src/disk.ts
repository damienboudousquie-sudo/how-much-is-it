import { randomBytes } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const writes = new Map<string, Promise<void>>();

/**
 * Writes a file whole or not at all. Writes of the same file go one after the other: at once,
 * the older could win, and Windows refuses them.
 */
export async function writeWhole(file: string, text: string, mode?: number): Promise<void> {
  const before = writes.get(file);
  const job = (async () => {
    await before?.catch(() => undefined);
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await writeFile(temp, text, { mode });
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  })();
  writes.set(file, job);
  try {
    await job;
  } finally {
    if (writes.get(file) === job) writes.delete(file);
  }
}

/** Keeps a cache folder under a size limit, oldest files first, and without files older than `maxAgeMs`. */
export async function trimDir(dir: string, maxBytes: number, maxAgeMs = Infinity): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const files: { path: string; size: number; at: number }[] = [];
  for (let from = 0; from < names.length; from += 64) {
    const batch = await Promise.all(
      names.slice(from, from + 64).map(async (name) => {
        const path = join(dir, name);
        const info = await stat(path).catch(() => null);
        return info?.isFile() ? { path, size: info.size, at: info.mtimeMs } : null;
      }),
    );
    for (const file of batch) if (file) files.push(file);
  }
  let total = files.reduce((sum, file) => sum + file.size, 0);
  const cutoff = Date.now() - maxAgeMs;
  files.sort((a, b) => a.at - b.at);
  for (const file of files) {
    if (total <= maxBytes && file.at >= cutoff) break;
    await rm(file.path, { force: true });
    total -= file.size;
  }
}
