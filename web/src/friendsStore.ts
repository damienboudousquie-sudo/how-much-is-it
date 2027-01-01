import { useEffect, useState, useSyncExternalStore } from "react";
import type { Friend, FriendPlay, FriendsOnMapResponse, FriendsResponse, Mode } from "@osu-pp/shared";
import { useAccount } from "./account";
import { ApiError, fetchFriends, fetchFriendsOnMap } from "./api";
import { loadSounds, playArrivals, playClear, playTap } from "./sounds";
import { notSeen, withSeen } from "./seen";
import { readJson, writeJson } from "./storage";

/**
 * The player's osu! friends, shared by the menu (its count) and the friends page. The menu
 * looks now and then while the site is on screen; the page asks more often until every
 * friend has been read. What has been seen is remembered in the browser only.
 */

const FIRST_LOOK_MS = 4000;
const QUIET_EVERY_MS = 10 * 60 * 1000;
const FILLING_MS = 3000;
/** The page is full already: what changes since the last visit can come a little later. */
const REFRESHING_MS = 6000;
const QUIET_FILLING_MS = 25_000;
/** On the very first visit, only the last days count as new. */
const FIRST_DAYS = 2;
const MAX_SEEN = 1500;
/** Requests of a map's page while its friends are being read. */
const MAX_ASKED = 60;
const SCOPE_KEY = "osu-pp-lookup:friends-scope";

export type Scope = "mutual" | "all";

export interface FriendsState {
  data: FriendsResponse | null;
  loading: boolean;
  error: string | null;
  scope: Scope;
  /** Plays that arrived since the last visit of the page: the menu's count. */
  unread: number;
  /** The same, still marked as new while the page is open. */
  fresh: ReadonlySet<string>;
  /** "Passed you" lines put away by the player. */
  hidden: ReadonlySet<string>;
}

const nothing: FriendsState = { data: null, loading: false, error: null, scope: readJson<Scope>(SCOPE_KEY, "mutual") === "all" ? "all" : "mutual", unread: 0, fresh: new Set(), hidden: new Set() };
let state = nothing;
const listeners = new Set<() => void>();

function set(next: Partial<FriendsState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useFriends(): FriendsState {
  return useSyncExternalStore(subscribe, () => state);
}

export const playKey = (play: FriendPlay) => `${play.friend}:${play.beatmapId}:${Date.parse(play.at)}`;

/** Friends shown with a scope. Nobody follows back yet: everyone, rather than an empty page. */
export function scoped(data: FriendsResponse, scope: Scope): Friend[] {
  if (scope === "all") return data.friends;
  const mutual = data.friends.filter((friend) => friend.mutual);
  return mutual.length > 0 ? mutual : data.friends;
}

/* ---------- seen and put away, per player, in this browser ---------- */

let player = 0;
const seenKey = () => `osu-pp-lookup:friends-seen:${player}`;
const sinceKey = () => `osu-pp-lookup:friends-since:${player}`;
const hiddenKey = () => `osu-pp-lookup:friends-hidden:${player}`;
/** The arrivals a sound has already announced, in any tab of the site. */
const toldKey = () => `osu-pp-lookup:friends-told:${player}`;

function readSet(key: string): Set<string> | null {
  const saved = readJson<unknown>(key, null);
  return Array.isArray(saved) ? new Set(saved.filter((item): item is string => typeof item === "string")) : null;
}

/** From when plays count as new: a little before the first look, the same for good. */
function countFrom(): number {
  const saved = readJson<unknown>(sinceKey(), null);
  if (typeof saved === "number") return saved;
  const since = Date.now() - FIRST_DAYS * 86_400_000;
  writeJson(sinceKey(), since);
  return since;
}

const markSeen = (shown: ReadonlySet<string>) => writeJson(seenKey(), withSeen(readSet(seenKey()) ?? new Set(), shown, MAX_SEEN));

function itemsOf(data: FriendsResponse, scope: Scope): { passed: Set<string>; all: Set<string> } {
  const shown = new Set(scoped(data, scope).map((friend) => friend.id));
  const keys = (plays: readonly FriendPlay[]) => plays.filter((play) => shown.has(play.friend)).map(playKey);
  const passed = new Set(keys(data.passed));
  return { passed, all: new Set([...passed, ...keys(data.news)]) };
}

/* ---------- asking ---------- */

let watching = false;
let timer: number | undefined;
let turn = 0;
let quietFillings = 0;
/** A request was due while the page was hidden. */
let missed = false;

function schedule(wait: number): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    // A page nobody looks at asks for nothing: it catches up when it is shown again.
    if (document.visibilityState !== "visible") missed = true;
    else void load(watching ? "page" : "quiet");
  }, wait);
}

function receive(data: FriendsResponse): void {
  const { passed, all } = itemsOf(data, state.scope);
  // Read again each time: another tab of the site may have shown them already.
  const arrived = notSeen(all, readSet(seenKey()) ?? new Set(), countFrom()).filter((key) => !state.fresh.has(key));
  const arrivedPassed = arrived.filter((key) => passed.has(key)).length;
  if (watching) {
    loadSounds();
    set({ data, unread: 0, fresh: new Set([...state.fresh, ...arrived]) });
    if (data.pending === 0 || arrived.length > 0) markSeen(all);
    if (arrived.length > 0) playArrivals(arrivedPassed, arrived.length - arrivedPassed);
    return;
  }
  // While the tops are still being read, the count goes up without a sound: one at the end is enough.
  if (data.pending === 0) {
    const told = readSet(toldKey()) ?? new Set();
    const untold = arrived.filter((key) => !heard.has(key) && !told.has(key));
    const untoldPassed = untold.filter((key) => passed.has(key)).length;
    if (untold.length > 0 && playArrivals(untoldPassed, untold.length - untoldPassed)) writeJson(toldKey(), arrived);
    heard = new Set(arrived);
  }
  set({ data, unread: arrived.length });
}
/** What the menu counted when this tab last had a sound to play for it. */
let heard: ReadonlySet<string> = new Set();

async function load(how: "page" | "fresh" | "quiet"): Promise<void> {
  const mine = ++turn;
  if (how !== "quiet") set({ loading: true, error: null });
  try {
    const data = await fetchFriends(how);
    if (mine !== turn || !player) return;
    set({ loading: false, error: null });
    receive(data);
    if (data.state === "permission") return;
    if (data.pending > 0 && watching) schedule(data.missing > 0 ? FILLING_MS : REFRESHING_MS);
    else if (data.pending > 0 && quietFillings < 20) {
      quietFillings += 1;
      schedule(QUIET_FILLING_MS);
    } else {
      quietFillings = 0;
      schedule(QUIET_EVERY_MS);
    }
  } catch (error) {
    if (mine !== turn || !player) return;
    // The menu stays silent about it; the page says it, and tries again by itself.
    set({ loading: false, error: watching ? (error instanceof ApiError ? error.message : String(error)) : null });
    schedule(watching ? 20_000 : QUIET_EVERY_MS);
  }
}

export const refreshFriends = () => load("fresh");

export function setScope(scope: Scope): void {
  writeJson(SCOPE_KEY, scope);
  set({ scope });
  if (!state.data) return;
  if (watching) {
    // Everything on the page counts as seen, whoever it comes from.
    markSeen(itemsOf(state.data, scope).all);
  } else receive(state.data);
}

export function hidePassed(play: FriendPlay, last: boolean): void {
  const hidden = new Set([...state.hidden, playKey(play)]);
  writeJson(hiddenKey(), [...hidden].slice(-MAX_SEEN));
  set({ hidden });
  if (last) playClear();
  else playTap();
}

/** Looks after the menu's count for the signed-in player. Used once, by the menu. */
export function useFriendsWatch(): void {
  const { profile, friends } = useAccount();
  const id = friends ? (profile?.id ?? 0) : 0;
  useEffect(() => {
    player = id;
    turn += 1;
    heard = new Set();
    quietFillings = 0;
    missed = false;
    window.clearTimeout(timer);
    set({ ...nothing, scope: state.scope, hidden: id ? (readSet(hiddenKey()) ?? new Set()) : new Set() });
    if (!id) return;
    let last = 0;
    // The page itself first: the friends come once the rest has loaded.
    if (watching) void load("page");
    else schedule(FIRST_LOOK_MS);
    const back = () => {
      if (document.visibilityState !== "visible" || (!missed && Date.now() - last < 60_000)) return;
      missed = false;
      last = Date.now();
      schedule(1500);
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.clearTimeout(timer);
      player = 0;
    };
  }, [id]);
}

let closing: number | undefined;

/** The friends page is open: ask at once, and count everything shown as seen. */
export function useFriendsPage(): void {
  useEffect(() => {
    window.clearTimeout(closing);
    watching = true;
    if (player) {
      if (state.data) receive(state.data);
      void load("page");
    }
    return () => {
      watching = false;
      heard = new Set();
      // Just after, not at once: React may close and open the page again in the same breath.
      closing = window.setTimeout(() => set({ fresh: new Set(), unread: 0, error: null }));
    };
  }, []);
}

/* ---------- one map ---------- */

/** The friends' scores on a map, filled in as their tops are read. Null while nothing is known. */
export function useFriendsOnMap(beatmapId: number, mode: Mode, wanted: boolean): FriendsOnMapResponse | null {
  const [answer, setAnswer] = useState<FriendsOnMapResponse | null>(null);
  useEffect(() => {
    setAnswer(null);
    if (!wanted) return;
    const control = new AbortController();
    let next: number | undefined;
    let asked = 0;
    let failures = 0;
    /** What is known stays, and nothing says any more that the rest is coming. */
    const stop = () => setAnswer((current) => ({ ...(current ?? { state: "ok", scores: [], friends: [] }), pending: 0 }));
    const ask = () => {
      asked += 1;
      fetchFriendsOnMap(beatmapId, mode, control.signal)
        .then((data) => {
          failures = 0;
          setAnswer(data);
          if (data.pending === 0) return;
          if (asked < MAX_ASKED) next = window.setTimeout(ask, Math.min(8000, FILLING_MS + asked * 200));
          else stop();
        })
        .catch(() => {
          if (control.signal.aborted) return;
          failures += 1;
          if (failures < 3) next = window.setTimeout(ask, 5000);
          else stop();
        });
    };
    ask();
    return () => {
      control.abort();
      window.clearTimeout(next);
    };
  }, [beatmapId, mode, wanted]);
  return answer;
}
