import { useEffect, useRef, useState } from "react";
import { WORTH_MIN_ACC, WORTH_MISSES, type Mode } from "@osu-pp/shared";
import { useAccount } from "./account";
import { formatPp } from "./format";
import { fill, useI18n, type Copy } from "./i18n";
import { trackEvent } from "./track";
import { chooseScore, usePrepareWorth, useScore, useVerdict, useWorth, verdictOf, worthReady, type WorthTarget } from "./worthStore";

/** "98,4 %", "100 %" */
export function shortAccuracy(value: number): string {
  return `${formatPp(value, Number.isInteger(value) ? 0 : 1)}\u00a0%`;
}

export function missText(t: Copy, misses: number): string {
  return misses === 0 ? "FC" : fill(t.missN, { n: misses });
}

/** A gain in pp: "+6,2", "+31". */
export function gainText(gain: number): string {
  return `+${formatPp(gain, gain > 0 && gain < 10 ? 1 : 0)}`;
}

/** "Worth it with [98 %] and [FC | 1 miss…]": the score every card of the list is judged on. */
export function WorthBar() {
  const { t } = useI18n();
  const account = useAccount();
  const score = useScore();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? formatPp(score.accuracy, Number.isInteger(score.accuracy) ? 0 : 1);
  const value = readAccuracy(shown);

  const type = (raw: string) => {
    setText(raw);
    const accuracy = readAccuracy(raw);
    if (accuracy != null) chooseScore({ accuracy });
  };
  return (
    <div className="worth-bar">
      <span className="worth-ask">{t.worthAsk}</span>
      <label className={value == null ? "worth-acc bad" : "worth-acc"}>
        <input
          inputMode="decimal"
          aria-label={t.worthAcc}
          aria-invalid={value == null}
          data-testid="worth-accuracy"
          value={shown}
          maxLength={5}
          onChange={(event) => type(event.target.value)}
          onBlur={() => {
            if (text != null) trackEvent("worth_set");
            setText(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            const step = event.key === "ArrowUp" ? 0.1 : event.key === "ArrowDown" ? -0.1 : 0;
            if (!step) return;
            event.preventDefault();
            setText(null);
            chooseScore({ accuracy: Math.round(Math.min(100, Math.max(WORTH_MIN_ACC, score.accuracy + step)) * 10) / 10 });
          }}
        />
        <span aria-hidden="true">%</span>
      </label>
      <div className="mode-switch small worth-misses" role="group" aria-label={t.misses}>
        {WORTH_MISSES.map((misses) => (
          <button
            key={misses}
            type="button"
            aria-pressed={score.misses === misses}
            className={score.misses === misses ? "is-on" : undefined}
            onClick={() => {
              trackEvent("worth_set");
              chooseScore({ misses });
            }}
          >
            {missText(t, misses)}
          </button>
        ))}
      </div>
      {account.profile && score.changed && score.usual != null && (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setText(null);
            chooseScore({ accuracy: null });
          }}
        >
          {t.worthReset} ({shortAccuracy(score.usual)})
        </button>
      )}
    </div>
  );
}

function readAccuracy(raw: string): number | null {
  const value = Number(raw.replace(",", ".").replace("%", "").trim());
  return raw.trim() && Number.isFinite(value) && value >= WORTH_MIN_ACC && value <= 100 ? Math.round(value * 10) / 10 : null;
}

/** The pp of a card's map, asked for when the visitor gets close to its WorthLine. */
export function useCardWorth(target: WorthTarget) {
  const line = useRef<HTMLSpanElement>(null);
  /** Ready before the card, thanks to WorthAhead: drawn with it. */
  const [ready] = useState(() => worthReady(target));
  const [near, setNear] = useState(ready);
  // Maps far down the list are not calculated until the visitor gets close to them.
  useEffect(() => {
    if (near || !line.current) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), { rootMargin: "800px" });
    observer.observe(line.current);
    return () => observer.disconnect();
  }, [near]);
  return { line, ready, map: useWorth(near ? target : null) };
}

/**
 * The last line of a map card: the pp of the score in mind, and what it adds to the player's
 * total. Its height never changes, so that the list does not move while the figures arrive.
 */
export function WorthLine(props: { worth: ReturnType<typeof useCardWorth>; mode: Mode }) {
  const { t } = useI18n();
  const score = useScore();
  const { line, ready, map } = props.worth;
  const verdict = useVerdict(map, props.mode, score.accuracy, score.misses);

  return (
    <span className={ready ? "map-worth" : "map-worth is-late"} ref={line}>
      {verdict && (
        <>
          <span className="worth-score">
            {shortAccuracy(verdict.accuracy)} {missText(t, score.misses)}
          </span>
          <span className="worth-pp">{formatPp(verdict.pp)} pp</span>
          {verdict.gain != null && <span className={`worth-gain is-${verdictOf(verdict.gain)}`}>{gainText(verdict.gain)} pp</span>}
        </>
      )}
    </span>
  );
}

/**
 * Put at the end of a list: when the visitor gets close to it, the pp of the maps that come with
 * "Show more" are calculated, so that their cards appear complete. `step`: how many each press
 * adds; the last ones added are finished too. `onNear`: to fetch the maps themselves when the list
 * has no more in store.
 */
export function WorthAhead(props: { maps: readonly WorthTarget[]; shown: number; step: number; onNear?: () => void }) {
  const mark = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!mark.current) return;
    const observer = new IntersectionObserver(([entry]) => entry && setNear(entry.isIntersecting), { rootMargin: "1200px" });
    observer.observe(mark.current);
    return () => observer.disconnect();
  }, []);
  const { maps, shown, step, onNear } = props;
  usePrepareWorth(maps.slice(Math.max(0, shown - step), shown + step), near);
  useEffect(() => {
    if (near) onNear?.();
  });
  return <span className="worth-ahead" aria-hidden="true" ref={mark} />;
}
