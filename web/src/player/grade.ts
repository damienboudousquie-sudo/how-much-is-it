import type { Mode } from "@osu-pp/shared";

export interface GradedPlay {
  mode: Mode;
  lazer: boolean;
  /** 0 to 100. */
  accuracy: number;
  n300: number;
  n100: number;
  n50: number;
  misses: number;
}

export type Grade = "SS" | "S" | "A" | "B" | "C" | "D";

/** From the accuracy: the lowest one of S, A, B and C. Reaching it is enough in osu!lazer, stable wants more. */
const STEPS: Record<"catch" | "other", readonly (readonly [Grade, number])[]> = {
  catch: [["S", 98], ["A", 94], ["B", 90], ["C", 85]],
  other: [["S", 95], ["A", 90], ["B", 80], ["C", 70]],
};

/** The grade as the game that was played gives it: osu!stable counts the 300s, osu!lazer goes by the accuracy. */
export function gradeOf(play: GradedPlay): Grade {
  const { mode, lazer, misses } = play;
  if (mode === "osu" || mode === "taiko") {
    if (lazer) {
      const grade = byAccuracy(play);
      return misses > 0 && (grade === "SS" || grade === "S") ? "A" : grade;
    }
    const total = play.n300 + play.n100 + play.n50 + misses;
    const great = total ? play.n300 / total : 0;
    if (great === 1) return "SS";
    if (great > 0.9 && play.n50 / total <= 0.01 && misses === 0) return "S";
    if ((great > 0.8 && misses === 0) || great > 0.9) return "A";
    if ((great > 0.7 && misses === 0) || great > 0.8) return "B";
    return great > 0.6 ? "C" : "D";
  }
  return byAccuracy(play);
}

function byAccuracy({ mode, lazer, accuracy }: GradedPlay): Grade {
  if (accuracy >= 100 - 1e-9) return "SS";
  const steps = STEPS[mode === "catch" ? "catch" : "other"];
  return steps.find(([, from]) => (lazer ? accuracy >= from : accuracy > from))?.[0] ?? "D";
}
