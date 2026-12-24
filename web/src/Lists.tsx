import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { DiscoverHit, Mode, NewMapsResponse, PopularResponse } from "@osu-pp/shared";
import { useAccount } from "./account";
import { fetchNew, fetchPopular } from "./api";
import { formatDay } from "./day";
import { MapCard } from "./Finder";
import { formatPp } from "./format";
import { fill, useI18n } from "./i18n";
import { ModeSwitch, usePlayerMode } from "./ModeSwitch";
import { readJson, writeJson } from "./storage";

/** Shown at once; the rest on request, so that a long list stays light. */
const PAGE = 40;

function Segments<T extends string | number>(props: { label: string; value: T; options: readonly { value: T; label: ReactNode }[]; onChange: (value: T) => void }) {
  return (
    <div className="segment-row">
      <span className="pcard-label">{props.label}</span>
      <div className="mode-switch small" role="group" aria-label={props.label}>
        {props.options.map((option) => (
          <button key={option.value} type="button" aria-pressed={option.value === props.value} className={option.value === props.value ? "is-on" : undefined} onClick={() => props.onChange(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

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

/* ---------- newly ranked ---------- */

const COMBOS: Record<Mode, string[]> = {
  osu: ["NM", "HD", "HR", "DT", "HDDT", "HDHR"],
  taiko: ["NM", "HR", "DT"],
  catch: ["NM", "HR", "DT"],
  mania: ["NM", "DT"],
};
const RANGES = ["", "0-200", "200-400", "400-600", "600-800", "800-5000"] as const;
const NEW_KEY = "osu-pp-lookup:new";

interface NewSettings {
  combo: string;
  days: number;
  sort: "farm" | "date" | "pp";
  range: string;
}

const newKept = new Map<string, { at: number; data: NewMapsResponse }>();

export function NewMapsPage(props: { onOpen(hit: DiscoverHit): void }) {
  const { t, lang } = useI18n();
  const [mode, setMode] = usePlayerMode();
  const [settings, setSettings] = useState<NewSettings>(() => ({ combo: "NM", days: 7, sort: "farm", range: "", ...readJson<Partial<NewSettings>>(NEW_KEY, {}) }));
  const combo = COMBOS[mode].includes(settings.combo) ? settings.combo : "NM";
  const days = settings.days === 30 ? 30 : 7;
  const key = `${mode}:${combo}:${days}`;
  const [data, setData] = useState<NewMapsResponse | null>(newKept.get(key)?.data ?? null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => writeJson(NEW_KEY, settings), [settings]);

  useEffect(() => {
    const control = new AbortController();
    let timer: number | undefined;
    const known = newKept.get(key);
    setData(known?.data ?? null);
    setError(null);
    const load = () =>
      fetchNew(mode, combo, days, control.signal)
        .then((answer) => {
          newKept.set(key, { at: Date.now(), data: answer });
          setData(answer);
          // Difficulties are still being computed: look again quietly.
          if (answer.pending > 0) timer = window.setTimeout(load, 15_000);
        })
        .catch((caught) => {
          if (!control.signal.aborted) setError(caught instanceof Error ? caught.message : t.searchFailed);
        });
    if (!known || Date.now() - known.at > 60_000 || known.data.pending > 0) void load();
    return () => {
      control.abort();
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const list = useMemo(() => {
    const [low, high] = settings.range ? settings.range.split("-").map(Number) : [0, Infinity];
    const inside = (data?.results ?? []).filter((hit) => hit.pp >= low! && hit.pp < high!);
    if (settings.sort === "pp") return [...inside].sort((a, b) => b.pp - a.pp);
    if (settings.sort === "date") return [...inside].sort((a, b) => (a.rankedAt < b.rankedAt ? 1 : a.rankedAt > b.rankedAt ? -1 : b.pp - a.pp));
    return inside;
  }, [data, settings.range, settings.sort]);

  const change = (patch: Partial<NewSettings>) => {
    setShown(PAGE);
    setSettings((current) => ({ ...current, ...patch }));
  };

  return (
    <section className="finder pinned">
      <div className="panel pinned-head list-head">
        <h2>{t.newTitle}</h2>
        <p className="help">{t.newLead}</p>
        <ModeSwitch
          value={mode}
          onChange={(next) => {
            setShown(PAGE);
            setMode(next);
          }}
        />
        <div className="segments">
          <Segments label={t.newPeriod} value={days} options={[{ value: 7, label: t.days7 }, { value: 30, label: t.days30 }]} onChange={(value) => change({ days: value })} />
          <Segments label={t.mods} value={combo} options={COMBOS[mode].map((value) => ({ value, label: value }))} onChange={(value) => change({ combo: value })} />
          <Segments label="pp" value={settings.range} options={RANGES.map((value) => ({ value, label: value === "" ? t.pinnedAll : value === "800-5000" ? "800+" : value.replace("-", "–") }))} onChange={(value) => change({ range: value })} />
          <Segments label={t.sort} value={settings.sort} options={[{ value: "farm", label: t.sortKeys.farm }, { value: "date", label: t.sortDate }, { value: "pp", label: "pp" }]} onChange={(value) => change({ sort: value as NewSettings["sort"] })} />
        </div>
      </div>
      {error && <p className="notice error">{error}</p>}
      {data ? (
        <>
          <p className="count list-count">
            <strong>{fill(t.resultsCount, { total: list.length.toLocaleString(lang) })}</strong>
            {data.pending > 0 && <span className="muted"> · {fill(t.newPending, { n: data.pending })}</span>}
          </p>
          {list.length === 0 && <p className="empty">{t.newEmpty}</p>}
          <div className="map-list">
            {list.slice(0, shown).map((hit, index) => (
              <MapCard key={`${hit.beatmapId}:${hit.mods.join("")}`} hit={hit} rank={index + 1} showRank={settings.sort === "farm"} onOpen={props.onOpen} badge={<span className="tag ranked-on">{fill(t.rankedOn, { date: formatDay(hit.rankedAt.slice(0, 10), lang, false) })}</span>} />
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
