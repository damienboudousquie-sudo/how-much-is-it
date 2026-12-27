import type { CommonMap, CompareResponse, Mode, OnlyMap, TopPlay } from "@osu-pp/shared";
import { AppError } from "./errors";
import { tr } from "./locale";
import { publicPlayer } from "./players";
import { insightsOf } from "./profile";

/** Two players side by side: figures, the maps both have, and what each has that the other does not. */

const LIST = 30;

const side = (play: TopPlay) => ({
  pp: play.pp,
  accuracy: play.accuracy,
  mods: play.classic ? [...play.mods, "CL"] : play.mods,
  misses: play.misses ?? 0,
});

const card = (play: TopPlay) => ({
  beatmapId: play.beatmapId,
  setId: play.setId ?? null,
  title: play.title ?? `#${play.beatmapId}`,
  version: play.version ?? "",
  stars: play.stars ?? null,
});

export function splitTops(a: readonly TopPlay[], b: readonly TopPlay[]): { common: CommonMap[]; onlyA: OnlyMap[]; onlyB: OnlyMap[] } {
  const inA = new Map(a.map((play) => [play.beatmapId, play]));
  const inB = new Map(b.map((play) => [play.beatmapId, play]));
  const common = a
    .filter((play) => inB.has(play.beatmapId))
    .map((play) => ({ ...card(play), a: side(play), b: side(inB.get(play.beatmapId)!) }))
    .sort((x, y) => Math.max(y.a.pp, y.b.pp) - Math.max(x.a.pp, x.b.pp));
  const only = (mine: readonly TopPlay[], other: Map<number, TopPlay>): OnlyMap[] =>
    mine
      .filter((play) => !other.has(play.beatmapId))
      .sort((x, y) => y.pp - x.pp)
      .slice(0, LIST)
      .map((play) => ({ ...card(play), mods: side(play).mods, pp: play.pp, accuracy: play.accuracy }));
  return { common, onlyA: only(a, inB), onlyB: only(b, inA) };
}

export async function comparePlayers(first: string, second: string, askedMode?: Mode): Promise<CompareResponse> {
  // The first player's main mode decides when none is asked, so both are read in the same one.
  const [a, b] = askedMode
    ? await Promise.all([publicPlayer(first, askedMode), publicPlayer(second, askedMode)])
    : await publicPlayer(first).then(async (one) => [one, await publicPlayer(second, one.mode)] as const);
  if (a.profile.id === b.profile.id) throw new AppError("invalid", tr("player.same"), 400);
  const [insightsA, insightsB] = await Promise.all([insightsOf(a), insightsOf(b)]);
  return { mode: a.mode, a: { insights: insightsA }, b: { insights: insightsB }, ...splitTops(a.top, b.top) };
}
