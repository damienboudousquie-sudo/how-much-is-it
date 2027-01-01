import { AppError } from "./errors";
import { tr } from "./locale";

/**
 * How many requests one visitor may make, by kind. Far above what a person does; enough to
 * keep a script from using up the site's share of the osu! API or its processor.
 */
const RULES = {
  /** Everything together, files included: only a flood gets there. */
  any: { max: 1200, perMs: 60_000 },
  /** Cheap answers read from memory. */
  light: { max: 240, perMs: 60_000 },
  /** pp of a map, search, lists: work done here, sometimes a download. */
  normal: { max: 120, perMs: 60_000 },
  /** Maps warmed up before a click: each may be a download. */
  warm: { max: 120, perMs: 60_000 },
  /** Maps calculated for the "worth it" lines, not already in memory: one each, however many a request asks for. */
  maps: { max: 240, perMs: 60_000 },
  /** Pages that read a map for their preview. */
  page: { max: 120, perMs: 60_000 },
  /** Pictures fetched elsewhere and passed on. */
  media: { max: 40, perMs: 60_000 },
  /** Several calls to osu! or seconds of work: players, suggestions, replays, songs. */
  heavy: { max: 24, perMs: 60_000 },
  /** Hops to and from the osu! sign-in page. */
  auth: { max: 20, perMs: 60_000 },
  /** Up to twenty calls to osu! in one request. */
  bulk: { max: 6, perMs: 60_000 },
  /** Requests to the bot's address that Discord did not sign. */
  unsigned: { max: 30, perMs: 60_000 },
} as const;

export type Weight = keyof typeof RULES;

const windows = new Map<string, { from: number; count: number }>();
/** Visitors followed at once: past this the oldest are forgotten, so that a flood of addresses cannot fill the memory. */
const MAX_WINDOWS = 200_000;

/** True while the visitor is within the limit; counts the request. */
export function allowed(key: string, weight: Weight, now = Date.now()): boolean {
  const rule = RULES[weight];
  const id = `${weight}|${key}`;
  const window = windows.get(id);
  if (!window || now - window.from >= rule.perMs) {
    // Put back at the end: the map stays sorted from the oldest window to the newest.
    windows.delete(id);
    windows.set(id, { from: now, count: 1 });
    if (windows.size > MAX_WINDOWS) windows.delete(windows.keys().next().value!);
    return true;
  }
  window.count += 1;
  return window.count <= rule.max;
}

/** True when the visitor already used up a limit; counts nothing. */
export function usedUp(key: string, weight: Weight, now = Date.now()): boolean {
  const window = windows.get(`${weight}|${key}`);
  return window != null && now - window.from < RULES[weight].perMs && window.count >= RULES[weight].max;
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

const ROUTES: Record<string, Weight> = {
  "/api/health": "light",
  "/api/scan": "light",
  "/api/skins": "light",
  "/api/hit": "light",
  "/api/leave": "light",
  "/api/event": "light",
  "/api/problem": "light",
  "/api/me": "light",
  "/api/auth/logout": "light",
  "/api/avatar/:id": "light",
  "/api/flag/:code": "light",
  "/api/prefetch": "warm",
  "/og/b/:file": "normal",
  "/sitemap-maps.xml": "normal",
  "/og/u/:file": "media",
  "/api/cover/:id": "media",
  "/api/profile/cover": "media",
  "/api/backdrop/:set": "media",
  "/api/user/:name": "heavy",
  "/api/compare": "heavy",
  "/api/recommend": "heavy",
  "/api/random": "heavy",
  "/api/friends": "normal",
  "/api/friends/map/:id": "normal",
  "/api/worth": "normal",
  "/api/profile": "heavy",
  "/api/popular": "heavy",
  "/api/replay": "heavy",
  "/api/replay/live": "heavy",
  "/api/audio/:id": "heavy",
  "/api/patterns-seed.json.gz": "heavy",
  "/api/collection": "bulk",
  "/api/auth/login": "auth",
  "/api/auth/callback": "auth",
};

/**
 * The limit of a route, by the pattern it was declared with. Never by the address received:
 * "/api/%70opular" is the same route as "/api/popular", but not the same text. An API route
 * missing from the list is "normal", so a new one is never left without a limit.
 */
export function weightOf(route: string | undefined): Weight | null {
  // Discord sends every command from the same few addresses, signed: it has its own pace per person.
  if (!route || route === "/api/discord") return null;
  return ROUTES[route] ?? (route.startsWith("/api/") ? "normal" : null);
}
