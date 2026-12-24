import { mkdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { repoRoot } from "../env";
import { forgetLangs } from "./langs";

/**
 * Discord accounts linked to an osu! one with /link: the two ids, and the servers it was done
 * from (for /server). Nothing else about the Discord account is kept. /unlink erases it.
 */

export interface Link {
  osu: number;
  name: string;
  guilds: string[];
  /** Last time the bot was used, to the month: after two years without it, the link is erased. */
  at: number;
}

const MONTH = 30 * 86_400_000;
const KEPT = 730 * 86_400_000;

const FILE = join(repoRoot, "cache", "discord-links.json");
const MAX_GUILDS = 50;
let links: Map<string, Link> | null = null;
let saving: Promise<void> = Promise.resolve();

function load(): Map<string, Link> {
  if (links) return links;
  links = new Map();
  try {
    for (const [id, link] of Object.entries(JSON.parse(readFileSync(FILE, "utf8")) as Record<string, Link>)) {
      const at = Number(link?.at) || Date.now();
      if (/^\d+$/.test(id) && Number.isInteger(link?.osu) && Date.now() - at < KEPT) links.set(id, { at, osu: link.osu, name: String(link.name ?? ""), guilds: Array.isArray(link.guilds) ? link.guilds.filter((guild) => /^\d+$/.test(guild)) : [] });
    }
  } catch {
    // Nobody yet.
  }
  return links;
}

function save(): Promise<void> {
  saving = saving
    .then(async () => {
      mkdirSync(join(repoRoot, "cache"), { recursive: true });
      await writeFile(`${FILE}.tmp`, JSON.stringify(Object.fromEntries(load())));
      await rename(`${FILE}.tmp`, FILE);
    })
    .catch(() => undefined);
  return saving;
}

export const linkOf = (discordId: string): Link | undefined => load().get(discordId);

/** The person used the bot. */
export function used(discordId: string): void {
  const link = load().get(discordId);
  if (link && Date.now() - link.at > MONTH) {
    link.at = Date.now();
    void save();
  }
}

/** Erases the links nobody used for two years. */
export async function dropOldLinks(now = Date.now()): Promise<void> {
  const old = [...load()].filter(([, link]) => now - link.at >= KEPT);
  for (const [id] of old) load().delete(id);
  if (old.length) await save();
}

export async function setLink(discordId: string, osu: number, name: string, guild: string | undefined): Promise<void> {
  const before = load().get(discordId);
  load().set(discordId, { at: Date.now(), osu, name, guilds: [...new Set([...(before?.guilds ?? []), ...(guild ? [guild] : [])])].slice(-MAX_GUILDS) });
  await save();
}

export async function dropLink(discordId: string): Promise<boolean> {
  const had = load().delete(discordId);
  if (had) await save();
  return had;
}

/** "Delete my data" on the site also forgets every Discord account linked to that player. */
export async function forgetLinks(osu: number): Promise<void> {
  const ids = [...load()].filter(([, link]) => link.osu === osu).map(([id]) => id);
  for (const id of ids) load().delete(id);
  if (ids.length) await save();
  await forgetLangs(ids);
}

/** Those who used /link from this server. */
export const linkedIn = (guild: string): { discord: string; link: Link }[] => [...load()].filter(([, link]) => link.guilds.includes(guild)).map(([discord, link]) => ({ discord, link }));
