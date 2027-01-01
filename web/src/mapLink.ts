import type { MouseEvent } from "react";
import type { DiscoverHit } from "@osu-pp/shared";
import type { MapPreview } from "./BeatmapView";
import { beatmapPath } from "./route";
import { readJson, writeJson } from "./storage";

/**
 * The maps of a list: a left click opens the map in this tab, a right click in a new one. What the
 * list knows of the map is left for its page, which shows it at once while the sheet loads.
 */

const KEY = "osu-pp-lookup:opening";
/** Left longer ago than this, it is for another visit. */
const FRESH_MS = 60_000;

export interface Opening {
  id: number;
  setId: number | null;
  preview: MapPreview | null;
}

let last: (Opening & { at: number }) | null = null;

function leave(opening: Opening): void {
  last = { ...opening, at: Date.now() };
  // For the new tab, if it opens in one.
  writeJson(KEY, last);
}

/** What the list this map was chosen in knows of it. Null for a map that comes from elsewhere. */
export function readOpening(beatmapId: number): Opening | null {
  for (const left of [last, readJson<typeof last>(KEY, null)]) {
    if (left?.id === beatmapId && Math.abs(Date.now() - left.at) < FRESH_MS) return { id: left.id, setId: left.setId, preview: left.preview };
  }
  return null;
}

/** The right button of a mouse, alone. A long press, the menu key or Shift keep the browser's own menu. */
function rightClick(event: MouseEvent): boolean {
  return event.button === 2 && (event.nativeEvent as Partial<PointerEvent>).pointerType !== "touch" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
}

/** What a link to a map's page needs, to spread on an `<a>`. The left click itself is followed in App.tsx, as for every link. */
export function mapLink(map: { id: number; setId?: number | null; mods?: readonly string[] }, hit?: DiscoverHit) {
  const href = beatmapPath(map.id, map.mods);
  const known = () =>
    leave({
      id: map.id,
      setId: map.setId ?? null,
      preview: hit ? { title: hit.title, artist: hit.artist, version: hit.version, creator: hit.creator, cover: hit.cover, stars: hit.stars, pp: hit.pp, mods: hit.mods } : null,
    });
  return {
    href,
    onClick: known,
    onAuxClick: known,
    onContextMenu: (event: MouseEvent) => {
      if (!rightClick(event)) return;
      known();
      const tab = window.open(href, "_blank");
      // Refused by the browser: its menu, which can open a tab too, rather than nothing.
      if (!tab) return;
      tab.opener = null;
      event.preventDefault();
    },
  };
}
