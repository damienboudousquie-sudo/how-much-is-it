import { mkdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { repoRoot } from "./env";

/**
 * Players who asked for their data to be deleted: their id only, so that the background
 * collection never puts them back. Signing in again takes them off the list.
 */

const FILE = join(repoRoot, "cache", "opted-out.json");
let ids: Set<number> | null = null;

function load(): Set<number> {
  if (ids) return ids;
  try {
    const saved = JSON.parse(readFileSync(FILE, "utf8")) as unknown;
    ids = new Set(Array.isArray(saved) ? saved.filter((id): id is number => Number.isInteger(id)) : []);
  } catch {
    ids = new Set();
  }
  return ids;
}

async function save(): Promise<void> {
  mkdirSync(join(repoRoot, "cache"), { recursive: true });
  await writeFile(`${FILE}.tmp`, JSON.stringify([...load()]));
  await rename(`${FILE}.tmp`, FILE);
}

export function optedOut(userId: number): boolean {
  return load().has(userId);
}

export async function optOut(userId: number): Promise<void> {
  load().add(userId);
  await save();
}

export async function optIn(userId: number): Promise<void> {
  if (load().delete(userId)) await save();
}
