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
import { felt, type Play, type Worth } from "./scores";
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
  options: Options;
}

/* ---------- words and numbers ---------- */

/** Titles and names come from players: they must not be read as Discord formatting. */
export const plainText = (text: string) => text.replace(/[\\*_~`|>[\]()#]/g, (char) => `\\${char}`).replace(/@/g, "@\u200b");
export const n = (value: number, digits = 0) => value.toLocaleString(currentLang(), { maximumFractionDigits: digits });
export const fixed = (value: number, digits = 2) => value.toLocaleString(currentLang(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pp = (value: number, digits = 0) => `${n(value, digits)}pp`;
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

/** Five blocks for a share of 0 to 1. */
export const blocks = (share: number, count = 8) => {
  const full = Math.max(0, Math.min(count, Math.round(share * count)));
  return "▰".repeat(full) + "▱".repeat(count - full);
};

export const starsText = (stars: number) => `${starEmoji(stars)} **${fixed(stars)}**`;
export const mapLink = (map: { mapId: number; title: string; version: string }, max = 80) => `[${plainText(cut(`${map.title} [${map.version}]`, max))}](${mapUrl(map.mapId)})`;

/** The mods worth showing: CL only says the score was set on osu!stable. */
export const shownMods = (mods: readonly string[]) => modEmojis(mods.filter((mod) => mod !== "CL"));

export function hitLine(play: Play): string {
  const s = (key: string) => play.stats[key] ?? 0;
  const part = (name: string, value: number) => `${emoji(name)} ${n(value)}`;
  if (play.mode === "taiko") return [part("hit300", s("great")), part("hit100", s("ok")), part("hit0", play.misses)].join("  ");
  if (play.mode === "catch") return [part("hit300", s("great")), part("hit100", s("large_tick_hit")), part("hit50", s("small_tick_hit")), part("hit0", play.misses)].join("  ");
  if (play.mode === "mania") return `**MAX** ${n(s("perfect"))}  ${part("hit300", s("great"))}  **200** ${n(s("good"))}  ${part("hit100", s("ok"))}  ${part("hit50", s("meh"))}  ${part("hit0", play.misses)}`;
  return [part("hit300", s("great")), part("hit100", s("ok")), part("hit50", s("meh")), part("hit0", play.misses)].join("  ");
}

export const figures = (map: { length: number; bpm: number }) => `${emoji("clock")} ${clock(map.length)}  ${emoji("bpm")} ${n(map.bpm)}`;
export const attributes = (map: Pick<Worth, "ar" | "od" | "cs" | "hp">) => (["ar", "od", "cs", "hp"] as const).filter((key) => map[key] != null).map((key) => `${key.toUpperCase()} **${n(map[key]!, 1)}**`).join(" · ");

/** One score in a list, on two lines. */
export function playRow(play: Play, worth: Worth | null, place: number | string, extra = ""): string {
  const stars = worth?.stars ?? play.stars;
  const value = play.pp ?? worth?.pp ?? 0;
  const combo = `${n(play.combo)}x${worth ? `/${n(worth.maxCombo)}x` : ""}`;
  return [
    `**${typeof place === "number" ? `#${place}` : place}** ${starsText(stars)} ${mapLink(play, 70)} ${shownMods(play.mods)}`,
    `${gradeEmoji(play.grade)} **${pp(value)}**${worth && worth.ss > value ? `/${pp(worth.ss)}` : ""} · ${fixed(play.accuracy)} % · ${combo}${play.misses ? ` · ${n(play.misses)}${emoji("hit0")}` : ""}${play.at ? ` · ${when(play.at)}` : ""}${extra ? `\n${extra}` : ""}`,
  ].join("\n");
}

export const feltFigures = (play: Play, worth: Worth | null) => figures(worth ?? felt(play));

/* ---------- who, and which map ---------- */

export function playerHeader(account: PlayerAccount): NonNullable<Embed["author"]> {
  const { profile } = account;
  const ranks = profile.rank ? ` · #${n(profile.rank)}${profile.countryRank ? ` (${profile.country} #${n(profile.countryRank)})` : ""}` : "";
  return { name: cut(`${flag(profile.country)} ${profile.username} · ${pp(profile.pp ?? 0)}${ranks}`.trim(), 250), url: playerUrl(profile.id, account.mode), icon_url: `https://a.ppy.sh/${profile.id}` };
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
    const [hit] = await searchBeatmaps(parsed.query);
    if (hit?.beatmaps[0]) return { id: hit.beatmaps[0].id, setId: hit.beatmapsetId };
  }
  throw new AppError("not_found", tr("map.missing"), 404);
}

export function readMods(raw: unknown, mode: Mode): string[] {
  const text = typeof raw === "string" ? raw.toUpperCase().replace(/[^A-Z]/g, "") : "";
  return sanitizeMods(text.match(/.{2}/g) ?? [], mode);
}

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

export function pressed(customId: string, discordId: string): { reply: () => Promise<Reply> } | { refused: string } {
  const [, key = "", ...rest] = customId.split(":");
  const session = sessions.get(key);
  if (!session || Date.now() - session.at > LIFE_MS) return { refused: say("expired") };
  if (session.owner !== discordId) return { refused: say("notYours") };
  session.at = Date.now();
  return { reply: async () => session.render(rest.join(":"), (arg) => `v:${key}:${arg}`) };
}

/** First, previous, next, last. */
export function pager(page: number, pages: number, id: (arg: string) => string): unknown[] {
  if (pages <= 1) return [];
  // The four targets can be the same page: their ids must still differ.
  const to = (name: string, target: number, sign: string) => button(id(`${target}.${name}`), "", { disabled: target === page || target < 0 || target >= pages, emoji: { name: sign } });
  return [row(to("a", 0, "⏮️"), to("b", page - 1, "◀️"), button(id("here"), `${page + 1} / ${pages}`, { disabled: true }), to("c", page + 1, "▶️"), to("d", pages - 1, "⏭️"))];
}

/** A list cut in pages. */
export async function pages<T>(asked: Asked, items: readonly T[], size: number, draw: (part: readonly T[], from: number) => Promise<Reply> | Reply): Promise<Reply> {
  const count = Math.max(1, Math.ceil(items.length / size));
  return live(asked, "0", async (arg, id) => {
    const page = Math.max(0, Math.min(count - 1, Number.parseInt(arg, 10) || 0));
    const reply = await draw(items.slice(page * size, (page + 1) * size), page * size);
    if (count > 1 && reply.embeds?.[0]) {
      const embed = reply.embeds[0];
      embed.footer = { ...embed.footer, text: [say("page", { page: page + 1, pages: count }), embed.footer?.text].filter(Boolean).join(" · ") };
    }
    return { ...reply, components: [...pager(page, count, id), ...(reply.components ?? [])] };
  });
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
