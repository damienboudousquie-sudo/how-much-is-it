import type { Mode } from "@osu-pp/shared";
import { AppError } from "../errors";
import { rankForPp } from "../osuApi";
import { emoji, gradeEmoji } from "./emojis";
import { colourOf, cover, attributes, button, each, feltFigures, fixed, flag, hitLine, live, linkButton, link, listRow, comboOf, missText, mapLink, mapUrl, n, pages, plainText, playRow, player, playerHeader, playerUrl, pp, PINK, readMods, rememberMap, row, shownMods, signed, starsText, whichMap, when, type Asked, type Embed, type Reply } from "./kit";
import { linkOf } from "./links";
import { fcAccuracy, mapLeaderboard, playerScores, scoresOnMap, weighted, worthOf, type Play, type ScoreList, type Worth } from "./scores";
import { say } from "./texts";

/** /recent, /top, /score, /leaderboard, /nochoke, /firsts and /pinned. */

const quiet = (play: Play): Promise<Worth | null> => worthOf(play).catch(() => null);
const none = (text = say("noScores")): Reply => ({ embeds: [{ color: PINK, description: text }] });

/** A score in full: what it is worth, its judgements, its map. */
function scoreEmbed(play: Play, worth: Worth | null, header: Embed["author"], notes: string[]): Embed {
  const value = worth?.pp ?? play.pp ?? 0;
  const lines = [
    `${gradeEmoji(play.grade)} ${shownMods(play.mods)}${play.rate && ![0.75, 1.5].includes(play.rate) ? ` ${n(play.rate, 2)}×` : ""} **${fixed(play.accuracy)} %** · ${n(play.score)}${play.at ? ` · ${when(play.at)}` : ""}`,
    `## ${pp(value, 1)}${worth && worth.ss > value + 0.05 ? ` / ${pp(worth.ss)}` : ""}`,
    `${hitLine(play)}  ${emoji("combo")} **${n(play.combo)}x**${worth ? ` / ${n(worth.maxCombo)}x` : ""}`,
  ];
  if (worth && !play.passed) lines.push(`${gradeEmoji("F")} ${say("failedAt", { pct: Math.floor(worth.share * 100) })}`);
  if (worth && (worth.choke || !play.passed) && worth.fc > value + 0.5) lines.push(`${emoji("up")} ${say("ifFc", { pp: `**${pp(worth.fc, 1)}**`, acc: fixed(fcAccuracy(play)) })}`);
  return {
    color: colourOf(worth?.stars ?? play.stars),
    author: header,
    title: `${play.artist} - ${play.title} [${play.version}]`.slice(0, 250),
    url: mapUrl(play.mapId),
    thumbnail: cover(play.setId),
    description: lines.join("\n"),
    fields: [{ name: say("mappedBy", { name: play.creator }).slice(0, 250), value: `${starsText(worth?.stars ?? play.stars)}  ${feltFigures(play, worth)}${worth ? `\n${attributes(worth)}` : ""}` }],
    footer: { text: [...notes, "how-much-is-it.com"].filter(Boolean).join(" · ") },
  };
}

export async function recent(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const list = await playerScores(account.profile.id, account.mode, "recent", { fails: asked.options.passes !== true, limit: 50 });
  if (list.length === 0) return none(say("noRecent", { name: `**${plainText(account.profile.username)}**` }));
  const start = Math.min(list.length, Math.max(1, Number(asked.options.index ?? 1))) - 1;
  return live(asked, String(start), async (arg, id) => {
    const at = Math.max(0, Math.min(list.length - 1, Number.parseInt(arg, 10) || 0));
    const play = list[at]!;
    rememberMap(asked, play.mapId);
    // How many times in a row the map was started, this play included.
    let tries = 1;
    while (list[at + tries]?.mapId === play.mapId) tries += 1;
    const worth = await quiet(play);
    return {
      embeds: [scoreEmbed(play, worth, playerHeader(account), [say("recent"), tries > 1 ? say("tries", { n: tries }) : ""])],
      components: [
        row(
          button(id(`${at - 1}`), "", { disabled: at === 0, emoji: { name: "◀️" } }),
          button(id("here"), `${at + 1} / ${list.length}`, { disabled: true }),
          button(id(`${at + 1}`), "", { disabled: at === list.length - 1, emoji: { name: "▶️" } }),
          linkButton(say("mapButton"), mapUrl(play.mapId), "pp"),
          linkButton(say("playerButton"), playerUrl(account.profile.id, account.mode), "how"),
        ),
      ],
    };
  });
}

const SORTS: Record<string, (a: Play, b: Play) => number> = {
  pp: (a, b) => (b.pp ?? 0) - (a.pp ?? 0),
  date: (a, b) => b.at - a.at,
  accuracy: (a, b) => b.accuracy - a.accuracy,
  combo: (a, b) => b.combo - a.combo,
  misses: (a, b) => b.misses - a.misses,
  stars: (a, b) => b.stars - a.stars,
  length: (a, b) => b.length - a.length,
};

async function scoreList(asked: Asked, kind: Exclude<ScoreList, "recent">, title: string): Promise<Reply> {
  const account = await player(asked);
  const all = await playerScores(account.profile.id, account.mode, kind);
  let list = all.map((play, i) => ({ play, place: i + 1 }));
  const { mods, search, sort, reverse } = asked.options;
  if (typeof mods === "string" && mods) {
    const wanted = readMods(mods, account.mode);
    const plain = (play: Play) => play.mods.filter((mod) => mod !== "CL").map((mod) => (mod === "NC" ? "DT" : mod));
    const need = wanted.map((mod) => (mod === "NC" ? "DT" : mod));
    list = list.filter(({ play }) => (/^nm$/i.test(mods) ? plain(play).length === 0 : need.every((mod) => plain(play).includes(mod))));
  }
  if (typeof search === "string" && search.trim()) {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    list = list.filter(({ play }) => words.every((word) => `${play.title} ${play.artist} ${play.creator} ${play.version}`.toLowerCase().includes(word)));
  }
  if (typeof sort === "string" && SORTS[sort]) list.sort((a, b) => SORTS[sort]!(a.play, b.play));
  if (reverse === true) list.reverse();
  if (list.length === 0) return none();
  return pages(asked, list, 5, async (part) => {
    const worths = await Promise.all(part.map(({ play }) => quiet(play)));
    rememberMap(asked, part[0]!.play.mapId);
    return {
      embeds: [
        {
          color: PINK,
          author: playerHeader(account),
          title: `${title}${sort && sort !== "pp" ? ` · ${sort}` : ""}`,
          url: playerUrl(account.profile.id, account.mode),
          thumbnail: { url: `https://a.ppy.sh/${account.profile.id}` },
          description: part.map(({ play, place }, i) => playRow(play, worths[i]!, place)).join("\n"),
          footer: { text: `${n(list.length)} scores` },
        },
      ],
    };
  });
}

export const top = (asked: Asked) => scoreList(asked, "best", say("topTitle"));
export const firsts = (asked: Asked) => scoreList(asked, "firsts", say("firstsTitle"));
export const pinned = (asked: Asked) => scoreList(asked, "pinned", say("pinnedTitle"));

/** The heading of a page about one map. */
const mapHead = (play: Play) => ({ title: `${play.artist} - ${play.title} [${play.version}]`.slice(0, 250), url: mapUrl(play.mapId), thumbnail: cover(play.setId), color: colourOf(play.stars) });

export async function score(asked: Asked): Promise<Reply> {
  const [account, map] = await Promise.all([player(asked), whichMap(asked)]);
  const list = await scoresOnMap(map.id, account.profile.id, map.mode ?? account.mode).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") return [] as Play[];
    throw error;
  });
  rememberMap(asked, map.id);
  if (list.length === 0) return { ...none(), components: [row(linkButton(say("mapButton"), mapUrl(map.id), "pp"))] };
  const worths = await each(list, 3, quiet);
  const ranked = list.map((play, i) => ({ play, worth: worths[i]! })).sort((a, b) => (b.play.pp ?? b.worth?.pp ?? 0) - (a.play.pp ?? a.worth?.pp ?? 0));
  if (ranked.length === 1) return { embeds: [scoreEmbed(ranked[0]!.play, ranked[0]!.worth, playerHeader(account), [])], components: [row(linkButton(say("mapButton"), mapUrl(map.id), "pp"))] };
  return pages(asked, ranked, 5, (part, from) => ({
    embeds: [
      {
        ...mapHead(part[0]!.play),
        author: playerHeader(account),
        description: part
          .map(({ play, worth }, i) => {
            const value = play.pp ?? worth?.pp ?? 0;
            return [
              `**#${from + i + 1}**  ${gradeEmoji(play.grade)}  ${shownMods(play.mods)}  **${pp(value, 1)}**${worth && worth.choke && worth.fc > value + 0.5 ? `  ${emoji("up")} ${pp(worth.fc, 1)}` : ""}`,
              `${hitLine(play)}`,
              `-# ${[`${fixed(play.accuracy)} %`, comboOf(play, worth), when(play.at)].filter(Boolean).join(" · ")}`,
            ].join("\n");
          })
          .join("\n"),
      },
    ],
    components: [row(linkButton(say("mapButton"), mapUrl(map.id), "pp"))],
  }));
}

export async function leaderboard(asked: Asked): Promise<Reply> {
  const map = await whichMap(asked);
  const mode = (asked.options.mode as Mode | undefined) ?? map.mode ?? "osu";
  const list = await mapLeaderboard(map.id, mode);
  rememberMap(asked, map.id);
  if (list.length === 0) return { ...none(), components: [row(linkButton(say("mapButton"), mapUrl(map.id), "pp"))] };
  const mine = linkOf(asked.discordId)?.osu;
  return pages(asked, list, 10, (part, from) => ({
    embeds: [
      {
        ...mapHead(part[0]!),
        author: { name: say("leaderboard") },
        description: part
          .map((play, i) => {
            const who = play.player;
            const name = who ? `${flag(who.country)} ${link(who.name, playerUrl(who.id, mode))}` : "?";
            return [
              `**#${from + i + 1}** ${gradeEmoji(play.grade)} ${name} ${shownMods(play.mods)}${play.pp != null ? ` **${pp(play.pp)}**` : ""}${who && who.id === mine ? " ⬅️" : ""}`,
              `-# ${[`${fixed(play.accuracy)} %`, comboOf(play, null), missText(play.misses), n(play.score), when(play.at)].filter(Boolean).join(" · ")}`,
            ].join("\n");
          })
          .join("\n"),
      },
    ],
    components: [row(linkButton(say("mapButton"), mapUrl(map.id), "pp"))],
  }));
}

export async function nochoke(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const list = await playerScores(account.profile.id, account.mode, "best");
  const worths = await each(list, 4, quiet);
  const fixedList = list.map((play, i) => {
    const worth = worths[i]!;
    const now = play.pp ?? worth?.pp ?? 0;
    return { play, worth, now, then: worth?.choke ? Math.max(now, worth.fc) : now };
  });
  const chokes = fixedList.filter((item) => item.then > item.now + 0.5);
  if (chokes.length === 0) return none(say(list.length ? "noChoke" : "noScores"));
  const total = account.profile.pp ?? weighted(fixedList.map((item) => item.now));
  const better = total - weighted(fixedList.map((item) => item.now)) + weighted(fixedList.map((item) => item.then));
  const anchor = account.profile.pp && account.profile.rank ? { pp: account.profile.pp, rank: account.profile.rank } : undefined;
  const rank = await rankForPp(better, anchor, account.mode).catch(() => null);
  const sorted = [...fixedList].sort((a, b) => b.then - a.then).map((item, i) => ({ ...item, place: i + 1 })).filter((item) => item.then > item.now + 0.5);
  return pages(asked, sorted, 5, (part) => ({
    embeds: [
      {
        color: PINK,
        author: playerHeader(account),
        title: say("nochokeTitle"),
        url: playerUrl(account.profile.id, account.mode),
        thumbnail: { url: `https://a.ppy.sh/${account.profile.id}` },
        description: [
          `${emoji("up")} ${say("nochokeTotal", { from: pp(total), to: pp(better), gain: signed(better - total) })}${rank ? ` · ${emoji("rank")} ${rank.exact ? "" : "≈ "}#${n(rank.rank)}` : ""}\n`,
          ...part.map((item) =>
            listRow(
              item.place,
              mapLink(item.play),
              [gradeEmoji(item.play.grade), starsText(item.worth?.stars ?? item.play.stars), shownMods(item.play.mods), `${pp(item.now)} → **${pp(item.then)}**`],
              [`${fixed(item.play.accuracy)} % → ${fixed(fcAccuracy(item.play))} %`, comboOf(item.play, item.worth), missText(item.play.misses)],
            ),
          ),
        ].join("\n"),
        footer: { text: `${n(sorted.length)} chokes` },
      },
    ],
  }));
}
