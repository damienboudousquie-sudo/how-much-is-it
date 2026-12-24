import type { ReplayLiveResponse } from "@osu-pp/shared";
import { fetchLivePp } from "../api";
import { readReplay, replayFrames, type Frame, type ReplayFile } from "../osr";
import type { PlayerStatus } from "./engine";
import { parseOsu, type OsuMap } from "./osuFile";
import { ReplayPlayer } from "./replayPlayer";
import type { ReplaySettings } from "./settings";
import type { Skin } from "./skin";
import type { SavedReplay } from "./store";

/** From a saved replay to its player: the same for the page and for a video. */

const MODE_NUMBERS: Record<string, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 };

export function fileOf(replay: SavedReplay): ReplayFile | null {
  try {
    return readReplay(replay.bytes);
  } catch {
    return null;
  }
}

/** Empty when the file holds the score without the play. */
export function framesOf(file: ReplayFile): Frame[] {
  try {
    return replayFrames(file);
  } catch {
    return [];
  }
}

export async function mapOf(replay: SavedReplay, signal?: AbortSignal): Promise<OsuMap> {
  const response = await fetch(`/api/osu/${replay.beatmapId}`, { signal });
  if (!response.ok) throw new Error(String(response.status));
  const map = parseOsu(await response.text());
  if (map.objects.length === 0 || map.mode !== MODE_NUMBERS[replay.mode]) throw new Error("map");
  return map;
}

export function playerOf(
  canvas: HTMLCanvasElement,
  play: { replay: SavedReplay; file: ReplayFile; frames: Frame[]; map: OsuMap; skin: Skin; settings: ReplaySettings },
  onStatus: (status: PlayerStatus) => void = () => undefined,
  onEnd: () => void = () => undefined,
): ReplayPlayer {
  const { replay, file, frames } = play;
  const names = file.mods;
  return new ReplayPlayer(
    canvas,
    play.map,
    play.skin,
    { frames, life: file.life, lazer: file.lazer, modNames: names, totals: file, player: replay.player, playedAt: replay.playedAt, pp: replay.pp, accuracy: replay.accuracy, maxCombo: replay.maxCombo },
    {
      rate: file.rate ?? (names.includes("DT") || names.includes("NC") ? 1.5 : names.includes("HT") || names.includes("DC") ? 0.75 : 1),
      hr: names.includes("HR"),
      ez: names.includes("EZ"),
      hd: names.includes("HD"),
      nc: names.includes("NC") || names.includes("DC"),
    },
    play.settings,
    onStatus,
    onEnd,
  );
}

/** The pp along the play, for the counter on screen (osu! standard only). */
export async function liveOf(file: ReplayFile, player: ReplayPlayer): Promise<ReplayLiveResponse | null> {
  if (file.mode !== "osu") return null;
  const { judged } = player;
  return fetchLivePp({
    checksum: file.checksum,
    mode: file.mode,
    mods: file.mods,
    lazer: file.lazer,
    ...(file.rate ? { rate: file.rate } : {}),
    marks: judged.marks,
    combos: judged.combos,
    ...(file.lazer ? { ends: judged.ends, ticks: judged.ticks } : {}),
  }).catch(() => null);
}
