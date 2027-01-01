import { createContext, useContext } from "react";
import { formats, type Formats } from "./format";
import { wordsFor, type Words } from "./words";

/** The words and number formats of the page, in the site's language. */
export interface StatsContext {
  w: Words;
  f: Formats;
  lang: string;
}

export const makeContext = (lang: string): StatsContext => ({ w: wordsFor(lang), f: formats(lang), lang });
export const Stats = createContext<StatsContext>(makeContext("en"));
export const useStats = (): StatsContext => useContext(Stats);
