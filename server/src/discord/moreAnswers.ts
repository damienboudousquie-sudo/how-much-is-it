import { isLang } from "@osu-pp/shared";
import { currentLang } from "../locale";
import { AppError } from "../errors";
import { popularIds } from "../neighbors";
import { appGet } from "../osuApi";
import { publicPlayer } from "../players";
import { mapSummary, type MapSummary } from "../summary";
import { COMMANDS, describe, GROUPS, type Group } from "./commands";
import { emoji, emojiPart } from "./emojis";
import { banner, button, colourOf, column, dots, fixed, flag, live, linkButton, mapName, link as linkTo, mapUrl, n, plainText, playerHeader, playerName, pp, PINK, row, SITE, starsText, type Asked, type Reply } from "./kit";
import { forgetLangs, LANG_NAMES, setLang } from "./langs";
import { dropLink, setLink } from "./links";
import { say } from "./texts";

/** /link, /unlink, /lang, /matchcost, /higherlower, /roll and /help. */

export async function link(asked: Asked): Promise<Reply> {
  const account = await publicPlayer(playerName(asked));
  await setLink(asked.discordId, account.profile.id, account.profile.username, asked.guild);
  return { embeds: [{ color: PINK, author: playerHeader(account), description: say("linked", { name: plainText(account.profile.username) }) }] };
}

export async function unlink(asked: Asked): Promise<Reply> {
  await dropLink(asked.discordId);
  await forgetLangs([asked.discordId]);
  return { embeds: [{ color: PINK, description: say("unlinked") }] };
}

/** The language of the answers: for the person, or for a whole server when they manage it. */
export async function lang(asked: Asked): Promise<Reply> {
  const wanted = asked.options.language;
  if (!isLang(wanted)) throw new AppError("invalid", Object.values(LANG_NAMES).join(", "), 400);
  const all = asked.options.server === true;
  if (all && !asked.guild) throw new AppError("invalid", say("serverOnly"), 400);
  if (all && !asked.manages) throw new AppError("invalid", say("needManage"), 403);
  await setLang(all ? asked.guild! : asked.discordId, wanted);
  return { embeds: [{ color: PINK, description: say(all ? "langServer" : "langSet", { lang: LANG_NAMES[wanted] }, wanted) }] };
}

/* ---------- match costs ---------- */

interface MatchEvent {
  id: number;
  game?: { end_time?: string | null; scores?: { user_id: number; score?: number; total_score?: number; passed?: boolean }[] };
}
interface MatchPage {
  match?: { id: number; name?: string };
  events?: MatchEvent[];
  users?: { id: number; username: string; country_code?: string }[];
  first_event_id?: number;
}

/**
 * Each player's scores against the average of each map they played, then a small bonus for
 * those who played more of the match: 1 is an average player who played everything.
 */
export function matchCosts(games: { user: number; score: number }[][]): { user: number; cost: number; played: number }[] {
  const shares = new Map<number, number[]>();
  for (const game of games) {
    const real = game.filter((item) => item.score > 0);
    if (real.length < 2) continue;
    const average = real.reduce((sum, item) => sum + item.score, 0) / real.length;
    for (const item of real) shares.set(item.user, [...(shares.get(item.user) ?? []), item.score / average]);
  }
  const counted = games.filter((game) => game.filter((item) => item.score > 0).length >= 2).length;
  return [...shares]
    .map(([user, list]) => ({ user, played: list.length, cost: (list.reduce((sum, value) => sum + value, 0) / list.length) * (list.length / counted) ** (1 / 3) }))
    .sort((a, b) => b.cost - a.cost);
}

export async function matchCost(asked: Asked): Promise<Reply> {
  const id = Number(String(asked.options.match ?? "").match(/(\d{4,12})\/?$/)?.[1] ?? String(asked.options.match ?? "").match(/matches\/(\d+)/)?.[1]);
  if (!Number.isInteger(id) || id <= 0) throw new AppError("invalid", say("matchNone"), 400);
  const users = new Map<number, { name: string; country: string }>();
  let events: MatchEvent[] = [];
  let name = `#${id}`;
  let before: number | undefined;
  // Long matches come in several pages, newest first.
  for (let page = 0; page < 12; page++) {
    const json = (await appGet(`/matches/${id}?limit=101${before ? `&before=${before}` : ""}`, undefined, true).catch((error: unknown) => {
      if (error instanceof AppError && error.code === "not_found") throw new AppError("not_found", say("matchNone"), 404);
      throw error;
    })) as MatchPage;
    name = json.match?.name ?? name;
    for (const user of json.users ?? []) users.set(user.id, { name: user.username, country: user.country_code ?? "" });
    const part = json.events ?? [];
    events = [...part, ...events];
    const oldest = part[0]?.id;
    if (!oldest || oldest <= (json.first_event_id ?? 0)) break;
    before = oldest;
  }
  const games = events
    .filter((event) => event.game?.end_time)
    .map((event) => (event.game!.scores ?? []).map((item) => ({ user: item.user_id, score: item.total_score ?? item.score ?? 0 })))
    .filter((game) => game.length > 0)
    .slice(Number(asked.options.warmups ?? 0));
  const costs = matchCosts(games);
  if (costs.length === 0) return { embeds: [{ color: PINK, description: say("matchNone") }] };
  const shown = costs.slice(0, 24);
  const places = column(shown.map((_, i) => `#${i + 1}`));
  const values = column(shown.map((item) => fixed(item.cost)));
  const played = column(shown.map((item) => `${item.played}/${games.length}`));
  return {
    embeds: [
      {
        color: PINK,
        title: `${say("matchTitle")} • ${name}`.slice(0, 250),
        url: `https://osu.ppy.sh/community/matches/${id}`,
        description: shown.map((item, i) => `${places[i]} ${values[i]} ${played[i]} ${flag(users.get(item.user)?.country)} ${linkTo(users.get(item.user)?.name ?? `${item.user}`, `${SITE}/u/${item.user}`)}`).join("\n"),
        footer: { text: say("matchNote", { games: games.length }) },
      },
    ],
  };
}

/* ---------- higher or lower ---------- */

const nomod = (map: MapSummary) => map.pp.find((cell) => cell.combo === "NM")?.pp ?? 0;
const nameOf = (map: MapSummary) => plainText(mapName(map, 60));

async function drawMap(pool: readonly number[], not: MapSummary | null): Promise<MapSummary> {
  for (let i = 0; i < 12; i++) {
    const id = pool[Math.floor(Math.random() * pool.length)]!;
    if (id === not?.id) continue;
    const map = await mapSummary(id).catch(() => null);
    // Two maps too close would be a coin toss.
    if (map && nomod(map) > 20 && (!not || Math.abs(nomod(map) - nomod(not)) > nomod(not) * 0.04)) return map;
  }
  throw new AppError("unavailable", say("noScores"), 502);
}

export async function higherLower(asked: Asked): Promise<Reply> {
  const pool = popularIds(1200).filter((item) => item.mode === "osu").map((item) => item.id);
  if (pool.length < 20) throw new AppError("unavailable", say("noScores"), 502);
  let left = await drawMap(pool, null);
  let right = await drawMap(pool, left);
  let streak = 0;
  let note = "";
  let over = false;
  const board = (id: (arg: string) => string): Reply => ({
    embeds: [
      { color: colourOf(left.stars), title: `${left.artist} - ${left.title} [${left.version}]`.slice(0, 250), url: mapUrl(left.id), description: dots(starsText(left.stars), `**${pp(nomod(left))}**`), image: banner(left.setId) },
      {
        color: colourOf(right.stars),
        author: { name: say("gameTitle") },
        title: `${right.artist} - ${right.title} [${right.version}]`.slice(0, 250),
        url: mapUrl(right.id),
        description: over ? note : `${note ? `${note}\n` : ""}${starsText(right.stars)}\n${say("gameAsk", { map: nameOf(right) })}`,
        image: banner(right.setId),
        footer: { text: say("streak", { n: streak }) },
      },
    ],
    components: [over ? row(button(id("again"), say("again"), { style: 1 })) : row(button(id("more"), say("more"), { style: 3 }), button(id("less"), say("less"), { style: 4 }))],
  });
  return live(asked, "start", async (arg, id) => {
    if (arg === "again" && over) {
      left = await drawMap(pool, null);
      right = await drawMap(pool, left);
      [streak, note, over] = [0, "", false];
    } else if ((arg === "more" || arg === "less") && !over) {
      const good = nomod(right) > nomod(left) === (arg === "more");
      if (good) {
        streak += 1;
        note = `✅ ${say("gameWon", { map: nameOf(right), pp: `**${pp(nomod(right))}**` })}`;
        left = right;
        right = await drawMap(pool, left);
      } else {
        over = true;
        note = `❌ ${say("gameLost", { map: nameOf(right), pp: `**${pp(nomod(right))}**`, n: streak })}`;
      }
    }
    return board(id);
  });
}

export function roll(asked: Asked): Reply {
  const max = Math.max(2, Number(asked.options.max ?? 100));
  return { embeds: [{ color: PINK, description: `🎲 ${say("rolled", { user: `<@${asked.discordId}>`, n: n(1 + Math.floor(Math.random() * max)), max: n(max) })}` }] };
}

/* ---------- help ---------- */

const GROUP_LIST: { key: Group; icon: string; plain: string }[] = [
  { key: "groupScores", icon: "gradeS", plain: "🏅" },
  { key: "groupPlayers", icon: "rank", plain: "👤" },
  { key: "groupMaps", icon: "pp", plain: "🗺️" },
  { key: "groupMore", icon: "how", plain: "🎲" },
];

export const commandNames = COMMANDS.map((item) => item.name);

/** One line per command of a group, or everything about one command. Works without the message it came from. */
export function help(chosen?: string, invite?: string | null): Reply {
  const lang = currentLang();
  const group = GROUP_LIST.find((item) => item.key === chosen);
  const one = COMMANDS.find((item) => item.name === chosen?.replace(/^\//, "").trim().toLowerCase());
  const inGroup = group ? COMMANDS.filter((item) => GROUPS.get(item.name) === group.key) : [];
  const names = column(inGroup.map((item) => `/${item.name}`), true);
  const optionNames = column(one?.options?.map((item) => item.name) ?? [], true);
  const menu = row({
    type: 3,
    custom_id: "help",
    placeholder: say("helpPick"),
    options: GROUP_LIST.map((item) => ({ label: say(item.key), value: item.key, emoji: emojiPart(item.icon) ?? { name: item.plain }, default: item.key === (group?.key ?? (one ? GROUPS.get(one.name) : undefined)) })),
  });
  const links = row(linkButton(say("openSite"), SITE, "how"), ...(invite ? [linkButton(say("addBot"), invite)] : []));
  const embed = one
    ? {
        color: PINK,
        title: `/${one.name}`,
        description: describe(one, lang),
        fields: one.options?.length ? [{ name: say("helpOptions"), value: one.options.map((item, i) => `${optionNames[i]} ${describe(item, lang)}${(item as { required?: boolean }).required ? ` *(${say("required")})*` : ""}`).join("\n") }] : [],
      }
    : {
        color: PINK,
        title: `${emoji("how")} how much is it ?`.trim(),
        description: group
          ? inGroup.map((item, i) => `${names[i]} ${describe(item, lang)}`).join("\n")
          : say("helpIntro"),
        fields: group ? [] : GROUP_LIST.map((item) => ({ name: `${emoji(item.icon).startsWith("<") ? emoji(item.icon) : item.plain} ${say(item.key)}`, value: COMMANDS.filter((entry) => GROUPS.get(entry.name) === item.key).map((entry) => `\`/${entry.name}\``).join(" ") })),
      };
  return { embeds: [embed], components: [menu, links] };
}
