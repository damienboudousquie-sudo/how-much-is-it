import { emptyFilters, emptyRanges, FINDER_MODS, modRate, type DiscoverHit, type MapStyle, type Mode } from "@osu-pp/shared";
import { searchBeatmaps } from "../osuApi";
import { calculatePlay } from "../pp";
import { popularMaps } from "../popular";
import { recommendFor } from "../recommend";
import { discover, lookup } from "../service";
import { mapSummary } from "../summary";
import { emoji } from "./emojis";
import { banner, colourOf, column, comboText, cut, dots, figures, fixed, link, linkButton, linkText, listRow, mapLine, mapLink, mapUrl, missText, n, namedMods, pager, pages, pct, plainText, player, playerHeader, playerUrl, pp, PINK, ppOver, readMods, rememberMap, shownMods, signed, SITE, starsShort, starsText, statusText, table, whichMap, type Asked, type Reply } from "./kit";
import { linkOf } from "./links";
import { publicPlayer } from "../players";
import { say } from "./texts";
import { tr } from "../locale";

/** /map, /pp, /farm, /recommend, /popular, /search and /attributes. */

const titleOf = (map: { artist: string; title: string; version: string }) => cut(`${map.artist} - ${map.title} [${map.version}]`, 250);
const mapButton = (id: number) => linkButton(say("mapButton"), mapUrl(id), "pp");
const siteButton = (url: string) => linkButton(say("openSite"), url, "how");
const footOf = (creator: string, status: string) => ({ text: dots(say("mappedBy", { name: creator }), statusText(status)) });
/** Two short columns of the same height, figures lined up. */
const accuracyLines = (curve: readonly { accuracy: number; pp: number }[]) => {
  const shares = column(curve.map((point) => `${n(point.accuracy)}%`));
  return curve.map((point, i) => `${shares[i]} **${pp(point.pp)}**`).join("\n");
};

/** Seven difficulties at most, the one shown among them. */
function nearby<T extends { id: number }>(list: readonly T[], id: number): T[] {
  const place = list.findIndex((item) => item.id === id);
  const from = Math.max(0, Math.min(place - 3, list.length - 7));
  return list.slice(from, from + 7);
}

export async function map(asked: Asked): Promise<Reply> {
  const found = await whichMap(asked);
  const info = await mapSummary(found.id);
  const mods = readMods(asked.options.mods, info.mode);
  const play = await calculatePlay({ beatmapId: info.id, mode: info.mode, mods, clockRate: null, accuracy: 100, combo: null, misses: 0 }, info.mode, 0, true);
  rememberMap(asked, info.id);
  const { stats } = play;
  const others = info.difficulties.filter((item) => item.mode === info.mode).sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0));
  return {
    embeds: [
      {
        color: colourOf(stats.stars),
        title: titleOf(info),
        url: mapUrl(info.id),
        image: banner(info.setId),
        description: mapLine(stats.stars, { length: stats.lengthSeconds, bpm: stats.bpm }, stats),
        fields: [
          { name: dots(`${shownMods(mods)} ${say("ifFc", { pp: "Pp" })}`.trim(), `${n(stats.maxCombo)}x`), value: accuracyLines(play.curve), inline: true },
          { name: say("sameMods"), value: info.pp.map((cell) => `${namedMods(cell.combo.match(/.{2}/g) ?? [])} **${pp(cell.pp)}**`).join("\n"), inline: true },
          ...(others.length > 1 ? [{ name: say("otherDiffs"), value: nearby(others, info.id).map((item) => `${starsText(item.stars ?? 0)} ${item.id === info.id ? `**${plainText(cut(item.version, 40))}**` : link(cut(item.version, 40), mapUrl(item.id))}`).join("\n") }] : []),
        ],
        footer: footOf(info.creator, info.status),
      },
    ],
    components: pager(0, 1, String, [mapButton(info.id), ...(info.setId ? [linkButton("osu!", `https://osu.ppy.sh/beatmapsets/${info.setId}#${info.mode === "catch" ? "fruits" : info.mode}/${info.id}`, "modeosu")] : [])]),
  };
}

export async function simulate(asked: Asked): Promise<Reply> {
  const { options } = asked;
  const found = await whichMap(asked);
  const misses = Number(options.misses ?? 0);
  const accuracy = Number(options.accuracy ?? (misses > 0 ? 98 : 100));
  const combo = options.combo != null ? Number(options.combo) : null;
  const mods = readMods(options.mods, found.mode ?? "osu");
  const { meta, stats, score, curve } = await lookup({ beatmapId: found.id, beatmapsetId: found.setId, mods, clockRate: null, accuracy, misses, combo });
  rememberMap(asked, meta.beatmapId);
  return {
    embeds: [
      {
        color: colourOf(stats.stars),
        title: titleOf(meta),
        url: mapUrl(meta.beatmapId),
        description: [
          `${shownMods(mods)} ${dots(ppOver(score.pp, Math.max(...curve.map((point) => point.pp)), 1), pct(accuracy), comboText(score.combo, stats.maxCombo), missText(misses))}`.trim(),
          mapLine(stats.stars, { length: stats.lengthSeconds, bpm: stats.bpm }, stats),
        ].join("\n"),
        fields: [{ name: say("ifFc", { pp: "Pp" }), value: curve.map((point) => `\`${n(point.accuracy)}%\` ${n(point.pp)}`).join("  ") }],
        image: banner(meta.beatmapsetId),
        footer: footOf(meta.creator, meta.status),
      },
    ],
    components: pager(0, 1, String, [mapButton(meta.beatmapId)]),
  };
}

const hitRow = (hit: DiscoverHit, place: number, extra: string) =>
  listRow(place, mapLink({ mapId: hit.beatmapId, title: hit.title, version: hit.version }, 36), [shownMods(hit.mods), starsShort(hit.stars)], [`**${pp(hit.pp)}**`, extra, figures({ length: hit.lengthSeconds ?? 0, bpm: hit.bpm ?? 0 })]);

export async function farm(asked: Asked): Promise<Reply> {
  const { options } = asked;
  const mode = (options.mode as Mode | undefined) ?? "osu";
  const [low, high] = [Number(options.min ?? 0), Number(options.max ?? 0)].sort((a, b) => a - b) as [number, number];
  const mods = readMods(options.mods, mode);
  const wanted = new Set(mods.map((mod) => (mod === "NC" ? "DT" : mod)));
  const filters = emptyFilters();
  for (const mod of FINDER_MODS) if (wanted.has(mod)) filters[mod] = "on";
  const styles = mode === "osu" && typeof options.type === "string" ? [options.type as Exclude<MapStyle, "any">] : [];
  const answer = await discover({ query: "", mode, styles, mods: filters, ppMin: low, ppMax: high, offset: 0, sort: [{ key: "farm", dir: "desc" }], ranges: emptyRanges() });
  if (answer.results.length === 0) return { embeds: [{ color: PINK, description: tr("discord.noMaps") }] };
  const range = dots(`${low}–${high}pp`, styles[0]);
  const query = new URLSearchParams({ pp: `${low}-${high}`, ...(wanted.size ? { mods: FINDER_MODS.filter((mod) => filters[mod] === "on").join("") } : {}), ...(styles.length ? { type: styles[0]! } : {}) });
  const url = `${SITE}/maps/${mode}?${query}`;
  return pages(asked, answer.results, 5, (part, from) => {
    rememberMap(asked, part[0]!.beatmapId);
    return {
      embeds: [
        {
          color: PINK,
          title: `${tr("discord.farmTitle", { range })}`.slice(0, 250),
          url,
          description: part.map((hit, i) => hitRow(hit, from + i + 1, `${emoji("farm")} ${hit.farm}`)).join("\n"),
        },
      ],
      links: [siteButton(url)],
    };
  });
}

export async function recommend(asked: Asked): Promise<Reply> {
  const account = await player(asked);
  const mods = readMods(asked.options.mods, account.mode).map((mod) => (mod === "NC" ? "DT" : mod));
  const combo = FINDER_MODS.filter((mod) => mods.includes(mod)).join("");
  const wanted = combo ? [combo] : /^nm$/i.test(String(asked.options.mods ?? "")) ? ["NM"] : null;
  const answer = await recommendFor(account, new Set(), 24, wanted);
  if (answer.results.length === 0) return { embeds: [{ color: PINK, description: tr("discord.noMaps") }] };
  return pages(asked, answer.results, 5, (part, from) => {
    rememberMap(asked, part[0]!.beatmapId);
    return {
      embeds: [
        {
          color: PINK,
          author: playerHeader(account),
          title: tr("discord.recommendTitle"),
          url: playerUrl(account.profile.id, account.mode),
          description: part.map((hit, i) => hitRow(hit, from + i + 1, signed(hit.gain, 0))).join("\n"),
        },
      ],
      links: [siteButton(`${SITE}/foryou`)],
    };
  });
}

export async function popular(asked: Asked): Promise<Reply> {
  const mode = asked.options.mode as Mode | undefined;
  let level = typeof asked.options.pp === "number" ? asked.options.pp : null;
  let shownMode = mode ?? "osu";
  if (level == null) {
    const own = linkOf(asked.discordId);
    if (own) {
      const account = await publicPlayer(String(own.osu), mode);
      level = account.profile.pp;
      shownMode = account.mode;
    }
  }
  const answer = await popularMaps(shownMode, level ?? 5000);
  if (answer.results.length === 0) return { embeds: [{ color: PINK, description: tr("discord.noMaps") }] };
  return pages(asked, answer.results, 5, (part, from) => {
    rememberMap(asked, part[0]!.beatmapId);
    return {
      embeds: [
        {
          color: PINK,
          title: say("popularTitle", { pp: pp(answer.pp) }),
          url: `${SITE}/popular`,
          description: part.map((hit, i) => hitRow(hit, from + i + 1, `${emoji("rank")} ${n(hit.share * 100)}%`)).join("\n"),
        },
      ],
      links: [siteButton(`${SITE}/popular`)],
    };
  });
}

export async function search(asked: Asked): Promise<Reply> {
  const sets = await searchBeatmaps(String(asked.options.title ?? ""));
  if (sets.length === 0) return { embeds: [{ color: PINK, description: tr("map.missing") }] };
  return pages(asked, sets.slice(0, 50), 5, (part, from) => {
    const first = part[0]!.beatmaps[0];
    if (first) rememberMap(asked, first.id);
    return {
      embeds: [
        {
          color: PINK,
          description: part
            .map((set, i) => {
              const stars = set.beatmaps.map((item) => item.stars ?? 0).sort((a, b) => a - b);
              const hardest = set.beatmaps.reduce((best, item) => ((item.stars ?? 0) > (best?.stars ?? -1) ? item : best), set.beatmaps[0]);
              const span = stars.length > 1 ? `${fixed(stars[0]!)}–${starsShort(stars.at(-1)!)}` : starsShort(stars[0] ?? 0);
              return listRow(from + i + 1, link(linkText(`${set.artist} - ${set.title}`, 48), mapUrl(hardest?.id ?? 0)), [], [say("mappedBy", { name: plainText(set.creator) }), statusText(set.status), span]);
            })
            .join("\n"),
        },
      ],
    };
  });
}

/** AR and OD as felt with the mods: HR and EZ change the value, DT and HT the time left. */
export function withMods(values: { ar?: number; od?: number; cs?: number; hp?: number }, mods: readonly string[]): { ar?: number; od?: number; cs?: number; hp?: number } {
  const rate = modRate(mods);
  const scale = (value: number, hard: number) => (mods.includes("HR") ? Math.min(10, value * hard) : mods.includes("EZ") ? value * 0.5 : value);
  const out: typeof values = {};
  if (values.ar != null) {
    const ar = scale(values.ar, 1.4);
    const ms = (ar < 5 ? 1200 + (600 * (5 - ar)) / 5 : 1200 - (750 * (ar - 5)) / 5) / rate;
    out.ar = ms > 1200 ? 5 - ((ms - 1200) * 5) / 600 : 5 + ((1200 - ms) * 5) / 750;
  }
  if (values.od != null) out.od = (80 - (80 - 6 * scale(values.od, 1.4)) / rate) / 6;
  if (values.cs != null) out.cs = scale(values.cs, 1.3);
  if (values.hp != null) out.hp = scale(values.hp, 1.4);
  return out;
}

export function attributesWith(asked: Asked): Reply {
  const mods = readMods(asked.options.mods, "osu");
  const values = Object.fromEntries((["ar", "od", "cs", "hp"] as const).map((key) => [key, asked.options[key]]).filter(([, value]) => typeof value === "number")) as Parameters<typeof withMods>[0];
  const given = Object.keys(values).length ? values : { ar: 9, od: 8, cs: 4, hp: 5 };
  const changed = withMods(given, mods);
  return {
    embeds: [
      {
        color: PINK,
        title: say("attributes", { mods: mods.join("") || "NM" }),
        description: table((Object.keys(given) as (keyof typeof given)[]).map((key) => [key.toUpperCase(), n(given[key]!, 2), "→", fixed(changed[key]!)])),
      },
    ],
  };
}
