import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Friend, FriendNews, FriendPassed, Mode } from "@osu-pp/shared";
import { accuracyFor } from "@osu-pp/shared";
import { useAccount } from "./account";
import { ModBadges, StarPill } from "./Badges";
import { formatPp, plainClick } from "./format";
import { hidePassed, playKey, refreshFriends, scoped, setScope, useFriends, useFriendsPage } from "./friendsStore";
import { fill, useI18n } from "./i18n";
import { OsuLoader } from "./OsuLoader";
import { Avatar, Phrase, PlayScore, Relation } from "./People";
import { beatmapPath, FRIENDS_PATH, loginPath, playerPath } from "./route";
import { playNews, setSounds, soundsOn } from "./sounds";
import { trackEvent } from "./track";
import { shortAccuracy, WorthAhead, WorthBar, WorthLine } from "./Worth";
import { useWorth } from "./worthStore";

/** Shown at once; the rest on request. */
const PASSED_FIRST = 3;
const NEWS_FIRST = 12;
const RANK_FIRST = 12;

export interface PlayTarget {
  beatmapId: number;
  setId: number | null;
  mods: string[];
}

export function coverOf(setId: number | null): string | null {
  return setId ? `https://assets.ppy.sh/beatmaps/${setId}/covers/card.jpg` : null;
}

const agoFormats = new Map<string, Intl.RelativeTimeFormat>();

/** "3 hours ago", in the language of the site. */
export function agoText(at: string, lang: string, now = Date.now()): string {
  const minutes = Math.min(0, (Date.parse(at) - now) / 60_000);
  let format = agoFormats.get(lang);
  if (!format) agoFormats.set(lang, (format = new Intl.RelativeTimeFormat(lang, { numeric: "auto" })));
  if (minutes > -60) return format.format(Math.round(minutes), "minute");
  if (minutes > -60 * 24) return format.format(Math.round(minutes / 60), "hour");
  return format.format(Math.round(minutes / 60 / 24), "day");
}

export function FriendsPage(props: { onOpen(play: PlayTarget, mode: Mode): void }) {
  const { t } = useI18n();
  const account = useAccount();
  useFriendsPage();
  useEffect(() => trackEvent("friends_open"), []);
  if (!account.ready) return null;
  if (!account.profile) {
    return (
      <Gate text={t.friendsSignIn}>
        <a className="login-osu" href={loginPath(FRIENDS_PATH)} title={t.loginSafe} onClick={() => trackEvent("login_click")}>
          {t.login}
        </a>
      </Gate>
    );
  }
  return <Circle onOpen={props.onOpen} allowed={account.friends} />;
}

function Gate(props: { text: string; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <section className="friends">
      <div className="panel gate">
        <h2>{t.friendsTitle}</h2>
        <p>{props.text}</p>
        {props.children}
      </div>
    </section>
  );
}

function Circle(props: { onOpen(play: PlayTarget, mode: Mode): void; allowed: boolean }) {
  const { t } = useI18n();
  const account = useAccount();
  const { data, loading, error, scope, fresh, hidden } = useFriends();
  const [only, setOnly] = useState<number | null>(null);
  const [sounds, setSoundsOn] = useState(soundsOn);

  if (!props.allowed || data?.state === "permission") {
    return (
      <Gate text={t.friendsAllow}>
        <a className="login-osu" href={loginPath(FRIENDS_PATH)} title={t.loginSafe} onClick={() => trackEvent("friends_allow")}>
          {t.friendsAllowButton}
        </a>
      </Gate>
    );
  }

  const friends = data ? scoped(data, scope) : [];
  const mutuals = data?.friends.filter((friend) => friend.mutual).length ?? 0;
  const byId = new Map(friends.map((friend) => [friend.id, friend]));
  const chosen = only != null ? (byId.get(only) ?? null) : null;
  const passed = (data?.passed ?? []).filter((play) => byId.has(play.friend) && !hidden.has(playKey(play)));
  const news = (data?.news ?? []).filter((play) => (chosen ? play.friend === chosen.id : byId.has(play.friend)));
  const mode = data?.mode ?? account.profile?.mode ?? "osu";
  const open = (play: PlayTarget) => props.onOpen(play, mode);

  return (
    <section className="friends">
      <div className="panel friends-head">
        <h2>{t.friendsTitle}</h2>
        {data && data.friends.length > 0 && (
          <div className="mode-switch small" role="group" aria-label={t.friendsTitle}>
            {(["mutual", "all"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={scope === item}
                className={scope === item ? "is-on" : undefined}
                onClick={() => {
                  setOnly(null);
                  setScope(item);
                }}
              >
                {item === "mutual" ? t.scopeMutual : t.scopeAll} <span className="switch-count">{item === "mutual" ? mutuals : data.friends.length}</span>
              </button>
            ))}
          </div>
        )}
        <div className="friends-tools">
          <button
            type="button"
            role="switch"
            aria-checked={sounds}
            className="toggle"
            onClick={() => {
              trackEvent("friends_sound");
              setSounds(!sounds);
              setSoundsOn(!sounds);
              // Turned on: a taste of them.
              if (!sounds) playNews();
            }}
          >
            <span className="toggle-track" aria-hidden="true" />
            {t.sounds}
          </button>
          <button type="button" className="button ghost small" disabled={loading} onClick={() => void refreshFriends()}>
            {t.friendsRefresh}
          </button>
        </div>
      </div>

      {error && <p className="notice error">{error}</p>}
      {!data && !error && <OsuLoader label={t.friendsLoading} />}
      {data && data.friends.length === 0 && <p className="friends-calm">{t.friendsNone}</p>}
      {data && data.friends.length > 0 && (
        <>
          {data.missing > 0 && (
            <p className="friends-reading" role="status">
              <span className="spinner small" aria-hidden="true" /> {fill(t.friendsReading, { n: data.missing })}
            </p>
          )}
          {scope === "mutual" && mutuals === 0 && <p className="friends-calm">{t.friendsNoMutual}</p>}
          <Passed plays={passed} friends={byId} fresh={fresh} mode={mode} waiting={data.missing > 0} onOpen={open} />
          <div className="friends-grid">
            <News
              key={`${scope}:${only ?? ""}`}
              plays={news}
              friends={byId}
              chosen={chosen}
              fresh={fresh}
              mode={mode}
              waiting={data.missing > 0}
              onAll={() => setOnly(null)}
              onOpen={open}
            />
            <Ranking friends={friends} only={only} onPick={(id) => setOnly((current) => (current === id ? null : id))} />
          </div>
        </>
      )}
    </section>
  );
}

/* ---------- they just passed you ---------- */

function Passed(props: { plays: FriendPassed[]; friends: Map<number, Friend>; fresh: ReadonlySet<string>; mode: Mode; waiting: boolean; onOpen(play: PlayTarget): void }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? props.plays : props.plays.slice(0, PASSED_FIRST);
  return (
    <section className="friends-part">
      <h3>
        {t.passedTitle}
        {props.plays.length > 0 && <span className="part-count">{props.plays.length}</span>}
      </h3>
      {props.plays.length === 0 && !props.waiting && <p className="friends-calm">{t.passedNone}</p>}
      <div className="passed-list">
        {shown.map((play, index) => (
          <PassedRow
            key={playKey(play)}
            play={play}
            friend={props.friends.get(play.friend)!}
            isNew={props.fresh.has(playKey(play))}
            order={index}
            mode={props.mode}
            onOpen={() => props.onOpen({ beatmapId: play.beatmapId, setId: play.setId, mods: play.mine.mods })}
            onHide={() => hidePassed(play, props.plays.length === 1)}
          />
        ))}
      </div>
      {props.plays.length > shown.length && (
        <div className="more">
          <button type="button" className="ghost" onClick={() => setAll(true)}>
            {t.showMore} ({props.plays.length - shown.length})
          </button>
        </div>
      )}
    </section>
  );
}

function PassedRow(props: { play: FriendPassed; friend: Friend; isNew: boolean; order: number; mode: Mode; onOpen(): void; onHide(): void }) {
  const { t, lang } = useI18n();
  const { play, friend } = props;
  const cover = coverOf(play.setId);
  // With the player's own mods first; with the friend's when their own cannot do it.
  const sameMods = play.mine.mods.join() === play.mods.join();
  const mine = useWorth({ beatmapId: play.beatmapId, mode: props.mode, mods: play.mine.mods });
  const theirs = useWorth(sameMods ? null : { beatmapId: play.beatmapId, mode: props.mode, mods: play.mods });
  const needed = play.pp + 0.01;
  const own = mine ? accuracyFor(mine, 0, needed) : null;
  const other = theirs ? accuracyFor(theirs, 0, needed) : null;
  const way = own != null && (own <= 99.5 || other == null) ? { accuracy: own, mods: play.mine.mods } : other != null ? { accuracy: other, mods: play.mods } : null;
  const waiting = mine === undefined || (!sameMods && theirs === undefined && way == null);
  return (
    <article className={props.isNew ? "passed is-new" : "passed"} style={{ animationDelay: `${Math.min(props.order, 6) * 70}ms` }}>
      {cover && <span className="map-bg" style={{ backgroundImage: `url(${cover})` }} aria-hidden="true" />}
      <Avatar name={friend.username} url={friend.avatarUrl} size={44} online={friend.online} />
      <div className="passed-main">
        <p className="passed-who">
          <Phrase text={t.passedOn} parts={{ name: friend.username, map: play.title }} />
        </p>
        <p className="passed-duel">
          {fill(t.passedDuel, { pp: formatPp(play.pp), mine: formatPp(play.mine.pp) })} · {agoText(play.at, lang)}
        </p>
      </div>
      <p className="passed-back">
        <small>{t.passedBack}</small>
        <strong>
          {waiting ? "…" : way ? fill(t.needFcAt, { acc: shortAccuracy(way.accuracy) }) : `> ${formatPp(play.pp)} pp`}
          {!waiting && way && way.mods.length > 0 && <ModBadges mods={way.mods} nm={t.nm} />}
        </strong>
      </p>
      <a
        className="button ghost small"
        href={beatmapPath(play.beatmapId)}
        onClick={(event) => {
          if (!plainClick(event)) return;
          event.preventDefault();
          props.onOpen();
        }}
      >
        {t.seeMap}
      </a>
      <button type="button" className="passed-hide" aria-label={`${t.hide}: ${play.title}`} title={t.hide} onClick={props.onHide}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      </button>
    </article>
  );
}

/* ---------- their new top plays ---------- */

function News(props: {
  plays: FriendNews[];
  friends: Map<number, Friend>;
  chosen: Friend | null;
  fresh: ReadonlySet<string>;
  mode: Mode;
  waiting: boolean;
  onAll(): void;
  onOpen(play: PlayTarget): void;
}) {
  const { t } = useI18n();
  const { gainFor, top } = useAccount();
  const [useful, setUseful] = useState(false);
  const [shown, setShown] = useState(NEWS_FIRST);
  // Useful: the same score would bring pp, and is not far above what the player can do.
  const reach = (top[0]?.pp ?? 0) * 1.1;
  const list = useMemo(
    () => (useful ? props.plays.filter((play) => play.pp <= reach && gainFor(play.beatmapId, play.pp) >= 1) : props.plays),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [useful, props.plays, reach, top],
  );
  return (
    <section className="friends-part">
      <div className="part-head">
        <h3>{t.newsTitle}</h3>
        {props.chosen && (
          <span className="only-chip">
            <a href={playerPath(props.chosen.username)} title={fill(t.profileOf, { name: props.chosen.username })}>
              <Avatar name={props.chosen.username} url={props.chosen.avatarUrl} size={20} />
              {props.chosen.username}
            </a>
            <button type="button" aria-label={t.scopeAll} title={t.scopeAll} onClick={props.onAll}>
              ×
            </button>
          </span>
        )}
        <div className="tabs" role="group" aria-label={t.newsTitle}>
          {[false, true].map((value) => (
            <button key={String(value)} type="button" aria-pressed={useful === value} className={useful === value ? "tab on" : "tab"} onClick={() => { setUseful(value); setShown(NEWS_FIRST); }}>
              {value ? t.newsUseful : t.newsAll}
            </button>
          ))}
        </div>
      </div>
      {props.plays.length > 0 && <WorthBar />}
      {list.length === 0 && !props.waiting && <p className="friends-calm">{useful && props.plays.length > 0 ? t.newsNoneUseful : t.newsNone}</p>}
      <div className="news-list">
        {list.slice(0, shown).map((play, index) => (
          <NewsCard key={playKey(play)} play={play} friend={props.friends.get(play.friend)!} isNew={props.fresh.has(playKey(play))} order={index} mode={props.mode} onOpen={() => props.onOpen(play)} />
        ))}
      </div>
      {list.length > shown && (
        <div className="more">
          <WorthAhead maps={list.map((play) => ({ beatmapId: play.beatmapId, mode: props.mode, mods: play.mods }))} shown={shown} step={NEWS_FIRST} />
          <button type="button" className="ghost" onClick={() => setShown(shown + NEWS_FIRST)}>
            {t.showMore}
          </button>
        </div>
      )}
    </section>
  );
}

function NewsCard(props: { play: FriendNews; friend: Friend; isNew: boolean; order: number; mode: Mode; onOpen(): void }) {
  const { t, lang } = useI18n();
  const { play, friend } = props;
  const [coverFailed, setCoverFailed] = useState(false);
  const cover = coverFailed ? null : coverOf(play.setId);
  // osu! gives the stars without mods: ours know the mods of the play.
  const map = useWorth({ beatmapId: play.beatmapId, mode: props.mode, mods: play.mods });
  const stars = map?.stars ?? (play.mods.length === 0 ? play.stars : null);
  return (
    <a
      className={props.isNew ? "map news is-new" : "map news"}
      style={props.isNew ? { animationDelay: `${Math.min(props.order, 6) * 85}ms` } : undefined}
      href={beatmapPath(play.beatmapId)}
      onClick={(event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        props.onOpen();
      }}
    >
      {cover && <span className="map-bg" style={{ backgroundImage: `url(${cover})` }} aria-hidden="true" />}
      <span className="map-cover">{cover && <img src={cover} alt="" loading="lazy" decoding="async" onError={() => setCoverFailed(true)} />}</span>
      <span className="map-main">
        <span className="news-by">
          <Avatar name={friend.username} url={friend.avatarUrl} size={20} />
          <b>{friend.username}</b>
          <Relation friend={friend} />
          <span>{agoText(play.at, lang)}</span>
          {props.isNew && <em className="news-new">{t.isNew}</em>}
        </span>
        <span className="map-title">{play.title}</span>
        <span className="map-sub">
          {play.artist} · <em>{play.version}</em>
        </span>
        <span className="map-tags">
          {stars != null && <StarPill stars={stars} />}
          <ModBadges mods={play.mods} nm={t.nm} />
          <PlayScore play={play} />
        </span>
      </span>
      <span className="map-side">
        <span className="map-pp">
          {formatPp(play.pp)}
          <small>pp</small>
        </span>
        <span className="news-place">{fill(t.newsPlace, { n: play.place })}</span>
      </span>
      <WorthLine beatmapId={play.beatmapId} mode={props.mode} mods={play.mods} />
    </a>
  );
}

/* ---------- ranking ---------- */

function Ranking(props: { friends: Friend[]; only: number | null; onPick(id: number): void }) {
  const { t } = useI18n();
  const { profile } = useAccount();
  const [all, setAll] = useState(false);
  const me = { id: 0, pp: profile?.pp ?? 0 };
  const table = [...props.friends.filter((friend) => friend.pp != null).map((friend) => ({ id: friend.id, pp: friend.pp!, friend })), { ...me, friend: null }].sort((a, b) => b.pp - a.pp);
  const mine = table.findIndex((row) => row.friend == null);
  const above = table[mine - 1]?.friend;
  // Long list: the first ones, and the player with whoever is around them.
  const visible = all || table.length <= RANK_FIRST + 3 ? table.map((_, index) => index) : table.map((_, index) => index).filter((index) => index < RANK_FIRST - 3 || Math.abs(index - mine) <= 1);
  return (
    <section className="friends-part rank-part">
      <h3>{t.rankTitle}</h3>
      <div className="card rank-card">
        <ol className="rank-list">
          {visible.map((index, at) => {
            const row = table[index]!;
            const gap = at > 0 && visible[at - 1] !== index - 1;
            const inside = (
              <>
                <span className="rank-n">{index + 1}</span>
                <Avatar name={row.friend?.username ?? profile?.username ?? ""} url={row.friend?.avatarUrl ?? profile?.avatarUrl ?? null} size={32} online={row.friend?.online} />
                <span className="rank-who">
                  <span className="rank-name">
                    <span>{row.friend?.username ?? t.you}</span>
                    {row.friend && <Relation friend={row.friend} />}
                  </span>
                  {!row.friend && above && <small><Phrase text={t.rankToPass} parts={{ pp: formatPp(Math.max(1, Math.ceil(table[mine - 1]!.pp - row.pp))), name: above.username }} /></small>}
                </span>
                <span className="rank-pp">
                  {formatPp(row.pp)} <small>pp</small>
                </span>
              </>
            );
            return (
              <li key={row.id} className={gap ? "after-gap" : undefined}>
                {row.friend ? (
                  <button type="button" className={props.only === row.id ? "rank-row on" : "rank-row"} aria-pressed={props.only === row.id} onClick={() => props.onPick(row.id)}>
                    {inside}
                  </button>
                ) : (
                  <div className="rank-row me">{inside}</div>
                )}
              </li>
            );
          })}
        </ol>
        {visible.length < table.length && (
          <button type="button" className="ghost small rank-more" onClick={() => setAll(true)}>
            {t.showMore}
          </button>
        )}
      </div>
    </section>
  );
}
