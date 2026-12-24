import type { BeatmapStatus, DifficultyChip, DiscoverHit, Mode } from "@osu-pp/shared";
import { Lru } from "./lru";
import { getProfileStyle } from "./mapStyle";
import { calculatePlay } from "./pp";
import { lookup } from "./service";

/** What a map is worth, in a few figures: for link previews, search engines and the Discord bot. */

export interface MapSummary {
  id: number;
  setId: number | null;
  mode: Mode;
  title: string;
  artist: string;
  creator: string;
  version: string;
  status: BeatmapStatus;
  stars: number;
  lengthSeconds: number;
  bpm: number;
  ar: number | null;
  maxCombo: number;
  style: DiscoverHit["style"];
  /** SS pp per mod combo, nomod first. */
  pp: { combo: string; pp: number; stars: number }[];
  /** pp of a nomod full combo at 100, 99, 98, 97 and 95 %. */
  curve: { accuracy: number; pp: number }[];
  difficulties: DifficultyChip[];
}

const COMBOS: Record<Mode, [string, string[]][]> = {
  osu: [["HD", ["HD"]], ["HR", ["HR"]], ["DT", ["DT"]], ["HDDT", ["HD", "DT"]]],
  taiko: [["HD", ["HD"]], ["HR", ["HR"]], ["DT", ["DT"]]],
  catch: [["HD", ["HD"]], ["HR", ["HR"]], ["DT", ["DT"]]],
  mania: [["DT", ["DT"]]],
};

const TTL_MS = 6 * 60 * 60 * 1000;
const kept = new Lru<{ at: number; value: MapSummary }>(3000);
const pending = new Map<number, Promise<MapSummary>>();

async function build(id: number): Promise<MapSummary> {
  const found = await lookup({ beatmapId: id, mods: [], clockRate: null, accuracy: 100, misses: 0, combo: null });
  const { meta, stats, score } = found;
  const pp: MapSummary["pp"] = [{ combo: "NM", pp: score.pp, stars: stats.stars }];
  for (const [combo, mods] of COMBOS[meta.mode]) {
    try {
      const play = await calculatePlay({ beatmapId: id, mode: meta.mode, mods, clockRate: null, accuracy: 100, combo: null, misses: 0 }, meta.mode, 0, true);
      pp.push({ combo, pp: play.score.pp, stars: play.stats.stars });
    } catch {
      // This combo is left out.
    }
  }
  return {
    id: meta.beatmapId,
    setId: meta.beatmapsetId,
    mode: meta.mode,
    title: meta.title,
    artist: meta.artist,
    creator: meta.creator,
    version: meta.version,
    status: meta.status,
    stars: stats.stars,
    lengthSeconds: stats.lengthSeconds,
    bpm: stats.bpm,
    ar: stats.ar,
    maxCombo: stats.maxCombo,
    style: getProfileStyle(id, meta.mode, meta.version, 1).main,
    pp,
    curve: found.curve,
    difficulties: meta.difficulties,
  };
}

export function mapSummary(id: number): Promise<MapSummary> {
  const known = kept.get(String(id));
  if (known && Date.now() - known.at < TTL_MS) return Promise.resolve(known.value);
  let job = pending.get(id);
  if (!job) {
    job = build(id)
      .then((value) => {
        kept.set(String(id), { at: Date.now(), value });
        return value;
      })
      .finally(() => pending.delete(id));
    pending.set(id, job);
  }
  return job;
}

export const clock = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};
