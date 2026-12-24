import { useEffect, useRef, useState } from "react";
import { trackEvent } from "./track";
import type { DiscoverHit, MapStyle, Mode, RecommendResponse, UserProfile } from "@osu-pp/shared";
import { useAccount } from "./account";
import { Flag, countryName } from "./Flag";
import { pinSource } from "./Marks";
import { MapCard } from "./Finder";
import { formatPp } from "./format";
import { currentLang, fill, useI18n } from "./i18n";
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

/** The mods that change a map's pp, in osu!'s order, and the two pairs that cannot go together. */
const PICK_MODS = ["EZ", "HD", "HR", "DT", "HT", "FL"] as const;
const APART: Record<string, string> = { EZ: "HR", HR: "EZ", DT: "HT", HT: "DT" };
const COMBO_KEY = "osu-pp-lookup:foryou-mods";

/** "" = the mods of the player's top, "NM" = no mod, else a combination such as "HDDT". */
function ModPicker(props: { value: string; onChange: (combo: string) => void }) {
  const { t } = useI18n();
  const on: string[] = props.value === "NM" ? [] : (props.value.match(/.{2}/g) ?? []);
  const toggle = (mod: string) => {
    const next = on.includes(mod) ? on.filter((item) => item !== mod) : [...on.filter((item) => item !== APART[mod]), mod];
    props.onChange(PICK_MODS.filter((item) => next.includes(item)).join(""));
  };
  return (
    <div className="mod-pick" role="group" aria-label={t.mods}>
      <button type="button" className="mod-pick-all" aria-pressed={props.value === ""} onClick={() => props.onChange("")}>
        {t.forYouMyMods}
      </button>
      <button type="button" className="mod-NM" aria-pressed={props.value === "NM"} onClick={() => props.onChange(props.value === "NM" ? "" : "NM")}>
        NM
      </button>
      {PICK_MODS.map((mod) => (
        <button key={mod} type="button" className={`mod-${mod}`} aria-pressed={on.includes(mod)} onClick={() => toggle(mod)}>
          {mod}
        </button>
      ))}
    </div>
  );
}

/** Tillerino-style suggestions built from the signed-in player's top plays. */
/** The last list, kept so coming back from a map shows the same suggestions. */
let lastList: { player: number; mode: Mode; combo: string; data: RecommendResponse; shown: number[] } | null = null;

export function ForYou(props: { onOpen(hit: DiscoverHit): void }) {
  const { t } = useI18n();
  const account = useAccount();
  const player = account.profile?.id ?? 0;
  const [mode, setMode] = usePlayerMode();
  const [combo, setCombo] = useState(() => {
    const saved = readJson<unknown>(COMBO_KEY, "");
    return typeof saved === "string" && /^(NM|(EZ|HD|HR|DT|HT|FL)*)$/.test(saved) ? saved : "";
  });
  const kept = lastList && lastList.player === player && lastList.mode === mode && lastList.combo === combo ? lastList : null;
  const [data, setData] = useState<RecommendResponse | null>(kept?.data ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [round, setRound] = useState(0);
  // Maps shown before a refresh, so the next list brings new ones.
  const shown = useRef<number[]>(kept?.shown ?? []);
  const signedIn = account.profile != null;

  useEffect(() => {
    if (!signedIn) return;
    if (round === 0 && data && lastList?.player === player && lastList.mode === mode && lastList.combo === combo) return;
    let alive = true;
    setLoading(true);
    setError(null);
    const skip = round > 0 ? `&skip=${shown.current.slice(-400).join(",")}` : "";
    fetch(`/api/recommend?mode=${mode}${combo ? `&mods=${combo}` : ""}${skip}`, { headers: { "x-lang": currentLang() }, cache: "no-store" })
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
    return () => {
      alive = false;
    };
  }, [signedIn, round, account.top.length, mode, combo]);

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
          <ModPicker
            value={combo}
            onChange={(next) => {
              trackEvent("foryou_mods");
              shown.current = [];
              setRound(0);
              setData(null);
              setCombo(next);
              writeJson(COMBO_KEY, next);
            }}
          />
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
