import { describe, expect, it } from "vitest";
import { CHANGELOG } from "../src/Changelog";
import { LAST_UPDATE } from "../src/day";
import { friends } from "../src/lang/en";

type Texts = Record<string, unknown>;
const whole = Object.fromEntries(
  Object.entries(import.meta.glob<{ copy: Texts }>(["../src/lang/*.ts", "!../src/lang/copy.ts"], { eager: true })).map(([path, module]) => [path.slice(-5, -3), module.copy]),
);
/** The texts of the friends, Random and "what do I need" pages alone. */
const tables = Object.fromEntries(Object.entries(whole).map(([lang, copy]) => [lang, Object.fromEntries(Object.keys(friends).map((key) => [key, copy[key] as string]))]));
/** Every sentence of a language, by its place. */
function sentences(value: unknown, at = ""): [string, string][] {
  if (typeof value === "string") return [[at, value]];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => sentences(inner, at ? `${at}.${key}` : key));
}
const LANGS = ["en", "fr", "es", "de", "pt", "pl", "ru", "ko", "ja", "zh"];
const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("texts of the friends, Random and \"what do I need\" pages", () => {
  it("exist in the ten languages, with the same blanks to fill", () => {
    expect(Object.keys(tables).sort()).toEqual([...LANGS].sort());
    for (const lang of LANGS) {
      expect(Object.keys(tables[lang]!).sort(), lang).toEqual(Object.keys(tables.en!).sort());
      for (const [key, text] of Object.entries(tables[lang]!)) {
        expect(text.trim(), `${lang} ${key}`).not.toBe("");
        expect(holes(text), `${lang} ${key}`).toEqual(holes(tables.en![key]!));
      }
    }
  });

  it("stay short: a label or one small sentence, never an explanation", () => {
    for (const lang of LANGS) for (const [key, text] of Object.entries(tables[lang]!)) expect(text.length, `${lang} ${key}`).toBeLessThanOrEqual(60);
  });

  it("the names of the menu stay short enough for five tabs on a phone", () => {
    for (const lang of LANGS) for (const key of ["navMapsTab", "navFriends"]) expect(tables[lang]![key]!.length, `${lang} ${key}`).toBeLessThanOrEqual(10);
  });
});

describe("every text of the site", () => {
  it("exists in the ten languages, with the same blanks to fill", () => {
    expect(Object.keys(whole).sort()).toEqual([...LANGS].sort());
    const english = new Map(sentences(whole.en));
    for (const lang of LANGS) {
      const texts = sentences(whole[lang]);
      expect(texts.map(([key]) => key).sort(), lang).toEqual([...english.keys()].sort());
      for (const [key, text] of texts) expect(holes(text), `${lang} ${key}`).toEqual(holes(english.get(key)!));
    }
  });
});

describe("changelog", () => {
  it("starts with the date shown in the header, and says as much in every language", () => {
    expect(CHANGELOG[0]!.date).toBe(LAST_UPDATE);
    for (const lang of LANGS) expect(CHANGELOG[0]!.text[lang as "en"], lang).toHaveLength(CHANGELOG[0]!.text.en.length);
    for (const entry of CHANGELOG) for (const line of Object.values(entry.text).flat()) expect(line).not.toContain(" | ");
  });
});
