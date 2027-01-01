import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { InputError } from "@osu-pp/shared";
import { repoRoot } from "../env";
import { AppError } from "../errors";
import { rateKey, visitorOf } from "../cloudflare";
import { allowed, usedUp } from "../limits";
import { bindLang, tr } from "../locale";
import { COMMANDS } from "./commands";
import { uploadEmojis } from "./emojis";
import { cut, cutLines, linkText, PINK, pressed, type Asked, type Options, type Reply } from "./kit";
import { langFor } from "./langs";
import { used } from "./links";
import { chooseMap, picksAsked, picksFor } from "./mapChoice";
import { attributesWith, farm, map, popular, recommend, search, simulate } from "./mapAnswers";
import { commandNames, help, higherLower, lang, link, matchCost, roll, unlink } from "./moreAnswers";
import { avatar, bws, card, compare, graph, mostPlayed, profile, ranking, reach, server, whatIf } from "./playerAnswers";
import { firsts, leaderboard, nochoke, pinned, recent, score, top } from "./scoreAnswers";
import { say } from "./texts";
import { countHere } from "../stats";

/**
 * The Discord bot. Discord calls this address for each command, button and suggestion (no
 * program to keep connected). Off until DISCORD_APP_ID and DISCORD_PUBLIC_KEY are set;
 * DISCORD_BOT_TOKEN is only used to declare the commands and the emojis. See DEPLOY.md.
 */

export { COMMANDS } from "./commands";
export { plainText } from "./kit";

const API = "https://discord.com/api/v10";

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

/* ---------- at start ---------- */

/** Declares the commands to Discord, only when they changed since the last time. */
async function declare(token: string, log: (message: string) => void): Promise<void> {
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
    if (!response.ok) {
      const why = (await response.text().catch(() => "")).slice(0, 400);
      return log(`Discord refused the commands (HTTP ${response.status}). Check DISCORD_APP_ID and DISCORD_BOT_TOKEN. ${why}`);
    }
    await mkdir(join(repoRoot, "cache"), { recursive: true });
    await writeFile(file, stamp);
    log("Discord commands declared.");
  } catch {
    log("Discord did not answer; the commands will be declared at the next start.");
  }
}

export async function registerCommands(log: (message: string) => void): Promise<void> {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!discordConfigured() || !token) return;
  await declare(token, log);
  await uploadEmojis(appId(), token, log);
}

/* ---------- answers ---------- */

const ANSWERS: Record<string, (asked: Asked) => Promise<Reply> | Reply> = {
  recent, top, score, leaderboard, nochoke, firsts, pinned,
  profile, card, compare, graph, mostplayed: mostPlayed, whatif: whatIf, rank: reach, bws, ranking, server, avatar,
  map, pp: simulate, farm, recommend, popular, search, attributes: attributesWith,
  link, unlink, lang, matchcost: matchCost, higherlower: higherLower, roll,
  help: (asked) => help(typeof asked.options.command === "string" ? asked.options.command : undefined, discordInvite()),
};
/** Shown to the person alone. */
const PRIVATE = new Set(["link", "unlink", "lang"]);
const HIDDEN = 64;

interface Option {
  name: string;
  value?: string | number | boolean;
  focused?: boolean;
}

export interface Interaction {
  type?: number;
  id?: string;
  token?: string;
  guild_id?: string;
  channel_id?: string;
  channel?: { id?: string };
  member?: { user?: { id?: string }; permissions?: string };
  user?: { id?: string };
  data?: { name?: string; options?: Option[]; custom_id?: string; values?: string[] };
}

const digits = (value: unknown): string | undefined => (typeof value === "string" && /^\d{5,25}$/.test(value) ? value : undefined);
const whoAsked = (interaction: Interaction): string => digits(interaction.member?.user?.id) ?? digits(interaction.user?.id) ?? "0";

/** "Manage Server", among the permissions Discord gives with each command. */
const manages = (interaction: Interaction): boolean => /^\d{1,40}$/.test(interaction.member?.permissions ?? "") && (BigInt(interaction.member!.permissions!) & 0x20n) !== 0n;
/** English, unless /lang said otherwise: for them, or for the server. */
const speak = (interaction: Interaction): void => bindLang(langFor(whoAsked(interaction), digits(interaction.guild_id)));

const problem = (error: unknown): Reply => ({ embeds: [{ color: PINK, description: `⚠️ ${error instanceof AppError ? error.message : error instanceof InputError ? tr(error.message) : tr("internal")}` }] });

async function answerFor(interaction: Interaction): Promise<Reply> {
  const answer = ANSWERS[interaction.data?.name ?? ""];
  if (!answer) throw new AppError("not_found", "Unknown command.", 404);
  const options: Options = Object.fromEntries((interaction.data?.options ?? []).map((option) => [option.name, option.value]));
  const asked: Asked = { discordId: whoAsked(interaction), channel: digits(interaction.channel_id) ?? digits(interaction.channel?.id) ?? whoAsked(interaction), guild: digits(interaction.guild_id), manages: manages(interaction), options };
  // A title instead of a link: which mapper, which difficulty?
  const picks = await picksAsked(asked);
  const forMap = (id: number) => answer({ ...asked, options: { ...options, map: String(id) } });
  if (picks && picks.length > 1) return chooseMap(asked, picks, forMap);
  return picks?.[0] ? forMap(picks[0].id) : answer(asked);
}

/** What Discord accepts, whatever ends up in a title. */
function tidy(reply: Reply): Omit<Reply, "file"> {
  const { file: _file, ...rest } = reply;
  return {
    ...rest,
    embeds: (rest.embeds ?? []).map((embed) => ({
      ...embed,
      ...(embed.title ? { title: cut(embed.title.replace(/[*_~`|]/g, "\\$&"), 256) } : {}),
      ...(embed.description ? { description: cutLines(embed.description, 4000) } : {}),
      ...(embed.fields ? { fields: embed.fields.filter((field) => field.name && field.value).slice(0, 25).map((field) => ({ ...field, name: cut(field.name, 256), value: cutLines(field.value, 1024) })) } : {}),
    })),
  };
}

/** Puts the answer in place of "thinking…", or of the message whose button was pressed. */
async function send(token: string, reply: Reply): Promise<Response> {
  const payload = JSON.stringify({ content: "", components: [], ...tidy(reply), allowed_mentions: { parse: [] }, attachments: reply.file ? [{ id: 0, filename: reply.file.name }] : [] });
  let body: BodyInit = payload;
  if (reply.file) {
    const form = new FormData();
    form.set("payload_json", payload);
    form.set("files[0]", new Blob([new Uint8Array(reply.file.data)], { type: "image/png" }), reply.file.name);
    body = form;
  }
  return fetch(`${API}/webhooks/${appId()}/${token}/messages/@original`, {
    method: "PATCH",
    ...(reply.file ? {} : { headers: { "content-type": "application/json" } }),
    body,
    signal: AbortSignal.timeout(20_000),
  });
}

/** Works out the answer, then sends it (Discord allows 15 minutes). */
export async function finish(interaction: Interaction, work: () => Promise<Reply> = () => answerFor(interaction), warn: (message: string) => void = () => undefined): Promise<void> {
  speak(interaction);
  let reply: Reply;
  try {
    reply = await work();
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof InputError)) warn(`discord /${interaction.data?.name ?? interaction.data?.custom_id}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    reply = problem(error);
  }
  const sent = await send(interaction.token!, reply).catch(() => null);
  if (sent && !sent.ok) {
    warn(`discord refused an answer (HTTP ${sent.status}): ${(await sent.text().catch(() => "")).slice(0, 600)}`);
    await send(interaction.token!, problem(null)).catch(() => undefined);
  }
}

/* ---------- pace ---------- */

const PACE = { max: 12, perMs: 30_000 };
const asks = new Map<string, { from: number; count: number }>();

/** A dozen commands or buttons per half minute and person: far more than anyone needs. */
export function tooFast(id: string, now = Date.now()): boolean {
  const window = asks.get(id);
  if (!window || now - window.from > PACE.perMs) {
    asks.set(id, { from: now, count: 1 });
    if (asks.size > 5000) for (const [old, item] of asks) if (now - item.from > PACE.perMs) asks.delete(old);
    return false;
  }
  window.count += 1;
  return window.count > PACE.max;
}

/* ---------- suggestions while typing ---------- */

async function suggestions(interaction: Interaction): Promise<{ name: string; value: string }[]> {
  const typed = interaction.data?.options?.find((option) => option.focused);
  const text = String(typed?.value ?? "").trim();
  if (typed?.name === "command") return commandNames.filter((name) => name.includes(text.replace(/^\//, "").toLowerCase())).slice(0, 25).map((name) => ({ name: `/${name}`, value: name }));
  if (typed?.name !== "map" || text.length < 3 || /^\d+$/.test(text) || /^https?:/i.test(text)) return [];
  const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("late")), 2200));
  const picks = await Promise.race([picksFor(text), late]).catch(() => []);
  return picks.map((item) => ({ name: cut(`${linkText(item.title, 42)} [${linkText(item.version, 26)}] • ${item.creator} • ${item.stars.toFixed(1)}★`, 100), value: String(item.id) }));
}

export function registerDiscord(app: FastifyInstance): void {
  void app.register(async (scope) => {
    // The signature covers the exact bytes received: the body is kept as text here.
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 256 * 1024 }, (_request, body, done) => done(null, body));
    scope.post("/api/discord", async (request, reply) => {
      const bad = () => reply.code(400).send({ error: { code: "invalid", message: "Bad request." } });
      const body = typeof request.body === "string" ? request.body : "";
      // Whoever keeps sending unsigned requests is turned away before the signature is even checked.
      const who = rateKey(visitorOf(request).ip);
      if (usedUp(who, "unsigned")) return reply.code(429).header("retry-after", "60").send({ error: { code: "rate_limited", message: "Too many requests." } });
      const signature = request.headers["x-signature-ed25519"];
      const timestamp = request.headers["x-signature-timestamp"];
      if (!discordConfigured() || !signedByDiscord(typeof signature === "string" ? signature : undefined, typeof timestamp === "string" ? timestamp : undefined, body)) {
        allowed(who, "unsigned");
        return reply.code(401).send({ error: { code: "invalid", message: "Bad signature." } });
      }
      let interaction: Interaction;
      try {
        interaction = JSON.parse(body) as Interaction;
      } catch {
        return bad();
      }
      if (interaction.type === 1) return { type: 1 };
      if (typeof interaction.token !== "string" || !/^[\w.-]{10,1000}$/.test(interaction.token)) return bad();
      speak(interaction);
      const warn = (message: string) => request.log.warn(message);
      const id = whoAsked(interaction);
      const whisper = (content: string) => ({ type: 4, data: { content, flags: HIDDEN, allowed_mentions: { parse: [] } } });

      if (interaction.type === 4) return { type: 8, data: { choices: await suggestions(interaction).catch(() => []) } };
      if (interaction.type === 2) {
        if (tooFast(id)) return whisper(say("slow"));
        used(id);
        void countHere("bot", interaction.data?.name ?? "?").catch(() => undefined);
        void finish(interaction, undefined, warn);
        return { type: 5, ...(PRIVATE.has(interaction.data?.name ?? "") ? { data: { flags: HIDDEN } } : {}) };
      }
      if (interaction.type === 3) {
        const name = interaction.data?.custom_id ?? "";
        // The help menu needs nothing kept from before: it works on old messages too.
        if (name === "help") return { type: 7, data: { ...tidy(help(interaction.data?.values?.[0], discordInvite())), allowed_mentions: { parse: [] } } };
        if (!name.startsWith("v:")) return bad();
        if (tooFast(id)) return whisper(say("slow"));
        const press = pressed(name, id, interaction.data?.values?.[0]);
        if ("refused" in press) return whisper(press.refused);
        void finish(interaction, press.reply, warn);
        return { type: 6 };
      }
      return bad();
    });
  });
}
