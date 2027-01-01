import { readUser, sanitizeMods, type Mode } from "@osu-pp/shared";

/** The pages, and their addresses: how-much-is-it.com/b/129891, /u/TYROOOO, /popular… */
export type AppRoute =
  | { page: "maps"; mode: Mode }
  | { page: "beatmap"; id: number; mods: string[] }
  | { page: "player"; name: string }
  | { page: "compare"; a: string; b: string }
  | { page: "popular" | "random" | "friends" | "players" | "foryou" | "replay" | "profile" | "pinned" | "feedback" | "stats" | "legal" | "privacy" | "terms" | "changelog" };

const MODES = new Set<Mode>(["osu", "taiko", "catch", "mania"]);
const SIMPLE = ["popular", "random", "friends", "players", "foryou", "replay", "profile", "pinned", "feedback", "stats", "legal", "privacy", "terms", "changelog"] as const;

function isMode(value: string | undefined): value is Mode {
  return MODES.has(value as Mode);
}

function beatmapId(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

/** The mods of an address: /b/129891?mods=HDDT. Anything unknown is ignored. */
function modsOf(search: string): string[] {
  return sanitizeMods((new URLSearchParams(search).get("mods") ?? "").slice(0, 40).match(/.{2}/g) ?? [], "osu");
}

/** Addresses before the site had real ones: #/osu/b/123, #/mania/maps, #/profile, ?b=123. */
function parseOld(hash: string, search: string): AppRoute | null {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const simple = SIMPLE.find((page) => page === parts[0]);
  if (simple) return { page: simple };
  if (isMode(parts[0]) && parts[1] === "maps") return { page: "maps", mode: parts[0] };
  const id = beatmapId(isMode(parts[0]) && parts[1] === "b" ? parts[2] : parts[0] === "b" ? parts[1] : (new URLSearchParams(search).get("b") ?? undefined));
  return id != null ? { page: "beatmap", id, mods: [] } : null;
}

export function parseRoute(location: { pathname: string; hash: string; search: string }): AppRoute {
  const parts = location.pathname.split("/").filter(Boolean);
  if (parts.length === 0) return parseOld(location.hash, location.search) ?? { page: "maps", mode: "osu" };
  const simple = SIMPLE.find((page) => page === parts[0]);
  if (simple) return { page: simple };
  if (parts[0] === "maps") return { page: "maps", mode: isMode(parts[1]) ? parts[1] : "osu" };
  if (parts[0] === "b") {
    const id = beatmapId(parts[1]);
    if (id != null) return { page: "beatmap", id, mods: modsOf(location.search) };
  }
  if (parts[0] === "u") {
    const name = readUser(parts[1]);
    if (name) return { page: "player", name };
  }
  if (parts[0] === "compare") {
    const a = readUser(parts[1]);
    const b = readUser(parts[2]);
    if (a && b) return { page: "compare", a, b };
    return { page: "players" };
  }
  return { page: "maps", mode: "osu" };
}

export const PINNED_PATH = "/pinned";
export const FEEDBACK_PATH = "/feedback";
export const FOR_YOU_PATH = "/foryou";
export const STATS_PATH = "/stats";
export const LEGAL_PATH = "/legal";
export const TERMS_PATH = "/terms";
export const PROFILE_PATH = "/profile";
export const CHANGELOG_PATH = "/changelog";
export const POPULAR_PATH = "/popular";
export const RANDOM_PATH = "/random";
export const FRIENDS_PATH = "/friends";
export const REPLAY_PATH = "/replay";
export const PLAYERS_PATH = "/players";

export function mapsPath(mode: Mode): string {
  return mode === "osu" ? "/" : `/maps/${mode}`;
}

export function beatmapPath(id: number, mods: readonly string[] = []): string {
  const known = sanitizeMods(mods, "osu").join("");
  return `/b/${id}${known && `?mods=${known}`}`;
}

export function playerPath(name: string | number): string {
  return `/u/${encodeURIComponent(name)}`;
}

export function comparePath(a: string, b: string): string {
  return `/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`;
}

/** The address of a page, without what it is shown with (the mods of a map). */
export function pathOf(route: AppRoute): string {
  switch (route.page) {
    case "maps":
      return mapsPath(route.mode);
    case "beatmap":
      return beatmapPath(route.id);
    case "player":
      return playerPath(route.name);
    case "compare":
      return comparePath(route.a, route.b);
    default:
      return `/${route.page}`;
  }
}

/** "Sign in with osu!", then back to the same page. */
export function loginPath(back: string): string {
  return `/api/auth/login?back=${encodeURIComponent(back)}`;
}

const EVENT = "hmi:navigate";

/** Goes to a page of the site without loading it again. */
export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (options.replace) window.history.replaceState(null, "", path);
  else if (`${window.location.pathname}${window.location.search}` !== path) window.history.pushState(null, "", path);
  window.dispatchEvent(new Event(EVENT));
}

/** Calls back on every page change, ours or the browser's back and forward buttons. */
export function onNavigate(callback: () => void): () => void {
  window.addEventListener(EVENT, callback);
  window.addEventListener("popstate", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("popstate", callback);
  };
}
