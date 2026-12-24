import { primaryStyle, secondaryStyles, styleScores, type DiscoverHit, type Mode } from "@osu-pp/shared";
import { getProfile } from "./patternStore";

/** Type and tags of a map already read, for lists that do not go through the finder. */
export function getProfileStyle(beatmapId: number, mode: Mode, version: string, rate: number): { main: DiscoverHit["style"]; tags: DiscoverHit["tags"] } {
  const profile = mode === "osu" ? getProfile(beatmapId) : null;
  if (!profile) return { main: null, tags: [] };
  const scores = styleScores(profile, { version }, rate);
  return { main: primaryStyle(scores), tags: secondaryStyles(scores) };
}
