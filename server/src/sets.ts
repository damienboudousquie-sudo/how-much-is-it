import type { DiscoverHit } from "@osu-pp/shared";
import { mapInfos } from "./mapMeta";
import { coverFor } from "./ppDb";
import { withOfficialStars } from "./stars";

/** Time a list may wait for them; the rest is there on the next view. */
const WAIT_MS = 1500;

/**
 * The pp lists leave the set out for one map in eight: without it, no picture and no extract
 * to listen to. osu! gives it, fifty maps at a time, and it is kept on disk.
 */
export async function withSets(hits: DiscoverHit[], waitMs = WAIT_MS): Promise<DiscoverHit[]> {
  const missing = hits.filter((hit) => !hit.beatmapsetId).map((hit) => hit.beatmapId);
  if (missing.length === 0) return hits;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, waitMs, null);
  });
  const infos = await Promise.race([mapInfos(missing).catch(() => null), late]).finally(() => clearTimeout(timer));
  return hits.map((hit) => {
    const setId = hit.beatmapsetId ? null : infos?.get(hit.beatmapId)?.setId;
    return setId ? { ...hit, beatmapsetId: setId, cover: coverFor(setId) } : hit;
  });
}

/** A list as it is shown: with what only osu! knows of its maps, their stars and their set. */
export async function completed(hits: DiscoverHit[]): Promise<DiscoverHit[]> {
  const [starred, sets] = await Promise.all([withOfficialStars(hits), withSets(hits)]);
  return starred.map((hit, index) => (hit.beatmapsetId ? hit : { ...hit, beatmapsetId: sets[index]!.beatmapsetId, cover: sets[index]!.cover }));
}
