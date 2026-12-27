import { getProfileStyle } from "./mapStyle";
import { modRate, modsInCombo, type Mode, type PopularHit, type PopularResponse } from "@osu-pp/shared";
import { arWith, mapInfos } from "./mapMeta";
import { mostPlayed } from "./neighbors";
import { isPermanent } from "./errors";
import { calculatePlay } from "./pp";
import { Lru } from "./lru";
import { withOfficialStars } from "./stars";

/** The maps players of a given level have most in their top 100, with the mods they use. */

const LIMIT = 100;
const TTL_MS = 60 * 60 * 1000;
/** A list with figures missing (mirrors slow, osu! busy) is only kept this long. */
const PARTIAL_MS = 60 * 1000;
const kept = new Lru<{ until: number; value: PopularResponse }>(200);
const pending = new Map<string, Promise<PopularResponse>>();
/** SS pp of the listed maps: the same maps come back for every level around. */
const ssKept = new Lru<number>(20_000);

async function ssOf(id: number, mode: Mode, mods: string[]): Promise<number | null> {
  const key = `${mode}:${id}:${mods.join("")}`;
  const known = ssKept.get(key);
  if (known != null) return known;
  try {
    const result = await calculatePlay({ beatmapId: id, mode, mods, clockRate: null, accuracy: 100, combo: null, misses: 0 }, mode, 0, true);
    const pp = Math.round(result.score.pp * 100) / 100;
    ssKept.set(key, pp);
    return pp;
  } catch (error) {
    // Nobody can calculate this map: its place is not worth asking for again every minute.
    if (isPermanent(error)) ssKept.set(key, 0);
    return isPermanent(error) ? 0 : null;
  }
}

async function build(mode: Mode, pp: number): Promise<{ value: PopularResponse; whole: boolean }> {
  const found = mostPlayed(mode, pp, LIMIT);
  const infos = await mapInfos(found.maps.map((map) => map.beatmapId));
  const deadline = Date.now() + 6000;
  const hits: PopularHit[] = [];
  const queue = found.maps.map((map, index) => ({ map, index }));
  // A map or two may be gone from osu!; more of them missing means osu! did not answer.
  let whole = infos.size >= found.maps.length * 0.9;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { map, index } = next;
        const info = infos.get(map.beatmapId);
        if (!info) continue;
        const mods = modsInCombo(map.combo) as string[];
        const rate = modRate(mods);
        // Past the deadline, the pp players got stands in for the SS until the next visit.
        const ss = Date.now() < deadline ? await ssOf(map.beatmapId, mode, mods) : null;
        if (ss == null) whole = false;
        const style = getProfileStyle(map.beatmapId, mode, info.version, rate);
        hits[index] = {
          beatmapId: info.id,
          beatmapsetId: info.setId || null,
          title: info.title,
          artist: info.artist,
          creator: info.creator,
          version: info.version,
          mode,
          status: info.status,
          cover: info.setId ? `https://assets.ppy.sh/beatmaps/${info.setId}/covers/card.jpg` : null,
          stars: info.stars,
          pp: ss || map.pp,
          lengthSeconds: info.length > 0 ? Math.round(info.length / rate) : null,
          bpm: info.bpm * rate,
          ar: arWith(info.ar, mods),
          mods,
          style: style.main,
          tags: style.tags,
          farm: 0,
          estimated: false,
          share: found.players ? map.count / found.players : 0,
          playedPp: Math.round(map.pp),
        };
      }
    }),
  );
  const listed = hits.filter(Boolean);
  const starred = await withOfficialStars(listed);
  const results = listed.map((hit, index) => ({ ...hit, stars: starred[index]!.stars }));
  return { value: { mode, pp, ppMin: found.ppMin, ppMax: found.ppMax, players: found.players, results }, whole };
}

export async function popularMaps(mode: Mode, asked: number): Promise<PopularResponse> {
  // Steps of about 2 %: 5,010 and 5,040 pp are the same question.
  const step = asked < 2000 ? 50 : asked < 6000 ? 100 : 250;
  const pp = Math.max(step, Math.round(asked / step) * step);
  const key = `${mode}:${pp}`;
  const known = kept.get(key);
  if (known && Date.now() < known.until) return known.value;
  let job = pending.get(key);
  if (!job) {
    job = build(mode, pp)
      .then(({ value, whole }) => {
        if (value.results.length > 0) kept.set(key, { until: Date.now() + (whole ? TTL_MS : PARTIAL_MS), value });
        return value;
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return job;
}
