import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { FriendPlay, Mode } from "@osu-pp/shared";
import { trimDir, writeWhole } from "./disk";
import { repoRoot } from "./env";

/**
 * The top plays read for the Friends tab, one file per player: the site restarts with what it
 * knew, instead of asking osu! for everything again. Only what osu! shows to everyone, under the
 * player's id: nothing says whose friend they are. Gone a month after the last reading.
 */

const DIR = join(repoRoot, "cache", "friend-tops");
const MAX_BYTES = 200 * 1024 * 1024;
const MAX_AGE_MS = 30 * 86_400_000;
const MODES: Mode[] = ["osu", "taiko", "catch", "mania"];

export interface SavedTop {
  at: number;
  plays: FriendPlay[];
}

const fileOf = (mode: Mode, id: number) => join(DIR, `${mode}-${id}.json`);
const writing = new Map<string, Promise<void>>();

/** Null when there is none, or none that can still be used. */
export async function readTop(mode: Mode, id: number): Promise<SavedTop | null> {
  try {
    const saved = JSON.parse(await readFile(fileOf(mode, id), "utf8")) as SavedTop;
    if (typeof saved.at !== "number" || !Array.isArray(saved.plays) || Date.now() - saved.at > MAX_AGE_MS) return null;
    return { at: saved.at, plays: saved.plays.map((play) => ({ ...play, friend: id })) };
  } catch {
    return null;
  }
}

export async function saveTop(mode: Mode, id: number, top: SavedTop): Promise<void> {
  const file = fileOf(mode, id);
  // The id is already in the name of the file.
  const job = writeWhole(file, JSON.stringify({ at: top.at, plays: top.plays.map(({ friend: _, ...play }) => play) })).catch(() => undefined);
  writing.set(file, job);
  await job;
  if (writing.get(file) === job) writing.delete(file);
}

/** The player asked to be forgotten. */
export async function forgetTops(id: number): Promise<void> {
  await Promise.all(
    MODES.map(async (mode) => {
      await writing.get(fileOf(mode, id));
      await rm(fileOf(mode, id), { force: true }).catch(() => undefined);
    }),
  );
}

const trim = () => void trimDir(DIR, MAX_BYTES, MAX_AGE_MS).catch(() => undefined);
setTimeout(trim, 60_000).unref();
setInterval(trim, 86_400_000).unref();
