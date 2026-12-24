import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderAsync } from "@resvg/resvg-js";
import { repoRoot } from "../env";
import { FONT, starColour } from "../og";

/**
 * The bot's own emojis: star ratings in osu!'s difficulty colours, grades, mods, judgements,
 * game modes and a few signs. Drawn here and given to the Discord application once (an
 * application has its own emojis, usable in every server). Until then, plain text stands in.
 */

const API = "https://discord.com/api/v10";
const FILE = join(repoRoot, "cache", "discord-emojis.json");

const text = (value: string, y: number, size: number, fill: string, more = "") => `<text x="64" y="${y}" font-family="Inter" font-weight="800" font-size="${size}" text-anchor="middle" fill="${fill}" ${more}>${value}</text>`;
const wrap = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">${body}</svg>`;

const STAR = Array.from({ length: 10 }, (_, i) => {
  const angle = (Math.PI / 5) * i - Math.PI / 2;
  const r = i % 2 ? 18 : 39;
  return `${(64 + r * Math.cos(angle)).toFixed(1)},${(66 + r * Math.sin(angle)).toFixed(1)}`;
}).join(" ");

/** A coloured disc with a star: gold on the darkest ones, as osu! writes them. */
const starBadge = (stars: number) =>
  wrap(`<circle cx="64" cy="64" r="60" fill="${starColour(stars)}"${stars > 6.5 ? ' stroke="#ffd966" stroke-width="5"' : ""}/><polygon points="${STAR}" fill="${stars > 6.5 ? "#ffd966" : stars > 4.5 ? "#fff" : "#1d1518"}" stroke-linejoin="round"/>`);

const mod = (name: string, colour: string) => wrap(`<path d="M30 28H98L116 64L98 100H30L12 64Z" fill="${colour}" stroke="${colour}" stroke-width="6" stroke-linejoin="round"/>${text(name, 81, 49, "#1d1518")}`);
const RED = "#ff6b6b";
const GREEN = "#b2ff66";
const PURPLE = "#c79bff";
const GREY = "#c9bcc3";
const MODS: Record<string, string> = {
  EZ: GREEN, NF: GREEN, HT: GREEN, DC: GREEN, HR: RED, SD: RED, PF: RED, DT: RED, NC: RED, HD: RED, FL: RED, BL: RED, ST: RED, AC: RED,
  CL: GREY, SO: GREY, TD: GREY, MR: PURPLE, DA: PURPLE, RX: "#7ad7ff", AP: "#7ad7ff", NM: GREY,
};

const grade = (letter: string, top: string, bottom: string, size = 112) =>
  wrap(`<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>${text(letter, 64 + size * 0.365, size, "none", 'stroke="#1d1518" stroke-width="16" stroke-linejoin="round" letter-spacing="-6"')}${text(letter, 64 + size * 0.365, size, "url(#g)", 'letter-spacing="-6"')}`);

const disc = (fill: string, body: string) => wrap(`<circle cx="64" cy="64" r="60" fill="${fill}"/>${body}`);
const stroke = (d: string, width = 11, colour = "#fff") => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const hit = (value: string, colour: string) => wrap(`${text(value, 88, 66, "none", 'stroke="#1d1518" stroke-width="14" stroke-linejoin="round" letter-spacing="-4"')}${text(value, 88, 66, colour, 'letter-spacing="-4"')}`);

export const DRAWINGS: Record<string, string> = {
  ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`star${i}`, starBadge(i + 0.5)])),
  ...Object.fromEntries(Object.entries(MODS).map(([name, colour]) => [`mod${name}`, mod(name, colour)])),
  gradeXH: grade("SS", "#ffffff", "#b9c7d6", 92),
  gradeX: grade("SS", "#ffe98a", "#ffb020", 92),
  gradeSH: grade("S", "#ffffff", "#b9c7d6"),
  gradeS: grade("S", "#ffe98a", "#ffb020"),
  gradeA: grade("A", "#b6ff7a", "#4fbf3a"),
  gradeB: grade("B", "#8fd0ff", "#3d7dff"),
  gradeC: grade("C", "#e5b3ff", "#a04be0"),
  gradeD: grade("D", "#ff9a9a", "#e0364a"),
  gradeF: grade("F", "#b9adb3", "#6d6268"),
  hit300: hit("300", "#66ccff"),
  hit100: hit("100", "#7be36b"),
  hit50: hit("50", "#ffcc4d"),
  hit0: wrap(`${stroke("M34 34L94 94M94 34L34 94", 30, "#1d1518")}${stroke("M34 34L94 94M94 34L34 94", 17, "#ff4d5e")}`),
  modeosu: disc("#ff66ab", `<circle cx="64" cy="64" r="37" fill="none" stroke="#fff" stroke-width="10"/><circle cx="64" cy="64" r="13" fill="#fff"/>`),
  modetaiko: disc("#ff66ab", `<circle cx="64" cy="64" r="37" fill="none" stroke="#fff" stroke-width="10"/><path d="M64 38V90" stroke="#fff" stroke-width="10"/><path d="M64 44A20 20 0 0 0 64 84Z" fill="#fff"/>`),
  modecatch: disc("#ff66ab", `<circle cx="64" cy="48" r="14" fill="#fff"/><circle cx="42" cy="78" r="11" fill="#fff"/><circle cx="86" cy="78" r="11" fill="#fff"/>`),
  modemania: disc("#ff66ab", stroke("M44 46V82M64 34V94M84 46V82", 12)),
  pp: disc("#ff66ab", text("pp", 81, 62, "#fff", 'letter-spacing="-3"')),
  clock: disc("#3d3338", `<circle cx="64" cy="64" r="38" fill="none" stroke="#fff" stroke-width="9"/>${stroke("M64 42V66L80 76", 9)}`),
  bpm: disc("#3d3338", `${stroke("M48 92V40L88 32V84", 9)}<circle cx="38" cy="92" r="13" fill="#fff"/><circle cx="78" cy="84" r="13" fill="#fff"/>`),
  combo: disc("#3d3338", stroke("M36 66L56 86L94 44", 14, "#ffcc4d")),
  farm: disc("#3d3338", stroke("M40 90V70M64 90V52M88 90V36", 15, "#7be36b")),
  up: disc("#3d3338", stroke("M64 92V38M42 58L64 36L86 58", 13, "#7be36b")),
  rank: disc("#3d3338", `<path d="M42 32H86V52A22 22 0 0 1 42 52Z" fill="#ffcc4d"/>${stroke("M42 40H28C28 56 36 60 44 60M86 40H100C100 56 92 60 84 60M64 74V88M46 94H82", 8, "#ffcc4d")}`),
  play: disc("#3d3338", `<path d="M50 38L92 64L50 90Z" fill="#fff" stroke="#fff" stroke-width="6" stroke-linejoin="round"/>`),
  how: disc("#ff66ab", `<circle cx="64" cy="64" r="56" fill="none" stroke="#fff" stroke-width="6"/>${text("how", 78, 42, "#fff", 'letter-spacing="-2"')}`),
};

/** What to write while Discord does not have the picture yet. */
const PLAIN: Record<string, string> = {
  hit300: "300", hit100: "100", hit50: "50", hit0: "✕", pp: "", clock: "⏱️", bpm: "🎵", combo: "🔗", farm: "🌾", up: "📈", rank: "🏆", play: "▶️", how: "", modeosu: "osu!", modetaiko: "taiko", modecatch: "catch", modemania: "mania",
};

let ids: Record<string, string> = {};

/** An emoji, ready to be put in a message. */
export function emoji(name: string): string {
  const id = ids[name];
  if (id) return `<:${name}:${id}>`;
  if (name.startsWith("star")) return "⭐";
  if (name.startsWith("mod")) return PLAIN[name] ?? `\`${name.slice(3)}\``;
  if (name.startsWith("grade")) return `**${name.slice(5).replace("X", "SS").replace("SSH", "SS").replace("SH", "S")}**`;
  return PLAIN[name] ?? "";
}

/** For a button or a menu line. */
export const emojiPart = (name: string): { id: string; name: string } | undefined => (ids[name] ? { id: ids[name]!, name } : undefined);

export const starEmoji = (stars: number): string => emoji(`star${Math.max(0, Math.min(10, Math.floor(stars)))}`);
export const modEmojis = (mods: readonly string[]): string => (mods.length ? mods.map((name) => (MODS[name] ? emoji(`mod${name}`) : `\`${name}\``)).join(emojisReady() ? "" : " ") : "");
export const gradeEmoji = (grade: string): string => emoji(`grade${grade}`);
export const emojisReady = (): boolean => Object.keys(ids).length > 0;

interface Saved {
  app: string;
  hashes: Record<string, string>;
  ids: Record<string, string>;
}

const hashOf = (svg: string) => createHash("sha256").update(svg).digest("hex").slice(0, 16);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Gives Discord the emojis it does not have, or that were drawn again. Runs once at start, in the background. */
export async function uploadEmojis(app: string, token: string, log: (message: string) => void): Promise<void> {
  const saved = await readFile(FILE, "utf8").then((json) => JSON.parse(json) as Saved).catch(() => null);
  const known: Saved = saved?.app === app ? saved : { app, hashes: {}, ids: {} };
  ids = { ...known.ids };
  const ask = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await fetch(`${API}/applications/${app}/emojis${path}`, {
        method,
        headers: { authorization: `Bot ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 429) {
        const wait = Number(((await response.json().catch(() => ({}))) as { retry_after?: number }).retry_after ?? 2);
        await pause(Math.min(60, Math.max(0.5, wait)) * 1000);
        continue;
      }
      if (response.status === 204 || (method === "DELETE" && response.status === 404)) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }
    throw new Error("rate limited");
  };
  try {
    const listed = ((await ask("GET", "")) as { items?: { id: string; name: string }[] } | null)?.items ?? [];
    const there = new Map(listed.map((item) => [item.name, item.id]));
    let added = 0;
    for (const [name, svg] of Object.entries(DRAWINGS)) {
      const hash = hashOf(svg);
      const old = there.get(name);
      if (old && known.hashes[name] === hash) {
        known.ids[name] = old;
        continue;
      }
      if (old) await ask("DELETE", `/${old}`);
      const png = Buffer.from((await renderAsync(svg, { font: FONT, fitTo: { mode: "original" } })).asPng());
      const made = (await ask("POST", "", { name, image: `data:image/png;base64,${png.toString("base64")}` })) as { id: string };
      known.ids[name] = made.id;
      known.hashes[name] = hash;
      ids = { ...known.ids };
      added += 1;
      await pause(300);
    }
    for (const name of Object.keys(known.ids)) if (!DRAWINGS[name]) delete known.ids[name];
    ids = { ...known.ids };
    if (added > 0) log(`Discord emojis ready (${added} added).`);
  } catch (error) {
    log(`Discord emojis: ${error instanceof Error ? error.message : "no answer"}. Tried again at the next start.`);
  }
  await mkdir(join(repoRoot, "cache"), { recursive: true });
  await writeFile(FILE, JSON.stringify(known)).catch(() => undefined);
}

/** For tests. */
export function useEmojis(map: Record<string, string>): void {
  ids = { ...map };
}
