import { readUser, type Mode, type TopPlay, type UserProfile } from "@osu-pp/shared";
import type { PlayerAccount } from "./account";
import { AppError } from "./errors";
import { tr } from "./locale";
import { Lru } from "./lru";
import { addPlayer } from "./neighbors";
import { apiKeyConfigured, appGet } from "./osuApi";
import { optedOut } from "./optOut";
import { type ApiScore, type ApiUser, pathMode, playMode, toProfile, toRankHistory, toTop } from "./osuPlayer";

/**
 * Any osu! player, by id or name, for the public pages: what osu! shows to everyone, read
 * with the site's own key and kept ten minutes in memory (never written to disk).
 */

const TTL_MS = 10 * 60 * 1000;
const known = new Lru<{ at: number; account: PlayerAccount }>(400);
const pending = new Map<string, Promise<PlayerAccount>>();

const missing = () => new AppError("not_found", tr("player.missing"), 404);

async function fetchUser(name: string, mode: Mode | undefined): Promise<ApiUser> {
  const path = (user: string) => `/users/${encodeURIComponent(user)}${mode ? `/${pathMode(mode)}` : ""}`;
  const tries = /^\d+$/.test(name) ? [name, `@${name}`] : [`@${name}`];
  for (const user of tries) {
    try {
      return (await appGet(path(user), undefined, true)) as ApiUser;
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "not_found") throw error;
    }
  }
  throw missing();
}

async function load(name: string, asked: Mode | undefined): Promise<PlayerAccount> {
  const user = await fetchUser(name, asked);
  if (optedOut(user.id)) throw missing();
  // Without a mode, osu! answers for the player's main one.
  const mode = asked ?? playMode(user.playmode);
  const scores = (await appGet(`/users/${user.id}/scores/best?mode=${pathMode(mode)}&limit=100`, undefined, true)) as ApiScore[];
  const profile: UserProfile = { ...toProfile(user), mode };
  const top: TopPlay[] = toTop(Array.isArray(scores) ? scores : []);
  addPlayer(mode, user.id, top);
  return { profile, top, marks: {}, mode, ranks: toRankHistory(user) };
}

export async function publicPlayer(rawName: string, mode?: Mode): Promise<PlayerAccount> {
  if (!apiKeyConfigured()) throw new AppError("api_key_missing", tr("search.osuDenied"), 503);
  const name = readUser(rawName);
  if (!name) throw missing();
  const key = `${name.toLowerCase()}|${mode ?? ""}`;
  const kept = known.get(key);
  if (kept && Date.now() - kept.at < TTL_MS && !optedOut(kept.account.profile.id)) return kept.account;
  let job = pending.get(key);
  if (!job) {
    job = load(name, mode)
      .then((account) => {
        const entry = { at: Date.now(), account };
        // The same player is asked for by name, by id, with and without the mode.
        for (const alias of [key, `${account.profile.id}|${account.mode}`, `${account.profile.username.toLowerCase()}|${account.mode}`]) known.set(alias, entry);
        return account;
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return job;
}
