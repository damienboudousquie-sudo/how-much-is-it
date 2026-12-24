import { InputError, ppGain, weightedPp, type GoalResponse, type GoalStep, type Mode, type RecommendHit, type TopPlay } from "@osu-pp/shared";
import { playerData, type PlayerAccount } from "./account";
import { rankForPp } from "./osuApi";
import { fcPp, recommendFor } from "./recommend";

/**
 * "I want 8,000 pp": which maps, at which score, get there. The maps are the ones suggested
 * in Maps for you; the score asked on each is a full combo at the player's usual accuracy.
 */

/** More than this many maps is not a plan any more. */
const MAX_STEPS = 60;

function usualAccuracy(top: readonly TopPlay[]): number {
  const list = [...top]
    .sort((a, b) => b.pp - a.pp)
    .slice(0, 30)
    .map((play) => play.accuracy)
    .filter((value): value is number => value != null && value > 0)
    .sort((a, b) => a - b);
  const middle = list.length ? list[Math.floor(list.length / 2)]! : 97;
  return Math.round(Math.max(85, Math.min(100, middle)) * 10) / 10;
}

/** The total with one more play, bonus included. */
function totalWith(plays: readonly TopPlay[], bonus: number): number {
  return weightedPp(plays.map((play) => play.pp).sort((a, b) => b - a).slice(0, 100)) + bonus;
}

function withPlay(plays: readonly TopPlay[], beatmapId: number, pp: number): TopPlay[] {
  const kept = plays.filter((play) => play.beatmapId !== beatmapId);
  return [...kept, { beatmapId, pp, accuracy: null, mods: [] }].sort((a, b) => b.pp - a.pp).slice(0, 100);
}

/** How many new plays worth `pp` each reach the target; null past a hundred. */
export function playsNeeded(top: readonly TopPlay[], bonus: number, target: number, pp: number): number | null {
  let plays = [...top];
  for (let count = 1; count <= 100; count += 1) {
    plays = withPlay(plays, -count, pp);
    if (totalWith(plays, bonus) >= target) return count;
  }
  return null;
}

export async function goalFor(account: PlayerAccount, target: number): Promise<GoalResponse> {
  const { profile, top, mode } = account;
  const weighted = totalWith(top, 0);
  const current = profile.pp ?? weighted;
  const bonus = Math.max(0, current - weighted);
  const anchor = profile.pp && profile.rank ? { pp: profile.pp, rank: profile.rank } : undefined;
  const rank = await rankForPp(target, anchor, mode).catch(() => null);
  const base = { profile, mode, current: Math.round(current), target, rank };
  if (top.length === 0 || target <= current) return { ...base, reached: Math.round(current), steps: [], equal: [] };

  const best = [...top].sort((a, b) => b.pp - a.pp);
  const equal: GoalResponse["equal"] = [];
  // From the player's level (middle of their top 20) up to a bit above their best play.
  const level = best[Math.min(9, best.length - 1)]!.pp;
  for (const factor of [1, 1.1, 1.2, 1.35, 1.5]) {
    const pp = Math.round((level * factor) / 5) * 5;
    const plays = playsNeeded(best, bonus, target, pp);
    if (plays != null) equal.push({ pp, plays });
  }

  const accuracy = usualAccuracy(best);
  const { results } = await recommendFor(account, new Set(), 120);
  const pool: { hit: RecommendHit; pp: number }[] = [];
  const queue = [...results];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let hit = queue.shift(); hit; hit = queue.shift()) {
        const pp = await fcPp(hit.beatmapId, hit.mods, accuracy, mode);
        // A full combo far above anything they have scored is not a step, it is another goal.
        if (pp && pp <= best[0]!.pp * 1.1) pool.push({ hit, pp });
      }
    }),
  );

  const steps: GoalStep[] = [];
  let plays = best;
  let total = current;
  while (total < target && steps.length < MAX_STEPS && pool.length > 0) {
    let pick = 0;
    let gain = 0;
    pool.forEach((item, index) => {
      const value = ppGain(plays, item.hit.beatmapId, item.pp);
      if (value > gain) {
        gain = value;
        pick = index;
      }
    });
    if (gain <= 0) break;
    const [chosen] = pool.splice(pick, 1);
    plays = withPlay(plays, chosen!.hit.beatmapId, chosen!.pp);
    total = totalWith(plays, bonus);
    steps.push({ hit: chosen!.hit, accuracy, pp: Math.round(chosen!.pp * 10) / 10, gain, total: Math.round(total * 10) / 10 });
  }
  return { ...base, reached: Math.round(total), steps, equal };
}

export async function goal(sessionId: string | undefined, target: number, askedMode?: Mode): Promise<GoalResponse> {
  if (!Number.isFinite(target) || target <= 0 || target > 40000) throw new InputError("request.goal");
  return goalFor(await playerData(sessionId, askedMode), Math.round(target));
}
