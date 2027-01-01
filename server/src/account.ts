import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { MAP_STYLES, type MapMark, type Mode, type PinInfo, type TopPlay, type UserProfile } from "@osu-pp/shared";
import { writeWhole } from "./disk";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { dropOldLangs } from "./discord/langs";
import { dropOldLinks, forgetLinks } from "./discord/links";
import { forgetAuthor } from "./feedback";
import { API_VERSION, type ApiScore, type ApiUser, pathMode, toProfile, toRankHistory, toTop } from "./osuPlayer";
import { onShutdown } from "./shutdown";
import { forgetHistory, recordDay, recordedToday } from "./history";
import { addPlayer, forgetPlayer } from "./neighbors";
import { optIn, optOut } from "./optOut";
import { appGet } from "./osuApi";
import { fingerprint, isFingerprint, seal, unseal } from "./vault";

/**
 * Sign in with osu! (OAuth authorization code), sessions, and per-player data kept on
 * the server: map marks and a cached copy of the player's top plays.
 *
 * Needs an osu! OAuth application (osu.ppy.sh, Settings, OAuth) whose callback URL is
 * PUBLIC_URL + /api/auth/callback, with OSU_CLIENT_ID and OSU_CLIENT_SECRET in .env.
 */

const AUTHORIZE_URL = "https://osu.ppy.sh/oauth/authorize";
const TOKEN_URL = "https://osu.ppy.sh/oauth/token";
const API = "https://osu.ppy.sh/api/v2";
const DIR = join(repoRoot, "cache", "accounts");
const SESSIONS_FILE = join(DIR, "sessions.json");
export const SESSION_COOKIE = "hmi_session";
const SESSION_DAYS = 60;
const STATE_TTL_MS = 10 * 60 * 1000;
const TOP_TTL_MS = 10 * 60 * 1000;
const MAX_MARKS = 5000;

interface Session {
  userId: number;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  createdAt: number;
  /** The player let the site read their osu! friends list. Sign-ins older than that page have not been asked. */
  friends?: boolean;
}

interface PlayerFile {
  profile: UserProfile;
  marks: Record<string, MapMark>;
  pins?: Record<string, PinInfo>;
  top: TopPlay[];
  topAt: number;
  /** Global rank over the last 90 days, as osu! gives it. */
  ranks?: number[];
  /** Stats and top plays in the modes other than the player's main one, fetched when asked. */
  modes?: Partial<Record<Mode, { profile: UserProfile; top: TopPlay[]; at: number; ranks?: number[] }>>;
}

type Tokens = Pick<Session, "accessToken" | "refreshToken">;
type SavedSession = Omit<Session, keyof Tokens> & Partial<Tokens> & { sealed?: string };

export function loginConfigured(): boolean {
  return Boolean(process.env.OSU_CLIENT_ID && process.env.OSU_CLIENT_SECRET && publicUrl());
}

export function publicUrl(): string {
  const configured = process.env.PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const site = process.env.SITE_ADDRESS?.split(",")[0]?.trim();
  return site && !site.startsWith(":") ? `https://${site}` : "";
}

export function callbackUrl(): string {
  return `${publicUrl()}/api/auth/callback`;
}

/* ---------- storage ---------- */

/** By fingerprint of the session id: the id itself is only in the player's cookie. */
let sessions: Map<string, Session> | null = null;
let sessionsTimer: NodeJS.Timeout | null = null;

function loadSessions(): Map<string, Session> {
  if (sessions) return sessions;
  sessions = new Map();
  try {
    const raw = JSON.parse(readFileSync(SESSIONS_FILE, "utf8")) as Record<string, SavedSession>;
    const cutoff = Date.now() - SESSION_DAYS * 86_400_000;
    let old = false;
    for (const [id, { sealed, ...saved }] of Object.entries(raw)) {
      if (!(saved.createdAt > cutoff)) continue;
      // Files written before the fingerprints: the id and the tokens as they are. Rewritten at once, nobody is signed out.
      const plain = !isFingerprint(id);
      const tokens = plain ? saved : unseal<Tokens>(sealed);
      if (!tokens?.accessToken || !tokens.refreshToken) continue;
      old ||= plain;
      sessions.set(plain ? fingerprint(id) : id, { userId: saved.userId, expiresAt: saved.expiresAt, createdAt: saved.createdAt, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, ...(saved.friends ? { friends: true } : {}) });
    }
    if (old) saveSessions();
  } catch {
    // First run.
  }
  return sessions;
}

/** Readable by the site alone. */
const writeJson = (file: string, value: unknown) => writeWhole(file, JSON.stringify(value), 0o600);

const savedSessions = (): Record<string, SavedSession> =>
  Object.fromEntries([...loadSessions()].map(([id, { accessToken, refreshToken, ...rest }]) => [id, { ...rest, sealed: seal({ accessToken, refreshToken }) }]));

function saveSessions(): void {
  if (sessionsTimer) return;
  sessionsTimer = setTimeout(() => {
    sessionsTimer = null;
    void writeJson(SESSIONS_FILE, savedSessions()).catch(() => undefined);
  }, 500);
}

onShutdown(() => {
  if (!sessionsTimer) return;
  clearTimeout(sessionsTimer);
  sessionsTimer = null;
  return writeJson(SESSIONS_FILE, savedSessions());
});

/** How many players have a file here and how many are signed in, for the owner's page. */
export async function accountCounts(): Promise<{ players: number; sessions: number; friends: number }> {
  const files = await readdir(DIR).catch(() => [] as string[]);
  const all = [...loadSessions().values()];
  const signedIn = new Set(all.map((session) => session.userId));
  return { players: files.filter((name) => /^player-\d+\.json$/.test(name)).length, sessions: signedIn.size, friends: new Set(all.filter((session) => session.friends).map((session) => session.userId)).size };
}

const players = new Map<number, PlayerFile>();
/** When each player's file was last asked for: the ones nobody uses any more leave the memory. */
const usedAt = new Map<number, number>();
const UNUSED_MS = 60 * 60 * 1000;

setInterval(() => {
  const cutoff = Date.now() - UNUSED_MS;
  for (const [userId, at] of usedAt) {
    if (at > cutoff) continue;
    usedAt.delete(userId);
    players.delete(userId);
  }
}, 10 * 60 * 1000).unref();

function playerPath(userId: number): string {
  return join(DIR, `player-${userId}.json`);
}

function loadPlayer(userId: number): PlayerFile | null {
  usedAt.set(userId, Date.now());
  const cached = players.get(userId);
  if (cached) return cached;
  const file = readPlayer(userId);
  if (file) players.set(userId, file);
  return file;
}

/** The same without keeping it in memory: the daily job goes through every player. */
function readPlayer(userId: number): PlayerFile | null {
  try {
    return players.get(userId) ?? (JSON.parse(readFileSync(playerPath(userId), "utf8")) as PlayerFile);
  } catch {
    return null;
  }
}

async function savePlayer(userId: number, file: PlayerFile): Promise<void> {
  players.set(userId, file);
  usedAt.set(userId, Date.now());
  await writeJson(playerPath(userId), file);
}

/* ---------- OAuth ---------- */

const pendingStates = new Map<string, number>();
const MAX_PENDING = 10_000;

/** Pages a sign-in may come back to, the home page otherwise: never an address given from outside. */
const RETURN_TO = /^\/(?:friends|random|foryou|profile|pinned|popular|players|replay|b\/[1-9]\d{0,9})$/;

export function returnPath(raw: unknown): string {
  return typeof raw === "string" && RETURN_TO.test(raw) ? raw : "/";
}

/** The osu! page to send the browser to, and the state its cookie must bring back. */
export function loginRedirect(): { url: string; state: string } {
  if (!loginConfigured()) throw new AppError("login_off", "Sign-in with osu! is not set up on this server.", 503);
  const now = Date.now();
  for (const [state, at] of pendingStates) if (now - at > STATE_TTL_MS) pendingStates.delete(state);
  // Maps keep insertion order: the oldest go first when someone hammers the page.
  for (const state of pendingStates.keys()) {
    if (pendingStates.size < MAX_PENDING) break;
    pendingStates.delete(state);
  }
  const state = randomBytes(16).toString("hex");
  pendingStates.set(state, now);
  const params = new URLSearchParams({
    client_id: process.env.OSU_CLIENT_ID ?? "",
    redirect_uri: callbackUrl(),
    response_type: "code",
    scope: "identify public friends.read",
    state,
  });
  return { url: `${AUTHORIZE_URL}?${params}`, state };
}

interface TokenAnswer {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenAnswer> {
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.OSU_CLIENT_ID ?? "",
        client_secret: process.env.OSU_CLIENT_SECRET ?? "",
        ...body,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("unavailable", "osu! did not answer. Try again.", 502);
  }
  if (response.status === 429 || response.status >= 500) throw new AppError("unavailable", "osu! did not answer. Try again.", 502);
  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as { error?: string; message?: string; hint?: string; error_description?: string };
      detail = [body.error, body.error_description ?? body.message, body.hint].filter(Boolean).join(" - ");
    } catch {
      // No details.
    }
    throw new AppError("login_failed", `osu! refused the sign-in (HTTP ${response.status}${detail ? `: ${detail}` : ""}).`, 401);
  }
  const answer = (await response.json().catch(() => null)) as TokenAnswer | null;
  if (!answer?.access_token) throw new AppError("unavailable", "osu! did not answer. Try again.", 502);
  return answer;
}

async function apiGet<T>(path: string, accessToken: string, version = API_VERSION): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}`, "x-api-version": version },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("unavailable", "osu! did not answer. Try again.", 502);
  }
  if (response.status === 401) throw new AppError("signed_out", "Your osu! sign-in expired. Sign in again.", 401);
  if (response.status === 403) throw new AppError("forbidden", `osu! refused ${path}.`, 403);
  if (!response.ok) throw new AppError("unavailable", `osu! answered HTTP ${response.status} to ${path}.`, 502);
  try {
    return (await response.json()) as T;
  } catch {
    // Cut off half-way.
    throw new AppError("unavailable", "osu! did not answer. Try again.", 502);
  }
}

/**
 * Finishes the sign-in. Returns the new session id, to put in the cookie. `browserState` is
 * the state kept by the browser that started the sign-in: without this check, a link made by
 * someone else could sign a visitor in to that person's account.
 */
export async function completeLogin(code: string, state: string, browserState: string | undefined): Promise<string> {
  const at = pendingStates.get(state);
  pendingStates.delete(state);
  if (!at || browserState !== state || Date.now() - at > STATE_TTL_MS) throw new AppError("login_failed", "This sign-in link expired. Try again.", 400);
  const token = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: callbackUrl() });
  // No mode in the path: osu! answers with the player's main mode (and its stats).
  const me = await apiGet<ApiUser>("/me", token.access_token);
  const id = randomBytes(24).toString("base64url");
  loadSessions().set(fingerprint(id), {
    userId: me.id,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: Date.now() + token.expires_in * 1000,
    createdAt: Date.now(),
    friends: true,
  });
  saveSessions();
  await optIn(me.id);
  const existing = loadPlayer(me.id);
  await savePlayer(me.id, {
    profile: toProfile(me),
    marks: existing?.marks ?? {},
    pins: existing?.pins ?? {},
    top: existing?.top ?? [],
    topAt: 0,
    modes: existing?.modes,
  });
  return id;
}

export function logout(sessionId: string | undefined): void {
  if (sessionId && loadSessions().delete(fingerprint(sessionId))) saveSessions();
}

const refreshing = new Map<string, Promise<string>>();

/**
 * A valid access token. osu! accepts each refresh token once, so requests arriving together
 * share one refresh: a second one would be refused and sign the player out for nothing.
 */
function freshToken(sessionId: string, session: Session): Promise<string> {
  if (session.expiresAt > Date.now() + 60_000) return Promise.resolve(session.accessToken);
  let pending = refreshing.get(sessionId);
  if (!pending) {
    pending = renewToken(sessionId, session).finally(() => refreshing.delete(sessionId));
    refreshing.set(sessionId, pending);
  }
  return pending;
}

async function renewToken(sessionId: string, session: Session): Promise<string> {
  try {
    const token = await tokenRequest({ grant_type: "refresh_token", refresh_token: session.refreshToken });
    session.accessToken = token.access_token;
    session.refreshToken = token.refresh_token;
    session.expiresAt = Date.now() + token.expires_in * 1000;
    saveSessions();
    return session.accessToken;
  } catch (error) {
    // osu! down or busy: the sign-in is still good, try again later.
    if (!(error instanceof AppError) || error.code !== "login_failed") throw error;
    logout(sessionId);
    throw new AppError("signed_out", "Your osu! sign-in expired. Sign in again.", 401);
  }
}

function sessionFor(sessionId: string | undefined): Session | null {
  if (!sessionId) return null;
  const session = loadSessions().get(fingerprint(sessionId));
  return session && session.createdAt > Date.now() - SESSION_DAYS * 86_400_000 ? session : null;
}

/* ---------- player data ---------- */

const topJobs = new Map<number, Promise<void>>();

/** Requests arriving together (the header and the page) share one fetch. */
function refreshTop(sessionId: string, session: Session, file: PlayerFile): Promise<void> {
  let job = topJobs.get(session.userId);
  if (!job) {
    job = fetchTop(sessionId, session, file).finally(() => topJobs.delete(session.userId));
    topJobs.set(session.userId, job);
  }
  return job;
}

async function fetchTop(sessionId: string, session: Session, file: PlayerFile): Promise<void> {
  // Saves from before score details were kept (no misses field) are fetched again at once.
  const detailed = (file.top.length === 0 || file.top[0].stats !== undefined) && file.profile?.coverUrl !== undefined && file.profile?.mode !== undefined;
  if (detailed && Date.now() - file.topAt < TOP_TTL_MS) return;
  const access = await freshToken(sessionId, session);
  // The player's main mode first, then the top plays of that mode.
  const me = await apiGet<ApiUser>("/me", access);
  const mode = toProfile(me).mode ?? "osu";
  const scores = await apiGet<ApiScore[]>(`/users/${session.userId}/scores/best?mode=${pathMode(mode)}&limit=100`, access);
  file.profile = toProfile(me);
  file.top = toTop(scores);
  file.topAt = Date.now();
  file.ranks = toRankHistory(me);
  void recordDay(session.userId, mode, file.profile.pp, file.profile.rank).catch(() => undefined);
  addPlayer(mode, session.userId, file.top);
  await savePlayer(session.userId, file);
}

export interface MeAnswer {
  signedIn: boolean;
  loginAvailable: boolean;
  profile: UserProfile | null;
  marks: Record<string, MapMark>;
  pins: Record<string, PinInfo>;
  top: TopPlay[];
  admin: boolean;
  /** The site may read the player's osu! friends. */
  friends: boolean;
}

/**
 * osu! account ids allowed to read the feedback: the site owner (TYROOOO, 18188835) by
 * default. Ids, not names: a name can change hands, an id never does.
 */
function admins(): Set<number> {
  return new Set(
    (process.env.ADMIN_OSU_IDS ?? "18188835")
      .split(",")
      .map((id) => Number(id.trim()))
      .filter((id) => Number.isInteger(id) && id > 0),
  );
}

export function isAdmin(profile: UserProfile | null): boolean {
  return profile != null && admins().has(profile.id);
}

/** The signed-in player, without calling osu!. */
export function currentUser(sessionId: string | undefined): UserProfile | null {
  const session = sessionFor(sessionId);
  return session ? (loadPlayer(session.userId)?.profile ?? null) : null;
}

const SIGNED_OUT = (): MeAnswer => ({ signedIn: false, loginAvailable: loginConfigured(), profile: null, marks: {}, pins: {}, top: [], admin: false, friends: false });

export async function me(sessionId: string | undefined): Promise<MeAnswer> {
  const session = sessionFor(sessionId);
  if (!session || !sessionId) return SIGNED_OUT();
  const file = loadPlayer(session.userId);
  if (!file) {
    logout(sessionId);
    return SIGNED_OUT();
  }
  try {
    await refreshTop(sessionId, session, file);
  } catch (error) {
    if (error instanceof AppError && error.code === "signed_out") {
      return SIGNED_OUT();
    }
    // osu! down: answer with what is stored.
  }
  return { signedIn: true, loginAvailable: true, profile: file.profile, marks: file.marks, pins: file.pins ?? {}, top: file.top, admin: isAdmin(file.profile), friends: session.friends === true };
}

/** A player as the profile, the suggestions and the comparison read them. */
export interface PlayerAccount {
  profile: UserProfile;
  top: TopPlay[];
  marks: Record<string, MapMark>;
  pins?: Record<string, PinInfo>;
  mode: Mode;
  ranks: number[];
}

/**
 * The signed-in player's stats, top plays and marks in a mode: their main mode by default
 * (kept up to date by me()), another mode on demand (fetched from osu!, kept 10 minutes).
 */
export async function playerData(
  sessionId: string | undefined,
  wanted?: Mode,
): Promise<PlayerAccount> {
  const { session, file } = requirePlayer(sessionId);
  const main = file.profile.mode ?? "osu";
  const mode = wanted ?? main;
  if (mode === main) {
    try {
      await refreshTop(sessionId!, session, file);
    } catch {
      // osu! down: what is stored.
    }
    return { profile: file.profile, top: file.top, marks: file.marks, pins: file.pins, mode, ranks: file.ranks ?? [] };
  }
  const kept = file.modes?.[mode];
  if (kept && Date.now() - kept.at < TOP_TTL_MS) return { profile: kept.profile, top: kept.top, marks: file.marks, pins: file.pins, mode, ranks: kept.ranks ?? [] };
  try {
    const access = await freshToken(sessionId!, session);
    const [user, scores] = await Promise.all([
      apiGet<ApiUser>(`/users/${session.userId}/${pathMode(mode)}`, access),
      apiGet<ApiScore[]>(`/users/${session.userId}/scores/best?mode=${pathMode(mode)}&limit=100`, access),
    ]);
    const entry = { profile: { ...toProfile(user), mode }, top: toTop(scores), at: Date.now(), ranks: toRankHistory(user) };
    void recordDay(session.userId, mode, entry.profile.pp, entry.profile.rank).catch(() => undefined);
    addPlayer(mode, session.userId, entry.top);
    file.modes = { ...(file.modes ?? {}), [mode]: entry };
    await savePlayer(session.userId, file);
    return { profile: entry.profile, top: entry.top, marks: file.marks, pins: file.pins, mode, ranks: entry.ranks };
  } catch (error) {
    if (kept) return { profile: kept.profile, top: kept.top, marks: file.marks, pins: file.pins, mode, ranks: kept.ranks ?? [] };
    throw error;
  }
}

/* ---------- friends ---------- */

/** From this version on, osu! says of each friend whether they follow the player back. */
const FRIENDS_VERSION = "20241022";

export interface ApiRelation {
  target_id?: number;
  relation_type?: string;
  mutual?: boolean;
  target?: ApiUser;
}

/**
 * The player's osu! friends, asked with their own sign-in. `null`: the site may not read them
 * (signed in before it asked for it, or osu! refuses): the player has to agree once.
 */
export async function osuFriends(sessionId: string | undefined): Promise<ApiRelation[] | null> {
  const { session } = requirePlayer(sessionId);
  if (!session.friends) return null;
  try {
    const answer = await apiGet<unknown>("/friends", await freshToken(sessionId!, session), FRIENDS_VERSION);
    return Array.isArray(answer) ? (answer as ApiRelation[]) : [];
  } catch (error) {
    if (error instanceof AppError && error.code === "forbidden") return null;
    throw error;
  }
}

/** Called with the player's id when they delete their data, for what other files keep about them. */
const deleteJobs: ((userId: number) => void)[] = [];

export function onDelete(job: (userId: number) => void): void {
  deleteJobs.push(job);
}

function requirePlayer(sessionId: string | undefined): { session: Session; file: PlayerFile } {
  const session = sessionFor(sessionId);
  const file = session ? loadPlayer(session.userId) : null;
  if (!session || !file) throw new AppError("signed_out", "Sign in with osu! first.", 401);
  return { session, file };
}

const text = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : "");
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const STYLE_NAMES = new Set<string>(MAP_STYLES.filter((style) => style !== "any"));

/** Keeps only the expected fields of a pin sent by the browser. */
function cleanPin(id: number, raw: unknown): PinInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const pin = raw as Record<string, unknown>;
  const mode = pin.mode === "taiko" || pin.mode === "catch" || pin.mode === "mania" ? pin.mode : "osu";
  const cover = text(pin.cover, 300);
  const style = typeof pin.style === "string" && STYLE_NAMES.has(pin.style) ? (pin.style as PinInfo["style"]) : null;
  return {
    beatmapId: id,
    beatmapsetId: num(pin.beatmapsetId),
    mode,
    title: text(pin.title),
    artist: text(pin.artist),
    version: text(pin.version),
    creator: text(pin.creator, 60),
    cover: /^https:\/\/assets\.ppy\.sh\//.test(cover) ? cover : null,
    stars: num(pin.stars) ?? 0,
    pp: num(pin.pp) ?? 0,
    mods: Array.isArray(pin.mods) ? pin.mods.filter((mod): mod is string => typeof mod === "string" && /^[A-Z]{2}$/.test(mod)).slice(0, 8) : [],
    lengthSeconds: num(pin.lengthSeconds),
    bpm: num(pin.bpm),
    ar: num(pin.ar),
    style,
    tags: Array.isArray(pin.tags) ? (pin.tags.filter((tag) => typeof tag === "string" && STYLE_NAMES.has(tag)) as PinInfo["tags"]).slice(0, 6) : [],
    at: num(pin.at) ?? Date.now(),
  };
}

/** Sets (or clears, with null) the marks of a few maps, with what each pinned map looks like. */
export async function setMarks(
  sessionId: string | undefined,
  changes: Record<string, MapMark | null>,
  pins: Record<string, unknown> = {},
): Promise<{ marks: Record<string, MapMark>; pins: Record<string, PinInfo> }> {
  const { session, file } = requirePlayer(sessionId);
  file.pins ??= {};
  for (const [id, mark] of Object.entries(changes)) {
    if (!/^\d{1,10}$/.test(id)) continue;
    if (mark === null) {
      delete file.marks[id];
      delete file.pins[id];
    } else if (mark === "farm" || mark === "done" || mark === "no") {
      file.marks[id] = mark;
      const pin = cleanPin(Number(id), pins[id]);
      if (pin) file.pins[id] = { ...pin, at: file.pins[id]?.at ?? pin.at };
    }
  }
  // Oldest pins first (object keys that look like numbers come sorted by id, not by age).
  const ids = Object.keys(file.marks).sort((a, b) => (file.pins![a]?.at ?? 0) - (file.pins![b]?.at ?? 0));
  if (ids.length > MAX_MARKS) {
    for (const id of ids.slice(0, ids.length - MAX_MARKS)) {
      delete file.marks[id];
      delete file.pins[id];
    }
  }
  await savePlayer(session.userId, file);
  return { marks: file.marks, pins: file.pins };
}

/**
 * Deletes everything kept about the signed-in player: profile, marks, history, sessions on
 * every device, and their place in the collected top plays.
 */
export async function deleteAccount(sessionId: string | undefined): Promise<void> {
  const { session } = requirePlayer(sessionId);
  const userId = session.userId;
  for (const [id, other] of loadSessions()) if (other.userId === userId) loadSessions().delete(id);
  saveSessions();
  players.delete(userId);
  await optOut(userId);
  forgetPlayer(userId);
  for (const job of deleteJobs) job(userId);
  await Promise.all([rm(playerPath(userId), { force: true }), forgetHistory(userId), forgetAuthor(userId), forgetLinks(userId)]);
  // A fetch already on its way may have written the file again.
  await topJobs.get(userId)?.catch(() => undefined);
  players.delete(userId);
  await rm(playerPath(userId), { force: true });
}

/** Nobody came back for two years (the file is written at every visit): the account is deleted, as the legal page says. */
const INACTIVE_MS = 730 * 86_400_000;

async function dropIfInactive(userId: number): Promise<boolean> {
  const info = await stat(playerPath(userId)).catch(() => null);
  if (!info || Date.now() - info.mtimeMs < INACTIVE_MS) return false;
  players.delete(userId);
  for (const job of deleteJobs) job(userId);
  await Promise.all([rm(playerPath(userId), { force: true }), forgetHistory(userId), forgetAuthor(userId)]);
  return true;
}

/** Once a day, writes down the pp and rank of every signed-in player, even those who did not visit. */
export function startHistoryJob(): void {
  const pass = async () => {
    // Sign-ins past their 60 days, with their osu! tokens.
    const cutoff = Date.now() - SESSION_DAYS * 86_400_000;
    const old = [...loadSessions()].filter(([, session]) => session.createdAt <= cutoff);
    for (const [id] of old) loadSessions().delete(id);
    if (old.length) saveSessions();
    await dropOldLinks();
    await dropOldLangs();
    const names = await readdir(DIR).catch(() => [] as string[]);
    for (const name of names) {
      const userId = Number(/^player-(\d+)\.json$/.exec(name)?.[1]);
      if (!userId || (await dropIfInactive(userId))) continue;
      const mode = readPlayer(userId)?.profile.mode ?? "osu";
      if (await recordedToday(userId, mode)) continue;
      try {
        const user = (await appGet(`/users/${userId}/${pathMode(mode)}`)) as ApiUser;
        await recordDay(userId, mode, user.statistics?.pp ?? null, user.statistics?.global_rank ?? null);
      } catch {
        // osu! busy or account gone: tomorrow.
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  };
  setTimeout(() => void pass(), 5 * 60 * 1000).unref();
  setInterval(() => void pass(), 6 * 60 * 60 * 1000).unref();
}

/** Reads one cookie from a Cookie header; a malformed value counts as absent. */
function readCookie(header: string | undefined, wanted: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== wanted) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function sessionFromCookie(header: string | undefined): string | undefined {
  return readCookie(header, SESSION_COOKIE);
}

const STATE_COOKIE = "hmi_login";

export function stateFromCookie(header: string | undefined): string | undefined {
  return readCookie(header, STATE_COOKIE);
}

/** Ties a sign-in to the browser that started it, for the ten minutes it may take. */
export function stateCookie(state: string): string {
  const secure = publicUrl().startsWith("https://") ? "; Secure" : "";
  return `${STATE_COOKIE}=${state}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${state ? STATE_TTL_MS / 1000 : 0}${secure}`;
}

const RETURN_COOKIE = "hmi_back";

/** The page to come back to after the sign-in, for as long as the sign-in may take. */
export function returnCookie(path: string): string {
  const secure = publicUrl().startsWith("https://") ? "; Secure" : "";
  return `${RETURN_COOKIE}=${encodeURIComponent(path)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${path === "/" ? 0 : STATE_TTL_MS / 1000}${secure}`;
}

export function returnFromCookie(header: string | undefined): string {
  return returnPath(readCookie(header, RETURN_COOKIE));
}

export function sessionCookie(value: string, maxAgeSeconds: number): string {
  const secure = publicUrl().startsWith("https://") ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export const SESSION_MAX_AGE = SESSION_DAYS * 86_400;

/** Short-lived, readable by the page: why the last sign-in failed. */
export function loginErrorCookie(message: string): string {
  const secure = publicUrl().startsWith("https://") ? "; Secure" : "";
  return `hmi_login_error=${encodeURIComponent(message.slice(0, 300))}; Path=/; SameSite=Lax; Max-Age=120${secure}`;
}
