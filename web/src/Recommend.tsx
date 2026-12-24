import { useEffect, useRef, useState } from "react";
import { trackEvent } from "./track";
import { emptyFilters, FINDER_MODS, type DiscoverHit, type MapStyle, type Mode, type RecommendResponse, type UserProfile } from "@osu-pp/shared";
import { useAccount } from "./account";
import { Flag, countryName } from "./Flag";
import { pinSource } from "./Marks";
import { MapCard } from "./Finder";
import { formatPp } from "./format";
import { currentLang, fill, useI18n } from "./i18n";
import { ModFilters, type ModChoices } from "./ModFilters";
import { ModeSwitch, usePlayerMode } from "./ModeSwitch";
import { OsuLoader } from "./OsuLoader";
import { readJson, writeJson } from "./storage";

const pct = (share: number) => `${Math.round(share * 100)} %`;

/**
 * Rank brackets drawn in the osu! tier colours (iron to lustrous, the colours osu! uses
 * for its tiers), from the top 100 down.
 */
export const TIERS: { max: number; name: string }[] = [
  { max: 100, name: "lustrous" },
  { max: 1000, name: "radiant" },
  { max: 5000, name: "rhodium" },
  { max: 10000, name: "platinum" },
  { max: 50000, name: "gold" },
  { max: 100000, name: "silver" },
  { max: 500000, name: "bronze" },
  { max: Infinity, name: "iron" },
];

export function tierOf(rank: number | null): string {
  if (rank == null || rank <= 0) return "iron";
  return TIERS.find((tier) => rank <= tier.max)!.name;
}

/** The signed-in player as a small osu!-style card: avatar, name, flag, ranks and pp. */
function PlayerCard(props: { profile?: UserProfile | null }) {
  const { t, lang } = useI18n();
  const account = useAccount();
  const profile = props.profile ?? account.profile;
  if (!profile) return null;
  const number = (value: number) => value.toLocaleString(lang);
  return (
    <a className="player-card" href="/profile">
      {profile.avatarUrl && <img className="player-avatar" src={profile.avatarUrl} alt="" width={64} height={64} />}
      <span className="player-main">
        <span className="player-name">{profile.username}</span>
        {profile.country && (
          <span className="player-country">
            <Flag code={profile.country} />
            {countryName(profile.country, lang)}
          </span>
        )}
      </span>
      <span className="player-figures">
        <span className={`player-rank tier-${tierOf(profile.rank)}`} title={t.globalRank}>
          <small>{t.globalRank}</small>
          {profile.rank ? `#${number(profile.rank)}` : "—"}
        </span>
        {profile.countryRank != null && (
          <span className="player-figure" title={t.countryRank}>
            <small>{t.countryRank}</small>#{number(profile.countryRank)}
          </span>
        )}
        {profile.pp != null && (
          <span className="player-figure is-pp">
            <small>pp</small>
            {number(Math.round(profile.pp))}
          </span>
        )}
      </span>
    </a>
  );
}

const MODS_KEY = "osu-pp-lookup:foryou-mod-filters";

/** What was chosen last time; null: the mods of the player's own top plays. */
function savedChoices(): ModChoices | null {
  const saved = readJson<Partial<ModChoices> | null>(MODS_KEY, null);
  if (!saved || typeof saved !== "object" || !FINDER_MODS.every((mod) => ["on", "off", "any"].includes(saved[mod] ?? ""))) return null;
  return saved as ModChoices;
}

/** As the address of the request: "" for the player's own mods. */
function modQuery(choices: ModChoices | null): string {
  if (!choices) return "";
  const of = (choice: string) => FINDER_MODS.filter((mod) => choices[mod] === choice).join("");
  const [on, any] = [of("on"), of("any")];
  if (!on && !any) return "&with=NM";
  return `${on ? `&with=${on}` : ""}${any ? `&either=${any}` : ""}`;
}

/** Tillerino-style suggestions built from the signed-in player's top plays. */
/** The last list, kept so coming back from a map shows the same suggestions. */
let lastList: { player: number; mode: Mode; combo: string; data: RecommendResponse; shown: number[] } | null = null;

export function ForYou(props: { onOpen(hit: DiscoverHit): void }) {
  const { t } = useI18n();
  const account = useAccount();
  const player = account.profile?.id ?? 0;
  const [mode, setMode] = usePlayerMode();
  const [choices, setChoices] = useState(savedChoices);
  const combo = modQuery(choices);
  const kept = lastList && lastList.player === player && lastList.mode === mode && lastList.combo === combo ? lastList : null;
  const [data, setData] = useState<RecommendResponse | null>(kept?.data ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [round, setRound] = useState(0);
  // Maps shown before a refresh, so the next list brings new ones.
  const shown = useRef<number[]>(kept?.shown ?? []);
  const chosen = useRef(false);
  const signedIn = account.profile != null;

  useEffect(() => {
    if (!signedIn) return;
    if (round === 0 && data && lastList?.player === player && lastList.mode === mode && lastList.combo === combo) return;
    let alive = true;
    setLoading(true);
    setError(null);
    const skip = round > 0 ? `&skip=${shown.current.slice(-400).join(",")}` : "";
    const ask = () =>
      fetch(`/api/recommend?mode=${mode}${combo}${skip}`, { headers: { "x-lang": currentLang() }, cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) {
            const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
            throw new Error(body?.error?.message ?? response.statusText);
          }
          return (await response.json()) as RecommendResponse;
        })
        .then((answer) => {
          if (!alive) return;
          shown.current = [...shown.current, ...answer.results.map((hit) => hit.beatmapId)];
          // Cards show the FC pp (the range is in FC pp); the gain uses what the player would really get.
          const next = { ...answer, results: answer.results.map((hit) => ({ ...hit, expectedPp: Math.round(hit.pp * answer.ratio) })) };
          lastList = { player, mode, combo, data: next, shown: shown.current };
          setData(next);
        })
        .catch((failure) => alive && setError(failure instanceof Error ? failure.message : String(failure)))
        .finally(() => alive && setLoading(false));
    // Mods are often changed several clicks in a row: only the last choice is asked for.
    const wait = window.setTimeout(ask, chosen.current ? 450 : 0);
    chosen.current = false;
    return () => {
      alive = false;
      window.clearTimeout(wait);
    };
  }, [signedIn, round, account.top.length, mode, combo]);

  const choose = (next: ModChoices | null) => {
    trackEvent("foryou_mods");
    chosen.current = true;
    shown.current = [];
    setRound(0);
    setData(null);
    setChoices(next);
    writeJson(MODS_KEY, next);
  };

  // "Not for me": gone from the list at once, with a way back for a slip of the finger.
  const [dropped, setDropped] = useState<DiscoverHit | null>(null);
  const drop = (hit: DiscoverHit) => {
    trackEvent("pin_no");
    account.setMark(hit.beatmapId, "no", pinSource(hit));
    setDropped(hit);
  };
  const results = data?.results.filter((hit) => account.markOf(hit.beatmapId) !== "no") ?? [];

  if (!account.ready) return null;

  return (
    <section className="finder pinned for-you">
      <div className="panel pinned-head for-you-head">
        <h2>{t.forYou}</h2>
        {!signedIn && <p className="help">{t.forYouSignIn}</p>}
        {signedIn && (
          <ModeSwitch
            value={mode}
            disabled={loading}
            onChange={(next) => {
              trackEvent("foryou_mode");
              shown.current = [];
              setData(null);
              setMode(next);
            }}
          />
        )}
        {signedIn && (
          <button type="button" className="button ghost small" disabled={loading} onClick={() => {
              trackEvent("foryou_refresh");
              setRound((value) => value + 1);
            }}>
            {t.forYouRefresh}
          </button>
        )}
        {signedIn && (
          <div className="for-you-mods" role="group" aria-label={t.mods}>
            <button type="button" className={`mod-filter mod-mine${choices ? "" : " on"}`} aria-pressed={choices == null} onClick={() => choose(null)}>
              <strong>{t.forYouMyMods}</strong>
            </button>
            <button type="button" className={`mod-filter mod-NM${combo === "&with=NM" ? " on" : ""}`} aria-pressed={combo === "&with=NM"} onClick={() => choose(emptyFilters())}>
              <strong>NM</strong>
            </button>
            <ModFilters choices={choices} used={data?.mods.flatMap((item) => item.mods)} onChange={choose} />
          </div>
        )}
        {data && data.results.length > 0 && (
          <dl className="for-you-profile">
            <div>
              <dt>{t.forYouRange}</dt>
              <dd>
                {formatPp(data.ppMin)}–{formatPp(data.ppMax)} pp
              </dd>
            </div>
            <div>
              <dt>{t.forYouLevel}</dt>
              <dd>{fill(t.forYouRatio, { pct: pct(data.ratio) })}</dd>
            </div>
            <div>
              <dt>{t.forYouMods}</dt>
              <dd>{data.mods.map((item) => `${item.mods.join("") || t.nm} ${pct(item.share)}`).join(" · ")}</dd>
            </div>
            {data.styles.length > 0 && (
              <div>
                <dt>{t.forYouTypes}</dt>
                <dd>
                  {data.styles
                    .slice(0, 3)
                    .map((item) => `${t.styles[item.style as MapStyle] ?? item.style} ${pct(item.share)}`)
                    .join(" · ")}
                </dd>
              </div>
            )}
            {data.wanted.length > 0 && (
              <div>
                <dt>{t.forYouShown}</dt>
                <dd>{data.wanted.map((style) => t.styles[style as MapStyle] ?? style).join(" · ")}</dd>
              </div>
            )}
          </dl>
        )}
        {!signedIn && (
          <div className="login-block">
            <a className="login-osu" href="/api/auth/login" title={t.loginSafe} onClick={() => trackEvent("login_click")}>
              {t.login}
            </a>
          </div>
        )}
      </div>
      <PlayerCard profile={data?.profile} />
      {error && <p className="notice error">{error}</p>}
      {loading && !data && <OsuLoader label={t.forYouLoading} />}
      {data && data.results.length === 0 && !loading && <p className="empty">{t.forYouEmpty}</p>}
      {data && data.results.length > 0 && (
        <div className="map-list">
          {results.map((hit, index) => (
            <MapCard key={`${hit.beatmapId}:${hit.mods.join("")}`} hit={hit} rank={index + 1} showRank onOpen={props.onOpen} onDrop={drop} />
          ))}
        </div>
      )}
      {dropped && account.markOf(dropped.beatmapId) === "no" && (
        <div className="toast" role="status">
          <span>{fill(t.dropped, { title: dropped.title })}</span>
          <button
            type="button"
            onClick={() => {
              account.setMark(dropped.beatmapId, null);
              setDropped(null);
            }}
          >
            {t.undo}
          </button>
          <button type="button" className="toast-close" aria-label="×" onClick={() => setDropped(null)}>
            ×
          </button>
        </div>
      )}
    </section>
  );
}

/** How osu! names a mode. */
export function modeName(mode: string): string {
  return mode === "osu" ? "osu!" : mode === "catch" ? "osu!catch" : `osu!${mode}`;
}
