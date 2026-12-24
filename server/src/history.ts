import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { weightedPp, type Mode, type PlayerHistory, type TopPlay } from "@osu-pp/shared";
import { repoRoot } from "./env";

/**
 * pp and rank of the signed-in players, one point a day. osu! gives the rank of the last 90
 * days but never the pp of the past, so those are written down here as days go by.
 */

const DIR = join(repoRoot, "cache", "history");
/** Two years of days. */
const MAX_DAYS = 730;

/** [day, pp, rank]; rank 0 when unranked. */
type Point = [string, number, number];
type Saved = Partial<Record<Mode, Point[]>>;

export const dayOf = (at = Date.now()) => new Date(at).toISOString().slice(0, 10);

const fileOf = (userId: number) => join(DIR, `${userId}.json`);
const writing = new Map<number, Promise<unknown>>();

async function read(userId: number): Promise<Saved> {
  try {
    const saved = JSON.parse(await readFile(fileOf(userId), "utf8")) as Saved;
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

/** One change at a time per player: two modes fetched together must not erase each other. */
function change(userId: number, work: (saved: Saved) => boolean): Promise<void> {
  const job = (writing.get(userId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const saved = await read(userId);
      if (!work(saved)) return;
      await mkdir(DIR, { recursive: true });
      const temp = `${fileOf(userId)}.tmp`;
      await writeFile(temp, JSON.stringify(saved));
      await rename(temp, fileOf(userId));
    });
  writing.set(userId, job);
  return job.finally(() => {
    if (writing.get(userId) === job) writing.delete(userId);
  });
}

export function recordDay(userId: number, mode: Mode, pp: number | null, rank: number | null, day = dayOf()): Promise<void> {
  if (!(pp && pp > 0)) return Promise.resolve();
  const point: Point = [day, Math.round(pp * 10) / 10, rank ?? 0];
  return change(userId, (saved) => {
    const list = (saved[mode] ??= []);
    const last = list[list.length - 1];
    if (last && last[0] === day) {
      if (last[1] === point[1] && last[2] === point[2]) return false;
      list[list.length - 1] = point;
    } else if (last && last[0] > day) return false;
    else list.push(point);
    if (list.length > MAX_DAYS) list.splice(0, list.length - MAX_DAYS);
    return true;
  });
}

/** Whether today's point is already written (the daily job then leaves the player alone). */
export async function recordedToday(userId: number, mode: Mode): Promise<boolean> {
  const list = (await read(userId))[mode];
  return list?.[list.length - 1]?.[0] === dayOf();
}

export async function forgetHistory(userId: number): Promise<void> {
  await (writing.get(userId) ?? Promise.resolve()).catch(() => undefined);
  await rm(fileOf(userId), { force: true });
}

/**
 * What today's top 100 was already worth at each past date: plays set after that date are
 * taken out. The bonus (ranked plays beyond the top) is spread in proportion.
 */
export function estimatePast(top: readonly TopPlay[], total: number | null, now = Date.now()): PlayerHistory["estimate"] {
  const dated = top.filter((play) => play.at && Number.isFinite(Date.parse(play.at))).map((play) => ({ pp: play.pp, at: Date.parse(play.at!) }));
  if (dated.length < 5) return [];
  const worth = (plays: { pp: number }[]) => weightedPp(plays.map((play) => play.pp).sort((a, b) => b - a));
  const full = worth(dated);
  const scale = total && full > 0 ? total / full : 1;
  const start = Math.min(...dated.map((play) => play.at));
  // About 80 points, a week apart at least.
  const step = Math.max(7 * 86_400_000, (now - start) / 80);
  const out: PlayerHistory["estimate"] = [];
  for (let at = start; at < now; at += step) {
    const value = worth(dated.filter((play) => play.at <= at)) * scale;
    out.push({ day: dayOf(at), value: Math.round(value) });
  }
  out.push({ day: dayOf(now), value: Math.round(full * scale) });
  return out.filter((point, index) => index === 0 || point.day !== out[index - 1]!.day);
}

/**
 * The curves of a player page. `own`: the signed-in player's own page, with the days written
 * down here; anybody else's page only shows what osu! itself gives today.
 */
export async function historyOf(input: { userId: number; mode: Mode; pp: number | null; top: readonly TopPlay[]; ranks: readonly number[]; own: boolean }): Promise<PlayerHistory> {
  const saved = input.own ? ((await read(input.userId))[input.mode] ?? []) : [];
  const today = Date.now();
  const ranks = new Map<string, number>();
  for (const [day, , rank] of saved) if (rank > 0) ranks.set(day, rank);
  input.ranks.forEach((rank, index) => {
    if (rank > 0) ranks.set(dayOf(today - (input.ranks.length - 1 - index) * 86_400_000), rank);
  });
  const pp = saved.map(([day, value]) => ({ day, value }));
  // Today's total is known for everybody: the curve ends on it.
  if (input.pp && input.pp > 0 && pp[pp.length - 1]?.day !== dayOf(today)) pp.push({ day: dayOf(today), value: Math.round(input.pp * 10) / 10 });
  const first = pp[0]?.day;
  return {
    pp,
    estimate: estimatePast(input.top, input.pp, today).filter((point) => !first || point.day < first),
    rank: [...ranks].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, value]) => ({ day, value })),
  };
}
