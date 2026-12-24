import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SkinEntry } from "@osu-pp/shared";
import { repoRoot } from "./env";
import { readJson, remoteFetch } from "./remote";

/**
 * Skins offered by the replay player: the public list of o!rdr (ordr.issou.best). Asked once
 * a day at most and kept on disk; the browser downloads the skin itself from o!rdr.
 */

const FILE = join(repoRoot, "cache", "skins-v1.json");
const LIST = "https://apis.issou.best/ordr/skins?pageSize=1000&page=1";
const FILES = "https://dl.issou.best/ordr/";
const DAY = 24 * 60 * 60 * 1000;
const RETRY = 10 * 60 * 1000;

let kept: { at: number; skins: SkinEntry[] } | null = null;
let asking: Promise<void> | null = null;
let triedAt = 0;

function load(): { at: number; skins: SkinEntry[] } {
  if (kept) return kept;
  try {
    const raw = JSON.parse(readFileSync(FILE, "utf8")) as { at: number; skins: SkinEntry[] };
    kept = { at: Number(raw.at) || 0, skins: Array.isArray(raw.skins) ? raw.skins : [] };
  } catch {
    kept = { at: 0, skins: [] };
  }
  return kept;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Keeps the rows that really point to o!rdr's own files, most used first. */
export function readSkins(json: unknown): SkinEntry[] {
  const rows = (json as { skins?: unknown })?.skins;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row): row is Record<string, unknown> => row != null && typeof row === "object")
    .map((row) => ({
      id: Number(row.id),
      name: text(row.presentationName, 80) || text(row.skin, 80),
      author: text(row.author, 60).replace(/^unknown$/i, ""),
      file: text(row.url, 300),
      preview: text(row.lowResPreview, 300),
      used: Number(row.timesUsed) || 0,
    }))
    .filter((row) => Number.isInteger(row.id) && row.name && row.file.startsWith(FILES) && row.file.endsWith(".osk") && (row.preview === "" || row.preview.startsWith(FILES)))
    .sort((a, b) => b.used - a.used)
    .map(({ used: _used, ...entry }) => entry);
}

async function refresh(): Promise<void> {
  triedAt = Date.now();
  const response = await remoteFetch(LIST, { headers: { "user-agent": "how-much-is-it.com", accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`o!rdr ${response.status}`);
  const skins = readSkins(await readJson(response));
  // An empty answer never replaces a good list.
  if (skins.length === 0) return;
  kept = { at: Date.now(), skins };
  try {
    mkdirSync(join(repoRoot, "cache"), { recursive: true });
    writeFileSync(FILE, JSON.stringify(kept));
  } catch {
    // Kept in memory only.
  }
}

export async function skinList(): Promise<SkinEntry[]> {
  const now = load();
  if (Date.now() - now.at > DAY && Date.now() - triedAt > RETRY) {
    asking ??= refresh()
      .catch(() => undefined)
      .finally(() => (asking = null));
  }
  // The old list is good enough while the new one comes.
  if (now.skins.length === 0 && asking) await asking;
  return load().skins;
}
