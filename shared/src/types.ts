import type { PatternProfile, StyleScores } from "./styles";

export type Mode = "osu" | "taiko" | "catch" | "mania";

export type BeatmapStatus =
  | "ranked"
  | "approved"
  | "qualified"
  | "loved"
  | "pending"
  | "graveyard"
  | "wip"
  | "unknown";

export interface DifficultyChip {
  id: number;
  version: string;
  mode: Mode;
  stars: number | null;
  status: BeatmapStatus;
}

export interface MapMeta {
  beatmapId: number;
  beatmapsetId: number | null;
  title: string;
  artist: string;
  creator: string;
  version: string;
  mode: Mode;
  status: BeatmapStatus;
  cover: string | null;
  difficulties: DifficultyChip[];
}

export interface MapStats {
  stars: number;
  maxCombo: number;
  ar: number | null;
  od: number | null;
  cs: number | null;
  hp: number | null;
  bpm: number;
  lengthSeconds: number;
}

export interface CurvePoint {
  accuracy: number;
  pp: number;
}

export interface ScoreResult {
  accuracy: number;
  combo: number;
  misses: number;
  pp: number;
  aim: number | null;
  speed: number | null;
  accuracyPp: number | null;
  flashlight: number | null;
  difficultyPp: number | null;
  /** Reading skill (pp rework of 2026); missing with older calculators. */
  reading?: number | null;
}

export interface LookupResponse {
  meta: MapMeta;
  stats: MapStats;
  curve: CurvePoint[];
  score: ScoreResult;
  warnings: string[];
  /** osu! standard only: measured patterns and type scores. */
  pattern: PatternProfile | null;
  styles: StyleScores | null;
  apiKeyConfigured: boolean;
}

export interface CalculateResponse {
  mode: Mode;
  stats: MapStats;
  curve: CurvePoint[];
  score: ScoreResult;
  warnings: string[];
}

export interface SearchHit {
  beatmapsetId: number;
  title: string;
  artist: string;
  creator: string;
  status: BeatmapStatus;
  cover: string | null;
  beatmaps: DifficultyChip[];
}

export interface SearchResponse {
  results: SearchHit[];
  apiKeyConfigured: boolean;
  message: string | null;
}

/** Main types first (jump, stream, hybrid), then the secondary tags that narrow them. */
export const MAP_STYLES = ["any", "jump", "stream", "hybrid", "speed", "hjump", "hstream", "tech", "alt", "fingercontrol"] as const;
export type MapStyle = (typeof MAP_STYLES)[number];

/** Single sorts from before sorts could be combined. Still accepted by the API. */
export const DISCOVER_SORTS = ["farm", "pp-desc", "pp-asc", "stars-desc", "stars-asc", "length-desc", "length-asc"] as const;
export type DiscoverSort = (typeof DISCOVER_SORTS)[number];

export const SORT_KEYS = ["farm", "pp", "stars", "length", "bpm", "ar"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDir = "asc" | "desc";
/** One sort criterion. A list of them sorts by the first, then breaks ties with the next. */
export interface SortRule {
  key: SortKey;
  dir: SortDir;
}
export const MAX_SORT_RULES = 4;

/** Inclusive bounds; null means open on that side. */
export interface NumRange {
  min: number | null;
  max: number | null;
}
export const RANGE_KEYS = ["stars", "bpm", "ar", "length"] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];
export type RangeFilters = Record<RangeKey, NumRange>;

export interface HealthResponse {
  ok: true;
  apiKeyConfigured: boolean;
  /** Where to add the Discord bot; null while it is not set up. */
  discordInvite: string | null;
}

export type DiscoverNotice = "preview" | "none" | "empty" | "too_many";

export interface DiscoverRequest {
  query: string;
  mode: Mode;
  /** Types to keep (any of them). Empty means every type. */
  styles: Exclude<MapStyle, "any">[];
  mods: Record<"EZ" | "HD" | "HR" | "DT" | "HT" | "FL", "off" | "on" | "any">;
  ppMin: number;
  ppMax: number;
  offset: number;
  /** Sort criteria, most important first. */
  sort: SortRule[];
  /** Stars, BPM and AR as played with the mods; length in seconds, with DT/HT applied. */
  ranges: RangeFilters;
}

export interface DiscoverHit {
  beatmapId: number;
  beatmapsetId: number | null;
  title: string;
  artist: string;
  creator: string;
  version: string;
  mode: Mode;
  status: BeatmapStatus;
  cover: string | null;
  stars: number;
  pp: number;
  lengthSeconds: number | null;
  /** BPM and AR with the mods applied. */
  bpm: number | null;
  ar: number | null;
  mods: string[];
  /** Main type: jump, stream or hybrid. */
  style: Exclude<MapStyle, "any"> | null;
  /** Secondary tags: speed for streams; jump, stream, tech, alt, fingercontrol for hybrids (several). */
  tags: Exclude<MapStyle, "any">[];
  /** 0 to 100. Higher means more pp for the effort. */
  farm: number;
  /** True while the type comes from metadata, before the .osu file is read. */
  estimated: boolean;
  /** What an SS (`pp`) would add to the player's total (suggestions), counted in the mode of the map. */
  gain?: number;
}

export interface DiscoverResponse {
  results: DiscoverHit[];
  scanned: number;
  total: number;
  hasMore: boolean;
  nextOffset: number;
  notice: DiscoverNotice;
  styleIgnored: boolean;
  /** Maps near the top still being analysed. Ask again shortly to refine. */
  analyzing: number;
  /** Set when the range was too wide: maps below this PP were not loaded. */
  limitedFrom: number | null;
  /** Set while the PP catalogue for this range is still arriving. Ask again shortly. */
  catalog: { loaded: number; expected: number } | null;
}

export interface CalculateRequest {
  beatmapId: number;
  mode?: Mode;
  mods: string[];
  clockRate: number | null;
  accuracy: number;
  combo: number | null;
  misses: number;
  /** Slider ends missed (osu!lazer scores only; ignored with CL). */
  sliderEndMisses?: number;
}

export interface LookupRequest {
  beatmapId?: number;
  beatmapsetId?: number;
  mode?: Mode;
  mods: string[];
  clockRate: number | null;
  accuracy: number;
  combo: number | null;
  misses: number;
}

export interface ApiErrorBody {
  error: {
    code:
      | "not_found"
      | "unavailable"
      | "api_key_missing"
      | "suspicious"
      | "invalid"
      | "rate_limited"
      | "login_off"
      | "login_failed"
      | "forbidden"
      | "signed_out";
    message: string;
  };
}

/* ---------- signed-in player ---------- */

/** How a player marked a map: to farm later, already done, or never to be suggested again. */
export type MapMark = "farm" | "done" | "no";

export interface UserProfile {
  id: number;
  username: string;
  avatarUrl: string | null;
  country: string | null;
  pp: number | null;
  rank: number | null;
  /** Rank in the player's country (missing on profiles saved before it was kept). */
  countryRank?: number | null;
  /** Profile banner (missing on profiles saved before it was kept). */
  coverUrl?: string | null;
  /** The player's main game mode on osu! (stats and top plays are for it); missing = osu! on old saves. */
  mode?: Mode;
}

/** One of the player's top 100 plays. */
export interface TopPlay {
  beatmapId: number;
  pp: number;
  accuracy: number | null;
  mods: string[];
  /** Score details (saves from before they were kept lack them). */
  misses?: number;
  combo?: number;
  n300?: number;
  n100?: number;
  n50?: number;
  /** Set on osu!stable (CL), where slider ends do not count. */
  classic?: boolean;
  /** The score's raw hit counts as osu! names them (great, ok, meh, miss, perfect, good, large_tick_hit…). */
  stats?: Record<string, number>;
  title?: string;
  artist?: string;
  version?: string;
  setId?: number;
  stars?: number;
  /** When it was set (ISO date). */
  at?: string;
}

/** What a pinned map looked like when it was pinned, to list it without a lookup. */
export interface PinInfo {
  beatmapId: number;
  beatmapsetId: number | null;
  mode: Mode;
  title: string;
  artist: string;
  version: string;
  creator: string;
  cover: string | null;
  stars: number;
  pp: number;
  mods: string[];
  lengthSeconds: number | null;
  bpm: number | null;
  ar: number | null;
  style: Exclude<MapStyle, "any"> | null;
  tags: Exclude<MapStyle, "any">[];
  /** When it was pinned (ms). */
  at: number;
}

export interface MeResponse {
  signedIn: boolean;
  /** False when the server has no osu! OAuth application set up. */
  loginAvailable: boolean;
  profile: UserProfile | null;
  marks: Record<string, MapMark>;
  pins: Record<string, PinInfo>;
  top: TopPlay[];
  /** True for the site owner: can read the feedback. */
  admin?: boolean;
  /** True when the player let the site read their osu! friends. */
  friends?: boolean;
}

export type FeedbackKind = "bug" | "idea" | "other";

export interface FeedbackItem {
  id: string;
  at: string;
  kind: FeedbackKind;
  message: string;
  contact: string | null;
  page: string | null;
  lang: string | null;
  user: { id: number; username: string } | null;
  done: boolean;
}

/** A map suggested from the player's top plays, with what an SS would add to their total. */
export interface RecommendHit extends DiscoverHit {
  gain: number;
}

export interface RecommendResponse {
  /** The player's stats in the mode of the list (it may not be their main mode). */
  profile?: UserProfile;
  /** FC (SS) pp range the suggestions come from: that of the maps in the top plays. */
  ppMin: number;
  ppMax: number;
  /** Share of a map's SS pp the player usually gets (their top plays are not all SS). */
  ratio: number;
  /** Mod combos of the top plays, most played first (share 0–1). */
  mods: { mods: string[]; share: number }[];
  /** Map types of the top plays (share 0–1). */
  styles: { style: string; share: number }[];
  /** Map types the suggestions are taken from, read from the top like a map's type. */
  wanted: string[];
  results: RecommendHit[];
}

export interface StatsCount {
  key: string;
  value: number;
}

/** One line of a list: its count, the one of the period before, and how it went day by day. */
export interface StatsRow extends StatsCount {
  before: number;
  /** By day, or by week past three months (see `trendDays`). Empty for a single day. */
  trend: number[];
}

/** What a day adds up to: sums only, so that weeks and months are exact too. */
export interface StatsDay {
  day: string;
  /** Visitors, counted once per day. */
  visits: number;
  views: number;
  /** Visits with a single page seen. */
  bounces: number;
  /** Time spent, and the visits it is known for. */
  seconds: number;
  timed: number;
  signedIn: number;
  events: number;
  loadMs: number;
  loads: number;
  /** Visits by hour of arrival, and pages by hour (null before they were counted). Paris time. */
  hours: number[];
  viewHours: number[] | null;
}

export const STATS_LISTS = ["countries", "sources", "referrers", "campaigns", "pages", "langs", "browserLangs", "browsers", "systems", "devices", "screens", "events", "bot"] as const;
export type StatsList = (typeof STATS_LISTS)[number];

/** Visit counts for the owner's stats page (no personal data). */
export interface StatsResponse {
  span: number;
  days: StatsDay[];
  /**
   * The period just before, day for day. Its last day stops at the same time of day as
   * today, save for its hours, so that the two can be compared.
   */
  before: StatsDay[];
  /** Visitors seen in the last 5 minutes, and on which pages. */
  online: number;
  onlinePages: StatsCount[];
  trendDays: 1 | 7;
  lists: Record<StatsList, StatsRow[]>;
  maps: (StatsRow & { id: number; title: string })[];
  /** Visits by time spent (STATS_LENGTHS) and by pages seen (STATS_DEPTHS). */
  lengths: number[];
  depths: number[];
}

/** Lower bounds of the groups, in seconds and in pages. */
export const STATS_LENGTHS = [0, 10, 30, 60, 180, 600, 1800] as const;
export const STATS_DEPTHS = [1, 2, 3, 6, 11, 21] as const;

/* ---------- the server's own figures (owner only) ---------- */

export const MONITOR_RANGES = ["1h", "24h", "7d", "30d", "90d"] as const;
export type MonitorRange = (typeof MONITOR_RANGES)[number];

/** A moment of the server's life. Null: the server was off, or nothing was asked. */
export interface MonitorPoint {
  at: number;
  /** Minutes measured in it. */
  minutes: number;
  requests: number | null;
  /** Answers 5xx, 4xx (429 left out) and 429. */
  errors: number | null;
  refused: number | null;
  limited: number | null;
  /** Answer times of the API in ms: half are faster than p50, 95 % than p95. */
  p50: number | null;
  p95: number | null;
  views: number | null;
  events: number | null;
  /** The most visitors online at once. */
  online: number | null;
  /** Share of the whole machine, 0 to 1: the site, and everything that runs on it. */
  cpu: number | null;
  machine: number | null;
  /** In MB. */
  memory: number | null;
  memoryUsed: number | null;
  /** The longest the server was too busy to answer, in ms. */
  lag: number | null;
  /** Calls per minute to the osu! API. */
  osu: number | null;
  /** Calls to other sites, and those that failed. */
  calls: number | null;
  callsFailed: number | null;
  /** Maps still to be read again. */
  toRead: number | null;
}

export interface MonitorTally {
  key: string;
  count: number;
  failed: number;
  avg: number;
  p95: number;
  max: number;
}

export interface MonitorProblem {
  /** Where: a route of the server, or a page of the site. */
  where: string;
  message: string;
  count: number;
  last: number;
}

export interface MonitorAlert {
  key: "errors" | "slow" | "memory" | "disk" | "osu" | "host" | "lag";
  level: "warn" | "bad";
  /** The figure that set it off: a share, ms or calls per minute. */
  value: number;
  /** The site concerned, for "host". */
  name?: string;
}

export interface MonitorResponse {
  at: number;
  range: MonitorRange;
  /** Length of a point, in ms. */
  step: number;
  points: MonitorPoint[];
  routes: MonitorTally[];
  hosts: MonitorTally[];
  /** Errors of the server, and those met by visitors' browsers. */
  problems: MonitorProblem[];
  browserProblems: MonitorProblem[];
  alerts: MonitorAlert[];
  /** Share of the time the server was up since it is measured, 0 to 1. */
  uptime: number | null;
  /** Over the whole period. */
  p50: number | null;
  p95: number | null;
  system: {
    startedAt: number;
    node: string;
    cpus: number;
    load: number[];
    memory: { site: number; heap: number; used: number; total: number };
    disk: { free: number; total: number } | null;
    /** What the site keeps on disk, biggest first. Null until it has been measured. */
    folders: { name: string; bytes: number; files: number }[] | null;
  };
  state: MonitorState;
}

/** What the site holds, and how its background work is going. */
export interface MonitorState {
  maps: { catalogue: number; known: number; toRead: number; perSecond: number | null; finishedAt: string | null };
  sources: { name: string; ok: number; limited: number; failed: number; averageMs: number | null; resting: boolean }[];
  mirrors: { name: string; ok: number; failed: number; ms: number | null; down: boolean }[];
  /** Players whose top is collected for "Maps for you", by mode. */
  players: Record<string, number>;
  accounts: { players: number; sessions: number; friends: number };
  feedback: { open: number; total: number };
}

/* ---------- "My profile": player card and "if I had FC'd" ---------- */

export interface ProfileChoke {
  beatmapId: number;
  setId: number | null;
  title: string;
  artist: string;
  version: string;
  mods: string[];
  stars: number | null;
  accuracy: number | null;
  misses: number;
  combo: number | null;
  maxCombo: number | null;
  pp: number;
  /** pp of the same score as a full combo (misses turned into 300s). */
  fcPp: number;
  /** What the FC would add to the player's total (weighted). */
  gain: number;
}

export interface ProfileInsights {
  id: number;
  username: string;
  /** The player's main mode on osu!: the stats and top plays below are for it. */
  mode: Mode;
  avatarUrl: string | null;
  country: string | null;
  pp: number;
  rank: number | null;
  countryRank: number | null;
  coverUrl: string | null;
  /** Weighted skill pp over the top plays (aim, speed, accuracy, reading). */
  skills: { aim: number; speed: number; accuracy: number; reading: number };
  /** Share of the top 20 per map type, and per mod combo over the top 100. */
  styles: { style: string; share: number }[];
  mods: { mods: string; share: number }[];
  averageAccuracy: number | null;
  medianLength: number | null;
  medianBpm: number | null;
  topPlay: { title: string; version: string; pp: number; mods: string[] } | null;
  /** null for modes other than osu! (standard), where it is not computed yet. */
  ifFc: {
    pp: number;
    gain: number;
    rank: { rank: number; exact: boolean } | null;
    chokes: ProfileChoke[];
    lost: number;
  } | null;
  /** pp and rank over time (left out when nothing is known). */
  history?: PlayerHistory;
}

/* ---------- players: history, comparison ---------- */

export interface PlayerHistory {
  /** Total pp per day, recorded by this site. */
  pp: { day: string; value: number }[];
  /**
   * Before the first recorded day: what today's top plays were already worth back then. A
   * floor, not the real total (plays beaten since are gone).
   */
  estimate: { day: string; value: number }[];
  /** Global rank per day (osu! gives the last 90 days, this site keeps them). */
  rank: { day: string; value: number }[];
}

/** One side of a comparison. */
export interface ComparedPlayer {
  insights: ProfileInsights;
}

/** A map both players have in their top 100. */
export interface CommonMap {
  beatmapId: number;
  setId: number | null;
  title: string;
  version: string;
  stars: number | null;
  a: { pp: number; accuracy: number | null; mods: string[]; misses: number };
  b: { pp: number; accuracy: number | null; mods: string[]; misses: number };
}

/** A map only one of the two has. */
export interface OnlyMap {
  beatmapId: number;
  setId: number | null;
  title: string;
  version: string;
  stars: number | null;
  mods: string[];
  pp: number;
  accuracy: number | null;
}

export interface CompareResponse {
  mode: Mode;
  a: ComparedPlayer;
  b: ComparedPlayer;
  common: CommonMap[];
  onlyA: OnlyMap[];
  onlyB: OnlyMap[];
}

/* ---------- lists: most played ---------- */

export interface PopularHit extends DiscoverHit {
  /** Share of the players looked at who have it in their top 100 (0-1). */
  share: number;
  /** Middle pp of their plays on it. */
  playedPp: number;
}

export interface PopularResponse {
  mode: Mode;
  pp: number;
  /** pp range of the players looked at, and how many there are. */
  ppMin: number;
  ppMax: number;
  players: number;
  results: PopularHit[];
}

/* ---------- replays and collections ---------- */

/** What the browser reads in a .osr file. The file itself never leaves the computer. */
export interface ReplayRequest {
  checksum: string;
  mode: Mode;
  /** Mods as acronyms. */
  mods: string[];
  /** Set on osu!lazer. */
  lazer: boolean;
  n300: number;
  n100: number;
  n50: number;
  geki: number;
  katu: number;
  misses: number;
  combo: number;
  /** osu!lazer: another speed than the mod's own (DT at 1.3×…). */
  rate?: number;
  /** osu!lazer: slider ends, then slider ticks and repeats: how many were hit, out of how many. */
  tails?: [number, number];
  ticks?: [number, number];
  /** osu!stable: the total score, from which osu! works out the slider breaks. */
  legacyScore?: number;
}

export interface ReplayResponse {
  meta: MapMeta;
  stats: MapStats;
  mods: string[];
  accuracy: number;
  combo: number;
  misses: number;
  pp: number;
  /** The same score with its misses hit and the combo kept. */
  fc: { accuracy: number; pp: number };
  ss: number;
}

/** What every object of a replay gave, in map order, to follow the pp during the play. */
export interface ReplayLiveRequest {
  checksum: string;
  mode: Mode;
  mods: string[];
  lazer: boolean;
  rate?: number;
  /** One letter per object: 3, 1, 5, 0 (miss); mania adds g (perfect) and k (200). */
  marks: string;
  /** Best combo so far, after each object. */
  combos: number[];
  /** osu!lazer only: slider ends, then slider ticks and repeats, hit so far. */
  ends?: number[];
  ticks?: number[];
}

export interface ReplayLiveResponse {
  /** pp after objects step, 2 × step, 3 × step… */
  step: number;
  pp: number[];
}

/** A skin of o!rdr's public list. */
export interface SkinEntry {
  id: number;
  name: string;
  author: string;
  file: string;
  preview: string;
}

export interface SkinsResponse {
  skins: SkinEntry[];
}

export interface CollectionResponse {
  /** MD5 of each .osu file: what osu! collections are made of. */
  checksums: Record<string, string>;
}

/* ---------- friends ---------- */

export interface Friend {
  id: number;
  username: string;
  avatarUrl: string | null;
  country: string | null;
  /** They follow the player back on osu!. */
  mutual: boolean;
  online: boolean;
  pp: number | null;
  rank: number | null;
}

/** A play from a friend's top 100. */
export interface FriendPlay {
  /** The friend's osu! id. */
  friend: number;
  beatmapId: number;
  setId: number | null;
  title: string;
  artist: string;
  version: string;
  /** Without mods, as osu! gives it. */
  stars: number | null;
  pp: number;
  accuracy: number | null;
  mods: string[];
  misses: number;
  /** When it was set (ISO date). */
  at: string;
}

/** A play that just entered a friend's top, with what it gave them. */
export interface FriendNews extends FriendPlay {
  /** Place in their top, from 1. */
  place: number;
  gain: number;
}

/** A friend who went past the player on a map both have in their top 100. */
export interface FriendPassed extends FriendPlay {
  mine: { pp: number; accuracy: number | null; mods: string[]; misses: number };
}

export interface FriendsResponse {
  /** "permission": the player has to let the site read their friends first. */
  state: "ok" | "permission";
  mode: Mode;
  friends: Friend[];
  news: FriendNews[];
  passed: FriendPassed[];
  /** Friends whose top plays are being read, or read again: worth asking again in a few seconds. */
  pending: number;
  /** Among them, the ones the page knows nothing about yet and who may have something new. */
  missing: number;
}

export interface FriendsOnMapResponse {
  state: "ok" | "permission";
  scores: FriendPlay[];
  friends: Friend[];
  /** Friends whose top plays have never been read so far: worth asking again in a few seconds. */
  pending: number;
}

/* ---------- random ---------- */

/** A map drawn at random, and the top play it looks like. */
export interface RandomPick {
  hit: DiscoverHit;
  like: { beatmapId: number; title: string; version: string; mods: string[]; pp: number };
}

export interface RandomResponse {
  picks: RandomPick[];
}
