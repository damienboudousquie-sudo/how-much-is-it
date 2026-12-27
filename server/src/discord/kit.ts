import { randomBytes } from "node:crypto";
import { parseInput, sanitizeMods, type Mode } from "@osu-pp/shared";
import type { PlayerAccount } from "../account";
import { AppError } from "../errors";
import { currentLang, tr } from "../locale";
import { getBeatmapset, pickBeatmap, searchBeatmaps } from "../osuApi";
import { starColour } from "../og";
import { publicPlayer } from "../players";
import { clock } from "../summary";
import { emoji, emojiPart, gradeEmoji, modEmojis, starEmoji } from "./emojis";
import { linkOf } from "./links";
import type { Play, Worth } from "./scores";
import { say } from "./texts";

/** What every answer of the bot is made of: embeds, buttons, pages, and who and which map is meant. */

export const SITE = "https://how-much-is-it.com";
export const PINK = 0xff66b3;

export interface Embed {
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  thumbnail?: { url: string };
  image?: { url: string };
  author?: { name: string; url?: string; icon_url?: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string; icon_url?: string };
}

export interface Reply {
  embeds?: Embed[];
  components?: unknown[];
  content?: string;
  file?: { name: string; data: Buffer };
}

export type Options = Record<string, string | number | boolean | undefined>;

/** Who asked, from where, and with what. */
export interface Asked {
  discordId: string;
  channel: string;
  guild: string | undefined;
  /** They may change the settings of the server. */
  manages?: boolean;
  options: Options;
}

/* ---------- words and numbers ---------- */

/** Titles and names come from players: they must not be read as Discord formatting. */
export const plainText = (text: string) => text.replace(/[\\*_~`|>[\]()#]/g, (char) => `\\${char}`).replace(/@/g, "@\u200b");
export const n = (value: number, digits = 0) => value.toLocaleString(currentLang(), { maximumFractionDigits: digits });
export const fixed = (value: number, digits = 2) => value.toLocaleString(currentLang(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pp = (value: number, digits = 0) => `${n(value, digits)}pp`;
export const pct = (value: number, digits = 2) => `${fixed(value, digits)}%`;
/** A rank worked out from osu!'s own steps: about right, or exact. */
export const rankText = (rank: { rank: number; exact: boolean }) => `${rank.exact ? "" : "≈"}#${n(rank.rank)}`;
/** Between the figures of a line, everywhere. */
export const DOT = " • ";
export const dots = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(DOT);
/** "ranked" as osu! writes it on its own pages. */
export const statusText = (status: string) => (status ? status[0]!.toUpperCase() + status.slice(1) : "");
export const signed = (value: number, digits = 1) => `${value >= 0 ? "+" : "−"}${n(Math.abs(value), digits)}pp`;
export const when = (ms: number) => (ms > 0 ? `<t:${Math.floor(ms / 1000)}:R>` : "");
export const flag = (code: string | null | undefined) => (code && /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65)) : "");
export const cover = (setId: number | null | undefined) => (setId ? { url: `https://assets.ppy.sh/beatmaps/${setId}/covers/list@2x.jpg` } : undefined);
export const banner = (setId: number | null | undefined) => (setId ? { url: `https://assets.ppy.sh/beatmaps/${setId}/covers/cover@2x.jpg` } : undefined);
export const mapUrl = (id: number) => `${SITE}/b/${id}`;
export const playerUrl = (id: number, mode?: Mode) => `${SITE}/u/${id}${mode && mode !== "osu" ? `?mode=${mode}` : ""}`;
export const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
/** Whole lines only: a link or an emoji cut in half would show as raw text. */
export function cutLines(text: string, max: number): string {
  if (text.length <= max) return text;
  const lines = text.split("\n");
  while (lines.length > 1 && lines.join("\n").length > max) lines.pop();
  return cut(lines.join("\n"), max);
}

/** Embed colour of a map: that of its star rating. */
export function colourOf(stars: number): number {
  const [r, g, b] = (starColour(Math.min(stars, 7.2)).match(/\d+/g) ?? ["255", "102", "179"]).map(Number) as [number, number, number];
  return (r << 16) | (g << 8) | b;
}

/** On its own line, in osu!'s colour. */
export const starsText = (stars: number) => `${starEmoji(stars)} **${fixed(stars)}**`;
/** After a title. */
export const starsShort = (stars: number) => `${fixed(stars)}★`;
/**
 * A link. Discord shows the whole address as text when a bracket is left alone inside, so the
 * names lose theirs, and are never cut between two.
 */
export function link(text: string, url: string): string {
  const paired = /^(?:\[[^[\]]*\]|[^[\]])*$/.test(text);
  return `[${plainText(paired ? text : text.replace(/\[/g, "(").replace(/\]/g, ")"))}](${url})`;
}
/** One line of plain text, without square brackets, no longer than `max`. */
export const linkText = (text: string, max: number) => cut(round(text), max);
const round = (text: string) => text.replace(/[[{【［]/g, "(").replace(/[\]}】］]/g, ")").replace(/\s+/g, " ").trim();
/** "Title [Difficulty]" on one line: both are shortened, so that the difficulty always shows. */
export function mapName(map: { title: string; version: string }, max = 50): string {
  const version = cut(round(map.version), Math.max(12, max - 3 - Math.min(round(map.title).length, Math.round(max * 0.62))));
  return `${cut(round(map.title), max - 3 - version.length)} [${version}]`;
}
export const mapLink = (map: { mapId: number; title: string; version: string }, max?: number) => link(mapName(map, max), mapUrl(map.mapId));

/** The mods worth showing: CL only says the score was set on osu!stable. */
const realMods = (mods: readonly string[]) => mods.filter((mod) => mod !== "CL" && mod !== "NM");
/** Nothing at all without mods. */
export const shownMods = (mods: readonly string[]): string => modEmojis(realMods(mods));
/** Where the mods are the subject: "NM" too. */
export const namedMods = (mods: readonly string[]): string => modEmojis(realMods(mods).length ? realMods(mods) : ["NM"]);

/** The judgements, best to worst, as osu! players write them: 424/10/0/17. */
export function hitLine(play: Play): string {
  const keys = { osu: ["great", "ok", "meh"], taiko: ["great", "ok"], catch: ["great", "large_tick_hit", "small_tick_hit"], mania: ["perfect", "great", "good", "ok", "meh"] }[play.mode];
  return `${[...keys.map((key) => play.stats[key] ?? 0), play.misses].map((value) => n(value)).join("/")} ${emoji("hit0")}`;
}

export const figures = (map: { length: number; bpm: number }) => dots(clock(map.length), `${n(map.bpm)} BPM`);
export const attributes = (map: Pick<Worth, "ar" | "od" | "cs" | "hp">) => `\`${(["cs", "ar", "od", "hp"] as const).filter((key) => map[key] != null).map((key) => `${key.toUpperCase()} ${n(map[key]!, 1)}`).join(" ")}\``;
/** The line under a score or a map: stars, length, speed, then its settings. */
export const mapLine = (stars: number, map: { length: number; bpm: number }, more?: Pick<Worth, "ar" | "od" | "cs" | "hp"> | null) => dots(starsText(stars), figures(map), more && attributes(more));

/**
 * Every line of a list is built here, always in the same order and on two lines, so that
 * nothing moves from one to the next: its name, then its figures.
 */
export const listRow = (place: number | string, name: string, after: (string | null)[], details: (string | null | undefined | false)[]): string =>
  [[`**${typeof place === "number" ? `#${place}` : place}**`, `**${name}**`, ...after].filter((part) => part && part !== "****").join(" "), dots(...details)].filter(Boolean).join("\n");

/** The lines of a list, with an empty one between two so that each reads on its own. */
export const spaced = (rows: readonly string[]): string => rows.join("\n\n");

export const comboText = (combo: number, most?: number | null) => `**${n(combo)}x**${most ? `/${n(most)}x` : ""}`;
export const missText = (misses: number) => `${n(misses)} ${emoji("hit0")}`;
/** What a score gives, over what a perfect one would. */
export const ppOver = (value: number, most: number | null | undefined, digits = 0) => (most && most > value + 0.5 ? `**${n(value, digits)}**/${pp(most)}` : `**${pp(value, digits)}**`);

/** One score in a list of a player. */
export function playRow(play: Play, worth: Worth | null, place: number | string): string {
  return listRow(
    place,
    mapLink(play, 36),
    [shownMods(play.mods), starsShort(worth?.stars ?? play.stars)],
    [`${gradeEmoji(play.grade)} ${ppOver(play.pp ?? worth?.pp ?? 0, worth?.ss)}`, pct(play.accuracy), comboText(play.combo, worth?.maxCombo), missText(play.misses), when(play.at)],
  );
}

export const comboOf = (play: Play, worth: Worth | null) => comboText(play.combo, worth?.maxCombo);

/* ---------- who, and which map ---------- */

export function playerHeader(account: PlayerAccount): NonNullable<Embed["author"]> {
  const { profile } = account;
  const ranks = !!profile.rank && `#${n(profile.rank)}${profile.countryRank ? ` (${profile.country} #${n(profile.countryRank)})` : ""}`;
  return { name: cut(dots(profile.username, pp(profile.pp ?? 0), ranks), 250), url: playerUrl(profile.id, account.mode), icon_url: `https://a.ppy.sh/${profile.id}` };
}

/** The player named in the command, the member picked, or the person asking. */
export function playerName(asked: Asked, field = "player"): string {
  const typed = asked.options[field];
  if (typeof typed === "string" && typed.trim()) {
    const mention = typed.trim().match(/^<@!?(\d+)>$/)?.[1];
    if (!mention) {
      const parsed = parseInput(typed);
      return parsed.kind === "user" ? parsed.user : typed.trim();
    }
    return linked(mention);
  }
  if (field === "player" && typeof asked.options.user === "string") return linked(asked.options.user);
  const own = linkOf(asked.discordId);
  if (own) return String(own.osu);
  throw new AppError("invalid", say("needPlayer"), 400);
}

function linked(id: string): string {
  const link = linkOf(id);
  if (!link) throw new AppError("invalid", say("notLinked", { user: `<@${id}>` }), 400);
  return String(link.osu);
}

export const player = (asked: Asked, field = "player"): Promise<PlayerAccount> => publicPlayer(playerName(asked, field), asked.options.mode as Mode | undefined);

/** The last map shown in each channel, so that "/score" after "/recent" needs no link. In memory only. */
const lastMaps = new Map<string, number>();

export function rememberMap(asked: Asked, id: number): void {
  lastMaps.delete(asked.channel);
  lastMaps.set(asked.channel, id);
  if (lastMaps.size > 5000) lastMaps.delete(lastMaps.keys().next().value!);
}

export async function whichMap(asked: Asked): Promise<{ id: number; setId?: number; mode?: Mode }> {
  const raw = asked.options.map;
  if (typeof raw !== "string" || !raw.trim()) {
    const last = lastMaps.get(asked.channel);
    if (last) return { id: last };
    throw new AppError("invalid", say("needMap"), 400);
  }
  const parsed = parseInput(raw);
  if (parsed.kind === "beatmap") return { id: parsed.beatmapId, setId: parsed.beatmapsetId, mode: parsed.modeHint };
  if (parsed.kind === "beatmapset") return { id: pickBeatmap(await getBeatmapset(parsed.beatmapsetId)).id, setId: parsed.beatmapsetId };
  if (parsed.kind === "query" && parsed.query.trim().length >= 2) {
    // Commands ask which one beforehand (mapChoice.ts): this is only for a title with a single map.
    const [hit] = await searchBeatmaps(parsed.query);
    if (hit?.beatmaps[0]) return { id: hit.beatmaps[0].id, setId: hit.beatmapsetId };
  }
  throw new AppError("not_found", tr("map.missing"), 404);
}

export function readMods(raw: unknown, mode: Mode): string[] {
  const text = typeof raw === "string" ? raw.toUpperCase().replace(/[^A-Z]/g, "") : "";
  return sanitizeMods(text.match(/.{2}/g) ?? [], mode);
}

/** NC is DT and DC is HT to whoever looks for a mod. */
export const plainMod = (mod: string): string => (mod === "NC" ? "DT" : mod === "DC" ? "HT" : mod);

/* ---------- buttons ---------- */

export const row = (...components: unknown[]) => ({ type: 1, components: components.filter(Boolean) });
export const linkButton = (label: string, url: string, icon?: string) => ({ type: 2, style: 5, label: cut(label, 78), url, ...(icon && emojiPart(icon) ? { emoji: emojiPart(icon) } : {}) });
export const button = (id: string, label: string, more: { style?: 1 | 2 | 3 | 4; disabled?: boolean; emoji?: { name: string; id?: string } } = {}) => ({
  type: 2,
  style: more.style ?? 2,
  custom_id: id,
  ...(label ? { label: cut(label, 78) } : {}),
  ...(more.disabled ? { disabled: true } : {}),
  ...(more.emoji ? { emoji: more.emoji } : {}),
});

type Render = (arg: string, id: (arg: string) => string) => Promise<Reply> | Reply;
interface Session {
  owner: string;
  at: number;
  render: Render;
}

/** Messages whose buttons still work: a quarter of an hour, the time Discord lets us edit them. */
const sessions = new Map<string, Session>();
const LIFE_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 400;

/** An answer with buttons: `render` draws it again with what was pressed. */
export async function live(asked: Asked, first: string, render: Render): Promise<Reply> {
  const key = randomBytes(6).toString("base64url");
  const now = Date.now();
  for (const [old, session] of sessions) if (now - session.at > LIFE_MS || sessions.size >= MAX_SESSIONS) sessions.delete(old);
  sessions.set(key, { owner: asked.discordId, at: now, render });
  return render(first, (arg) => `v:${key}:${arg}`);
}

export function pressed(customId: string, discordId: string, value?: string): { reply: () => Promise<Reply> } | { refused: string } {
  const [, key = "", ...rest] = customId.split(":");
  const session = sessions.get(key);
  if (!session || Date.now() - session.at > LIFE_MS) return { refused: say("expired") };
  if (session.owner !== discordId) return { refused: say("notYours") };
  session.at = Date.now();
  // A menu says which of its lines was picked.
  const arg = [...rest, ...(value ? [value] : [])].join(":");
  return { reply: async () => session.render(arg, (arg) => `v:${key}:${arg}`) };
}

const ARROWS = { prev: "◀️", next: "▶️" };

/** Previous, where we are, next: then the links, all on one row. */
export function pager(page: number, count: number, id: (arg: string) => string, links: unknown[] = []): unknown[] {
  if (count <= 1) return links.length ? [row(...links)] : [];
  const to = (name: keyof typeof ARROWS, target: number) => button(id(`${target}`), "", { disabled: target < 0 || target >= count, emoji: emojiPart(name) ?? { name: ARROWS[name] } });
  return [row(to("prev", page - 1), button(id("here"), `${page + 1}/${count}`, { disabled: true }), to("next", page + 1), ...links)];
}

/** A list cut in pages; `links` are the buttons that lead to the site. */
export async function pages<T>(asked: Asked, items: readonly T[], size: number, draw: (part: readonly T[], from: number) => Promise<Reply & { links?: unknown[] }> | (Reply & { links?: unknown[] })): Promise<Reply> {
  const count = Math.max(1, Math.ceil(items.length / size));
  return live(asked, "0", async (arg, id) => {
    const page = Math.max(0, Math.min(count - 1, Number.parseInt(arg, 10) || 0));
    const { links, ...reply } = await draw(items.slice(page * size, (page + 1) * size), page * size);
    return { ...reply, components: pager(page, count, id, links) };
  });
}

/** Room a text takes in a fixed-width block: Chinese, Japanese and Korean signs count double. */
const widthOf = (text: string) => [...text].reduce((sum, sign) => sum + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(sign) ? 2 : 1), 0);

const bare = (text: string) => text.replace(/`/g, "'").replace(/[\u00a0\u202f]/g, " ");

/** The same figure of several lines, as wide as the widest: what follows starts at the same place on each. */
export function column(cells: readonly string[], left = false): string[] {
  const clean = cells.map(bare);
  const width = Math.max(0, ...clean.map(widthOf));
  return clean.map((cell) => {
    const room = " ".repeat(width - widthOf(cell));
    return `\`${left ? cell + room : room + cell}\``;
  });
}

/** Columns that line up on every screen: the first to the left, the others to the right. */
export function table(rows: readonly (readonly string[])[]): string {
  const clean = rows.map((cells) => cells.map(bare));
  const widths = clean[0]!.map((_, i) => Math.max(...clean.map((cells) => widthOf(cells[i] ?? ""))));
  const line = (cells: readonly string[]) => cells.map((cell, i) => (i ? " ".repeat(widths[i]! - widthOf(cell)) + cell : cell + " ".repeat(widths[i]! - widthOf(cell)))).join("  ").trimEnd();
  return `\`\`\`\n${clean.map(line).join("\n")}\n\`\`\``;
}

/** Several jobs at once, a few at a time. */
export async function each<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const at = next++;
        out[at] = await work(items[at]!);
      }
    }),
  );
  return out;
}
