import { ppGain, weightedPp, type Friend, type FriendNews, type FriendPassed, type FriendPlay, type FriendsOnMapResponse, type FriendsResponse, type Mode, type TopPlay } from "@osu-pp/shared";
import { onDelete, osuFriends, playerData, type ApiRelation, type PlayerAccount } from "./account";
import { AppError } from "./errors";
import { Lru } from "./lru";
import { appGet, osuLimited, visitorsWait } from "./osuApi";
import { optedOut } from "./optOut";
import { pathMode, toTop, type ApiScore } from "./osuPlayer";
import { forgetTops, readTop, saveTop } from "./topFiles";

/**
 * The player's osu! friends: their new top plays, who went past the player, and their scores on
 * a map. Who follows whom stays in memory and is never written down. The friends' tops are read
 * with the site's own key and kept on disk (topFiles.ts): the page shows what is known at once,
 * and only the friends who came back to osu! since are read again, behind it.
 */

const LIST_TTL_MS = 10 * 60 * 1000;
/** Age from which a friend's top is read again: sooner on the friends page than behind the rest of the site. */
const TOP_TTL_MS = 25 * 60 * 1000;
const QUIET_TTL_MS = 60 * 60 * 1000;
/** "Refresh" was clicked: only the tops just read are kept. */
const FRESH_TTL_MS = 5 * 60 * 1000;
/** A friend who has not been on osu! since their top was read has nothing new: once a day, just in case. */
const AWAY_TTL_MS = 24 * 60 * 60 * 1000;
/** Their last visit can be this late: the friends list is kept a while, and osu! takes a moment to count a play. */
const VISIT_MARGIN_MS = 15 * 60 * 1000;
/** After three failures, how long before trying again. */
const RETRY_MS = 3 * 60 * 1000;
/** osu! did not give the list: the one of before is used this long before asking again. */
const LIST_RETRY_MS = 60 * 1000;
/** On an open page, these many friends go before the rest of everyone's: a long list must not hold up the other players. */
const URGENT = 40;
/** Friends read per player: the ones who follow back first. */
const MAX_FRIENDS = 200;
const NEWS_DAYS = 14;
const PASSED_DAYS = 30;
/** Newest plays given, for all friends and again for the ones who follow back. */
const MAX_NEWS = 80;
const MAX_PASSED = 30;
/**
 * osu! asks for 60 calls a minute in general and allows short bursts. Someone opening the page
 * gets one, so that the friends who played lately are there in seconds; then one top a second,
 * all players together. Behind the rest of the site nobody waits: slower, one at a time.
 */
const BURST = 40;
const STEP_MS = 1000;
const LANES = 3;
const QUIET_STEP_MS = 1500;
const FAILED_MS = 500;

/** When each friend was last seen on osu!, as their friends' lists say. Missing: they hide it. */
const visits = new Lru<number>(50_000);
const lists = new Lru<{ at: number; friends: Friend[] }>(1000);
const listJobs = new Map<number, Promise<Friend[] | null>>();

interface Top {
  at: number;
  /** Null: never read so far. */
  plays: FriendPlay[] | null;
  /** Worked out once, when the top is read: pages ask every few seconds. */
  news: FriendNews[];
  sum: number;
  /** The last reads failed: not before this time. */
  retryAt?: number;
}
/** Room for thirty players with two hundred friends each, none in common (about 25 KB a top). */
const tops = new Lru<Top>(6000);
onDelete((userId) => {
  lists.delete(String(userId));
  // A list on its way is not kept when it arrives.
  listJobs.delete(userId);
  tops.forget((key) => key.endsWith(`:${userId}`));
  void forgetTops(userId);
});

/** Whether a player's friends list is in memory. */
export const listKept = (userId: number) => lists.get(String(userId)) != null;

/* ---------- pure parts, tested on their own ---------- */

/** osu!'s answer as the site shows it: friends who follow back first, then by pp. */
export function readFriends(relations: readonly ApiRelation[], self: number): Friend[] {
  const seen = new Set<number>([self]);
  const friends: Friend[] = [];
  for (const relation of relations) {
    const user = relation?.target;
    if (relation?.relation_type === "block" || !user || typeof user.id !== "number" || typeof user.username !== "string" || seen.has(user.id)) continue;
    seen.add(user.id);
    friends.push({
      id: user.id,
      username: user.username,
      avatarUrl: user.avatar_url ?? null,
      country: user.country_code ?? null,
      mutual: relation.mutual === true,
      online: user.is_online === true,
      pp: user.statistics?.pp ? Math.round(user.statistics.pp) : null,
      rank: user.statistics?.global_rank ?? null,
    });
  }
  return friends.sort((a, b) => Number(b.mutual) - Number(a.mutual) || (b.pp ?? 0) - (a.pp ?? 0)).slice(0, MAX_FRIENDS);
}

export function friendPlays(friend: number, top: readonly TopPlay[]): FriendPlay[] {
  return top
    .filter((play) => play.at && Number.isFinite(Date.parse(play.at)))
    .map((play) => ({
      friend,
      beatmapId: play.beatmapId,
      setId: play.setId ?? null,
      title: play.title ?? `#${play.beatmapId}`,
      artist: play.artist ?? "",
      version: play.version ?? "",
      stars: play.stars ?? null,
      pp: play.pp,
      accuracy: play.accuracy,
      mods: play.mods,
      misses: play.misses ?? 0,
      at: play.at!,
    }))
    .sort((a, b) => b.pp - a.pp);
}

/**
 * osu! gives each friend's total in their own main mode. When it cannot be the one of this top,
 * the top stands in for it: a taiko player is not first of an osu! ranking for their taiko pp.
 */
export function inMode(friend: Friend, sum: number): Friend {
  // Above the top 100: at most 417 pp of bonus and a little for the older plays.
  if (friend.pp != null && friend.pp >= sum * 0.97 && friend.pp <= sum + 600) return friend;
  return { ...friend, pp: sum > 0 ? Math.round(sum) : null, rank: null };
}

const since = (days: number, now: number) => now - days * 86_400_000;

/** What entered a friend's top lately, with its place and what it added to their total. */
export function newPlays(plays: readonly FriendPlay[], now = Date.now()): FriendNews[] {
  const from = since(NEWS_DAYS, now);
  const news: FriendNews[] = [];
  plays.forEach((play, index) => {
    if (Date.parse(play.at) < from) return;
    const before = plays.filter((other) => other !== play);
    news.push({ ...play, place: index + 1, gain: before.length ? ppGain(before, play.beatmapId, play.pp) : play.pp });
  });
  return news;
}

/** The friend's plays that went past the player's own score lately, set after it. */
export function passedPlays(plays: readonly FriendPlay[], mine: ReadonlyMap<number, TopPlay>, now = Date.now()): FriendPassed[] {
  const from = since(PASSED_DAYS, now);
  const passed: FriendPassed[] = [];
  for (const play of plays) {
    const own = mine.get(play.beatmapId);
    if (!own || play.pp <= own.pp) continue;
    const at = Date.parse(play.at);
    if (at < from || (own.at && Date.parse(own.at) > at)) continue;
    passed.push({ ...play, mine: { pp: own.pp, accuracy: own.accuracy, mods: own.mods, misses: own.misses ?? 0 } });
  }
  return passed;
}

/**
 * The newest plays of all friends, and the newest of those who follow back: the page shows either.
 * `each`: at least the last one of every friend, for when one of them is picked.
 */
export function newestOf<T extends FriendPlay>(plays: readonly T[], mutual: ReadonlySet<number>, max: number, each = false): T[] {
  const sorted = plays.map((play) => ({ play, at: Date.parse(play.at) })).sort((a, b) => b.at - a.at);
  const met = new Set<number>();
  let mutuals = 0;
  return sorted.flatMap(({ play }, index) => {
    const first = !met.has(play.friend);
    met.add(play.friend);
    const close = mutual.has(play.friend) && mutuals++ < max;
    return index < max || close || (each && first) ? [play] : [];
  });
}

/* ---------- friends' tops, read one by one ---------- */

const modLists = new Map<string, string[]>();

/** Lighter to keep: the same mods share one list, and plays too old to be shown lose their texts. */
function light(plays: readonly FriendPlay[], now: number): FriendPlay[] {
  const from = since(PASSED_DAYS, now);
  return plays.map((play) => {
    const name = play.mods.join();
    if (modLists.size > 500) modLists.clear();
    const mods = modLists.get(name) ?? play.mods;
    modLists.set(name, mods);
    return Date.parse(play.at) < from ? { ...play, mods, title: "", artist: "", version: "" } : { ...play, mods };
  });
}

const topKey = (mode: Mode, id: number) => `${mode}:${id}`;

function setTop(key: string, at: number, plays: readonly FriendPlay[]): void {
  const now = Date.now();
  const kept = light(plays, now);
  tops.set(key, { at, plays: kept, news: newPlays(kept, now), sum: weightedPp(kept.map((play) => play.pp)) });
}

function keepTop({ mode, id }: Job, plays: readonly FriendPlay[]): void {
  const key = topKey(mode, id);
  const at = Date.now();
  setTop(key, at, plays);
  if (optedOut(id)) return;
  unsaved.delete(key);
  void saveTop(mode, id, { at, plays: tops.get(key)!.plays! });
}

/** Tops looked for on disk and not there. */
const unsaved = new Set<string>();

/** Takes from the disk the tops that are not in memory: after a restart, or left out for others. */
async function recall(mode: Mode, friends: readonly Friend[]): Promise<void> {
  const away = friends.filter(({ id }) => !tops.get(topKey(mode, id)) && !unsaved.has(topKey(mode, id)));
  if (unsaved.size > 50_000) unsaved.clear();
  for (let from = 0; from < away.length; from += 32) {
    await Promise.all(
      away.slice(from, from + 32).map(async ({ id }) => {
        const key = topKey(mode, id);
        const saved = await readTop(mode, id);
        // Read from osu! meanwhile, or asked to be forgotten.
        if (tops.get(key) || optedOut(id)) return;
        if (saved) setTop(key, saved.at, saved.plays);
        else unsaved.add(key);
      }),
    );
  }
}

interface Job {
  id: number;
  mode: Mode;
  tries: number;
}
const urgent = new Map<string, Job>();
const later = new Map<string, Job>();
/** Being asked to osu! right now; they stay in the queue until the answer is there. */
const active = new Set<string>();
let lanes = 0;
let quietLane = false;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** When a friend was last on osu!. Null: they hide it. */
const visitOf = (friend: Friend, now: number): number | null => (friend.online ? now : (visits.get(String(friend.id)) ?? null));

/** Whether a top has to be read (again). */
export function due(top: Pick<Top, "at" | "retryAt"> | undefined, visit: number | null, ttl: number, now: number): boolean {
  if (!top) return true;
  if (top.retryAt != null) return now >= top.retryAt;
  const away = visit != null && visit + VISIT_MARGIN_MS < top.at;
  return now - top.at >= (away ? Math.max(ttl, AWAY_TTL_MS) : ttl);
}

/**
 * Puts the friends whose top is missing or old in the queue: the last ones seen on osu! first, the
 * ones away for so long that they cannot be in the news after everybody else. `quiet`: nobody is
 * looking, the open pages go first. `pending`: how many are on their way, the ones somebody else
 * asked for included; `unknown`: the ones never read among them; `missing`: the ones never read
 * who may have something new.
 */
function want(mode: Mode, friends: readonly Friend[], ttl: number, quiet = false): { pending: number; unknown: number; missing: number } {
  const now = Date.now();
  const long = since(PASSED_DAYS, now);
  // Hidden: as likely to have played as someone seen a week ago.
  const hidden = since(7, now);
  const rows = friends
    .map((friend) => {
      const key = topKey(mode, friend.id);
      const top = tops.get(key);
      const visit = visitOf(friend, now);
      return { id: friend.id, key, top, visit, known: top?.plays != null, asleep: visit != null && visit < long };
    })
    .sort((a, b) => Number(a.asleep) - Number(b.asleep) || Number(a.known) - Number(b.known) || (b.visit ?? hidden) - (a.visit ?? hidden));
  let pending = 0;
  let unknown = 0;
  let missing = 0;
  let first = 0;
  for (const { id, key, top, visit, known, asleep } of rows) {
    if (!urgent.has(key) && !later.has(key) && !due(top, visit, ttl, now)) continue;
    pending += 1;
    if (!known) unknown += 1;
    if (!known && !asleep) missing += 1;
    const wanted = !quiet && !asleep && first < URGENT;
    if (wanted) first += 1;
    if (urgent.has(key)) continue;
    const job = later.get(key) ?? { id, mode, tries: 0 };
    if (wanted) {
      later.delete(key);
      urgent.set(key, job);
    } else later.set(key, job);
  }
  for (let free = Math.min(LANES - lanes, urgent.size); free > 0; free -= 1) void readUrgent();
  if (!quietLane && later.size > 0) void readLater();
  return { pending, unknown, missing };
}

/** The next one nobody is reading. */
function nextOf(queue: ReadonlyMap<string, Job>): [string, Job] | undefined {
  for (const entry of queue) if (!active.has(entry[0])) return entry;
  return undefined;
}

async function readUrgent(): Promise<void> {
  lanes += 1;
  try {
    for (let next = nextOf(urgent); next; next = nextOf(urgent)) await readOne(...next);
  } finally {
    lanes -= 1;
  }
}

async function readLater(): Promise<void> {
  quietLane = true;
  try {
    for (;;) {
      if (urgent.size === 0) {
        const next = nextOf(later);
        if (!next) return;
        await readOne(...next);
      }
      await pause(QUIET_STEP_MS);
    }
  } finally {
    quietLane = false;
  }
}

let tokens = BURST;
let filledAt = performance.now();

/** Waits for the right to call osu!: a burst, then one call a second. */
async function turn(): Promise<void> {
  for (;;) {
    // osu! asks for a rest: the page says that it is still loading.
    if (osuLimited()) {
      await pause(2000);
      continue;
    }
    const now = performance.now();
    tokens = Math.min(BURST, tokens + (now - filledAt) / STEP_MS);
    filledAt = now;
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }
    await pause((1 - tokens) * STEP_MS + 5);
  }
}

async function readOne(key: string, job: Job): Promise<void> {
  active.add(key);
  // From both: a page may move it up while it is being read.
  const done = () => {
    urgent.delete(key);
    later.delete(key);
  };
  try {
    await turn();
    const scores = await appGet(`/users/${job.id}/scores/best?mode=${pathMode(job.mode)}&limit=100`, undefined, true);
    keepTop(job, optedOut(job.id) ? [] : friendPlays(job.id, toTop(Array.isArray(scores) ? (scores as ApiScore[]) : [])));
    done();
  } catch (error) {
    done();
    const code = error instanceof AppError ? error.code : null;
    // Told to slow down: not this friend's fault.
    if (code !== "rate_limited") job.tries += 1;
    if (code === "not_found") keepTop(job, []);
    else if (job.tries < 3) later.set(key, job);
    else tops.set(key, { ...(tops.get(key) ?? { at: 0, plays: null, news: [], sum: 0 }), retryAt: Date.now() + RETRY_MS });
    await pause(FAILED_MS);
  } finally {
    active.delete(key);
  }
}

// The collections that run behind the site leave osu! to the people looking at the page.
visitorsWait(() => urgent.size > 0);

/* ---------- answers ---------- */

async function friendsOf(sessionId: string | undefined, userId: number, fresh: boolean): Promise<Friend[] | null> {
  const kept = lists.get(String(userId));
  // A refresh asked for by hand goes to osu! at most once a minute.
  if (kept && Date.now() - kept.at < (fresh ? 60_000 : LIST_TTL_MS)) return kept.friends;
  let job = listJobs.get(userId);
  if (!job) {
    /** False once the player has deleted their account meanwhile. */
    const wanted = () => listJobs.get(userId) === started;
    const started = osuFriends(sessionId)
      .then((relations) => {
        if (!relations) {
          lists.delete(String(userId));
          return null;
        }
        noteVisits(relations);
        const friends = readFriends(relations, userId);
        if (wanted()) lists.set(String(userId), { at: Date.now(), friends });
        return friends;
      })
      .catch((error: unknown) => {
        // osu! down: the list of before is better than nothing.
        if (!kept || (error instanceof AppError && error.code === "signed_out")) throw error;
        if (wanted()) lists.set(String(userId), { at: Date.now() - LIST_TTL_MS + LIST_RETRY_MS, friends: kept.friends });
        return kept.friends;
      })
      .finally(() => {
        if (wanted()) listJobs.delete(userId);
      });
    job = started;
    listJobs.set(userId, job);
  }
  return job;
}

function noteVisits(relations: readonly ApiRelation[]): void {
  for (const { target } of relations) {
    if (!target) continue;
    const at = target.last_visit ? Date.parse(target.last_visit) : NaN;
    if (Number.isFinite(at)) visits.set(String(target.id), at);
    else visits.delete(String(target.id));
  }
}

/** The player's friends, without the ones who asked the site to forget them. */
async function circle(sessionId: string | undefined, fresh = false): Promise<{ account: PlayerAccount; friends: Friend[] | null }> {
  const account = await playerData(sessionId);
  const friends = await friendsOf(sessionId, account.profile.id, fresh);
  return { account, friends: friends?.filter((friend) => !optedOut(friend.id)) ?? null };
}

/** `quiet`: asked by the menu, for its count, not by someone looking at the page. */
export async function friendsPage(sessionId: string | undefined, { fresh = false, quiet = false } = {}): Promise<FriendsResponse> {
  const { account, friends } = await circle(sessionId, fresh);
  const { mode } = account;
  if (!friends) return { state: "permission", mode, friends: [], news: [], passed: [], pending: 0, missing: 0 };
  await recall(mode, friends);
  const { pending, missing } = want(mode, friends, fresh ? FRESH_TTL_MS : quiet ? QUIET_TTL_MS : TOP_TTL_MS, quiet);
  const mine = new Map(account.top.map((play) => [play.beatmapId, play]));
  const news: FriendNews[] = [];
  const passed: FriendPassed[] = [];
  const shown: Friend[] = [];
  const from = since(NEWS_DAYS, Date.now());
  for (const friend of friends) {
    const top = tops.get(topKey(mode, friend.id));
    shown.push(top?.plays ? inMode(friend, top.sum) : friend);
    if (!top?.plays) continue;
    for (const play of top.news) if (Date.parse(play.at) >= from) news.push(play);
    passed.push(...passedPlays(top.plays, mine));
  }
  const mutual = new Set(friends.filter((friend) => friend.mutual).map((friend) => friend.id));
  return { state: "ok", mode, friends: shown, news: newestOf(news, mutual, MAX_NEWS, true), passed: newestOf(passed, mutual, MAX_PASSED), pending, missing };
}

export async function friendsOnMap(sessionId: string | undefined, beatmapId: number, mode: Mode | undefined): Promise<FriendsOnMapResponse> {
  const { account, friends } = await circle(sessionId);
  if (!friends) return { state: "permission", scores: [], friends: [], pending: 0 };
  // Their tops are read in the player's main mode: they say nothing about a map of another one.
  if (mode && mode !== account.mode) return { state: "ok", scores: [], friends: [], pending: 0 };
  await recall(account.mode, friends);
  // Scores already there are shown as they are: their next reading holds nobody up.
  const { unknown } = want(account.mode, friends, QUIET_TTL_MS);
  const scores: FriendPlay[] = [];
  const there: Friend[] = [];
  for (const friend of friends) {
    const play = tops.get(topKey(account.mode, friend.id))?.plays?.find((item) => item.beatmapId === beatmapId);
    if (!play) continue;
    scores.push(play);
    there.push(friend);
  }
  return { state: "ok", scores: scores.sort((a, b) => b.pp - a.pp), friends: there, pending: unknown };
}
