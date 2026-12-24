import { AppError } from "./errors";
import { tr } from "./locale";

/**
 * How many requests one visitor may make, by kind. Far above what a person does; enough to
 * keep a script from using up the site's share of the osu! API or its processor.
 */
const RULES = {
  /** Cheap answers read from memory. */
  light: { max: 240, perMs: 60_000 },
  /** pp of a map, search, lists: work done here, sometimes a download. */
  normal: { max: 120, perMs: 60_000 },
  /** Several calls to osu! or seconds of work: players, suggestions, goal, replays, songs. */
  heavy: { max: 24, perMs: 60_000 },
} as const;

export type Weight = keyof typeof RULES;

const windows = new Map<string, { from: number; count: number }>();

/** True while the visitor is within the limit; counts the request. */
export function allowed(key: string, weight: Weight, now = Date.now()): boolean {
  const rule = RULES[weight];
  const id = `${weight}|${key}`;
  const window = windows.get(id);
  if (!window || now - window.from >= rule.perMs) {
    windows.set(id, { from: now, count: 1 });
    return true;
  }
  window.count += 1;
  return window.count <= rule.max;
}

setInterval(() => {
  const now = Date.now();
  for (const [id, window] of windows) if (now - window.from > 120_000) windows.delete(id);
}, 60_000).unref();

export function tooMany(): AppError {
  return new AppError("rate_limited", tr("request.tooMany"), 429);
}

/** True when a browser says the request comes from a page of another site. */
export function foreignPage(headers: { origin?: string; host?: string; "sec-fetch-site"?: string | string[] }): boolean {
  const site = headers["sec-fetch-site"];
  if (typeof site === "string") return site !== "same-origin" && site !== "none";
  if (!headers.origin) return false;
  try {
    return new URL(headers.origin).host !== headers.host;
  } catch {
    return true;
  }
}

const PATHS: [RegExp, Weight][] = [
  [/^\/api\/(user|compare|goal|recommend|profile|replay|popular|audio|collection|patterns-seed\.json\.gz)(\/|\?|$)/, "heavy"],
  [/^\/og\//, "normal"],
  [/^\/api\/(lookup|calculate|discover|search|rank|new|osu)(\/|\?|$)/, "normal"],
  [/^\/api\/(prefetch|hit|leave|event|feedback|me|auth|avatar|flag|cover)(\/|\?|$)/, "light"],
];

export function weightOf(url: string): Weight | null {
  return PATHS.find(([pattern]) => pattern.test(url))?.[1] ?? null;
}
