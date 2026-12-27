import type { DiscoverHit } from "@osu-pp/shared";

/** One map with one set of mods: a line of the list. */
export const hitKey = (hit: Pick<DiscoverHit, "beatmapId" | "mods">) => `${hit.beatmapId}-${hit.mods.join("")}`;

/** The next page below the maps already shown, without any of them twice. */
export function addPage(shown: DiscoverHit[], page: DiscoverHit[]): DiscoverHit[] {
  const seen = new Set(shown.map(hitKey));
  return [...shown, ...page.filter((hit) => !seen.has(hitKey(hit)))];
}

/**
 * While the server is still loading or reading maps, the order on screen stays: only the type
 * and the farm score of the maps already shown are updated.
 */
export function updateShown(shown: DiscoverHit[], fresh: DiscoverHit[]): DiscoverHit[] {
  const byKey = new Map(fresh.map((hit) => [hitKey(hit), hit]));
  return shown.map((hit) => {
    const update = byKey.get(hitKey(hit));
    if (!update || (update.farm === hit.farm && update.style === hit.style && update.estimated === hit.estimated && update.tags.join() === hit.tags.join())) return hit;
    return { ...hit, style: update.style, tags: update.tags, estimated: update.estimated, farm: update.farm };
  });
}
