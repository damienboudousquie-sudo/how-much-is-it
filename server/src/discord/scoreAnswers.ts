import type { Mode } from "@osu-pp/shared";
import { AppError } from "../errors";
import { rankForPp } from "../osuApi";
import { gradeEmoji } from "./emojis";
import { banner, colourOf, comboOf, comboText, cut, dots, each, fixed, flag, hitLine, link, linkButton, listRow, live, mapLine, mapLink, mapUrl, missText, n, pager, pages, pct, plainMod, plainText, playRow, player, playerHeader, playerUrl, pp, ppOver, PINK, readMods, rankText, rememberMap, shownMods, signed, spaced, starsShort, statusText, whichMap, when, type Asked, type Embed, type Reply } from "./kit";
import { linkOf } from "./links";
import { fcAccuracy, felt, mapLeaderboard, nearFc, playerScores, scoresOnMap, weighted, worthOf, type Play, type ScoreList, type Worth } from "./scores";
import { say } from "./texts";

/** /recent, /top, /score, /leaderboard, /nochoke, /firsts and /pinned. */

const quiet = (play: Play): Promise<Worth | null> => worthOf(play).catch(() => null);
const none = (text = say("noScores")): Reply => ({ embeds: [{ color: PINK, description: text }] });

const mapButton = (id: number) => linkButton(say("mapButton"), mapUrl(id), "pp");
const titleOf = (play: Play) => cut(`${play.artist} - ${play.title} [${play.version}]`, 250);
/** The same score without its misses, when that changes something. */
const ifFc = (play: Play, worth: Worth | null, value: number) => (worth && (worth.choke || !play.passed) && worth.fc > value + 0.5 ? say("ifFc", { pp: pp(worth.fc) }) : null);
const speed = (play: Play) => (play.rate && ![0.75, 1.5].includes(play.rate) ? `${n(play.rate, 2)}×` : "");

/** A score in full, on four short lines: the play, what it gives, how it went, its map. */
function scoreEmbed(play: Play, worth: Worth | null, header: Embed["author"], note = ""): Embed {
  const value = worth?.pp ?? play.pp ?? 0;
  const stars = worth?.stars ?? play.stars;
  const grade = [`${gradeEmoji(play.grade)}${worth && !play.passed ? `@${Math.floor(worth.share * 100)}%` : ""}`, shownMods(play.mods), speed(play)].filter(Boolean).join(" ");
  return {
    color: colourOf(stars),
    author: header,
    title: titleOf(play),
    url: mapUrl(play.mapId),
    description: [
      dots(grade, `**${pct(play.accuracy)}**`, n(play.score), when(play.at)),
      dots(ppOver(value, worth?.ss, 1), ifFc(play, worth, value)),
      dots(comboOf(play, worth), hitLine(play)),
      mapLine(stars, worth ?? felt(play), worth),
    ].join("\n"),
    image: banner(play.setId),
    footer: { text: dots(say("mappedBy", { name: play.creator }), statusText(play.status), note) },
  };
}

/** How far back /recent goes. More are asked for, to count the tries on a map. */
const LAST = 5;

export async function recent(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const list = await playerScores(account.profile.id, account.mode, "recent", { fails: asked.options.passes !== true, limit: 50 });
  if (list.length === 0) return none(say("noRecent", { name: `**${plainText(account.profile.username)}**` }));
  const shown = Math.min(LAST, list.length);
  const start = Math.min(shown, Math.max(1, Number(asked.options.index ?? 1))) - 1;
  return live(asked, String(start), async (arg, id) => {
    const at = Math.max(0, Math.min(shown - 1, Number.parseInt(arg, 10) || 0));
    const play = list[at]!;
    rememberMap(asked, play.mapId);
    // How many times in a row the map was started, this play included.
    let tries = 1;
    while (list[at + tries]?.mapId === play.mapId) tries += 1;
    const worth = await quiet(play);
    return {
      embeds: [scoreEmbed(play, worth, playerHeader(account), tries > 1 ? say("tries", { n: tries }) : "")],
      components: pager(at, shown, id, [mapButton(play.mapId), linkButton(say("playerButton"), playerUrl(account.profile.id, account.mode), "how")]),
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
    // These change nothing to the map: a play with one of them is still a NM play.
    const plain = (play: Play) => play.mods.filter((mod) => mod !== "CL" && mod !== "SD" && mod !== "PF").map(plainMod);
    const need = wanted.map(plainMod);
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
    const worths = await each(part, 3, ({ play }) => quiet(play));
    rememberMap(asked, part[0]!.play.mapId);
    return {
      embeds: [
        {
          color: PINK,
          author: playerHeader(account),
          title: dots(title, typeof sort === "string" && sort !== "pp" ? sort : null),
          url: playerUrl(account.profile.id, account.mode),
          description: spaced(part.map(({ play, place }, i) => playRow(play, worths[i]!, place))),
        },
      ],
      links: [linkButton(say("playerButton"), playerUrl(account.profile.id, account.mode), "how")],
    };
  });
}

export const top = (asked: Asked) => scoreList(asked, "best", say("topTitle"));
export const firsts = (asked: Asked) => scoreList(asked, "firsts", say("firstsTitle"));
export const pinned = (asked: Asked) => scoreList(asked, "pinned", say("pinnedTitle"));

/** The heading of a page about one map. */
const mapHead = (play: Play) => ({ title: titleOf(play), url: mapUrl(play.mapId), color: colourOf(play.stars) });
const mapFoot = (play: Play) => ({ text: dots(say("mappedBy", { name: play.creator }), statusText(play.status)) });

export async function score(asked: Asked): Promise<Reply> {
  const [account, map] = await Promise.all([player(asked), whichMap(asked)]);
  const list = await scoresOnMap(map.id, account.profile.id, map.mode ?? account.mode).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") return [] as Play[];
    throw error;
  });
  rememberMap(asked, map.id);
  const links = [mapButton(map.id)];
  if (list.length === 0) return { ...none(), components: pager(0, 1, String, links) };
  const worths = await each(list, 3, quiet);
  const ranked = list.map((play, i) => ({ play, worth: worths[i]! })).sort((a, b) => (b.play.pp ?? b.worth?.pp ?? 0) - (a.play.pp ?? a.worth?.pp ?? 0));
  if (ranked.length === 1) return { embeds: [scoreEmbed(ranked[0]!.play, ranked[0]!.worth, playerHeader(account))], components: pager(0, 1, String, links) };
  return pages(asked, ranked, 5, (part, from) => ({
    embeds: [
      {
        ...mapHead(part[0]!.play),
        author: playerHeader(account),
        description: spaced(
          part.map(({ play, worth }, i) => {
            const value = play.pp ?? worth?.pp ?? 0;
            return listRow(from + i + 1, "", [gradeEmoji(play.grade), shownMods(play.mods), speed(play), dots(ppOver(value, worth?.ss), ifFc(play, worth, value))], [pct(play.accuracy), comboOf(play, worth), hitLine(play), when(play.at)]);
          }),
        ),
        image: banner(part[0]!.play.setId),
        footer: mapFoot(part[0]!.play),
      },
    ],
    links,
  }));
}

export async function leaderboard(asked: Asked): Promise<Reply> {
  const map = await whichMap(asked);
  const mode = (asked.options.mode as Mode | undefined) ?? map.mode ?? "osu";
  const list = await mapLeaderboard(map.id, mode);
  rememberMap(asked, map.id);
  const links = [mapButton(map.id)];
  if (list.length === 0) return { ...none(), components: pager(0, 1, String, links) };
  const mine = linkOf(asked.discordId)?.osu;
  return pages(asked, list, 5, (part, from) => ({
    embeds: [
      {
        ...mapHead(part[0]!),
        author: { name: say("leaderboard") },
        description: spaced(
          part.map((play, i) => {
            const who = play.player;
            return listRow(
              from + i + 1,
              who ? `${flag(who.country)} ${link(who.name, playerUrl(who.id, mode))}`.trim() : "?",
              [shownMods(play.mods), who && who.id === mine ? "**◂**" : ""],
              [`${gradeEmoji(play.grade)} ${play.pp != null ? `**${pp(play.pp)}**` : n(play.score)}`, pct(play.accuracy), comboText(play.combo), missText(play.misses), when(play.at)],
            );
          }),
        ),
        footer: mapFoot(part[0]!),
      },
    ],
    links,
  }));
}

export async function nochoke(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const list = await playerScores(account.profile.id, account.mode, "best");
  // Far from a full combo, the play counts for what it gave.
  const worths = await each(list, 4, (play) => (nearFc(play) || play.pp == null ? quiet(play) : Promise.resolve(null)));
  const fixedList = list.map((play, i) => {
    const worth = worths[i]!;
    const now = play.pp ?? worth?.pp ?? 0;
    return { play, worth, now, then: worth?.choke && nearFc(play) ? Math.max(now, worth.fc) : now };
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
        description: spaced([
          dots(`${n(total)} → **${pp(better)}** (${signed(better - total)})`, rank && `${account.profile.rank ? `#${n(account.profile.rank)} → ` : ""}**${rankText(rank)}**`),
          ...part.map(({ play, worth, now, then, place }) =>
            listRow(
              place,
              mapLink(play, 36),
              [shownMods(play.mods), starsShort(worth?.stars ?? play.stars)],
              [`${gradeEmoji(play.grade)} ${n(now)} → **${pp(then)}**`, `${fixed(play.accuracy)} → ${pct(fcAccuracy(play))}`, comboOf(play, worth), missText(play.misses)],
            ),
          ),
        ]),
      },
    ],
    links: [linkButton(say("playerButton"), playerUrl(account.profile.id, account.mode), "how")],
  }));
}
