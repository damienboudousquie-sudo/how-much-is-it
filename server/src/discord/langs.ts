import { mkdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isLang, type Lang } from "@osu-pp/shared";
import { repoRoot } from "../env";

/**
 * The languages picked with /lang: English until then. A person's own choice comes first, then
 * the server's. Only the Discord id (of the person, or of the server) and the language are kept.
 */

export const LANG_NAMES: Record<Lang, string> = { en: "English", fr: "Français", es: "Español", de: "Deutsch", pt: "Português", pl: "Polski", ru: "Русский", ko: "한국어", ja: "日本語", zh: "中文" };

interface Choice {
  lang: Lang;
  /** Last use, to the month: after two years without any, the choice is erased. */
  at: number;
}

const MONTH = 30 * 86_400_000;
const KEPT = 730 * 86_400_000;
const FILE = join(repoRoot, "cache", "discord-langs.json");
let choices: Map<string, Choice> | null = null;
let saving: Promise<void> = Promise.resolve();

function load(): Map<string, Choice> {
  if (choices) return choices;
  choices = new Map();
  try {
    for (const [id, choice] of Object.entries(JSON.parse(readFileSync(FILE, "utf8")) as Record<string, Choice>)) {
      const at = Number(choice?.at) || Date.now();
      if (/^\d+$/.test(id) && isLang(choice?.lang) && Date.now() - at < KEPT) choices.set(id, { lang: choice.lang, at });
    }
  } catch {
    // Nobody yet.
  }
  return choices;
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

/** The language to answer in. */
export function langFor(person: string, guild?: string): Lang {
  for (const id of [person, guild]) {
    const choice = id ? load().get(id) : undefined;
    if (!choice) continue;
    if (Date.now() - choice.at > MONTH) {
      choice.at = Date.now();
      void save();
    }
    return choice.lang;
  }
  return "en";
}

export async function setLang(id: string, lang: Lang): Promise<void> {
  load().set(id, { lang, at: Date.now() });
  await save();
}

/** With /unlink, and when a player erases their data on the site. */
export async function forgetLangs(ids: readonly string[]): Promise<void> {
  if (ids.filter((id) => load().delete(id)).length) await save();
}

/** Erases the choices nobody used for two years. */
export async function dropOldLangs(now = Date.now()): Promise<void> {
  await forgetLangs([...load()].filter(([, choice]) => now - choice.at >= KEPT).map(([id]) => id));
}
