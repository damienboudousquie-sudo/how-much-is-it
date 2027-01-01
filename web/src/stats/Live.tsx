import { useMemo, useState } from "react";
import type { MonitorResponse, StatsResponse } from "@osu-pp/shared";
import { average, buckets, change, highest, measure, parisHour, startOf, stops, sum, total, type Metric } from "./figures";
import { mapLink } from "../mapLink";
import { useStats } from "./context";
import { useNames } from "./names";
import { Choices, Delta, Ranked, State, Tile } from "./parts";
import { COLOURS, Plot, QUIET, useCursor, type Series } from "./Plot";

/** What is happening right now, minute by minute, and today against yesterday. */
export function Live(props: { monitor: MonitorResponse; stats: StatsResponse }) {
  const { w, f } = useStats();
  const names = useNames();
  const { monitor, stats } = props;
  const cursor = useCursor();
  const [metric, setMetric] = useState<"visits" | "views">("visits");

  const { points, system } = monitor;
  const last = points.slice(-5);
  const today = useMemo(() => total(stats.days), [stats]);
  const before = useMemo(() => total(stats.before), [stats]);
  const pace = average(last.map((point) => point.requests));
  const answer = average(last.map((point) => point.p50));
  const osu = average(last.map((point) => point.osu));
  const failures = sum(points.map((point) => point.errors));
  const level = monitor.alerts.some((alert) => alert.level === "bad") ? "bad" : monitor.alerts.length ? "warn" : "good";
  const then = (key: Metric) => w.sameTime(f.whole(measure(key, before) ?? 0));
  const compared = (key: Metric) => <Delta value={change(measure(key, today), measure(key, before))} />;

  const at = useMemo(() => points.map((point) => point.at), [points]);
  const off = useMemo(() => stops(points), [points]);
  const when = (index: number) => f.clock(at[index]!);
  const charts = useMemo(() => {
    const of = (key: "online" | "views" | "events" | "requests" | "p50" | "p95" | "osu" | "cpu" | "machine") => points.map((point) => point[key]);
    const online: Series[] = [{ key: "online", label: w.onlineNow, colour: COLOURS.aqua, values: of("online"), kind: "area", rest: f.whole(stats.online) }];
    const activity: Series[] = [
      { key: "views", label: w.metrics.views, colour: COLOURS.blue, values: of("views"), kind: "area", rest: f.whole(sum(of("views"))) },
      { key: "events", label: w.metrics.events, colour: COLOURS.yellow, values: of("events"), rest: f.whole(sum(of("events"))) },
    ];
    const requests: Series[] = [{ key: "requests", label: w.requests, colour: COLOURS.blue, values: of("requests"), kind: "bar", rest: f.whole(sum(of("requests"))) }];
    const answers: Series[] = [
      { key: "p50", label: w.median, colour: COLOURS.blue, values: of("p50"), rest: monitor.p50 == null ? undefined : f.ms(monitor.p50) },
      { key: "p95", label: w.slowest, colour: COLOURS.pink, values: of("p95"), rest: monitor.p95 == null ? undefined : f.ms(monitor.p95) },
    ];
    const calls: Series[] = [{ key: "osu", label: w.osuCalls, colour: COLOURS.pink, values: of("osu"), kind: "area", rest: f.decimal(average(of("osu")) ?? 0) }];
    const cpu: Series[] = [
      { key: "cpu", label: w.site, colour: COLOURS.pink, values: of("cpu"), kind: "area", rest: f.share(average(of("cpu")) ?? 0) },
      { key: "machine", label: w.machine, colour: COLOURS.blue, values: of("machine"), rest: f.share(average(of("machine")) ?? 0) },
    ];
    return { online, activity, requests, answers, calls, cpu };
  }, [points, stats.online, monitor.p50, monitor.p95, w, f]);

  const hours = useMemo(() => {
    const now = buckets(stats.days, metric, "hour", parisHour());
    const old = buckets(stats.before, metric, "hour", null);
    const series: Series[] = [
      { key: "now", label: w.today, colour: metric === "visits" ? COLOURS.pink : COLOURS.blue, values: now.map((bucket) => bucket.value), kind: "bar", rest: f.whole(sum(now.map((bucket) => bucket.value))) },
      { key: "before", label: w.yesterday, colour: QUIET, values: old.map((bucket) => bucket.value), quiet: true, rest: f.whole(sum(old.map((bucket) => bucket.value))) },
    ];
    return { at: now.map((bucket) => bucket.at), series, open: parisHour() };
  }, [stats, metric, w, f]);
  // The hours gone by: the one going on would look like a fall.
  const arrivals = stats.days[0]!.hours.slice(0, parisHour());
  const hour = new Date(startOf(stats.days[0]!.day, 0)).getTime();

  return (
    <>
      <div className={`panel mon-banner ${level}`}>
        <State level={level}>{level === "good" ? w.fine : level === "warn" ? w.watch : w.bad}</State>
        {monitor.alerts.map((alert, index) => (
          <span key={index} className="mon-alert">
            {names.alert(alert)}
          </span>
        ))}
        <span className="mon-banner-end">
          {w.upSince} {f.long(monitor.at - system.startedAt)}
        </span>
      </div>

      <div className="mon-tiles">
        <Tile label={w.onlineNow} value={f.whole(stats.online)} live trend={points.map((point) => point.online)} colour={COLOURS.aqua} />
        <Tile label={`${w.metrics.visits}, ${w.today.toLowerCase()}`} value={f.whole(today.visits)} delta={compared("visits")} sub={then("visits")} trend={arrivals} colour={COLOURS.pink} />
        <Tile label={`${w.metrics.views}, ${w.today.toLowerCase()}`} value={f.whole(today.views)} delta={compared("views")} sub={then("views")} trend={points.map((point) => point.views)} colour={COLOURS.blue} />
        <Tile label={`${w.metrics.events}, ${w.today.toLowerCase()}`} value={f.whole(today.events)} delta={compared("events")} sub={then("events")} trend={points.map((point) => point.events)} colour={COLOURS.yellow} />
        <Tile label={w.requestsMinute} value={pace == null ? "–" : f.whole(pace)} trend={points.map((point) => point.requests)} colour={COLOURS.blue} />
        <Tile label={w.answers} value={answer == null ? "–" : f.ms(answer)} sub={w.median.toLowerCase()} trend={points.map((point) => point.p50)} colour={COLOURS.blue} />
        <Tile label={w.osuCalls} value={osu == null ? "–" : f.whole(osu)} sub={w.osuLimit} gauge={osu == null ? null : osu / 60} state={osu != null && osu > 60 ? "warn" : undefined} />
        <Tile label={w.serverErrors} value={f.whole(failures)} sub={w.ranges["1h"]} trend={points.map((point) => point.errors)} colour={COLOURS.pink} state={failures > 0 && level === "bad" ? "bad" : undefined} />
      </div>

      <div className="mon-grid">
        <Plot title={w.onlineChart} note={w.byMinute} at={at} when={when} series={charts.online} format={f.whole} cursor={cursor} off={off} />
        <Plot title={w.activity} note={w.byMinute} at={at} when={when} series={charts.activity} format={f.whole} cursor={cursor} off={off} />
        <Plot
          wide
          title={w.todayChart}
          at={hours.at}
          when={(index) => `${f.clock(hour + index * 3_600_000)} – ${f.clock(hour + (index + 1) * 3_600_000)}`}
          series={hours.series}
          open={hours.open}
          format={f.whole}
          height={220}
          actions={<Choices small label={w.views} value={metric} options={[{ value: "visits", label: w.metrics.visits }, { value: "views", label: w.metrics.views }]} onChange={setMetric} />}
        />
        <Plot title={w.requests} note={w.byMinute} at={at} when={when} series={charts.requests} format={f.whole} cursor={cursor} off={off} />
        <Plot title={w.answers} at={at} when={when} series={charts.answers} format={f.ms} unit="ms" cursor={cursor} off={off} />
        <Plot title={w.osuCalls} at={at} when={when} series={charts.calls} format={f.decimal} tick={f.whole} floor={66} limit={{ value: 60, label: w.osuLimit }} cursor={cursor} off={off} />
        <Plot title={w.processor} at={at} when={when} series={charts.cpu} format={f.share} unit="share" floor={Math.max(0.1, highest(points.map((point) => point.machine)) ?? 0)} cursor={cursor} off={off} />
      </div>

      <div className="mon-lists">
        <Ranked title={w.where} compare={null} rows={stats.onlinePages.map((row) => ({ ...row, before: 0, trend: [] }))} name={(row) => names.shown("pages", row.key)} />
        <Ranked title={`${w.lists.countries}, ${w.today.toLowerCase()}`} rows={stats.lists.countries} name={(row) => names.shown("countries", row.key)} plain={(row) => names.plain.countries(row.key)} compare={w.yesterday} />
        <Ranked title={`${w.lists.sources}, ${w.today.toLowerCase()}`} rows={stats.lists.sources} name={(row) => names.shown("sources", row.key)} compare={w.yesterday} />
        <Ranked title={`${w.lists.events}, ${w.today.toLowerCase()}`} rows={stats.lists.events} name={(row) => names.shown("events", row.key)} plain={(row) => names.plain.events(row.key)} compare={w.yesterday} />
        <Ranked title={`${w.lists.pages}, ${w.today.toLowerCase()}`} rows={stats.lists.pages} name={(row) => names.shown("pages", row.key)} plain={(row) => names.plain.pages(row.key)} compare={w.yesterday} />
        <Ranked
          title={`${w.maps}, ${w.today.toLowerCase()}`}
          rows={stats.maps}
          whole={null}
          name={(row) => (
            <a {...mapLink({ id: Number(row.key) })} title={row.title}>
              {row.title || `#${row.key}`}
            </a>
          )}
          plain={(row) => row.title ?? ""}
          compare={w.yesterday}
        />
      </div>
    </>
  );
}
