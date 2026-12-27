import { ppGain, weightedPp, type Friend, type FriendNews, type FriendPassed, type FriendPlay, type FriendsOnMapResponse, type FriendsResponse, type Mode, type TopPlay } from "@osu-pp/shared";
import { onDelete, osuFriends, playerData, type ApiRelation, type PlayerAccount } from "./account";
import { AppError } from "./errors";
import { Lru } from "./lru";
import { appGet, osuLimited } from "./osuApi";
import { optedOut } from "./optOut";
import { pathMode, toTop, type ApiScore } from "./osuPlayer";

/**
 * The player's osu! friends: their new top plays, who went past the player, and their scores on
 * a map. Everything stays in memory: neither who follows whom nor the friends' plays are written
 * down. The friends' tops are read one after the other with the site's own key, a few times a day
 * at most, and the page fills in as they arrive.
 */

const LIST_TTL_MS = 10 * 60 * 1000;
/** Age from which a friend's top is read again: sooner on the friends page than behind the rest of the site. */
const TOP_TTL_MS = 25 * 60 * 1000;
const QUIET_TTL_MS = 60 * 60 * 1000;
/** "Refresh" was clicked: only the tops just read are kept. */
const FRESH_TTL_MS = 5 * 60 * 1000;
/** After three failures, how long before trying again. */
const RETRY_MS = 3 * 60 * 1000;
/** These many friends go before the rest of everyone's: a long list must not hold up the other players. */
const URGENT = 40;
/** Friends read per player: the ones who follow back first. */
const MAX_FRIENDS = 200;
const NEWS_DAYS = 14;
const PASSED_DAYS = 30;
const MAX_NEWS = 80;
const MAX_PASSED = 30;
/** Pause between two tops asked to osu!, all players together. */
const STEP_MS = 300;

const lists = new Lru<{ at: number; friends: Friend[] }>(1000);
const listJobs = new Map<number, Promise<Friend[] | null>>();
const tops = new Lru<{ at: number; plays: FriendPlay[] }>(1500);
onDelete((userId) => lists.delete(String(userId)));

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
export function inMode(friend: Friend, plays: readonly FriendPlay[]): Friend {
  const sum = weightedPp(plays.map((play) => play.pp));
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
    const at = Date.parse(play.at);
    if (!own || play.pp <= own.pp || at < from || (own.at && Date.parse(own.at) > at)) continue;
    passed.push({ ...play, mine: { pp: own.pp, accuracy: own.accuracy, mods: own.mods, misses: own.misses ?? 0 } });
  }
  return passed;
}

/* ---------- friends' tops, read one by one ---------- */

const topKey = (mode: Mode, id: number) => `${mode}:${id}`;
interface Job {
  id: number;
  mode: Mode;
  tries: number;
}
const urgent = new Map<string, Job>();
const later = new Map<string, Job>();
let reading = false;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Puts the friends whose top is missing or old in the queue. Returns how many are on their way. */
function want(mode: Mode, friends: readonly Friend[], ttl: number): number {
  let count = 0;
  friends.forEach((friend, index) => {
    const key = topKey(mode, friend.id);
    const kept = tops.get(key);
    if (kept && Date.now() - kept.at < ttl) return;
    count += 1;
    if (urgent.has(key)) return;
    const job = later.get(key) ?? { id: friend.id, mode, tries: 0 };
    if (index < URGENT) {
      later.delete(key);
      urgent.set(key, job);
    } else later.set(key, job);
  });
  if (!reading && urgent.size + later.size > 0) {
    reading = true;
    void readAll().finally(() => (reading = false));
  }
  return count;
}

async function readAll(): Promise<void> {
  for (;;) {
    const queue = urgent.size > 0 ? urgent : later;
    const next = queue.entries().next().value;
    if (!next) return;
    // osu! asks for a rest: the page says that it is still loading.
    if (osuLimited()) {
      await pause(2000);
      continue;
    }
    const [key, job] = next;
    try {
      const scores = await appGet(`/users/${job.id}/scores/best?mode=${pathMode(job.mode)}&limit=100`, undefined, true);
      tops.set(key, { at: Date.now(), plays: optedOut(job.id) ? [] : friendPlays(job.id, toTop(Array.isArray(scores) ? (scores as ApiScore[]) : [])) });
      queue.delete(key);
    } catch (error) {
      queue.delete(key);
      job.tries += 1;
      const plays = tops.get(key)?.plays ?? [];
      if (error instanceof AppError && error.code === "not_found") tops.set(key, { at: Date.now(), plays: [] });
      else if (job.tries >= 3) tops.set(key, { at: Date.now() - TOP_TTL_MS + RETRY_MS, plays });
      else later.set(key, job);
    }
    await pause(STEP_MS);
  }
}

/* ---------- answers ---------- */

async function friendsOf(sessionId: string | undefined, userId: number, fresh: boolean): Promise<Friend[] | null> {
  const kept = lists.get(String(userId));
  // A refresh asked for by hand goes to osu! at most once a minute.
  if (kept && Date.now() - kept.at < (fresh ? 60_000 : LIST_TTL_MS)) return kept.friends;
  let job = listJobs.get(userId);
  if (!job) {
    job = osuFriends(sessionId)
      .then((relations) => {
        if (!relations) {
          lists.delete(String(userId));
          return null;
        }
        const friends = readFriends(relations, userId);
        lists.set(String(userId), { at: Date.now(), friends });
        return friends;
      })
      .catch((error: unknown) => {
        // osu! down: the list of before is better than nothing.
        if (kept && !(error instanceof AppError && error.code === "signed_out")) return kept.friends;
        throw error;
      })
      .finally(() => listJobs.delete(userId));
    listJobs.set(userId, job);
  }
  return job;
}

/** The player's friends, without the ones who asked the site to forget them. */
async function circle(sessionId: string | undefined, fresh = false): Promise<{ account: PlayerAccount; friends: Friend[] | null }> {
  const account = await playerData(sessionId);
  const friends = await friendsOf(sessionId, account.profile.id, fresh);
  return { account, friends: friends?.filter((friend) => !optedOut(friend.id)) ?? null };
}

const newest = (a: FriendPlay, b: FriendPlay) => Date.parse(b.at) - Date.parse(a.at);

/** `quiet`: asked by the menu, for its count, not by someone looking at the page. */
export async function friendsPage(sessionId: string | undefined, { fresh = false, quiet = false } = {}): Promise<FriendsResponse> {
  const { account, friends } = await circle(sessionId, fresh);
  const { mode } = account;
  if (!friends) return { state: "permission", mode, friends: [], news: [], passed: [], pending: 0 };
  const pending = want(mode, friends, fresh ? FRESH_TTL_MS : quiet ? QUIET_TTL_MS : TOP_TTL_MS);
  const mine = new Map(account.top.map((play) => [play.beatmapId, play]));
  const news: FriendNews[] = [];
  const passed: FriendPassed[] = [];
  const shown: Friend[] = [];
  for (const friend of friends) {
    const plays = tops.get(topKey(mode, friend.id))?.plays;
    shown.push(plays ? inMode(friend, plays) : friend);
    if (!plays) continue;
    news.push(...newPlays(plays));
    passed.push(...passedPlays(plays, mine));
  }
  return { state: "ok", mode, friends: shown, news: news.sort(newest).slice(0, MAX_NEWS), passed: passed.sort(newest).slice(0, MAX_PASSED), pending };
}

export async function friendsOnMap(sessionId: string | undefined, beatmapId: number, mode: Mode | undefined): Promise<FriendsOnMapResponse> {
  const { account, friends } = await circle(sessionId);
  if (!friends) return { state: "permission", scores: [], friends: [], pending: 0 };
  // Their tops are read in the player's main mode: they say nothing about a map of another one.
  if (mode && mode !== account.mode) return { state: "ok", scores: [], friends: [], pending: 0 };
  const pending = want(account.mode, friends, QUIET_TTL_MS);
  const scores: FriendPlay[] = [];
  const there: Friend[] = [];
  for (const friend of friends) {
    const play = tops.get(topKey(account.mode, friend.id))?.plays.find((item) => item.beatmapId === beatmapId);
    if (!play) continue;
    scores.push(play);
    there.push(friend);
  }
  return { state: "ok", scores: scores.sort((a, b) => b.pp - a.pp), friends: there, pending };
}
