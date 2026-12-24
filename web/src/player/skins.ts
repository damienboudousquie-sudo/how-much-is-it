import type { SkinEntry } from "@osu-pp/shared";
import { readJson, writeJson } from "../storage";
import { loadSkin, skinFromOsk, type Skin } from "./skin";
import { allOf, drop, keep, oneOf, type SavedSkin } from "./store";

/** The skin of the replay player: the site's own, one of o!rdr's list, or a file of the player. */

export interface SkinChoice {
  /** "vv", "ordr:46" or "own:name". */
  id: string;
  name: string;
  author: string;
  file?: string;
}

export const SITE_SKIN: SkinChoice = { id: "vv", name: "vv_idke_trail", author: "[Garin] + Aristia + Various" };
const KEY = "osu-pp-lookup:replay-skin";
/** Skins kept in the browser, so choosing one again needs no download. */
const KEPT = 6;
const MAX_BYTES = 250 * 1024 * 1024;

export function savedChoice(): SkinChoice {
  const raw = readJson<Partial<SkinChoice> | null>(KEY, null);
  if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string") return SITE_SKIN;
  return { id: raw.id, name: raw.name, author: typeof raw.author === "string" ? raw.author : "", ...(typeof raw.file === "string" ? { file: raw.file } : {}) };
}

export const saveChoice = (choice: SkinChoice): void => writeJson(KEY, choice);

export const choiceOf = (entry: SkinEntry): SkinChoice => ({ id: `ordr:${entry.id}`, name: entry.name, author: entry.author, file: entry.file });

/** Skins built during this visit: switching back and forth is instant. */
const ready = new Map<string, Skin>();

async function remember(skin: SavedSkin): Promise<void> {
  try {
    await keep("skins", skin);
    const old = (await allOf("skins")).sort((a, b) => b.usedAt - a.usedAt).slice(KEPT);
    for (const item of old) await drop("skins", item.id);
  } catch {
    // No room, or a private window: the skin works for this visit.
  }
}

async function download(file: string, onProgress: (share: number) => void, signal: AbortSignal): Promise<ArrayBuffer> {
  if (!file.startsWith("https://dl.issou.best/ordr/")) throw new Error("skin");
  const response = await fetch(file, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.ok || !response.body || total > MAX_BYTES) throw new Error("skin");
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (got > MAX_BYTES) throw new Error("skin");
    if (total) onProgress(got / total);
  }
  return new Blob(parts).arrayBuffer();
}

export async function getSkin(choice: SkinChoice, onProgress: (share: number) => void, signal: AbortSignal): Promise<Skin> {
  if (choice.id === SITE_SKIN.id) return loadSkin();
  const known = ready.get(choice.id);
  if (known) return known;
  const saved = await oneOf("skins", choice.id).catch(() => undefined);
  let bytes = saved?.bytes;
  if (!bytes) {
    if (!choice.file) throw new Error("skin");
    bytes = await download(choice.file, onProgress, signal);
  }
  const skin = await skinFromOsk(bytes, choice.name, choice.author);
  if (ready.size >= 3) ready.delete(ready.keys().next().value!);
  ready.set(choice.id, skin);
  void remember({ id: choice.id, name: choice.name, author: choice.author, bytes, usedAt: Date.now() });
  return skin;
}

/** A .osk picked on the computer. */
export async function addOwnSkin(file: File): Promise<SkinChoice> {
  if (file.size > MAX_BYTES) throw new Error("skin");
  const bytes = await file.arrayBuffer();
  const name = file.name.replace(/\.(osk|zip)$/i, "").slice(0, 80);
  const skin = await skinFromOsk(bytes, name);
  const choice = { id: `own:${name}`, name, author: skin.author };
  ready.set(choice.id, skin);
  await remember({ ...choice, bytes, usedAt: Date.now() });
  return choice;
}

/** The player's own skins kept here. */
export async function ownSkins(): Promise<SkinChoice[]> {
  const all = await allOf("skins").catch(() => [] as SavedSkin[]);
  return all.filter((skin) => skin.id.startsWith("own:")).sort((a, b) => b.usedAt - a.usedAt).map(({ id, name, author }) => ({ id, name, author }));
}
