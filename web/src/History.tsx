import { useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { PlayerHistory } from "@osu-pp/shared";
import { formatDay } from "./day";
import { fill, useI18n } from "./i18n";

/**
 * pp and global rank over time, as two charts: they do not share a scale. The dashed part of
 * the pp curve is worked out from the dates of today's top plays, the full part was recorded.
 */

interface Point {
  day: string;
  value: number;
  estimated: boolean;
}

const W = 520;
const H = 190;
const PAD = { left: 54, right: 14, top: 14, bottom: 26 };
const DAY = 86_400_000;

const at = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Round values for the horizontal lines: 1, 2, 2.5 or 5 times a power of ten. */
function ticks(low: number, high: number, count = 4): number[] {
  const span = Math.max(1, high - low);
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((value) => value >= raw * 0.85) ?? raw;
  const out: number[] = [];
  for (let value = Math.ceil(low / step) * step; value <= high + 1e-6; value += step) out.push(Math.round(value));
  return out;
}

function Chart(props: { title: string; points: Point[]; colour: string; down?: boolean; format: (value: number) => string; note?: string }) {
  const { lang } = useI18n();
  const { points } = props;
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const id = useId();

  const from = at(points[0]!.day);
  const to = Math.max(from + DAY, at(points[points.length - 1]!.day));
  const values = points.map((point) => point.value);
  let low = Math.min(...values);
  let high = Math.max(...values);
  const room = Math.max((high - low) * 0.12, high * 0.004, 1);
  low = Math.max(props.down ? 1 : 0, low - room);
  high += room;
  const x = (day: string) => PAD.left + ((at(day) - from) / (to - from)) * (W - PAD.left - PAD.right);
  // Rank: first place at the top.
  const y = (value: number) => {
    const k = (value - low) / (high - low || 1);
    return PAD.top + (props.down ? k : 1 - k) * (H - PAD.top - PAD.bottom);
  };
  const path = (list: Point[]) => list.map((point, index) => `${index ? "L" : "M"}${x(point.day).toFixed(1)} ${y(point.value).toFixed(1)}`).join("");
  const recorded = points.filter((point) => !point.estimated);
  const estimated = points.filter((point) => point.estimated);
  // The dashed part runs up to the first recorded point, so that the two meet.
  const dashed = recorded[0] && estimated.length ? [...estimated, recorded[0]] : estimated;
  const last = points[points.length - 1]!;
  const shown = hover != null ? points[hover]! : null;

  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    const px = ((event.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach((point, index) => {
      if (Math.abs(x(point.day) - px) < Math.abs(x(points[best]!.day) - px)) best = index;
    });
    setHover(best);
  };
  const label = (point: Point) => `${point.estimated ? "≈ " : ""}${props.format(point.value)}`;

  return (
    <figure className="hchart">
      <figcaption>
        <span className="pcard-label">{props.title}</span>
        <b>{label(shown ?? last)}</b>
        <span className="hchart-day">{formatDay((shown ?? last).day, lang)}</span>
      </figcaption>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={id} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
        <title id={id}>{`${props.title}: ${label(points[0]!)} (${points[0]!.day}) → ${label(last)} (${last.day})`}</title>
        {ticks(low, high).map((value) => (
          <g key={value}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(value)} y2={y(value)} className="hchart-grid" />
            <text x={PAD.left - 8} y={y(value)} dy="0.35em" textAnchor="end" className="hchart-tick">
              {props.format(value)}
            </text>
          </g>
        ))}
        <text x={PAD.left} y={H - 6} className="hchart-tick">
          {formatDay(points[0]!.day, lang, to - from > 300 * DAY)}
        </text>
        <text x={W - PAD.right} y={H - 6} textAnchor="end" className="hchart-tick">
          {formatDay(last.day, lang, to - from > 300 * DAY)}
        </text>
        {dashed.length > 1 && <path d={path(dashed)} fill="none" stroke={props.colour} strokeWidth="2" strokeDasharray="2 5" strokeLinecap="round" opacity="0.8" />}
        {recorded.length > 1 && <path d={path(recorded)} fill="none" stroke={props.colour} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
        {shown && <line x1={x(shown.day)} x2={x(shown.day)} y1={PAD.top} y2={H - PAD.bottom} className="hchart-cross" />}
        <circle cx={x((shown ?? last).day)} cy={y((shown ?? last).value)} r="4.5" fill={props.colour} className="hchart-dot" />
      </svg>
      {props.note && <p className="hchart-note">{props.note}</p>}
    </figure>
  );
}

export function HistoryCharts(props: { history: PlayerHistory; own: boolean }) {
  const { t, lang } = useI18n();
  const [span, setSpan] = useState<90 | 365 | 0>(0);
  const { history } = props;
  const cut = (list: Point[]) => {
    if (!span) return list;
    const limit = Date.now() - span * DAY;
    const kept = list.filter((point) => at(point.day) >= limit);
    // One point says nothing: keep the one just before the window too.
    const before = list.filter((point) => at(point.day) < limit).pop();
    return kept.length < 2 && before ? [before, ...kept] : kept;
  };
  const pp = useMemo(
    () => [...history.estimate.map((point) => ({ ...point, estimated: true })), ...history.pp.map((point) => ({ ...point, estimated: false }))],
    [history],
  );
  const rank = useMemo(() => history.rank.map((point) => ({ ...point, estimated: false })), [history]);
  const shownPp = cut(pp);
  const shownRank = cut(rank);
  if (pp.length < 2 && rank.length < 2) return null;
  const number = (value: number) => Math.round(value).toLocaleString(lang);
  const guessed = shownPp.some((point) => point.estimated);
  return (
    <section className="history">
      <header>
        <h2>{t.historyTitle}</h2>
        <div className="mode-switch small" role="group" aria-label={t.historyTitle}>
          {([90, 365, 0] as const).map((value) => (
            <button key={value} type="button" aria-pressed={span === value} className={span === value ? "is-on" : undefined} onClick={() => setSpan(value)}>
              {value === 90 ? t.range90 : value === 365 ? t.range365 : t.rangeAll}
            </button>
          ))}
        </div>
      </header>
      <div className="history-charts">
        {shownPp.length > 1 && <Chart title="pp" points={shownPp} colour="#ff66b3" format={number} note={guessed ? (props.own ? t.historyEstimateOwn : t.historyEstimate) : undefined} />}
        {shownRank.length > 1 && <Chart title={t.globalRank} points={shownRank} colour="#66ccff" down format={(value) => `#${number(value)}`} note={fill(t.historyRankNote, { n: shownRank.length })} />}
      </div>
    </section>
  );
}
