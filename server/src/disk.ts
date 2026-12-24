import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/** Keeps a cache folder under a size limit, oldest files first. */
export async function trimDir(dir: string, maxBytes: number): Promise<void> {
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
  if (total <= maxBytes) return;
  files.sort((a, b) => a.at - b.at);
  for (const file of files) {
    if (total <= maxBytes) break;
    await rm(file.path, { force: true });
    total -= file.size;
  }
}
