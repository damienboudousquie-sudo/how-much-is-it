import { useEffect, useMemo, useState } from "react";
import type { StatsList, StatsResponse } from "@osu-pp/shared";
import { average, buckets, byHour, change, heat, highest, measure, parisHour, sum, total, UNITS, type Grain, type Metric } from "./figures";
import { useStats } from "./context";
import { useNames } from "./names";
import { Choices, Delta, Fact, Heatmap, Ranked, Spread, Tile } from "./parts";
import { COLOURS, Plot, QUIET, type Series } from "./Plot";

const METRICS: readonly Metric[] = ["visits", "views", "events", "perVisit", "time", "bounce", "signedIn", "load"];
const COLOUR: Record<Metric, string> = { visits: COLOURS.pink, views: COLOURS.blue, events: COLOURS.yellow, perVisit: COLOURS.blue, time: COLOURS.aqua, bounce: COLOURS.violet, signedIn: COLOURS.pink, load: COLOURS.yellow };
const LOWER: ReadonlySet<Metric> = new Set(["bounce", "load"]);
const LISTS: readonly StatsList[] = ["countries", "sources", "referrers", "campaigns", "devices", "systems", "browsers", "screens", "langs", "browserLangs"];

/** Who comes, when, from where, and how it compares with the period before. */
export function Audience(props: { stats: StatsResponse }) {
  const { w, f } = useStats();
  const names = useNames();
  const { stats } = props;
  const single = stats.span === 1;
  const [metric, setMetric] = useState<Metric>("visits");
  const [grain, setGrain] = useState<Grain>(stats.span > 92 ? "week" : "day");
  const [zoom, setZoom] = useState<{ from: number; to: number } | null>(null);
  const [heatOf, setHeatOf] = useState<"visits" | "views">("visits");

  // Only the figures counted by hour can be drawn over a single day.
  const shown: Metric = single && !byHour(metric) ? "visits" : metric;
  const grains = (["hour", "day", "week"] as const).filter((one) => (one === "hour" ? byHour(shown) && stats.span <= 30 : one === "day" ? !single : stats.span >= 14));
  const used: Grain = grains.includes(grain) ? grain : grains.includes("day") ? "day" : grains[0]!;
  // A selection only makes sense on the points it was made on.
  useEffect(() => setZoom(null), [stats.span, used]);

  const show = (key: Metric, value: number | null): string => {
    if (value == null) return "–";
    const unit = UNITS[key];
    return unit === "share" ? f.share(value) : unit === "seconds" ? f.seconds(value) : unit === "ms" ? f.ms(value) : unit === "decimal" ? f.decimal(value) : f.whole(value);
  };
  const now = useMemo(() => total(stats.days), [stats]);
  const before = useMemo(() => total(stats.before), [stats]);
  const trends = useMemo(() => Object.fromEntries(METRICS.map((key) => [key, (single && byHour(key) ? buckets(stats.days, key, "hour", parisHour()) : buckets(stats.days, key, stats.span > 92 ? "week" : "day", null).slice(0, -1)).map((bucket) => bucket.value)])) as Record<Metric, (number | null)[]>, [stats, single]);

  const chart = useMemo(() => {
    const hour = parisHour();
    const all = buckets(stats.days, shown, used, hour);
    // The period before, lined up by its end, and from its own first visitors.
    const before = buckets(stats.before, shown, used, null);
    const old = before.slice(before.length - all.length).map((bucket) => bucket.value);
    const begun = old.findIndex((value) => value != null && value > 0);
    const from = zoom ? Math.min(zoom.from, all.length - 1) : 0;
    const to = zoom ? Math.min(zoom.to, all.length - 1) : all.length - 1;
    // The point still being filled: this hour, today or this week.
    const now = used === "hour" ? all.length - 24 + hour : all.length - 1;
    const part = all.slice(from, to + 1);
    const values = part.map((bucket) => bucket.value);
    const past = old.map((value, index) => (begun < 0 || index < begun ? null : value)).slice(from, to + 1);
    const series: Series[] = [
      { key: "now", label: w.metrics[shown], colour: COLOUR[shown], values, kind: UNITS[shown] === "count" && used !== "hour" ? "bar" : "area" },
    ];
    if (past.some((value) => value != null)) series.push({ key: "before", label: single ? w.yesterday : w.before, colour: QUIET, values: past, quiet: true });
    return { all, from, part, values, series, at: part.map((bucket) => bucket.at), open: now >= from && now <= to ? now - from : null };
  }, [stats, shown, used, zoom, single, w]);

  const when = (index: number): string => {
    const bucket = chart.part[index]!;
    if (used === "hour") return `${f.day(bucket.at)}, ${f.clock(bucket.at)} – ${f.clock(bucket.at + 3_600_000)}`;
    return bucket.from === bucket.to ? f.day(bucket.at) : `${f.dayShort(bucket.at)} – ${f.dayShort(Date.parse(`${bucket.to}T12:00:00`))}`;
  };
  const counted = UNITS[shown] === "count";
  // The point under way would always be the lowest.
  const closed = chart.values.length > 1 ? chart.values.map((value, index) => (index === chart.open ? null : value)) : chart.values;
  const best = highest(chart.values);
  const bestAt = best == null ? -1 : chart.values.indexOf(best);
  const known = closed.filter((value): value is number => value != null);
  const lowest = known.length ? Math.min(...known) : null;

  const hourly = useMemo(() => heat(stats.days, heatOf, parisHour()), [stats, heatOf]);

  return (
    <>
      <div className="mon-tiles">
        {METRICS.map((key) => {
          const pickable = !single || byHour(key);
          return (
            <Tile
              key={key}
              label={w.metrics[key]}
              value={show(key, measure(key, now))}
              delta={<Delta value={change(measure(key, now), measure(key, before))} lowerIsBetter={LOWER.has(key)} title={`${single ? w.yesterday : w.before} : ${show(key, measure(key, before))}`} />}
              trend={trends[key].length > 2 ? trends[key] : undefined}
              colour={COLOUR[key]}
              picked={pickable && shown === key}
              onPick={pickable ? () => setMetric(key) : undefined}
            />
          );
        })}
      </div>

      <Plot
        wide
        title={w.metrics[shown]}
        at={chart.at}
        when={when}
        series={chart.series}
        format={(value) => show(shown, value)}
        tick={(value) => (counted ? f.short(value) : show(shown, value))}
        unit={UNITS[shown]}
        height={280}
        open={chart.open}
        onZoom={(from, to) => setZoom({ from: chart.from + from, to: chart.from + to })}
        actions={
          <>
            {zoom && (
              <button type="button" className="mon-mini" onClick={() => setZoom(null)}>
                {w.zoomOut}
              </button>
            )}
            {grains.length > 1 && <Choices small label={w.grain} value={used} options={grains.map((value) => ({ value, label: w.grains[value] }))} onChange={setGrain} />}
          </>
        }
        foot={
          <div className="mon-foot">
            {counted && <Fact name={w.total} value={show(shown, sum(chart.values))} />}
            <Fact name={counted ? w.averages[used] : w.average} value={show(shown, average(closed))} />
            {bestAt >= 0 && <Fact name={w.best} value={show(shown, best)} sub={when(bestAt)} />}
            {lowest != null && <Fact name={w.lowest} value={show(shown, lowest)} sub={when(closed.indexOf(lowest))} />}
          </div>
        }
      />

      <div className="mon-grid">
        <Heatmap
          title={w.heatTitle}
          note={w.heatNote}
          rows={hourly}
          actions={<Choices small label={w.views} value={heatOf} options={[{ value: "visits", label: w.metrics.visits }, { value: "views", label: w.metrics.views }]} onChange={setHeatOf} />}
        />
      </div>

      <div className="mon-lists">
        {LISTS.map((list) => (
          <Ranked key={list} title={w.lists[list]} rows={stats.lists[list]} name={(row) => names.shown(list, row.key)} plain={(row) => names.plain[list](row.key)} compare={single ? w.yesterday : undefined} />
        ))}
        <Spread title={w.lengths} labels={names.lengths} values={stats.lengths} />
        <Spread title={w.depths} labels={names.depths} values={stats.depths} />
      </div>
    </>
  );
}
