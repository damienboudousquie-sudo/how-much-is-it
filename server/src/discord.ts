import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { emptyRanges, isLang, parseInput, sanitizeMods, type DiscoverHit, type Lang, type MapStyle, type Mode } from "@osu-pp/shared";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { bindLang, tr } from "./locale";
import { getBeatmapset, pickBeatmap, searchBeatmaps } from "./osuApi";
import { publicPlayer } from "./players";
import { recommendFor } from "./recommend";
import { discover, lookup } from "./service";
import { clock } from "./summary";

/**
 * The Discord bot: /pp, /farm and /recommend. Discord calls this address for each command
 * (no program to keep connected). Off until DISCORD_APP_ID and DISCORD_PUBLIC_KEY are set;
 * DISCORD_BOT_TOKEN is only used to declare the commands. See DEPLOY.md.
 */

const API = "https://discord.com/api/v10";
const SITE = "https://how-much-is-it.com";
const PINK = 0xff66b3;

const appId = () => process.env.DISCORD_APP_ID?.trim() ?? "";
const publicKeyHex = () => process.env.DISCORD_PUBLIC_KEY?.trim() ?? "";

export function discordConfigured(): boolean {
  return /^\d{15,25}$/.test(appId()) && /^[0-9a-f]{64}$/i.test(publicKeyHex());
}

/** Page where anyone adds the bot to a server or to their own account. */
export function discordInvite(): string | null {
  return discordConfigured() ? `https://discord.com/oauth2/authorize?client_id=${appId()}` : null;
}

/* ---------- signature ---------- */

let key: { hex: string; value: KeyObject } | null = null;

function publicKey(): KeyObject {
  const hex = publicKeyHex();
  // Node wants the key wrapped in its standard envelope: a fixed prefix, then the 32 bytes.
  if (key?.hex !== hex) key = { hex, value: createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(hex, "hex")]), format: "der", type: "spki" }) };
  return key.value;
}

/** Only Discord can sign with the key pair of the application; old requests are not replayed. */
export function signedByDiscord(signature: string | undefined, timestamp: string | undefined, body: string, now = Date.now()): boolean {
  if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature) || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  try {
    return verify(null, Buffer.from(timestamp + body), publicKey(), Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}

/* ---------- commands ---------- */

const MODES = [
  { name: "osu!", value: "osu" },
  { name: "taiko", value: "taiko" },
  { name: "catch", value: "catch" },
  { name: "mania", value: "mania" },
];
const everywhere = { integration_types: [0, 1], contexts: [0, 1, 2] };
const fr = (text: string) => ({ fr: text });

/** What Discord shows while typing. */
export const COMMANDS = [
  {
    name: "pp",
    description: "How much pp a map gives",
    description_localizations: fr("Combien de pp donne une map"),
    ...everywhere,
    options: [
      { type: 3, name: "map", description: "osu! link, difficulty id or title", description_localizations: fr("Lien osu!, id de difficulté ou titre"), required: true, max_length: 200 },
      { type: 3, name: "mods", description: "Mods, like HDDT", description_localizations: fr("Mods, par exemple HDDT"), max_length: 16 },
      { type: 10, name: "accuracy", description: "Accuracy in %, 100 by default", description_localizations: fr("Précision en %, 100 par défaut"), min_value: 0, max_value: 100 },
      { type: 4, name: "misses", description: "Misses", description_localizations: fr("Nombre de miss"), min_value: 0, max_value: 5000 },
      { type: 4, name: "combo", description: "Best combo, full combo by default", description_localizations: fr("Meilleur combo, full combo par défaut"), min_value: 0, max_value: 50000 },
    ],
  },
  {
    name: "farm",
    description: "The easiest maps in a pp range",
    description_localizations: fr("Les maps les plus faciles dans une fourchette de pp"),
    ...everywhere,
    options: [
      { type: 4, name: "min", description: "Lowest pp (SS)", description_localizations: fr("pp minimum (SS)"), required: true, min_value: 0, max_value: 5000 },
      { type: 4, name: "max", description: "Highest pp (SS)", description_localizations: fr("pp maximum (SS)"), required: true, min_value: 1, max_value: 5000 },
      { type: 3, name: "mods", description: "Mods, like HDDT", description_localizations: fr("Mods, par exemple HDDT"), max_length: 16 },
      { type: 3, name: "type", description: "Kind of map (osu! only)", description_localizations: fr("Type de map (osu! seulement)"), choices: [{ name: "Jump", value: "jump" }, { name: "Stream", value: "stream" }, { name: "Hybrid", value: "hybrid" }] },
      { type: 3, name: "mode", description: "Game mode", description_localizations: fr("Mode de jeu"), choices: MODES },
    ],
  },
  {
    name: "recommend",
    description: "Maps picked from a player's top plays",
    description_localizations: fr("Des maps choisies d'après le top d'un joueur"),
    ...everywhere,
    options: [
      { type: 3, name: "player", description: "osu! name or profile link", description_localizations: fr("Pseudo osu! ou lien du profil"), required: true, max_length: 100 },
      { type: 3, name: "mode", description: "Game mode", description_localizations: fr("Mode de jeu"), choices: MODES },
    ],
  },
];

/** Declares the commands to Discord, only when they changed since the last time. */
export async function registerCommands(log: (message: string) => void): Promise<void> {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!discordConfigured() || !token) return;
  const body = JSON.stringify(COMMANDS);
  const stamp = createHash("sha256").update(`${appId()}|${body}`).digest("hex");
  const file = join(repoRoot, "cache", "discord-commands.txt");
  if ((await readFile(file, "utf8").catch(() => "")) === stamp) return;
  try {
    const response = await fetch(`${API}/applications/${appId()}/commands`, {
      method: "PUT",
      headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return log(`Discord refused the commands (HTTP ${response.status}). Check DISCORD_APP_ID and DISCORD_BOT_TOKEN.`);
    await mkdir(join(repoRoot, "cache"), { recursive: true });
    await writeFile(file, stamp);
    log("Discord commands declared.");
  } catch {
    log("Discord did not answer; the commands will be declared at the next start.");
  }
}

/* ---------- answers ---------- */

interface Embed {
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  thumbnail?: { url: string };
  author?: { name: string; url?: string; icon_url?: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string };
}

interface Reply {
  embeds?: Embed[];
  content?: string;
}

type Options = Record<string, string | number | undefined>;

const LOCALES: Record<string, Lang> = { "es-ES": "es", "es-419": "es", "pt-BR": "pt", "zh-CN": "zh", "zh-TW": "zh" };

export function langOf(locale: unknown): Lang {
  const value = typeof locale === "string" ? (LOCALES[locale] ?? locale.split("-")[0]) : "en";
  return isLang(value) ? value : "en";
}

/** Titles and names come from players: they must not be read as Discord formatting. */
export const plainText = (text: string) => text.replace(/[\\*_~`|>[\]()#]/g, (char) => `\\${char}`).replace(/@/g, "@\u200b");

function readMods(raw: unknown, mode: Mode): string[] {
  const text = typeof raw === "string" ? raw.toUpperCase().replace(/[^A-Z]/g, "") : "";
  return sanitizeMods(text.match(/.{2}/g) ?? [], mode);
}

const n = (value: number, digits = 0) => value.toLocaleString("en-US", { maximumFractionDigits: digits });
const thumb = (setId: number | null | undefined) => (setId ? { url: `https://assets.ppy.sh/beatmaps/${setId}/covers/list@2x.jpg` } : undefined);
const link = (id: number) => `${SITE}/b/${id}`;

async function findMap(raw: string): Promise<{ id: number; setId?: number; mode?: Mode }> {
  const parsed = parseInput(raw);
  if (parsed.kind === "beatmap") return { id: parsed.beatmapId, setId: parsed.beatmapsetId, mode: parsed.modeHint };
  if (parsed.kind === "beatmapset") return { id: pickBeatmap(await getBeatmapset(parsed.beatmapsetId)).id, setId: parsed.beatmapsetId };
  if (parsed.kind === "query" && parsed.query.trim().length >= 2) {
    const [hit] = await searchBeatmaps(parsed.query);
    if (hit?.beatmaps[0]) return { id: hit.beatmaps[0].id, setId: hit.beatmapsetId };
  }
  throw new AppError("not_found", tr("map.missing"), 404);
}

async function answerPp(options: Options): Promise<Reply> {
  const found = await findMap(String(options.map ?? ""));
  const misses = Number(options.misses ?? 0);
  const accuracy = Number(options.accuracy ?? (misses > 0 ? 98 : 100));
  const combo = options.combo != null ? Number(options.combo) : null;
  const mods = readMods(options.mods, found.mode ?? "osu");
  const data = await lookup({ beatmapId: found.id, beatmapsetId: found.setId, mods, clockRate: null, accuracy, misses, combo });
  const { meta, stats, score, curve } = data;
  const simple = accuracy === 100 && misses === 0 && combo == null;
  return {
    embeds: [
      {
        color: PINK,
        title: `${meta.artist} - ${meta.title} [${meta.version}]`.slice(0, 250),
        url: link(meta.beatmapId),
        thumbnail: thumb(meta.beatmapsetId),
        description: `**${n(score.pp, 1)}pp**${mods.length ? ` · +${mods.join("")}` : ""}${simple ? " · SS" : ` · ${n(accuracy, 2)}% · ${score.combo}/${stats.maxCombo}x · ${misses} miss`}`,
        fields: [
          { name: tr("discord.fullCombo"), value: curve.map((point) => `${point.accuracy}%: **${n(point.pp)}pp**`).join("\n"), inline: true },
          { name: tr("discord.map"), value: `${stats.stars.toFixed(2)}★ · ${clock(stats.lengthSeconds)}\n${n(stats.bpm)} BPM${stats.ar != null ? ` · AR ${n(stats.ar, 1)}` : ""}\n${plainText(meta.creator)}`, inline: true },
        ],
        footer: { text: "how-much-is-it.com" },
      },
    ],
  };
}

function hitLine(hit: DiscoverHit, extra: string): string {
  const mods = hit.mods.length ? ` +${hit.mods.join("")}` : "";
  return `[${plainText(`${hit.title} [${hit.version}]`.slice(0, 120))}](${link(hit.beatmapId)})${mods}\n**${n(hit.pp)}pp** · ${hit.stars.toFixed(2)}★ · ${hit.lengthSeconds ? clock(hit.lengthSeconds) : "?"} · ${extra}`;
}

async function answerFarm(options: Options): Promise<Reply> {
  const mode = (options.mode as Mode | undefined) ?? "osu";
  const [low, high] = [Number(options.min ?? 0), Number(options.max ?? 0)].sort((a, b) => a - b) as [number, number];
  const mods = readMods(options.mods, mode);
  const wanted = new Set(mods.map((mod) => (mod === "NC" ? "DT" : mod)));
  const filters = { EZ: "off", HD: "off", HR: "off", DT: "off", HT: "off", FL: "off" } as Record<"EZ" | "HD" | "HR" | "DT" | "HT" | "FL", "off" | "on" | "any">;
  for (const mod of Object.keys(filters) as (keyof typeof filters)[]) if (wanted.has(mod)) filters[mod] = "on";
  const styles = mode === "osu" && typeof options.type === "string" ? [options.type as Exclude<MapStyle, "any">] : [];
  const answer = await discover({ query: "", mode, styles, mods: filters, ppMin: low, ppMax: high, offset: 0, sort: [{ key: "farm", dir: "desc" }], ranges: emptyRanges() });
  const label = `${low}–${high}pp${mods.length ? ` +${mods.join("")}` : ""}${styles.length ? ` · ${styles[0]}` : ""}`;
  if (answer.results.length === 0) return { content: tr("discord.noMaps") };
  const query = new URLSearchParams({ pp: `${low}-${high}`, ...(mods.length ? { mods: (Object.keys(filters) as (keyof typeof filters)[]).filter((mod) => filters[mod] === "on").join("") } : {}), ...(styles.length ? { type: styles[0]! } : {}) });
  return {
    embeds: [
      {
        color: PINK,
        title: tr("discord.farmTitle", { range: label }).slice(0, 250),
        url: `${SITE}/maps/${mode}?${query}`,
        thumbnail: thumb(answer.results[0]!.beatmapsetId),
        description: answer.results.slice(0, 8).map((hit) => hitLine(hit, `Farm ${hit.farm}`)).join("\n\n").slice(0, 4000),
        footer: { text: "how-much-is-it.com" },
      },
    ],
  };
}

async function answerRecommend(options: Options): Promise<Reply> {
  const raw = String(options.player ?? "");
  const parsed = parseInput(raw);
  const account = await publicPlayer(parsed.kind === "user" ? parsed.user : raw, options.mode as Mode | undefined);
  const answer = await recommendFor(account, new Set(), 16);
  if (answer.results.length === 0) return { content: tr("discord.noMaps") };
  const player = account.profile;
  return {
    embeds: [
      {
        color: PINK,
        author: { name: `${player.username} · ${n(player.pp ?? 0)}pp`, url: `${SITE}/u/${player.id}`, icon_url: `https://a.ppy.sh/${player.id}` },
        title: tr("discord.recommendTitle"),
        url: `${SITE}/u/${player.id}`,
        thumbnail: thumb(answer.results[0]!.beatmapsetId),
        description: answer.results.slice(0, 8).map((hit) => hitLine(hit, `+${n(hit.gain, 1)}pp`)).join("\n\n").slice(0, 4000),
        footer: { text: "how-much-is-it.com" },
      },
    ],
  };
}

interface Interaction {
  type?: number;
  token?: string;
  locale?: string;
  data?: { name?: string; options?: { name: string; value?: string | number }[] };
}

async function answerFor(interaction: Interaction): Promise<Reply> {
  const options: Options = Object.fromEntries((interaction.data?.options ?? []).map((option) => [option.name, option.value]));
  if (interaction.data?.name === "pp") return answerPp(options);
  if (interaction.data?.name === "farm") return answerFarm(options);
  if (interaction.data?.name === "recommend") return answerRecommend(options);
  throw new AppError("not_found", "Unknown command.", 404);
}

/** Works out the answer, then puts it in place of "thinking…" (Discord allows 15 minutes). */
export async function finish(interaction: Interaction): Promise<void> {
  bindLang(langOf(interaction.locale));
  let reply: Reply;
  try {
    reply = await answerFor(interaction);
  } catch (error) {
    reply = { content: error instanceof AppError ? error.message : tr("internal") };
  }
  await fetch(`${API}/webhooks/${appId()}/${interaction.token}/messages/@original`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...reply, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);
}

export function registerDiscord(app: FastifyInstance): void {
  void app.register(async (scope) => {
    // The signature covers the exact bytes received: the body is kept as text here.
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 64 * 1024 }, (_request, body, done) => done(null, body));
    scope.post("/api/discord", async (request, reply) => {
      const body = typeof request.body === "string" ? request.body : "";
      const signature = request.headers["x-signature-ed25519"];
      const timestamp = request.headers["x-signature-timestamp"];
      if (!discordConfigured() || !signedByDiscord(typeof signature === "string" ? signature : undefined, typeof timestamp === "string" ? timestamp : undefined, body)) {
        return reply.code(401).send({ error: { code: "invalid", message: "Bad signature." } });
      }
      let interaction: Interaction;
      try {
        interaction = JSON.parse(body) as Interaction;
      } catch {
        return reply.code(400).send({ error: { code: "invalid", message: "Bad request." } });
      }
      if (interaction.type === 1) return { type: 1 };
      if (interaction.type !== 2 || typeof interaction.token !== "string" || !/^[\w.-]{10,400}$/.test(interaction.token)) return reply.code(400).send({ error: { code: "invalid", message: "Bad request." } });
      void finish(interaction).catch((error: unknown) => request.log.warn({ err: error }, "discord answer failed"));
      return { type: 5 };
    });
  });
}
