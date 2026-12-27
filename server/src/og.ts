import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderAsync, Resvg } from "@resvg/resvg-js";
import type { Mode, ProfileInsights } from "@osu-pp/shared";
import { trimDir } from "./disk";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { tr } from "./locale";
import { Lru } from "./lru";
import { readBytes, remoteFetch } from "./remote";
import { clock, type MapSummary } from "./summary";

/**
 * The pictures shown under a link on Discord, X, Reddit… Drawn as SVG and turned into PNG
 * here, 1200 × 630, then kept on disk. Only osu!'s own image hosts are read.
 */

const W = 1200;
const H = 630;
/** Change when the drawing changes: old pictures are then left to expire. */
const VERSION = 1;
const DIR = join(repoRoot, "cache", "og");
const MAX_DISK = 400 * 1024 * 1024;
const FONTS = ["600-latin", "800-latin", "600-latin-ext", "800-latin-ext"].map((name) => join(repoRoot, "server", "fonts", `Inter-${name}.ttf`));
export const FONT = { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "Inter" };

const PINK = "#ff66b3";
const INK = "#141012";
const MUTED = "#c3b3bb";
const STYLE_COLOR: Record<string, string> = { jump: "#ff66b3", stream: "#66ccff", hybrid: "#ff8c7a" };
const MOD_COLOR: Record<string, string> = { NM: "#c0b3ba", HD: "#ffd966", HR: "#ff6666", DT: "#b28cff", HDDT: "#b28cff" };

/** Control characters and half emojis are not allowed in an SVG, not even escaped: one in a title would lose the whole picture. */
// eslint-disable-next-line no-control-regex
const BROKEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export const esc = (text: string) => text.replace(BROKEN, "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

const widths = new Map<string, number>();

/** Width in pixels of a text as it will be drawn. */
function measure(text: string, size: number, weight: 600 | 800): number {
  const key = `${weight}|${text}`;
  let at100 = widths.get(key);
  if (at100 == null) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8000" height="200"><text x="0" y="120" font-family="Inter" font-weight="${weight}" font-size="100">${esc(text)}</text></svg>`;
    at100 = new Resvg(svg, { font: FONT }).getBBox()?.width ?? text.length * 60;
    if (widths.size > 5000) widths.clear();
    widths.set(key, at100);
  }
  return (at100 * size) / 100;
}

/** Cuts a text that would run past `max` pixels. */
export function fit(text: string, size: number, weight: 600 | 800, max: number): string {
  if (measure(text, size, weight) <= max) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (measure(`${text.slice(0, mid).trimEnd()}…`, size, weight) <= max) low = mid;
    else high = mid - 1;
  }
  return `${text.slice(0, low).trimEnd()}…`;
}

export const line = (text: string, x: number, y: number, size: number, weight: 600 | 800, fill: string, anchor = "start") =>
  `<text x="${x}" y="${y}" font-family="Inter" font-weight="${weight}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${esc(text)}</text>`;

export const box = (x: number, y: number, w: number, h: number, r: number, fill: string, more = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${more}/>`;

/** A star drawn as a shape: the font has none. */
function star(cx: number, cy: number, r: number, fill: string): string {
  const points = Array.from({ length: 10 }, (_, index) => {
    const angle = (Math.PI / 5) * index - Math.PI / 2;
    const radius = index % 2 ? r * 0.45 : r;
    return `${(cx + radius * Math.cos(angle)).toFixed(1)},${(cy + radius * Math.sin(angle)).toFixed(1)}`;
  });
  return `<polygon points="${points.join(" ")}" fill="${fill}"/>`;
}

function pill(x: number, y: number, text: string, fill: string, ink: string, size = 26): { svg: string; width: number } {
  const width = measure(text, size, 800) + 36;
  return { svg: box(x, y, width, 46, 23, fill) + line(text, x + 18, y + 32, size, 800, ink), width };
}

/** The osu! star colours, as on the site. */
const STARS: [number, [number, number, number]][] = [
  [0.1, [66, 144, 251]], [1.25, [79, 192, 255]], [2, [79, 255, 213]], [2.5, [124, 255, 79]], [3.3, [246, 240, 92]],
  [4.2, [255, 128, 104]], [4.9, [255, 78, 111]], [5.8, [198, 69, 184]], [6.7, [101, 99, 222]], [7.7, [24, 21, 142]], [9, [0, 0, 0]],
];

export function starColour(stars: number): string {
  const value = Math.max(0.1, Math.min(9, stars));
  for (let index = 1; index < STARS.length; index += 1) {
    const [high, to] = STARS[index]!;
    if (value > high) continue;
    const [low, from] = STARS[index - 1]!;
    const k = (value - low) / (high - low);
    return `rgb(${[0, 1, 2].map((c) => Math.round(from[c]! + (to[c]! - from[c]!) * k)).join(",")})`;
  }
  return "rgb(0,0,0)";
}

const HOSTS = /^https:\/\/(assets\.ppy\.sh|a\.ppy\.sh|osu\.ppy\.sh|i\.ppy\.sh)\//;

export async function picture(url: string | null | undefined): Promise<string | null> {
  if (!url || !HOSTS.test(url)) return null;
  try {
    const response = await remoteFetch(url, { signal: AbortSignal.timeout(4000) });
    const type = response.headers.get("content-type")?.split(";")[0] ?? "";
    if (!response.ok || !/^image\/(jpeg|png|gif)$/.test(type)) return null;
    const bytes = await readBytes(response, 6_000_000);
    return bytes ? `data:${type};base64,${bytes.toString("base64")}` : null;
  } catch {
    return null;
  }
}

function frame(cover: string | null, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${INK}" stop-opacity="0.5"/><stop offset="0.45" stop-color="${INK}" stop-opacity="0.78"/><stop offset="0.8" stop-color="${INK}" stop-opacity="0.97"/></linearGradient>
  <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8c66ff"/><stop offset="1" stop-color="${PINK}"/></linearGradient>
  <linearGradient id="plain" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d3338"/><stop offset="1" stop-color="#5a2a45"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#plain)"/>
${cover ? `<image href="${cover}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>` : ""}
<rect width="${W}" height="${H}" fill="url(#shade)"/>
<rect width="${W}" height="8" fill="url(#bar)"/>
${body}
<circle cx="86" cy="574" r="26" fill="${PINK}" stroke="#fff" stroke-width="3"/>
${line("how", 86, 581, 19, 800, "#fff", "middle")}
${line("how-much-is-it.com", 124, 582, 24, 800, "#fff")}
</svg>`;
}

const MODE_NAME: Record<Mode, string> = { osu: "osu!", taiko: "taiko", catch: "catch", mania: "mania" };
const number = (value: number) => Math.round(value).toLocaleString("en-US");

export function mapSvg(map: MapSummary, cover: string | null): string {
  let x = 60;
  const top: string[] = [];
  const stars = map.stars.toFixed(2);
  const starWidth = measure(stars, 26, 800) + 68;
  const ink = map.stars >= 6.5 ? "#ffd966" : "rgba(0,0,0,0.8)";
  top.push(box(x, 56, starWidth, 46, 23, starColour(map.stars)), star(x + 28, 79, 13, ink), line(stars, x + 48, 88, 26, 800, ink));
  x += starWidth + 14;
  const tags: [string, string, string][] = [[map.status.toUpperCase(), "#b3ff66", "#1d3300"], [MODE_NAME[map.mode], "rgba(255,255,255,0.16)", "#fff"]];
  if (map.style) tags.push([map.style.toUpperCase(), STYLE_COLOR[map.style] ?? PINK, INK]);
  for (const [text, fill, colour] of tags) {
    const tag = pill(x, 56, text, map.status !== "ranked" && text === map.status.toUpperCase() ? "#ffd966" : fill, colour);
    top.push(tag.svg);
    x += tag.width + 14;
  }
  const wide = W - 120;
  const title = [
    line(fit(map.title, 68, 800, wide), 58, 196, 68, 800, "#fff"),
    line(fit(`${map.artist}`, 34, 600, wide), 60, 248, 34, 600, "#fff"),
    line(fit(`[${map.version}]  mapped by ${map.creator}`, 28, 600, wide), 60, 294, 28, 600, MUTED),
  ];
  const cells = map.pp.slice(0, 5);
  const gap = 18;
  const cellWidth = (wide - gap * (cells.length - 1)) / Math.max(1, cells.length);
  const boxes = cells.map((cell, index) => {
    const left = 60 + index * (cellWidth + gap);
    const colour = MOD_COLOR[cell.combo] ?? "#c0b3ba";
    return [
      box(left, 338, cellWidth, 158, 18, "rgba(36,30,33,0.92)", `stroke="rgba(255,220,235,0.16)" stroke-width="2"`),
      line(cell.combo === "NM" ? "No mod" : cell.combo, left + 24, 382, 26, 800, colour),
      line(number(cell.pp), left + 24, 446, cells.length > 4 ? 54 : 62, 800, "#fff"),
      line("pp SS", left + 24, 478, 22, 600, MUTED),
    ].join("");
  });
  const figures = [clock(map.lengthSeconds), `${Math.round(map.bpm)} BPM`, ...(map.ar != null && map.mode !== "mania" && map.mode !== "taiko" ? [`AR ${Math.round(map.ar * 10) / 10}`] : []), `${number(map.maxCombo)}x`].join("   ·   ");
  return frame(cover, [...top, ...title, ...boxes, line(figures, W - 60, 582, 24, 600, MUTED, "end")].join("\n"));
}

export function playerSvg(player: ProfileInsights, cover: string | null, avatar: string | null): string {
  const figures: [string, string, string][] = [
    ["Global rank", player.rank ? `#${number(player.rank)}` : "—", PINK],
    ["Country rank", player.countryRank ? `#${number(player.countryRank)}` : "—", "#fff"],
    ["Performance", `${number(player.pp)}pp`, "#fff"],
    ...(player.averageAccuracy != null ? [["Avg. accuracy", `${player.averageAccuracy.toFixed(2)}%`, "#fff"] as [string, string, string]] : []),
  ];
  const cell = (W - 120 - 18 * (figures.length - 1)) / figures.length;
  const boxes = figures.map(([label, value, colour], index) => {
    const left = 60 + index * (cell + 18);
    let size = 48;
    while (size > 26 && measure(value, size, 800) > cell - 44) size -= 2;
    return box(left, 290, cell, 118, 18, "rgba(36,30,33,0.92)", `stroke="rgba(255,220,235,0.16)" stroke-width="2"`) + line(label, left + 22, 328, 22, 600, MUTED) + line(value, left + 22, 384, size, 800, colour);
  });
  let left = 60;
  const bar = player.styles.map((item) => {
    const width = Math.max(4, (W - 120) * item.share - 6);
    const svg = box(left, 442, width, 14, 7, STYLE_COLOR[item.style] ?? "#999");
    left += (W - 120) * item.share;
    return svg;
  });
  let at = 60;
  const legend = player.styles.map((item) => {
    const text = `${item.style[0]!.toUpperCase()}${item.style.slice(1)} ${Math.round(item.share * 100)}%`;
    const svg = `<circle cx="${at + 8}" cy="486" r="8" fill="${STYLE_COLOR[item.style] ?? "#999"}"/>` + line(text, at + 26, 494, 24, 600, "#fff");
    at += measure(text, 24, 600) + 62;
    return svg;
  });
  const play = player.topPlay ? `Top play ${number(player.topPlay.pp)}pp · ${player.topPlay.title}` : "";
  const nameLeft = avatar ? 270 : 60;
  return frame(
    cover,
    [
      avatar ? `<clipPath id="face"><rect x="60" y="64" width="180" height="180" rx="34"/></clipPath><image href="${avatar}" x="60" y="64" width="180" height="180" preserveAspectRatio="xMidYMid slice" clip-path="url(#face)"/>` : "",
      line(fit(player.username, 72, 800, W - nameLeft - 60), nameLeft, 166, 72, 800, "#fff"),
      line(`${MODE_NAME[player.mode]}${player.country ? `  ·  ${player.country}` : ""}`, nameLeft + 2, 214, 30, 600, MUTED),
      ...boxes,
      ...bar,
      ...legend,
      line(fit(play, 24, 600, 700), W - 60, 582, 24, 600, MUTED, "end"),
    ].join("\n"),
  );
}

export async function toPng(svg: string): Promise<Buffer> {
  const image = await renderAsync(svg, { font: FONT, fitTo: { mode: "original" }, background: INK });
  return Buffer.from(image.asPng());
}

/* ---------- cache ---------- */

let drawing = 0;
const queue: (() => void)[] = [];
/** Pictures waiting to be drawn, at most: past this the link shows the site's own picture. */
const MAX_WAITING = 40;
let written = 0;
const pending = new Map<string, Promise<Buffer>>();

/** Pictures of players are kept a while in memory only: nothing about them is written down. */
const faces = new Lru<Buffer>(60);

async function drawn(key: string, draw: () => Promise<string>, onDisk = true): Promise<Buffer> {
  const file = join(DIR, `${createHash("sha1").update(`${VERSION}|${key}`).digest("hex")}.png`);
  const saved = onDisk ? await readFile(file).catch(() => null) : faces.get(key);
  if (saved) return saved;
  let job = pending.get(file);
  if (!job) {
    if (queue.length >= MAX_WAITING) throw new AppError("rate_limited", tr("request.tooMany"), 429);
    job = (async () => {
      // Two at a time: drawing takes a core for a moment.
      if (drawing >= 2) await new Promise<void>((resolve) => queue.push(resolve));
      drawing += 1;
      try {
        const png = await toPng(await draw());
        if (!onDisk) {
          faces.set(key, png);
          return png;
        }
        await mkdir(DIR, { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, png);
        await rename(temp, file);
        if (++written % 100 === 1) void trimDir(DIR, MAX_DISK).catch(() => undefined);
        return png;
      } finally {
        drawing -= 1;
        queue.shift()?.();
      }
    })().finally(() => pending.delete(file));
    pending.set(file, job);
  }
  return job;
}

export function mapImage(map: MapSummary): Promise<Buffer> {
  // The figures are part of the key: a rework or a new version of the map draws a new picture.
  const key = `map|${map.id}|${map.status}|${map.stars.toFixed(2)}|${map.pp.map((cell) => `${cell.combo}${Math.round(cell.pp)}`).join(",")}`;
  return drawn(key, async () => mapSvg(map, await picture(map.setId ? `https://assets.ppy.sh/beatmaps/${map.setId}/covers/cover@2x.jpg` : null)));
}

export function playerImage(player: ProfileInsights): Promise<Buffer> {
  // One picture per player, mode and day at most.
  const key = `player|${player.id}|${player.mode}|${Math.round(player.pp)}|${new Date().toISOString().slice(0, 10)}`;
  return drawn(key, async () => {
    const [cover, avatar] = await Promise.all([picture(player.coverUrl), picture(`https://a.ppy.sh/${player.id}`)]);
    return playerSvg(player, cover, avatar);
  }, false);
}
