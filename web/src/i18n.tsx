import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { isLang, type Lang } from "@osu-pp/shared";
import { setNumberLocale } from "./format";
import type { Copy } from "./lang/copy";
import { copy as en } from "./lang/en";

export type { Copy } from "./lang/copy";

/** A visitor reads one language: the nine others stay on the server until someone picks them. */
const loaders: Record<Exclude<Lang, "en">, () => Promise<{ copy: Copy }>> = {
  fr: () => import("./lang/fr"),
  es: () => import("./lang/es"),
  de: () => import("./lang/de"),
  pt: () => import("./lang/pt"),
  pl: () => import("./lang/pl"),
  ru: () => import("./lang/ru"),
  ko: () => import("./lang/ko"),
  ja: () => import("./lang/ja"),
  zh: () => import("./lang/zh"),
};
const tables: Partial<Record<Lang, Copy>> = { en };

/** Brings the texts of a language. False when they did not come: the site stays in the one it is in. */
export async function loadLang(lang: Lang): Promise<boolean> {
  if (tables[lang] || lang === "en") return true;
  try {
    tables[lang] = (await loaders[lang]()).copy;
    return true;
  } catch {
    return false;
  }
}

export const LANG_KEY = "osu-pp-lookup:lang";

const LangContext = createContext<{ lang: Lang; setLang: (lang: Lang) => void; t: Copy }>({
  lang: "en",
  setLang: () => undefined,
  t: en,
});

/** The language the visitor picked, or else the first browser language the site speaks. */
export function readLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // Storage can be blocked; fall back to the browser language.
  }
  return browserLang();
}

export function browserLang(): Lang {
  const wanted = typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of wanted) {
    const base = (tag ?? "").toLowerCase().split(/[-_]/)[0];
    if (isLang(base)) return base;
  }
  return "en";
}

let active: Lang | null = null;

export function currentLang(): Lang {
  return active ?? readLang();
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  // English until the texts are there, if they are late.
  const [lang, setLangState] = useState<Lang>(() => (tables[readLang()] ? readLang() : "en"));
  active = lang;
  setNumberLocale(lang);
  const value = useMemo(() => {
    // Only a language the visitor picks is remembered; otherwise the browser language keeps applying.
    const setLang = (next: Lang) => {
      try {
        localStorage.setItem(LANG_KEY, next);
      } catch {
        // Not saved; the choice still applies to this visit.
      }
      void loadLang(next).then((ready) => ready && readLang() === next && setLangState(next));
    };
    return { lang, setLang, t: tables[lang] ?? en };
  }, [lang]);
  useEffect(() => {
    const wanted = readLang();
    if (!tables[wanted]) void loadLang(wanted).then((ready) => ready && readLang() === wanted && setLangState(wanted));
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useI18n() {
  return useContext(LangContext);
}

export function copyFor(lang: Lang): Copy {
  return tables[lang] ?? en;
}

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ""));
}
