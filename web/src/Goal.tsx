import { useEffect, useRef, useState, type FormEvent } from "react";
import type { DiscoverHit, GoalResponse } from "@osu-pp/shared";
import { useAccount } from "./account";
import { fetchGoal } from "./api";
import { MapCard } from "./Finder";
import { formatPp } from "./format";
import { fill, useI18n } from "./i18n";
import { ModeSwitch, usePlayerMode } from "./ModeSwitch";
import { readJson, writeJson } from "./storage";
import { trackEvent } from "./track";

const GOAL_KEY = "osu-pp-lookup:goal";

/** The last plan, kept so that coming back from a map shows it again. */
let kept: { player: number; mode: string; data: GoalResponse } | null = null;

/** The next round number above the player's pp: 7,000 for 6,640. */
export function nextRound(pp: number): number {
  const step = pp < 2000 ? 250 : pp < 5000 ? 500 : 1000;
  return Math.floor(pp / step + 1) * step;
}

/** "I want 8,000 pp": the maps and the scores that get there. */
export function GoalPage(props: { onOpen(hit: DiscoverHit): void }) {
  const { t, lang } = useI18n();
  const account = useAccount();
  const player = account.profile?.id ?? 0;
  const [mode, setMode] = usePlayerMode();
  const known = kept && kept.player === player && kept.mode === mode ? kept.data : null;
  const [data, setData] = useState<GoalResponse | null>(known);
  const [text, setText] = useState(known ? String(known.target) : "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);
  // A first suggestion: the goal of last time, or the next round number.
  useEffect(() => {
    if (!account.profile || text) return;
    const saved = readJson<Record<string, number>>(GOAL_KEY, {})[mode];
    const pp = (account.profile.mode ?? "osu") === mode ? (account.profile.pp ?? 0) : 0;
    if (saved && saved > pp) setText(String(saved));
    else if (pp > 0) setText(String(nextRound(pp)));
  }, [account.profile, mode, text]);

  const target = Number(text.replace(/[\s,.\u00a0\u202f]/g, ""));
  const valid = Number.isInteger(target) && target > 0 && target <= 40_000;
  const number = (value: number) => Math.round(value).toLocaleString(lang);
  const percent = (value: number) => value.toLocaleString(lang, { maximumFractionDigits: 1 });

  const run = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    trackEvent("goal_set");
    writeJson(GOAL_KEY, { ...readJson<Record<string, number>>(GOAL_KEY, {}), [mode]: target });
    running.current?.abort();
    const control = new AbortController();
    running.current = control;
    setLoading(true);
    setError(null);
    fetchGoal(target, mode, control.signal)
      .then((answer) => {
        kept = { player, mode, data: answer };
        setData(answer);
      })
      .catch((caught) => {
        if (!control.signal.aborted) setError(caught instanceof Error ? caught.message : t.searchFailed);
      })
      .finally(() => {
        if (!control.signal.aborted) setLoading(false);
      });
  };

  if (!account.ready) return null;
  if (!account.profile) {
    return (
      <section className="finder pinned">
        <div className="panel pinned-head for-you-head">
          <h2>{t.goalTitle}</h2>
          <p className="help">{t.goalSignIn}</p>
          <div className="login-block">
            <a className="login-osu" href="/api/auth/login" title={t.loginSafe}>
              {t.login}
            </a>
            <small>{t.loginSafe}</small>
          </div>
        </div>
      </section>
    );
  }

  const done = data != null && data.target <= data.current;
  const share = data ? Math.max(0, Math.min(1, data.current / data.target)) : 0;
  return (
    <section className="finder pinned goal-page">
      <div className="panel pinned-head for-you-head">
        <h2>{t.goalTitle}</h2>
        <p className="help">{t.goalLead}</p>
        <ModeSwitch
          value={mode}
          disabled={loading}
          onChange={(next) => {
            setData(null);
            setText("");
            setMode(next);
          }}
        />
        <form className="inline-form goal-form" onSubmit={run}>
          <label>
            <span className="sr-only">{t.goalInput}</span>
            <input value={text} inputMode="numeric" maxLength={8} placeholder="8000" data-testid="goal-pp" aria-invalid={text !== "" && !valid} onChange={(event) => setText(event.target.value)} />
            <span className="range-unit">pp</span>
          </label>
          <button type="submit" className="button" disabled={!valid || loading}>
            {loading ? <span className="spinner" aria-hidden="true" /> : t.goalGo}
          </button>
        </form>
      </div>
      {error && <p className="notice error">{error}</p>}
      {loading && <p className="empty">{t.goalLoading}</p>}
      {data && !loading && (
        <>
          <div className="panel goal-sum">
            <div className="goal-ends">
              <span>
                <small className="pcard-label">{t.goalNow}</small>
                <b>{number(data.current)}pp</b>
                {data.profile.rank != null && <small>#{number(data.profile.rank)}</small>}
              </span>
              <span className="is-target">
                <small className="pcard-label">{t.goalTarget}</small>
                <b>{number(data.target)}pp</b>
                {data.rank && <small>{(data.rank.exact ? "#" : "≈ #") + number(data.rank.rank)}</small>}
              </span>
            </div>
            <div className="goal-bar" role="img" aria-label={`${Math.round(share * 100)} %`}>
              <span style={{ width: `${share * 100}%` }} />
            </div>
            <p className="goal-verdict">
              {done
                ? t.goalDone
                : data.steps.length === 0
                  ? t.goalNoPlan
                  : data.reached >= data.target
                    ? fill(t.goalPlan, { n: data.steps.length, acc: percent(data.steps[0]!.accuracy) })
                    : fill(t.goalPartial, { n: data.steps.length, pp: number(data.reached), acc: percent(data.steps[0]!.accuracy) })}
            </p>
            {data.equal.length > 0 && (
              <div className="goal-equal">
                <span className="pcard-label">{t.goalEqual}</span>
                <ul>
                  {data.equal.map((item) => (
                    <li key={item.pp}>
                      <b>{item.plays}</b> × {number(item.pp)}pp
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {data.steps.length > 0 && (
            <div className="map-list">
              {data.steps.map((step, index) => (
                <MapCard
                  key={`${step.hit.beatmapId}:${step.hit.mods.join("")}`}
                  hit={{ ...step.hit, gain: step.gain }}
                  rank={index + 1}
                  showRank
                  hideFarm
                  onOpen={props.onOpen}
                  note={
                    <span className="goal-step">
                      <b>{fill(t.goalStep, { acc: percent(step.accuracy), pp: formatPp(step.pp) })}</b>
                      <span>→ {number(step.total)}pp</span>
                    </span>
                  }
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
