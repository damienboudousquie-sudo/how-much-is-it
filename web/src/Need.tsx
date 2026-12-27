import { useMemo, useState } from "react";
import { accuracyFor, bestAccuracy, ppForGain, ppGain, WORTH_GAIN, WORTH_MIN_ACC, WORTH_MISSES, worthPp, type FriendsOnMapResponse, type MapMeta, type TopPlay, type WorthMap } from "@osu-pp/shared";
import { useAccount } from "./account";
import { ModBadges } from "./Badges";
import { formatPp } from "./format";
import { useFriendsOnMap } from "./friendsStore";
import { fill, useI18n } from "./i18n";
import { Avatar, PlayScore, Relation } from "./People";
import { beatmapPath, FRIENDS_PATH, loginPath } from "./route";
import { trackEvent } from "./track";
import { gainText, missText, shortAccuracy } from "./Worth";
import { gainColor, useOwnMode, useScore, useWorth, verdictOf } from "./worthStore";

/**
 * On a map's page: "What do I need?", the accuracy from which the map gives the player pp with
 * a full combo or a few misses, and what their friends have on it.
 */

const RANK_FIRST = 8;
const AXIS = [90, 92, 94, 96, 98, 100];
const at = (accuracy: number) => (accuracy - WORTH_MIN_ACC) / (100 - WORTH_MIN_ACC);

export function MapNeed(props: { meta: MapMeta; mods: string[]; rate: number | null }) {
  const { t } = useI18n();
  const account = useAccount();
  const own = useOwnMode(props.meta.mode);
  const { meta } = props;
  // Only these give pp. "unknown": osu! did not answer, the map may well be ranked.
  const counts = meta.status === "ranked" || meta.status === "approved" || meta.status === "unknown";
  const board = useFriendsOnMap(meta.beatmapId, meta.mode, own && account.friends && counts);
  if (!account.ready || !counts) return null;
  if (!account.profile) {
    if (!account.loginAvailable) return null;
    return (
      <section className="card need-login">
        <div>
          <h2>{t.needTitle}</h2>
          <p>{t.needSignIn}</p>
        </div>
        <a className="login-osu" href={loginPath(beatmapPath(meta.beatmapId))} title={t.loginSafe} onClick={() => trackEvent("login_click")}>
          {t.login}
        </a>
      </section>
    );
  }
  // Their top plays are known in their main mode only.
  if (!own) return null;
  return (
    <div className="need-columns">
      <Need meta={meta} mods={props.mods} rate={props.rate} board={board} />
      <Board board={board} mine={account.topById.get(meta.beatmapId)} />
    </div>
  );
}

function Need(props: { meta: MapMeta; mods: string[]; rate: number | null; board: FriendsOnMapResponse | null }) {
  const { t } = useI18n();
  const { top, topById } = useAccount();
  const start = useScore();
  const { beatmapId, mode } = props.meta;
  const [score, setScore] = useState({ accuracy: start.accuracy, misses: start.misses });
  const map = useWorth({ beatmapId, mode, mods: props.mods, rate: props.rate });
  // The last figures stay while the ones of other mods arrive.
  const [last, setLast] = useState<WorthMap | null>(null);
  if (map && map !== last) setLast(map);
  const shown = map === null ? null : (map ?? last);
  const enough = useMemo(() => ppForGain(top, beatmapId, WORTH_GAIN), [top, beatmapId]);

  if (map === null) return null;
  if (!shown) {
    return (
      <section className="card need" aria-busy="true">
        <header className="card-head">
          <h2>{t.needTitle}</h2>
        </header>
        <div className="need-wait">
          <span className="spinner" aria-hidden="true" />
        </div>
      </section>
    );
  }
  const needs = WORTH_MISSES.map((misses) => accuracyFor(shown, misses, enough));
  const accuracy = Math.min(score.accuracy, bestAccuracy(shown, score.misses));
  const pp = worthPp(shown, accuracy, score.misses) ?? 0;
  const gain = ppGain(top, beatmapId, pp);
  const verdict = verdictOf(gain);
  const mine = topById.get(beatmapId);
  // The closest friend above the player: the one to pass.
  const rivals = (props.board?.scores ?? []).filter((play) => play.pp > (mine?.pp ?? 0));
  const rival = rivals[rivals.length - 1];
  const rivalName = rival && props.board?.friends.find((friend) => friend.id === rival.friend)?.username;
  const goals: { label: string; pp: number }[] = [
    { label: fill(t.goalGain, { pp: 5 }), pp: ppForGain(top, beatmapId, 5) },
    { label: fill(t.goalGain, { pp: 10 }), pp: ppForGain(top, beatmapId, 10) },
    ...(mine ? [{ label: fill(t.goalOwn, { pp: formatPp(mine.pp) }), pp: mine.pp + 0.01 }] : []),
    ...(rival && rivalName ? [{ label: fill(t.goalFriend, { name: rivalName, pp: formatPp(rival.pp) }), pp: rival.pp + 0.01 }] : []),
  ];

  return (
    <section className={map ? "card need" : "card need is-old"} data-testid="need">
      <header className="card-head">
        <h2>{t.needTitle}</h2>
        <ModBadges mods={shown.mods} nm={t.nm} />
      </header>
      <Headline map={shown} needs={needs} enough={enough} meta={props.meta} />
      <div className="lanes">
        {WORTH_MISSES.map((misses) => (
          <Lane
            key={misses}
            map={shown}
            misses={misses}
            need={needs[misses]!}
            beatmapId={beatmapId}
            top={top}
            on={score.misses === misses}
            accuracy={Math.min(score.accuracy, bestAccuracy(shown, misses))}
            onScore={(next) => setScore({ accuracy: next, misses })}
          />
        ))}
        <div className="lane-axis" aria-hidden="true">
          <span />
          <div>
            {AXIS.map((value) => (
              <i key={value} style={{ left: `${at(value) * 100}%` }}>
                {value}
              </i>
            ))}
          </div>
          <span />
        </div>
      </div>
      <p className="need-readout" role="status">
        <span className="need-score">
          {shortAccuracy(accuracy)} {missText(t, score.misses)}
        </span>
        <span>{formatPp(pp)} pp</span>
        <span className={`worth-gain is-${verdict}`}>{gainText(gain)} pp</span>
        <span className="need-word">{verdict === "great" ? t.needGreat : verdict === "good" ? t.needGood : verdict === "little" ? t.needLittle : t.needNothing}</span>
      </p>
      <dl className="need-goals">
        {goals.map((goal) => {
          const wanted = accuracyFor(shown, 0, goal.pp);
          return (
            <div key={goal.label}>
              <dt>{goal.label}</dt>
              <dd className={wanted == null ? "no" : undefined}>{wanted == null ? t.goalNo : fill(t.needFcAt, { acc: shortAccuracy(wanted) })}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function Headline(props: { map: WorthMap; needs: (number | null)[]; enough: number; meta: MapMeta }) {
  const { t } = useI18n();
  const full = props.needs[0];
  if (full == null) {
    return (
      <>
        <p className="need-big is-stop">{t.needStop}</p>
        <HarderMods {...props} />
      </>
    );
  }
  return <p className="need-big">{full <= WORTH_MIN_ACC ? t.needFcAny : fill(t.needFcAt, { acc: shortAccuracy(full) })}</p>;
}

/** Nothing to gain with these mods: the lightest ones that change it, if any. */
function HarderMods(props: { map: WorthMap; enough: number; meta: MapMeta }) {
  const { t } = useI18n();
  const { mods, rate, beatmapId } = props.map;
  const { mode } = props.meta;
  const free = (mod: string, ...against: string[]) => !mods.includes(mod) && !against.some((other) => mods.includes(other));
  const ask = (ok: boolean, ...more: string[]) => (ok ? { beatmapId, mode, mods: [...mods, ...more], rate } : null);
  const hd = useWorth(ask(free("HD"), "HD"));
  const hr = useWorth(ask(free("HR", "EZ"), "HR"));
  const both = useWorth(ask(free("HD") && free("HR", "EZ"), "HD", "HR"));
  const dt = useWorth(rate == null && free("DT", "HT") ? { beatmapId, mode, mods: [...mods, "DT"] } : null);
  const found = [hd, hr, both, dt]
    .flatMap((map) => {
      const accuracy = map ? accuracyFor(map, 0, props.enough) : null;
      return map && accuracy != null && accuracy <= 99 ? [{ map, accuracy }] : [];
    })
    // The easiest first: the fewest stars.
    .sort((a, b) => a.map.stars - b.map.stars || a.accuracy - b.accuracy)[0];
  return found ? <p className="need-then">{fill(t.needTryMods, { mods: found.map.mods.join(""), acc: shortAccuracy(found.accuracy) })}</p> : null;
}

function Lane(props: { map: WorthMap; misses: number; need: number | null; beatmapId: number; top: TopPlay[]; on: boolean; accuracy: number; onScore(accuracy: number): void }) {
  const { t } = useI18n();
  const { map, misses, beatmapId, top } = props;
  const best = bestAccuracy(map, misses);
  // The colour of each stretch: how much a score there would bring.
  const paint = useMemo(() => {
    const stops: string[] = [];
    for (let accuracy = WORTH_MIN_ACC; accuracy < 100; accuracy += 0.25) {
      const pp = worthPp(map, accuracy, misses);
      const gain = pp == null ? 0 : ppGain(top, beatmapId, pp);
      const color = gain >= WORTH_GAIN ? gainColor(gain) : "var(--bg-4)";
      stops.push(`${color} ${at(accuracy) * 100}%`, `${color} ${at(accuracy + 0.25) * 100}%`);
    }
    return `linear-gradient(90deg, ${stops.join(", ")})`;
  }, [map, misses, beatmapId, top]);
  return (
    <div className={props.on ? "lane on" : "lane"}>
      <span className="lane-what">{missText(t, misses)}</span>
      <div className="lane-track">
        <span className="lane-paint" style={{ background: paint }} aria-hidden="true" />
        {props.on && <span className="lane-knob" style={{ left: `calc(2px + (100% - 4px) * ${at(props.accuracy)})` }} aria-hidden="true" />}
        <input
          type="range"
          min={WORTH_MIN_ACC}
          max={100}
          step={0.1}
          value={props.accuracy}
          aria-label={fill(t.needSlide, { misses: missText(t, misses) })}
          aria-valuetext={shortAccuracy(props.accuracy)}
          onPointerDown={() => props.onScore(props.accuracy)}
          onFocus={() => props.onScore(props.accuracy)}
          onChange={(event) => props.onScore(Math.min(best, Math.round(Number(event.target.value) * 10) / 10))}
        />
      </div>
      <span className={props.need == null ? "lane-from never" : "lane-from"}>{props.need == null ? t.needNever : fill(t.needFrom, { acc: shortAccuracy(props.need) })}</span>
    </div>
  );
}

/* ---------- the friends' scores on this map ---------- */

function Board(props: { board: FriendsOnMapResponse | null; mine: TopPlay | undefined }) {
  const { t } = useI18n();
  const { profile, friends: allowed } = useAccount();
  const [all, setAll] = useState(false);
  const { board, mine } = props;
  const needsOk = !allowed || board?.state === "permission";
  const byId = new Map(board?.friends.map((friend) => [friend.id, friend]) ?? []);
  const rows = [
    ...(board?.scores ?? []).map((play) => ({ friend: byId.get(play.friend) ?? null, pp: play.pp, mods: play.mods, accuracy: play.accuracy, misses: play.misses })),
    ...(mine ? [{ friend: null, pp: mine.pp, mods: mine.mods, accuracy: mine.accuracy, misses: mine.misses ?? 0 }] : []),
  ].sort((a, b) => b.pp - a.pp);
  const visible = all || rows.length <= RANK_FIRST + 1 ? rows : rows.filter((row, index) => index < RANK_FIRST || row.friend == null);
  return (
    <section className="card board">
      <header className="card-head">
        <h2>{t.mapFriends}</h2>
      </header>
      {needsOk ? (
        <div className="board-ask">
          <p>{t.friendsAllow}</p>
          <a className="button ghost small" href={loginPath(FRIENDS_PATH)} onClick={() => trackEvent("friends_allow")}>
            {t.friendsAllowButton}
          </a>
        </div>
      ) : (
        <>
          {rows.length > 0 && (
            <ol className="rank-list">
              {visible.map((row) => (
                <li key={row.friend?.id ?? 0}>
                  <div className={row.friend ? "rank-row" : "rank-row me"}>
                    <span className="rank-n">{rows.indexOf(row) + 1}</span>
                    <Avatar name={row.friend?.username ?? profile?.username ?? ""} url={row.friend?.avatarUrl ?? profile?.avatarUrl ?? null} size={32} online={row.friend?.online} />
                    <span className="rank-who">
                      <span className="rank-name">
                        <span>{row.friend?.username ?? t.you}</span>
                        {row.friend && <Relation friend={row.friend} />}
                      </span>
                      <small>
                        <PlayScore play={row} />
                        {row.mods.length > 0 && ` ${row.mods.join("")}`}
                      </small>
                    </span>
                    <span className="rank-pp">
                      {formatPp(row.pp)} <small>pp</small>
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {visible.length < rows.length && (
            <button type="button" className="ghost small rank-more" onClick={() => setAll(true)}>
              {t.showMore}
            </button>
          )}
          {board && board.pending === 0 && board.scores.length === 0 && <p className="board-none">{t.mapFriendsNone}</p>}
          {(!board || board.pending > 0) && (
            <p className="friends-reading" role="status">
              <span className="spinner small" aria-hidden="true" /> {board ? fill(t.friendsReading, { n: board.pending }) : t.friendsLoading}
            </p>
          )}
        </>
      )}
    </section>
  );
}
