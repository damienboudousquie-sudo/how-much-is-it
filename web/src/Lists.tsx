import { useEffect, useState } from "react";
import type { DiscoverHit, PopularResponse } from "@osu-pp/shared";
import { useAccount } from "./account";
import { fetchPopular } from "./api";
import { MapCard } from "./Finder";
import { formatPp } from "./format";
import { fill, useI18n } from "./i18n";
import { ModeSwitch, usePlayerMode } from "./ModeSwitch";
import { readJson, writeJson } from "./storage";

/** Shown at once; the rest on request, so that a long list stays light. */
const PAGE = 40;

function More(props: { shown: number; total: number; onMore: () => void }) {
  const { t } = useI18n();
  if (props.shown >= props.total) return null;
  return (
    <div className="more">
      <button type="button" className="ghost" onClick={props.onMore}>
        {t.showMore}
      </button>
    </div>
  );
}

function SkeletonList() {
  return (
    <div className="map-list" aria-busy="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div className="map skeleton" key={index} />
      ))}
    </div>
  );
}

/* ---------- most played at a level ---------- */

const LEVELS = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 10000, 12000, 15000];
const LEVEL_KEY = "osu-pp-lookup:level";
const popularKept = new Map<string, PopularResponse>();

export function PopularPage(props: { onOpen(hit: DiscoverHit): void }) {
  const { t, lang } = useI18n();
  const account = useAccount();
  const [mode, setMode] = usePlayerMode();
  const [picked, setPicked] = useState<number | null>(() => readJson<number | null>(LEVEL_KEY, null));
  const [hideMine, setHideMine] = useState(true);
  const [data, setData] = useState<PopularResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  // The player's own level, known for their main mode only.
  const mine = account.profile && (account.profile.mode ?? "osu") === mode && account.profile.pp ? Math.round(account.profile.pp) : null;
  const pp = picked ?? mine ?? 5000;
  const key = `${mode}:${pp}`;

  useEffect(() => writeJson(LEVEL_KEY, picked), [picked]);

  useEffect(() => {
    // Wait for the account: the list would start at 5,000 pp, then jump to the player's level.
    if (!account.ready) return;
    const control = new AbortController();
    const known = popularKept.get(key);
    setError(null);
    setData(known ?? null);
    if (!known) {
      fetchPopular(mode, pp, control.signal)
        .then((answer) => {
          popularKept.set(key, answer);
          setData(answer);
        })
        .catch((caught) => {
          if (!control.signal.aborted) setError(caught instanceof Error ? caught.message : t.searchFailed);
        });
    }
    return () => control.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, account.ready]);

  const own = mine != null;
  const list = (data?.results ?? []).filter((hit) => !own || !hideMine || (!account.topById.has(hit.beatmapId) && account.markOf(hit.beatmapId) !== "done" && account.markOf(hit.beatmapId) !== "no"));
  const number = (value: number) => Math.round(value).toLocaleString(lang);

  return (
    <section className="finder pinned">
      <div className="panel pinned-head list-head">
        <h2>{t.popularTitle}</h2>
        <p className="help">{t.popularLead}</p>
        <ModeSwitch
          value={mode}
          onChange={(next) => {
            setShown(PAGE);
            setMode(next);
          }}
        />
        <div className="segments">
          <div className="segment-row">
            <span className="pcard-label">{t.popularLevel}</span>
            <div className="mode-switch small wrap" role="group" aria-label={t.popularLevel}>
              {mine != null && (
                <button type="button" aria-pressed={picked == null} className={picked == null ? "is-on" : undefined} onClick={() => setPicked(null)}>
                  {t.popularMine} ({number(mine)})
                </button>
              )}
              {LEVELS.map((level) => (
                <button key={level} type="button" aria-pressed={pp === level} className={pp === level ? "is-on" : undefined} onClick={() => { setShown(PAGE); setPicked(level); }}>
                  {number(level)}
                </button>
              ))}
            </div>
          </div>
          {own && (
            <label className="check-line">
              <input type="checkbox" checked={hideMine} onChange={(event) => setHideMine(event.target.checked)} />
              {t.popularHide}
            </label>
          )}
        </div>
      </div>
      {error && <p className="notice error">{error}</p>}
      {data ? (
        <>
          <p className="count list-count">
            <strong>{fill(t.popularPlayers, { n: number(data.players), min: number(data.ppMin), max: number(data.ppMax) })}</strong>
          </p>
          {list.length === 0 && <p className="empty">{t.popularEmpty}</p>}
          <div className="map-list">
            {list.slice(0, shown).map((hit, index) => (
              <MapCard
                key={`${hit.beatmapId}:${hit.mods.join("")}`}
                hit={hit}
                rank={index + 1}
                showRank
                hideFarm
                onOpen={props.onOpen}
                note={
                  <span className="popular-share">
                    <b>{Math.max(1, Math.round(hit.share * 100))} %</b>
                    <span>{fill(t.popularShare, { pp: formatPp(hit.playedPp) })}</span>
                  </span>
                }
              />
            ))}
          </div>
          <More shown={shown} total={list.length} onMore={() => setShown(shown + PAGE)} />
        </>
      ) : (
        !error && <SkeletonList />
      )}
    </section>
  );
}
