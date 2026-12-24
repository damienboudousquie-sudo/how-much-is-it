import { readJson, writeJson } from "../storage";

/** What the replay player shows, and how. Kept in the browser. */
export interface ReplaySettings {
  // On screen
  score: boolean;
  accuracy: boolean;
  combo: boolean;
  pp: boolean;
  hp: boolean;
  keys: boolean;
  counts: boolean;
  mods: boolean;
  errorBar: boolean;
  ur: boolean;
  aimError: boolean;
  results: boolean;
  // The play
  hits300: boolean;
  numbers: boolean;
  followPoints: boolean;
  snakeIn: boolean;
  snakeOut: boolean;
  // Skin
  mapColours: boolean;
  skinSounds: boolean;
  cursorSize: number;
  cursorCs: boolean;
  trail: boolean;
  // Picture and sound
  background: boolean;
  dim: number;
  music: number;
  effects: number;
  /** How late the sound reaches the ears, in ms: the picture waits for it. */
  soundDelay: number;
  /** Height of the videos: 720 or 1080. */
  video: number;
}

/** Phones make smaller videos, unless told otherwise. */
const ON_PHONE = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

export const DEFAULTS: ReplaySettings = {
  score: true,
  accuracy: true,
  combo: true,
  pp: true,
  hp: true,
  keys: true,
  counts: true,
  mods: true,
  errorBar: true,
  ur: true,
  aimError: false,
  results: true,
  hits300: true,
  numbers: true,
  followPoints: true,
  snakeIn: true,
  snakeOut: false,
  mapColours: false,
  skinSounds: true,
  cursorSize: 1,
  cursorCs: false,
  trail: true,
  background: true,
  dim: 0.8,
  music: 0.8,
  effects: 0.8,
  soundDelay: 0,
  video: ON_PHONE ? 720 : 1080,
};

const KEY = "osu-pp-lookup:replay-look";
const LIMITS: Partial<Record<keyof ReplaySettings, [number, number]>> = { cursorSize: [0.5, 2], dim: [0, 1], music: [0, 1], effects: [0, 1], soundDelay: [-300, 300] };

export function loadSettings(): ReplaySettings {
  const saved = readJson<Record<string, unknown>>(KEY, {});
  const out = { ...DEFAULTS } as Record<string, unknown>;
  for (const [key, normal] of Object.entries(DEFAULTS)) {
    const value = saved?.[key];
    if (typeof value !== typeof normal) continue;
    const limits = LIMITS[key as keyof ReplaySettings];
    out[key] = limits ? Math.max(limits[0], Math.min(limits[1], value as number)) : value;
    if (key === "video") out[key] = value === 720 ? 720 : 1080;
    // Kept in steps of 5 % before.
    if (key === "cursorSize") out[key] = Math.round((out[key] as number) * 10) / 10;
  }
  return out as unknown as ReplaySettings;
}

export function saveSettings(settings: ReplaySettings): void {
  writeJson(KEY, settings);
}
