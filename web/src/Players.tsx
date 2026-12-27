import { useEffect, useState, type FormEvent } from "react";
import { parseInput, readUser, type CompareResponse, type Mode, type OnlyMap, type ProfileChoke, type ProfileInsights } from "@osu-pp/shared";
import { useAccount } from "./account";
import { fetchCompare, fetchUser } from "./api";
import { ModBadges, StarPill } from "./Badges";
import { CopyLink } from "./CopyLink";
import { Flag, countryName } from "./Flag";
import { formatAccuracy, formatPp } from "./format";
import { OsuLoader } from "./OsuLoader";
import { HistoryCharts } from "./History";
import { Kept } from "./kept";
import { fill, useI18n } from "./i18n";
import { ModeSwitch } from "./ModeSwitch";
import { IfFc, PlayerCard } from "./Profile";
import { beatmapPath, comparePath, navigate, playerPath } from "./route";
import { readJson, writeJson } from "./storage";
import { trackEvent } from "./track";

const RECENT_KEY = "osu-pp-lookup:players";

function recentPlayers(): string[] {
  const saved = readJson<unknown>(RECENT_KEY, []);
  return Array.isArray(saved) ? saved.filter((name): name is string => typeof name === "string").slice(0, 8) : [];
}

function remember(name: string): void {
  writeJson(RECENT_KEY, [name, ...recentPlayers().filter((other) => other.toLowerCase() !== name.toLowerCase())].slice(0, 8));
}

/** "TYROOOO", "@name" or a profile link. */
function toName(text: string): string | null {
  const parsed = parseInput(text);
  return parsed.kind === "user" ? parsed.user : readUser(text.trim());
}

/** Kept so that coming back from a map shows the same page, where it was left. */
const keptPlayers = new Kept<ProfileInsights>();
const keptDuels = new Kept<CompareResponse>();

/** The mode of the address, read again at each render: "back" may lead to another one. */
const modeQuery = (): Mode | null => {
  const mode = new URLSearchParams(window.location.search).get("mode");
  return mode === "osu" || mode === "taiko" || mode === "catch" || mode === "mania" ? mode : null;
};

/* ---------- look up or compare ---------- */

export function PlayersPage() {
  const { t } = useI18n();
  const account = useAccount();
  const me = account.profile?.username ?? "";
  const [name, setName] = useState("");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [bad, setBad] = useState<"one" | "two" | null>(null);
  const recent = recentPlayers();

  useEffect(() => {
    if (me) setA((value) => value || me);
  }, [me]);

  const openOne = (event: FormEvent) => {
    event.preventDefault();
    const player = toName(name);
    if (!player) return setBad("one");
    trackEvent("player_open");
    navigate(playerPath(player));
  };
  const openTwo = (event: FormEvent) => {
    event.preventDefault();
    const [first, second] = [toName(a), toName(b)];
    if (!first || !second || first.toLowerCase() === second.toLowerCase()) return setBad("two");
    trackEvent("compare");
    navigate(comparePath(first, second));
  };

  return (
    <div className="players-page">
      <section className="panel sheet-panel">
        <h1>{t.playersTitle}</h1>
        <form className="inline-form" onSubmit={openOne}>
          <input value={name} aria-label={t.playerName} placeholder={t.playerName} maxLength={100} autoComplete="off" spellCheck={false} data-testid="player-name" onChange={(event) => { setBad(null); setName(event.target.value); }} />
          <button type="submit" className="button">
            {t.open}
          </button>
        </form>
        {bad === "one" && <p className="notice warn">{t.playerBad}</p>}
        {recent.length > 0 && (
          <p className="name-chips">
            <span>{t.playersRecent}</span>
            {recent.map((item) => (
              <a key={item} href={playerPath(item)}>
                {item}
              </a>
            ))}
          </p>
        )}
      </section>
      <section className="panel sheet-panel">
        <h2>{t.compareTitle}</h2>
        <form className="inline-form two" onSubmit={openTwo}>
          <input value={a} aria-label={`${t.playerName} 1`} placeholder={`${t.playerName} 1`} maxLength={100} autoComplete="off" spellCheck={false} data-testid="compare-a" onChange={(event) => { setBad(null); setA(event.target.value); }} />
          <span className="versus" aria-hidden="true">vs</span>
          <input value={b} aria-label={`${t.playerName} 2`} placeholder={`${t.playerName} 2`} maxLength={100} autoComplete="off" spellCheck={false} data-testid="compare-b" onChange={(event) => { setBad(null); setB(event.target.value); }} />
          <button type="submit" className="button">
            {t.compareButton}
          </button>
        </form>
        {bad === "two" && <p className="notice warn">{t.compareBad}</p>}
      </section>
    </div>
  );
}

function Loading() {
  const { t } = useI18n();
  return (
    <div className="profile-loading">
      <OsuLoader label={t.playerCardLoading} />
    </div>
  );
}

/* ---------- one player ---------- */

export function PlayerPage(props: { name: string; onOpen: (choke: ProfileChoke, mode: Mode) => void; onTitle: (title: string) => void }) {
  const { t } = useI18n();
  const account = useAccount();
  const mode = modeQuery();
  const key = `${props.name.toLowerCase()}|${mode ?? ""}`;
  const [data, setData] = useState<ProfileInsights | null>(() => keptPlayers.get(key));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const show = (answer: ProfileInsights) => {
      setData(answer);
      props.onTitle(`${answer.username} · ${formatPp(answer.pp)}pp`);
    };
    setError(null);
    const known = keptPlayers.get(key);
    if (known) return show(known);
    setData(null);
    const controller = new AbortController();
    fetchUser(props.name, mode, controller.signal)
      .then((answer) => {
        keptPlayers.set(key, answer);
        remember(answer.username);
        show(answer);
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : t.searchFailed);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const pick = (next: Mode) => navigate(`${playerPath(props.name)}?mode=${next}`, { replace: true });
  const me = account.profile?.username;

  return (
    <div className="profile-page">
      <div className="page-tools">
        <ModeSwitch value={data?.mode ?? mode ?? "osu"} disabled={!data && !error} onChange={pick} />
        {data && me && me.toLowerCase() !== data.username.toLowerCase() && (
          <a className="button ghost small" href={comparePath(me, data.username)}>
            {t.compareWithMe}
          </a>
        )}
      </div>
      {data ? (
        <>
          <PlayerCard data={data} own={false} />
          {data.history && <HistoryCharts history={data.history} own={false} />}
          <IfFc data={data} own={false} onOpen={(choke) => props.onOpen(choke, data.mode)} />
        </>
      ) : error ? (
        <p className="profile-error">{error}</p>
      ) : (
        <Loading />
      )}
    </div>
  );
}

/* ---------- two players ---------- */

/** One figure of both players, the better one highlighted. */
function Versus(props: { label: string; a: string; b: string; better: -1 | 0 | 1 }) {
  return (
    <div className="versus-row">
      <span className={props.better < 0 ? "is-better" : undefined}>{props.a}</span>
      <span className="pcard-label">{props.label}</span>
      <span className={props.better > 0 ? "is-better" : undefined}>{props.b}</span>
    </div>
  );
}

/** -1 when a is better, 1 when b is; missing values are never better. */
function compare(a: number | null, b: number | null, lowIsBetter = false): -1 | 0 | 1 {
  if (a == null || b == null || a === b) return 0;
  return (lowIsBetter ? a < b : a > b) ? -1 : 1;
}

function OnlyList(props: { title: string; maps: OnlyMap[] }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? props.maps : props.maps.slice(0, 8);
  return (
    <section className="panel sheet-panel">
      <h2>{props.title}</h2>
      {props.maps.length === 0 && <p className="help">—</p>}
      <ul className="play-list">
        {shown.map((map) => (
          <li key={map.beatmapId}>
            <a href={beatmapPath(map.beatmapId)}>
              <span className="choke-thumb" style={map.setId ? { backgroundImage: `url(https://assets.ppy.sh/beatmaps/${map.setId}/covers/list.jpg)` } : undefined} />
              <span className="choke-main">
                <span className="choke-title">
                  {map.title} <em>[{map.version}]</em>
                </span>
                <span className="choke-tags">
                  {map.stars != null && <StarPill stars={map.stars} />}
                  <ModBadges mods={map.mods} nm={t.nm} />
                  {map.accuracy != null && <span>{formatAccuracy(map.accuracy)}</span>}
                </span>
              </span>
              <b className="play-pp">{formatPp(map.pp)}pp</b>
            </a>
          </li>
        ))}
      </ul>
      {props.maps.length > 8 && (
        <button type="button" className="ghost small" onClick={() => setAll(!all)}>
          {all ? t.showLess : t.showMore}
        </button>
      )}
    </section>
  );
}

export function ComparePage(props: { a: string; b: string; onTitle: (title: string) => void }) {
  const { t, lang } = useI18n();
  const mode = modeQuery();
  const key = `${props.a}|${props.b}|${mode ?? ""}`.toLowerCase();
  const [data, setData] = useState<CompareResponse | null>(() => keptDuels.get(key));
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    const show = (answer: CompareResponse) => {
      setData(answer);
      props.onTitle(`${answer.a.insights.username} vs ${answer.b.insights.username}`);
    };
    setError(null);
    setAll(false);
    const known = keptDuels.get(key);
    if (known) return show(known);
    setData(null);
    const controller = new AbortController();
    fetchCompare(props.a, props.b, mode, controller.signal)
      .then((answer) => {
        keptDuels.set(key, answer);
        remember(answer.a.insights.username);
        remember(answer.b.insights.username);
        show(answer);
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : t.searchFailed);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const pick = (next: Mode) => navigate(`${comparePath(props.a, props.b)}?mode=${next}`, { replace: true });
  const number = (value: number) => Math.round(value).toLocaleString(lang);
  const tools = (
    <div className="page-tools">
      <ModeSwitch value={data?.mode ?? mode ?? "osu"} disabled={!data && !error} onChange={pick} />
      <CopyLink path={`${comparePath(props.a, props.b)}${data ? `?mode=${data.mode}` : ""}`} label={t.copyPageLink} />
    </div>
  );
  if (!data) {
    return (
      <div className="profile-page">
        {tools}
        {error ? <p className="profile-error">{error}</p> : <Loading />}
      </div>
    );
  }
  const a = data.a.insights;
  const b = data.b.insights;
  const ahead = data.common.filter((map) => map.a.pp > map.b.pp).length;
  const behind = data.common.filter((map) => map.b.pp > map.a.pp).length;
  const style = (player: ProfileInsights) => player.styles.slice(0, 2).map((item) => `${t.styles[item.style as keyof typeof t.styles] ?? item.style} ${Math.round(item.share * 100)} %`).join(" · ") || "—";
  const mods = (player: ProfileInsights) => player.mods.slice(0, 3).map((item) => `${item.mods === "NM" ? t.nm : item.mods} ${Math.round(item.share * 100)} %`).join(" · ") || "—";
  const minutes = (seconds: number | null) => (seconds ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}` : "—");
  const shown = all ? data.common : data.common.slice(0, 12);

  return (
    <div className="profile-page">
      {tools}
      <section className="versus-card">
        <div className="versus-heads">
          {[a, b].map((player) => (
            <a key={player.id} href={playerPath(player.username)} className="versus-head" style={player.coverUrl ? { backgroundImage: `url(${player.coverUrl})` } : undefined}>
              {player.avatarUrl && <img src={player.avatarUrl} alt="" width={72} height={72} />}
              <strong>{player.username}</strong>
              <span>
                <Flag code={player.country} /> {countryName(player.country, lang)}
              </span>
            </a>
          ))}
        </div>
        <div className="versus-rows">
          <Versus label="pp" a={number(a.pp)} b={number(b.pp)} better={compare(a.pp, b.pp)} />
          <Versus label={t.globalRank} a={a.rank ? `#${number(a.rank)}` : "—"} b={b.rank ? `#${number(b.rank)}` : "—"} better={compare(a.rank, b.rank, true)} />
          <Versus label={t.cardTopPlay} a={a.topPlay ? `${number(a.topPlay.pp)}pp` : "—"} b={b.topPlay ? `${number(b.topPlay.pp)}pp` : "—"} better={compare(a.topPlay?.pp ?? null, b.topPlay?.pp ?? null)} />
          <Versus label={t.cardAcc} a={a.averageAccuracy != null ? formatAccuracy(a.averageAccuracy) : "—"} b={b.averageAccuracy != null ? formatAccuracy(b.averageAccuracy) : "—"} better={compare(a.averageAccuracy, b.averageAccuracy)} />
          {a.ifFc && b.ifFc && <Versus label={t.ifFcTitleOther} a={`${number(a.ifFc.pp)}pp`} b={`${number(b.ifFc.pp)}pp`} better={compare(a.ifFc.pp, b.ifFc.pp)} />}
          {data.mode === "osu" && <Versus label={t.cardStyles} a={style(a)} b={style(b)} better={0} />}
          <Versus label={t.cardMods} a={mods(a)} b={mods(b)} better={0} />
          <Versus label={t.cardLength} a={minutes(a.medianLength)} b={minutes(b.medianLength)} better={0} />
          {data.mode === "osu" && <Versus label={t.cardBpm} a={a.medianBpm ? number(a.medianBpm) : "—"} b={b.medianBpm ? number(b.medianBpm) : "—"} better={0} />}
        </div>
      </section>

      <section className="panel sheet-panel">
        <h2>{fill(t.compareCommon, { n: data.common.length })}</h2>
        {data.common.length === 0 ? (
          <p className="help">{t.compareNone}</p>
        ) : (
          <>
            <p className="help">{fill(t.compareScore, { a: a.username, b: b.username, x: ahead, y: behind })}</p>
            <ul className="play-list common">
              {shown.map((map) => (
                <li key={map.beatmapId}>
                  <a href={beatmapPath(map.beatmapId)}>
                    <span className="choke-thumb" style={map.setId ? { backgroundImage: `url(https://assets.ppy.sh/beatmaps/${map.setId}/covers/list.jpg)` } : undefined} />
                    <span className="choke-main">
                      <span className="choke-title">
                        {map.title} <em>[{map.version}]</em>
                      </span>
                      {map.stars != null && (
                        <span className="choke-tags">
                          <StarPill stars={map.stars} />
                        </span>
                      )}
                    </span>
                    {(["a", "b"] as const).map((side) => (
                      <span key={side} className={`common-side${map[side].pp > map[side === "a" ? "b" : "a"].pp ? " is-better" : ""}`}>
                        <small>{side === "a" ? a.username : b.username}</small>
                        <b>{formatPp(map[side].pp)}pp</b>
                        <span>
                          {map[side].mods.join("") || t.nm} · {map[side].accuracy != null ? formatAccuracy(map[side].accuracy) : "?"}
                        </span>
                      </span>
                    ))}
                  </a>
                </li>
              ))}
            </ul>
            {data.common.length > 12 && (
              <button type="button" className="ghost small" onClick={() => setAll(!all)}>
                {all ? t.showLess : t.showMore}
              </button>
            )}
          </>
        )}
      </section>
      <div className="two-columns">
        <OnlyList title={fill(t.compareOnly, { name: a.username })} maps={data.onlyA} />
        <OnlyList title={fill(t.compareOnly, { name: b.username })} maps={data.onlyB} />
      </div>
    </div>
  );
}
