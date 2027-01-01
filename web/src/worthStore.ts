import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { bestAccuracy, defaultClockRate, WORTH_GAIN, WORTH_MIN_ACC, worthKey, worthPp, type Mode, type WorthMap } from "@osu-pp/shared";
import { useAccount } from "./account";
import { fetchWorth } from "./api";
import { readJson, writeJson } from "./storage";

/**
 * "Is it worth it?": the score the visitor has in mind (accuracy and misses), and the pp of
 * the maps on screen for such scores. Cards ask one by one; the requests leave grouped.
 */

/* ---------- the score in mind, the same on every list ---------- */

const SCORE_KEY = "osu-pp-lookup:worth";
const FALLBACK_ACCURACY = 98;

interface Chosen {
  /** Null: the player's usual accuracy. */
  accuracy: number | null;
  misses: number;
}

function readChosen(): Chosen {
  const saved = readJson<Partial<Chosen> | null>(SCORE_KEY, null);
  const accuracy = typeof saved?.accuracy === "number" && saved.accuracy >= WORTH_MIN_ACC && saved.accuracy <= 100 ? saved.accuracy : null;
  return { accuracy, misses: saved?.misses === 1 || saved?.misses === 2 || saved?.misses === 3 ? saved.misses : 0 };
}

let chosen = readChosen();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function chooseScore(next: Partial<Chosen>): void {
  chosen = { ...chosen, ...next };
  writeJson(SCORE_KEY, chosen);
  for (const listener of listeners) listener();
}

export function useScore(): { accuracy: number; misses: number; usual: number | null; changed: boolean } {
  const { usual } = useAccount();
  const value = useSyncExternalStore(subscribe, () => chosen);
  const base = usual ?? FALLBACK_ACCURACY;
  return { accuracy: value.accuracy ?? base, misses: value.misses, usual, changed: value.accuracy != null && value.accuracy !== base };
}

/* ---------- the pp of the maps, asked for in groups ---------- */

const GROUP = 20;
const GROUP_WAIT_MS = 60;
/** Maps the server had not finished: soon at first, they are often there a moment later. */
const SOON_MS = 500;
const RETRY_MS = 1500;
const TRIES = 10;
/** After that many tries (the site restarts, no network), the maps still on screen wait this long for the next ones. */
const REST_MS = 30_000;

/** `undefined`: not known yet; null: this map cannot be calculated. */
const kept = new Map<string, WorthMap | null>();
const watchers = new Map<string, Set<() => void>>();
interface Item {
  mode: Mode;
  name: string;
  tries: number;
}
const queue = new Map<string, Item>();
/** Maps not on screen yet, that the next page of a list will show: asked for once the others are there. */
const spare = new Map<string, Item>();
/** How many lists are about to show each of them. */
const ahead = new Map<string, number>();
/** Asked for, not answered yet. */
const flying = new Set<string>();
/** The spare ones start after this long with nothing else to ask: a visitor going through the filters needs none. */
const SPARE_WAIT_MS = 400;
let timer: number | undefined;
let running = 0;

function settle(key: string, value: WorthMap | null): void {
  kept.set(key, value);
  for (const watcher of watchers.get(key) ?? []) watcher();
}

function plan(wait = GROUP_WAIT_MS): void {
  if (queue.size === 0) {
    if (spare.size === 0 || running > 0) return;
    wait = Math.max(wait, SPARE_WAIT_MS);
  }
  window.clearTimeout(timer);
  timer = window.setTimeout(send, wait);
}

function startAgain(key: string, item: { mode: Mode; name: string }): void {
  if (kept.has(key) || queue.has(key) || !watchers.get(key)?.size) return;
  queue.set(key, { mode: item.mode, name: item.name, tries: 0 });
  plan();
}

function send(): void {
  if (running >= 2) return;
  const from = queue.size > 0 ? queue : spare;
  const first = from.values().next().value;
  if (!first || (from === spare && running > 0)) return;
  const group = [...from].filter(([, item]) => item.mode === first.mode).slice(0, GROUP);
  for (const [key] of group) {
    from.delete(key);
    flying.add(key);
  }
  running += 1;
  if (queue.size > 0) plan();
  /** Cards that left the screen meanwhile do not need their answer any more. */
  const later = (key: string, item: Item) => {
    if (!watchers.get(key)?.size) {
      if (ahead.has(key) && item.tries + 1 < TRIES) spare.set(key, { ...item, tries: item.tries + 1 });
      return;
    }
    if (item.tries + 1 < TRIES) queue.set(key, { ...item, tries: item.tries + 1 });
    else window.setTimeout(() => startAgain(key, item), REST_MS);
  };
  fetchWorth(first.mode, group.map(([, item]) => item.name))
    .finally(() => {
      for (const [key] of group) flying.delete(key);
    })
    .then((answer) => {
      const known = new Map(answer.maps.map((map) => [worthKey(map.beatmapId, map.mods, map.rate), map]));
      const missing = new Set(answer.missing);
      for (const [key, item] of group) {
        const map = known.get(item.name);
        if (map) settle(key, map);
        else if (missing.has(Number(item.name.split("-")[0]))) later(key, item);
        else settle(key, null);
      }
    })
    .catch(() => {
      for (const [key, item] of group) later(key, item);
    })
    .finally(() => {
      running -= 1;
      // Fresh requests do not wait for the ones being tried again.
      const tries = Math.min(...[...(queue.size > 0 ? queue : spare).values()].map((item) => item.tries));
      plan(tries === 0 ? GROUP_WAIT_MS : tries <= 2 ? SOON_MS : RETRY_MS);
    });
}

export interface WorthTarget {
  beatmapId: number;
  mode: Mode;
  mods: readonly string[];
  rate?: number | null;
}

function nameOf(target: WorthTarget): string {
  const usualRate = defaultClockRate(target.mods);
  const rate = target.rate != null && usualRate != null && Math.abs(target.rate - usualRate) > 0.001 ? Math.round(target.rate * 100) / 100 : null;
  return worthKey(target.beatmapId, target.mods, rate);
}

const keyOf = (target: WorthTarget): string => `${target.mode}:${nameOf(target)}`;

/** Whether the pp of a map are already here. */
export const worthReady = (target: WorthTarget): boolean => kept.has(keyOf(target));

/** Asks for the pp of maps about to be shown, after the ones on screen. Returns what gives them up. */
export function prepareWorth(targets: readonly WorthTarget[]): () => void {
  const keys = [...new Set(targets.map(keyOf))];
  for (const key of keys) {
    ahead.set(key, (ahead.get(key) ?? 0) + 1);
    if (kept.has(key) || queue.has(key) || spare.has(key) || flying.has(key)) continue;
    const split = key.indexOf(":");
    spare.set(key, { mode: key.slice(0, split) as Mode, name: key.slice(split + 1), tries: 0 });
  }
  plan();
  return () => {
    for (const key of keys) {
      const left = (ahead.get(key) ?? 1) - 1;
      if (left > 0) ahead.set(key, left);
      else {
        ahead.delete(key);
        spare.delete(key);
      }
    }
  };
}

/** Once started it goes on until other maps take their place, even if the visitor is elsewhere on the list by then. */
export function usePrepareWorth(targets: readonly WorthTarget[], start: boolean): void {
  const keys = targets.map(keyOf).join(",");
  const giveUp = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!start) return;
    const before = giveUp.current;
    // In this order: the maps of both lists keep their place.
    giveUp.current = prepareWorth(targets);
    before?.();
    // The same maps in a new list change nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, start]);
  useEffect(
    () => () => {
      giveUp.current?.();
      giveUp.current = null;
    },
    [],
  );
}

/** The pp of a map for a few scores. `undefined` while it loads, `null` when there is nothing to show. */
export function useWorth(target: WorthTarget | null): WorthMap | null | undefined {
  const name = target ? nameOf(target) : "";
  const mode = target?.mode ?? "osu";
  const key = name && `${mode}:${name}`;
  const [, refresh] = useState(0);
  const value = key ? kept.get(key) : undefined;
  const drawn = value !== undefined;
  useEffect(() => {
    if (!key) return;
    if (kept.has(key)) {
      // It arrived between the drawing and now.
      if (!drawn) refresh((count) => count + 1);
      return;
    }
    const watcher = () => refresh((count) => count + 1);
    const group = watchers.get(key) ?? new Set();
    watchers.set(key, group.add(watcher));
    if (!queue.has(key) && !flying.has(key) && group.size === 1) {
      spare.delete(key);
      queue.set(key, { mode, name, tries: 0 });
      plan();
    }
    return () => {
      group.delete(watcher);
      if (group.size === 0) {
        watchers.delete(key);
        queue.delete(key);
      }
    };
    // Only what was drawn first for this map matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, mode, name]);
  return value;
}

/* ---------- what it means for the player ---------- */

export type Verdict = "great" | "good" | "little" | "nothing";

export function verdictOf(gain: number): Verdict {
  return gain >= 5 ? "great" : gain >= WORTH_GAIN ? "good" : gain > 0 ? "little" : "nothing";
}

/** The top plays the site knows are those of the player's main mode: elsewhere they say nothing. */
export function useOwnMode(mode: Mode): boolean {
  const { profile, top } = useAccount();
  return profile != null && top.length > 0 && (profile.mode ?? "osu") === mode;
}

/** pp of an SS, by our calculator. `undefined` while they load, `null` when they cannot be calculated. */
export const ssPp = (map: WorthMap | null | undefined): number | null | undefined => map && worthPp(map, 100, 0);

/**
 * What an SS would add to the player's total. The pp of the lists come from a catalogue that lags
 * behind osu!'s: `ss`, ours, are the ones that count, as on the last line of the card and on the
 * map's page. `late`: only an estimate until they are here.
 */
export function ssGain(hit: { beatmapId: number; pp: number; gain?: number }, ss: number | null | undefined, own: boolean, gainFor: (beatmapId: number, pp: number) => number): { gain: number; late: boolean } {
  if (own && ss != null) return { gain: gainFor(hit.beatmapId, ss), late: false };
  // Maps for you brings its own gain, counted in the right mode.
  if (hit.gain != null) return { gain: hit.gain, late: false };
  // The top plays known here say nothing on a map of another mode.
  return own ? { gain: gainFor(hit.beatmapId, hit.pp), late: ss === undefined } : { gain: 0, late: false };
}

/** pp and gain of one score on a map. */
export function useVerdict(map: WorthMap | null | undefined, mode: Mode, accuracy: number, misses: number) {
  const { top, gainFor } = useAccount();
  const own = useOwnMode(mode);
  return useMemo(() => {
    if (!map) return null;
    // 100 % with a miss does not exist: the closest score that does.
    const real = Math.min(accuracy, bestAccuracy(map, misses));
    const pp = worthPp(map, real, misses) ?? 0;
    return { accuracy: real, pp, gain: own ? gainFor(map.beatmapId, pp) : null };
    // gainFor only changes with the top.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, accuracy, misses, own, top]);
}

/** Violet for a small gain, pink for a big one: the site's own farm colours. */
export function gainColor(gain: number): string {
  const part = Math.min(1, Math.max(0, (gain - WORTH_GAIN) / 12));
  const mix = (from: number, to: number) => Math.round(from + (to - from) * part);
  return `rgb(${mix(110, 255)}, ${mix(84, 102)}, ${mix(180, 179)})`;
}
