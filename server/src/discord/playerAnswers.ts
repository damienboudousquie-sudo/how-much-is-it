import { modRate, type Mode } from "@osu-pp/shared";
import type { PlayerAccount } from "../account";
import { comparePlayers } from "../compare";
import { AppError } from "../errors";
import { Lru } from "../lru";
import { playerImage } from "../og";
import { appGet, ppAtRank, rankForPp } from "../osuApi";
import { pathMode, type ApiUser } from "../osuPlayer";
import { insightsOf } from "../profile";
import { currentLang } from "../locale";
import { publicPlayer } from "../players";
import { clock } from "../summary";
import { drawChart } from "./chart";
import { emoji } from "./emojis";
import { column, cut, dots, each, fixed, flag, link, linkButton, listRow, live, mapLink, n, namedMods, pager, pages, pct, plainText, player, playerHeader, playerName, playerUrl, pp, PINK, rankText, row, button, shownMods, signed, SITE, starsShort, table, type Asked, type Embed, type Reply } from "./kit";
import { linkedIn } from "./links";
import { playerScores, weighted } from "./scores";
import { say, type TextKey } from "./texts";

/** /profile, /card, /compare, /graph, /mostplayed, /whatif, /rank, /bws, /ranking, /server and /avatar. */

const raws = new Lru<{ at: number; user: ApiUser }>(300);

/** Everything osu! shows on the profile page. */
async function rawUser(id: number, mode: Mode): Promise<ApiUser> {
  const key = `${id}|${mode}`;
  const kept = raws.get(key);
  if (kept && Date.now() - kept.at < 5 * 60 * 1000) return kept.user;
  const user = (await appGet(`/users/${id}/${pathMode(mode)}`, undefined, true)) as ApiUser;
  raws.set(key, { at: Date.now(), user });
  return user;
}

const siteButton = (account: PlayerAccount) => linkButton(say("openSite"), playerUrl(account.profile.id, account.mode), "how");
const STYLE_NAMES: Record<string, string> = { jump: "Jump", stream: "Stream", hybrid: "Hybrid" };

export async function profile(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const [user, insights] = await Promise.all([rawUser(account.profile.id, account.mode), insightsOf(account)]);
  const stats = user.statistics ?? {};
  /** Three to a row, one figure each: they line up on their own. */
  const cell = (name: string, value: string) => ({ name, value, inline: true });
  const overview = (): Embed => {
    const grades = stats.grade_counts ?? {};
    const peak = user.rank_highest?.rank;
    return {
      color: PINK,
      author: playerHeader(account),
      fields: [
        cell(say("accuracy"), pct(stats.hit_accuracy ?? 0)),
        cell(say("level"), fixed((stats.level?.current ?? 0) + (stats.level?.progress ?? 0) / 100)),
        cell(say("peak"), peak ? `#${n(peak)}` : "—"),
        cell(say("playcount"), n(stats.play_count ?? 0)),
        cell(say("playtime"), say("hours", { n: n(Math.round((stats.play_time ?? 0) / 3600)) })),
        cell(say("maxCombo"), `${n(stats.maximum_combo ?? 0)}x`),
        { name: say("grades"), value: (["XH", "X", "SH", "S", "A"] as const).map((grade) => `${emoji(`grade${grade}`)} ${n(grades[({ XH: "ssh", X: "ss", SH: "sh", S: "s", A: "a" } as const)[grade]] ?? 0)}`).join("  ") },
        ...(insights.styles.length ? [{ name: say("types"), value: dots(...insights.styles.map((item) => `${STYLE_NAMES[item.style] ?? item.style} **${n(item.share * 100)}%**`)) }] : []),
        ...(insights.mods.length ? [{ name: say("modsTop"), value: dots(...insights.mods.slice(0, 5).map((item) => `${namedMods(item.mods.match(/.{2}/g) ?? [])} **${n(item.share * 100)}%**`)) }] : []),
      ],
      footer: { text: dots(`${say("medals")} ${n(user.user_achievements?.length ?? 0)}`, user.join_date && say("joined", { date: new Date(user.join_date).toLocaleDateString(currentLang(), { month: "short", year: "numeric" }) })) },
    };
  };
  const topStats = async (): Promise<Embed> => {
    const list = await playerScores(account.profile.id, account.mode, "best");
    const values = list.map((play) => play.pp ?? 0);
    const mappers = new Map<string, { count: number; pp: number }>();
    list.forEach((play, i) => {
      const entry = mappers.get(play.creator) ?? { count: 0, pp: 0 };
      mappers.set(play.creator, { count: entry.count + 1, pp: entry.pp + (play.pp ?? 0) * 0.95 ** i });
    });
    const middle = (numbers: number[]) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0;
    const lengths = list.map((play) => play.length / (play.rate ?? modRate(play.mods)));
    const tempos = list.map((play) => play.bpm * (play.rate ?? modRate(play.mods)));
    const best = list[0];
    const { ifFc } = insights;
    const known = [...mappers].sort((a, b) => b[1].pp - a[1].pp).slice(0, 5);
    const counts = column(known.map(([, entry]) => `${entry.count}`));
    const sums = column(known.map(([, entry]) => pp(entry.pp)));
    return {
      color: PINK,
      author: playerHeader(account),
      fields: [
        cell(say("range"), list.length ? `${n(Math.min(...values))}–${pp(Math.max(...values))}` : "—"),
        cell(say("accuracy"), pct(list.reduce((sum, play) => sum + play.accuracy, 0) / (list.length || 1))),
        cell(say("usual"), dots(clock(middle(lengths)), `${n(middle(tempos))} BPM`)),
        ...(best ? [{ name: say("bestPlay"), value: `${mapLink(best, 40)} ${shownMods(best.mods)} **${pp(best.pp ?? 0)}**` }] : []),
        ...(ifFc && ifFc.gain > 1 ? [{ name: say("withFcs"), value: dots(`**${pp(ifFc.pp)}** (${signed(ifFc.gain)})`, ifFc.rank && `**${rankText(ifFc.rank)}**`) }] : []),
        ...(known.length ? [{ name: say("mappers"), value: known.map(([name], i) => `${counts[i]} ${sums[i]} ${plainText(name)}`).join("\n") }] : []),
      ],
    };
  };
  return live(asked, "a", async (arg, id) => ({
    embeds: [arg === "b" ? await topStats() : overview()],
    components: [row(button(id("a"), say("overview"), { style: arg === "b" ? 2 : 1, disabled: arg !== "b" }), button(id("b"), say("topStats"), { style: arg === "b" ? 1 : 2, disabled: arg === "b" }), siteButton(account))],
  }));
}

export async function card(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const image = await playerImage(await insightsOf(account));
  return { embeds: [{ color: PINK, author: playerHeader(account), image: { url: "attachment://card.png" } }], components: [row(siteButton(account))], file: { name: "card.png", data: image } };
}

export async function compare(asked: Asked): Promise<Reply> {
  const first = playerName(asked, "first");
  const second = playerName(asked, "second");
  const found = await comparePlayers(first, second, asked.options.mode as Mode | undefined);
  const [a, b] = [found.a.insights, found.b.insights];
  /** A line of the table; an arrow points at the better of the two. */
  const line = (label: string, x: number | null, y: number | null, format: (value: number) => string, lowest = false) => {
    if (x == null || y == null) return null;
    const winner = x === y ? 0 : x > y !== lowest ? 1 : 2;
    return [label, `${format(x)}${winner === 1 ? " ◂" : "  "}`, `${format(y)}${winner === 2 ? " ◂" : "  "}`];
  };
  const list = found.common;
  const head: Embed = { color: PINK, title: `${a.username} vs ${b.username}`, url: `${SITE}/compare/${a.id}/${b.id}${found.mode === "osu" ? "" : `?mode=${found.mode}`}` };
  return live(asked, "a", (arg, id) => {
    const common = arg.startsWith("m");
    const size = 6;
    const count = Math.max(1, Math.ceil(list.length / size));
    const page = Math.max(0, Math.min(count - 1, Number(arg.slice(1)) || 0));
    const embed: Embed = common
      ? {
          ...head,
          description:
            list
              .slice(page * size, (page + 1) * size)
              .map((map, i) => {
                const side = (play: typeof map.a, name: string, wins: boolean) => dots(`${wins ? `**${pp(play.pp)}**` : pp(play.pp)} ${shownMods(play.mods)}`.trim(), pct(play.accuracy ?? 0), wins ? `**${plainText(name)}**` : plainText(name));
                const first = map.a.pp >= map.b.pp;
                return [listRow(page * size + i + 1, mapLink({ mapId: map.beatmapId, title: map.title, version: map.version }, 42), [], []), side(map.a, a.username, first), side(map.b, b.username, !first)].join("\n");
              })
              .join("\n") || say("noCommon"),
        }
      : {
          ...head,
          description: table(
            [
              ["", `${cut(a.username, 12)}  `, `${cut(b.username, 12)}  `],
              line("Pp", a.pp, b.pp, (value) => n(value)),
              line(say("rank"), a.rank, b.rank, (value) => `#${n(value)}`, true),
              line(say("bestPlay"), a.topPlay?.pp ?? null, b.topPlay?.pp ?? null, (value) => pp(value)),
              line(say("accuracy"), a.averageAccuracy, b.averageAccuracy, (value) => pct(value)),
              line(say("withFcs"), a.ifFc?.pp ?? null, b.ifFc?.pp ?? null, (value) => pp(value)),
              ...["jump", "stream", "hybrid"].map((style) => {
                const share = (item: typeof a) => item.styles.find((entry) => entry.style === style)?.share ?? 0;
                return share(a) + share(b) > 0 ? line(STYLE_NAMES[style]!, share(a) * 100, share(b) * 100, (value) => `${n(value)}%`) : null;
              }),
            ].filter((cells): cells is string[] => cells != null),
          ),
        };
    return {
      embeds: [embed],
      components: [
        row(button(id("a"), say("overview"), { style: common ? 2 : 1, disabled: !common }), button(id("m0"), say("commonMaps", { count: list.length }), { style: common ? 1 : 2, disabled: common }), linkButton(say("openSite"), head.url!, "how")),
        ...(common ? pager(page, count, (at) => id(`m${at}`)) : []),
      ],
    };
  });
}

const month = (date: string) => date.slice(0, 7);

export async function graph(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const kind = asked.options.type;
  const user = await rawUser(account.profile.id, account.mode);
  let values: number[];
  let labels: [string, string, string];
  let title: TextKey;
  if (kind === "top") {
    values = account.top.map((play) => play.pp).sort((a, b) => b - a);
    labels = ["#1", `#${Math.ceil(values.length / 2)}`, `#${values.length}`];
    title = "graphTop";
  } else if (kind === "plays") {
    const months = (user.monthly_playcounts ?? []).slice(-60);
    values = months.map((item) => item.count);
    const at = (index: number) => (months[index] ? month(months[index]!.start_date) : "");
    labels = [at(0), at(Math.floor(months.length / 2)), at(months.length - 1)];
    title = "graphPlays";
  } else {
    values = (user.rank_history?.data ?? []).filter((rank) => rank > 0);
    labels = ["-90", "-45", "0"];
    title = "graphRank";
  }
  if (values.length < 2) throw new AppError("not_found", say("noGraph", { name: account.profile.username }), 404);
  const rank = title === "graphRank";
  const image = await drawChart({ title: account.profile.username, values, labels, kind: kind === "plays" ? "bars" : "line", upside: rank, format: (value) => (rank ? `#${Math.round(value).toLocaleString("en-US")}` : Math.round(value).toLocaleString("en-US")) });
  return { embeds: [{ color: PINK, author: playerHeader(account), title: say(title), image: { url: "attachment://graph.png" } }], components: [row(siteButton(account))], file: { name: "graph.png", data: image } };
}

export async function mostPlayed(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const rows = (await appGet(`/users/${account.profile.id}/beatmapsets/most_played?limit=100`, undefined, true)) as { beatmap_id: number; count: number; beatmap?: { version?: string; difficulty_rating?: number; mode?: string }; beatmapset?: { title?: string; artist?: string } }[];
  if (!Array.isArray(rows) || rows.length === 0) return { embeds: [{ color: PINK, description: say("noScores") }] };
  return pages(asked, rows, 10, (part, from) => {
    const places = column(part.map((_, i) => `#${from + i + 1}`));
    const counts = column(part.map((item) => n(item.count)));
    return {
      embeds: [
        {
          color: PINK,
          author: playerHeader(account),
          title: say("mostPlayed"),
          description: part
            .map((item, i) => `${places[i]} ${counts[i]} ${mapLink({ mapId: item.beatmap_id, title: item.beatmapset?.title ?? "?", version: item.beatmap?.version ?? "?" }, 38)} ${starsShort(item.beatmap?.difficulty_rating ?? 0)}`)
            .join("\n"),
        },
      ],
      links: [siteButton(account)],
    };
  });
}

/** Two or three lines of a table under the player's name: what it is about, then the figures. */
const sheet = (account: PlayerAccount, title: string, rows: (string[] | null | undefined | false)[]): Reply => ({
  embeds: [{ color: PINK, author: playerHeader(account), title, url: playerUrl(account.profile.id, account.mode), description: table(rows.filter((cells): cells is string[] => !!cells)) }],
});

export async function whatIf(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const each1 = Number(asked.options.pp);
  const count = Math.max(1, Number(asked.options.count ?? 1));
  const old = account.top.map((play) => play.pp);
  const list = [...old, ...new Array<number>(count).fill(each1)].sort((a, b) => b - a).slice(0, 100);
  const total = account.profile.pp ?? weighted(old);
  const next = total + weighted(list) - weighted([...old].sort((a, b) => b - a).slice(0, 100));
  const place = old.filter((value) => value > each1).length + 1;
  const { rank } = account.profile;
  const after = await rankForPp(next, account.profile.pp && rank ? { pp: account.profile.pp, rank } : undefined, account.mode).catch(() => null);
  return sheet(account, `${count > 1 ? `${count} × ` : "+ "}${pp(each1, 1)}`, [
    ["Pp", n(total), "→", pp(next), signed(next - total)],
    after && [say("rank"), rank ? `#${n(rank)}` : "—", "→", rankText(after), rank && rank > after.rank ? `+${n(rank - after.rank)}` : ""],
    [say("topPlace"), "", "", place <= 100 ? `#${place}` : "—", ""],
  ]);
}

/** The pp one new play must give for the total to reach `goal`; null when even a huge one is not enough. */
export function neededPlay(old: readonly number[], missing: number): number | null {
  const now = weighted([...old].sort((a, b) => b - a).slice(0, 100));
  const gain = (value: number) => weighted([...old, value].sort((a, b) => b - a).slice(0, 100)) - now;
  let high = 100;
  while (gain(high) < missing) {
    high *= 2;
    if (high > 50_000) return null;
  }
  let low = 0;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (gain(middle) < missing) low = middle;
    else high = middle;
  }
  return high;
}

/** How many plays worth `value` it takes, up to 500. */
export function neededCount(old: readonly number[], missing: number, value: number): number | null {
  const now = weighted([...old].sort((a, b) => b - a).slice(0, 100));
  const list = [...old];
  for (let count = 1; count <= 500; count++) {
    list.push(value);
    if (weighted([...list].sort((a, b) => b - a).slice(0, 100)) - now >= missing) return count;
  }
  return null;
}

export async function reach(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const total = account.profile.pp ?? 0;
  const wantedRank = typeof asked.options.rank === "number" ? asked.options.rank : null;
  let goal = typeof asked.options.pp === "number" ? asked.options.pp : null;
  let title = goal != null ? pp(goal) : "";
  if (goal == null) {
    // Nothing asked: the next round rank above the player's own.
    const own = account.profile.rank ?? 100_000;
    const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, own - 1))));
    const target = wantedRank ?? Math.max(1, Math.floor((own - 1) / step) * step || 1);
    goal = await ppAtRank(target, account.profile.pp && account.profile.rank ? { pp: account.profile.pp, rank: account.profile.rank } : undefined, account.mode);
    title = `#${n(target)}`;
  }
  if (goal == null) throw new AppError("unavailable", say("noGraph", { name: account.profile.username }), 502);
  const missing = Math.max(0, goal - total);
  const old = account.top.map((play) => play.pp);
  const best = Math.max(...old, 1);
  const one = neededPlay(old, missing);
  const chosen = typeof asked.options.each === "number" ? asked.options.each : Math.round(best);
  const many = neededCount(old, missing, chosen);
  const ways = missing > 0 ? [one != null && one <= best * 1.6 ? `1 × ${pp(Math.ceil(one))}` : "", many == null ? `∞ × ${pp(chosen)}` : many > 1 ? `${many} × ${pp(chosen)}` : ""].filter(Boolean) : [];
  return sheet(account, title, [[say("goal"), pp(goal)], [say("missing"), pp(missing)], ...ways.map((way, i) => [i ? "" : say("needed"), way])]);
}

export async function bws(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const user = await rawUser(account.profile.id, account.mode);
  const badges = typeof asked.options.badges === "number" ? asked.options.badges : (user.badges?.length ?? 0);
  const { rank } = account.profile;
  if (!rank) throw new AppError("not_found", say("noScores"), 404);
  const seed = Math.max(1, Math.round(rank ** (0.9937 ** badges ** 2)));
  return sheet(account, "BWS", [[say("rank"), `#${n(rank)}`], [say("badges"), n(badges)], ["BWS", `#${n(seed)}`]]);
}

export async function ranking(asked: Asked): Promise<Reply> {
  const mode = (asked.options.mode as Mode | undefined) ?? "osu";
  const country = typeof asked.options.country === "string" && /^[a-z]{2}$/i.test(asked.options.country) ? asked.options.country.toUpperCase() : null;
  const query = new URLSearchParams({ ...(country ? { country } : {}), "cursor[page]": "1" });
  const json = (await appGet(`/rankings/${pathMode(mode)}/performance?${query}`, undefined, true)) as { ranking?: { pp?: number; global_rank?: number; hit_accuracy?: number; play_count?: number; user?: { id: number; username: string; country_code?: string } }[] };
  const rows = json.ranking ?? [];
  if (rows.length === 0) return { embeds: [{ color: PINK, description: say("noScores") }] };
  return pages(asked, rows, 10, (part, from) => {
    const places = column(part.map((_, i) => `#${from + i + 1}`));
    const totals = column(part.map((item) => pp(item.pp ?? 0)));
    const world = country ? column(part.map((item) => (item.global_rank ? `#${n(item.global_rank)}` : "—"))) : null;
    return {
      embeds: [
        {
          color: PINK,
          title: `${emoji(`mode${mode}`)} ${say("rankingTitle")}${country ? ` ${flag(country)}` : ""}`,
          description: part.map((item, i) => `${places[i]} ${totals[i]} ${world ? `${world[i]} ` : ""}${flag(item.user?.country_code)} ${link(item.user?.username ?? "?", playerUrl(item.user?.id ?? 0, mode))}`).join("\n"),
        },
      ],
      links: [linkButton("osu!", `https://osu.ppy.sh/rankings/${pathMode(mode)}/performance${country ? `?country=${country}` : ""}`, "modeosu")],
    };
  });
}

export async function server(asked: Asked): Promise<Reply> {
  if (!asked.guild) throw new AppError("invalid", say("serverOnly"), 400);
  const members = linkedIn(asked.guild).slice(0, 60);
  const mode = asked.options.mode as Mode | undefined;
  const found = (await each(members, 4, async ({ discord, link }) => publicPlayer(String(link.osu), mode ?? "osu").then((account) => ({ discord, account })).catch(() => null))).filter((item): item is { discord: string; account: PlayerAccount } => item != null);
  if (found.length === 0) return { embeds: [{ color: PINK, description: say("serverEmpty") }] };
  found.sort((a, b) => (b.account.profile.pp ?? 0) - (a.account.profile.pp ?? 0));
  return pages(asked, found, 10, (part, from) => {
    const places = column(part.map((_, i) => `#${from + i + 1}`));
    const totals = column(part.map(({ account }) => pp(account.profile.pp ?? 0)));
    return {
      embeds: [
        {
          color: PINK,
          title: say("serverTitle"),
          description: part.map(({ discord, account }, i) => `${places[i]} ${totals[i]} ${flag(account.profile.country)} ${link(account.profile.username, playerUrl(account.profile.id, account.mode))} <@${discord}>`).join("\n"),
        },
      ],
    };
  });
}

export async function avatar(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  return { embeds: [{ color: PINK, author: playerHeader(account), image: { url: `https://a.ppy.sh/${account.profile.id}` } }], components: [row(siteButton(account))] };
}
