import { parseInput } from "@osu-pp/shared";
import { searchBeatmaps } from "../osuApi";
import { emojiPart } from "./emojis";
import { cover, cut, link, linkText, listRow, live, mapUrl, PINK, plainText, row, type Asked, type Reply } from "./kit";
import { say } from "./texts";

/** A map asked by its title: many share it, so the person picks the mapper and the difficulty. */

export interface Pick {
  id: number;
  setId: number;
  title: string;
  artist: string;
  creator: string;
  version: string;
  status: string;
  stars: number;
}

/** What a Discord menu, or the suggestions while typing, can hold. */
const MOST = 25;
const KNOWN = new Set(["ranked", "approved", "loved", "qualified"]);

/**
 * The difficulties a title may mean, likeliest first: maps with every word asked before the
 * others, then ranked ones before the rest. Words found in a difficulty's name leave only it.
 */
export async function picksFor(query: string, mode?: string): Promise<Pick[]> {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const joined = words.join("");
  // "yomiyori" is "Yomi Yori" too.
  const has = (text: string) => words.every((word) => text.toLowerCase().includes(word)) || text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").includes(joined);
  const sets = (await searchBeatmaps(query))
    .map((set, order) => {
      const all = set.beatmaps.filter((item) => !mode || item.mode === mode).sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0));
      const name = `${set.title} ${set.artist} ${set.creator}`;
      const named = has(name) ? [] : all.filter((item) => has(`${name} ${item.version}`));
      const fits = has(name) || named.length > 0;
      return { set, maps: named.length ? named : all, rank: (fits ? 0 : 2) + (KNOWN.has(set.status) ? 0 : 1), order };
    })
    .filter((item) => item.maps.length > 0)
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  // Every word was found somewhere: what only looks like it is left out.
  const kept = sets.some((item) => item.rank < 2) ? sets.filter((item) => item.rank < 2) : sets;
  const out: Pick[] = [];
  kept.forEach(({ set, maps }, i) => {
    const room = kept.length === 1 ? MOST : [10, 6, 5][i] ?? 4;
    for (const item of maps.slice(0, room)) out.push({ id: item.id, setId: set.beatmapsetId, title: set.title, artist: set.artist, creator: set.creator, version: item.version, status: set.status, stars: item.stars ?? 0 });
  });
  return out.slice(0, MOST);
}

/** Null when the person gave a link, a number, or nothing. */
export async function picksAsked(asked: Asked): Promise<Pick[] | null> {
  const raw = asked.options.map;
  if (typeof raw !== "string") return null;
  const parsed = parseInput(raw);
  if (parsed.kind !== "query" || parsed.query.trim().length < 2) return null;
  return picksFor(parsed.query, typeof asked.options.mode === "string" ? asked.options.mode : undefined);
}

const menu = (id: string, picks: readonly Pick[], chosen: number | null) =>
  row({
    type: 3,
    custom_id: id,
    placeholder: say("pickHint"),
    options: picks.map((item) => ({
      label: cut(`${linkText(item.title, 60)} [${linkText(item.version, 34)}]`, 100),
      description: cut(`${item.stars.toFixed(2)}★ · ${item.creator} · ${item.status}`, 100),
      value: String(item.id),
      ...(emojiPart(`star${Math.max(0, Math.min(10, Math.floor(item.stars)))}`) ? { emoji: emojiPart(`star${Math.max(0, Math.min(10, Math.floor(item.stars)))}`) } : {}),
      default: item.id === chosen,
    })),
  });

/** The list, then the answer for the difficulty picked. The menu stays, to look at another one. */
export function chooseMap(asked: Asked, picks: readonly Pick[], answer: (id: number) => Promise<Reply> | Reply): Promise<Reply> {
  const sets = [...new Map(picks.map((item) => [item.setId, item])).values()];
  return live(asked, "list", async (arg, id) => {
    const chosen = Number(arg.match(/^pick:(\d+)$/)?.[1]);
    if (picks.some((item) => item.id === chosen)) {
      const reply = await answer(chosen);
      const rows = reply.components ?? [];
      return { ...reply, components: rows.length < 5 ? [menu(id("pick"), picks, chosen), ...rows] : rows };
    }
    return {
      embeds: [
        {
          color: PINK,
          title: say("pickMap"),
          thumbnail: cover(picks[0]?.setId),
          description: sets
            .slice(0, 8)
            .map((item, i) => listRow(i + 1, link(linkText(`${item.artist} - ${item.title}`, 46), mapUrl(item.id)), [], [say("mappedBy", { name: plainText(item.creator) }), item.status]))
            .join("\n"),
        },
      ],
      components: [menu(id("pick"), picks, null)],
    };
  });
}
