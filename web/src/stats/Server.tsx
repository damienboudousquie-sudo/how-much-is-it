import { useEffect, useMemo, useState } from "react";
import type { MonitorPoint, MonitorProblem, MonitorResponse, MonitorTally } from "@osu-pp/shared";
import { average, highest, latest, stops, sum } from "./figures";
import { useStats } from "./context";
import { Fact, Facts, State, Table, Tile, type Column } from "./parts";
import { COLOURS, Plot, STATES, useCursor, type Series } from "./Plot";

/** How the machine is doing: every chart shows the same stretch of time and the same moment. */
export function Server(props: { monitor: MonitorResponse }) {
  const { w, f } = useStats();
  const { monitor } = props;
  const { system, state } = monitor;
  const cursor = useCursor();
  const [zoom, setZoom] = useState<{ from: number; to: number } | null>(null);
  useEffect(() => setZoom(null), [monitor.range]);

  // By time rather than by place: new points arrive while it is zoomed in.
  const points = useMemo(() => {
    const part = zoom ? monitor.points.filter((point) => point.at >= zoom.from && point.at <= zoom.to) : monitor.points;
    return part.length > 1 ? part : monitor.points;
  }, [monitor.points, zoom]);
  const at = useMemo(() => points.map((point) => point.at), [points]);
  const long = monitor.step >= 3_600_000;
  const when = (index: number) => {
    const from = at[index]!;
    if (monitor.step >= 86_400_000) return f.day(from);
    return monitor.step === 60_000 ? f.clock(from) : `${long ? f.day(from) : f.dayShort(from)}, ${f.clock(from)} – ${f.clock(from + monitor.step)}`;
  };
  const onZoom = (from: number, to: number) => {
    setZoom({ from: at[from]!, to: at[to]! });
  };

  const charts = useMemo(() => {
    const of = (key: Exclude<keyof MonitorPoint, "at" | "minutes">) => points.map((point) => point[key]);
    const all = (key: Parameters<typeof of>[0]) => f.whole(sum(of(key)));
    const top = (key: Parameters<typeof of>[0], show: (value: number) => string) => {
      const value = highest(of(key));
      return value == null ? undefined : `max ${show(value)}`;
    };
    const mean = (key: Parameters<typeof of>[0], show: (value: number) => string) => {
      const value = average(of(key));
      return value == null ? undefined : show(value);
    };
    // By the minute, so that the point still being filled does not look like a drop.
    const pace = (key: "requests" | "calls" | "callsFailed") => points.map((point) => (point[key] == null ? null : point[key] / Math.max(1, point.minutes)));
    const one = (key: string, label: string, colour: string, values: (number | null)[], rest: string | undefined, kind?: Series["kind"]): Series => ({ key, label, colour, values, rest, kind });
    return {
      requests: [one("requests", w.requests, COLOURS.blue, pace("requests"), all("requests"), "area")],
      answers: [one("p50", w.median, COLOURS.blue, of("p50"), mean("p50", f.ms)), one("p95", w.slowest, COLOURS.pink, of("p95"), mean("p95", f.ms))],
      errors: [one("errors", w.serverErrors, STATES.bad, of("errors"), all("errors")), one("refused", w.refused, STATES.warn, of("refused"), all("refused")), one("limited", w.limited, STATES.serious, of("limited"), all("limited"))],
      online: [one("online", w.onlineNow, COLOURS.aqua, of("online"), top("online", f.whole), "area")],
      cpu: [one("cpu", w.site, COLOURS.pink, of("cpu"), mean("cpu", f.share), "area"), one("machine", w.machine, COLOURS.blue, of("machine"), mean("machine", f.share))],
      memory: [one("memory", w.site, COLOURS.pink, of("memory"), f.bytes(system.memory.site), "area"), one("memoryUsed", w.machine, COLOURS.blue, of("memoryUsed"), f.bytes(system.memory.used))],
      lag: [one("lag", w.lag, COLOURS.violet, of("lag"), top("lag", f.ms), "area")],
      osu: [one("osu", w.osuCalls, COLOURS.pink, of("osu"), mean("osu", f.decimal), "area")],
      calls: [one("calls", w.callsAll, COLOURS.blue, pace("calls"), all("calls"), "area"), one("callsFailed", w.callsFailed, STATES.bad, pace("callsFailed"), all("callsFailed"))],
      toRead: [one("toRead", w.toRead, COLOURS.yellow, of("toRead"), f.whole(state.maps.toRead), "area")],
    };
  }, [points, system, state.maps.toRead, w, f]);

  const requests = sum(points.map((point) => point.requests));
  const errors = sum(points.map((point) => point.errors));
  const minutes = sum(points.map((point) => point.minutes));
  const off = useMemo(() => stops(points), [points]);
  // What is counted by stretch of time: the last one is not over.
  const open = long && at[at.length - 1] === monitor.points[monitor.points.length - 1]?.at ? at.length - 1 : null;
  const common = { at, when, cursor, onZoom, off };
  const totalMb = system.memory.total / 1024 / 1024;
  const actions = zoom && (
    <button type="button" className="mon-mini" onClick={() => setZoom(null)}>
      {w.zoomOut}
    </button>
  );

  const tallies = (label: string): Column<MonitorTally>[] => [
    { key: "key", label, value: (row) => row.key, show: (row) => <code>{w.routeNames[row.key] ?? row.key}</code> },
    { key: "count", label: w.count, value: (row) => row.count, show: (row) => f.whole(row.count) },
    { key: "failed", label: w.fails, value: (row) => row.failed, show: (row) => (row.failed ? `${f.whole(row.failed)} (${f.share(row.failed / row.count)})` : "0"), alert: (row) => row.failed / row.count > 0.05 },
    { key: "avg", label: w.mean, value: (row) => row.avg, show: (row) => f.ms(row.avg) },
    { key: "p95", label: w.p95, value: (row) => row.p95, show: (row) => f.ms(row.p95) },
    { key: "max", label: w.max, value: (row) => row.max, show: (row) => f.ms(row.max) },
  ];
  const problems: Column<MonitorProblem>[] = [
    { key: "message", label: w.message, value: (row) => row.message, show: (row) => <span className="mon-message">{row.message}</span> },
    { key: "where", label: w.where2, value: (row) => row.where, show: (row) => <code>{w.pages[row.where] ?? row.where}</code> },
    { key: "count", label: w.times, value: (row) => row.count, show: (row) => f.whole(row.count) },
    { key: "last", label: w.last, value: (row) => row.last, show: (row) => f.moment(row.last) },
  ];
  const problemId = (row: MonitorProblem) => `${row.where}|${row.message}`;
  const { maps } = state;
  const waiting = maps.toRead > 0 && maps.perSecond ? (maps.toRead / maps.perSecond) * 1000 : null;
  const biggest = Math.max(1, ...(system.folders ?? []).map((folder) => folder.bytes));

  return (
    <>
      <div className="mon-tiles">
        <Tile label={w.uptime} value={monitor.uptime == null ? "–" : `${f.decimal(monitor.uptime * 100)} %`} sub={`${w.upSince.toLowerCase()} ${f.long(monitor.at - system.startedAt)}`} />
        <Tile label={w.requests} value={f.whole(requests)} sub={minutes ? `${f.decimal(requests / minutes)} ${w.byMinute}` : undefined} trend={points.map((point) => point.requests)} colour={COLOURS.blue} />
        <Tile label={w.answers} value={monitor.p50 == null ? "–" : f.ms(monitor.p50)} sub={monitor.p95 == null ? undefined : `${w.slowest.toLowerCase()} ${f.ms(monitor.p95)}`} trend={points.map((point) => point.p50)} colour={COLOURS.blue} />
        <Tile label={w.serverErrors} value={f.whole(errors)} sub={requests ? f.share(errors / requests) : undefined} trend={points.map((point) => point.errors)} colour={STATES.bad} />
        <Tile label={w.processor} value={f.share(latest(points.map((point) => point.machine)) ?? 0)} sub={`${w.site.toLowerCase()} : ${f.share(latest(points.map((point) => point.cpu)) ?? 0)}`} gauge={latest(points.map((point) => point.machine))} />
        <Tile label={w.memory} value={f.share(system.memory.used / system.memory.total)} sub={w.used(f.bytes(system.memory.used), f.bytes(system.memory.total))} gauge={system.memory.used / system.memory.total} />
        <Tile label={w.disk} value={system.disk ? f.share(1 - system.disk.free / system.disk.total) : "–"} sub={system.disk ? w.used(f.bytes(system.disk.total - system.disk.free), f.bytes(system.disk.total)) : undefined} gauge={system.disk ? 1 - system.disk.free / system.disk.total : null} />
        <Tile label={w.toRead} value={f.whole(maps.toRead)} sub={waiting == null ? (maps.toRead ? undefined : w.done) : w.left(f.long(waiting))} trend={points.map((point) => point.toRead)} colour={COLOURS.yellow} />
      </div>

      <div className="mon-grid">
        <Plot title={w.requests} note={w.byMinute} series={charts.requests} format={f.decimal} tick={f.short} actions={actions} {...common} />
        <Plot title={w.answers} series={charts.answers} format={f.ms} unit="ms" actions={actions} {...common} />
        <Plot title={w.errors} series={charts.errors} open={open} format={f.whole} actions={actions} {...common} />
        <Plot title={w.onlineChart} series={charts.online} format={f.whole} actions={actions} {...common} />
        <Plot title={w.processor} series={charts.cpu} format={f.share} unit="share" floor={0.1} actions={actions} {...common} />
        <Plot title={w.memory} series={charts.memory} format={f.megabytes} unit="megabytes" floor={totalMb * 1.02} limit={{ value: totalMb, label: w.memoryTotal(f.bytes(system.memory.total)) }} actions={actions} {...common} />
        <Plot title={w.osuCalls} series={charts.osu} format={f.decimal} tick={f.whole} floor={66} limit={{ value: 60, label: w.osuLimit }} actions={actions} {...common} />
        <Plot title={w.calls} note={w.byMinute} series={charts.calls} format={f.decimal} tick={f.short} actions={actions} {...common} />
        <Plot title={w.lag} note={w.lagNote} series={charts.lag} format={f.ms} unit="ms" floor={100} actions={actions} {...common} />
        <Plot title={w.toRead} series={charts.toRead} format={f.whole} tick={f.short} actions={actions} {...common} />
      </div>

      <div className="mon-grid">
        <Facts title={w.data}>
          <Fact name={w.known} value={f.whole(maps.known)} sub={maps.catalogue ? w.used(f.share(Math.min(1, maps.known / maps.catalogue)), f.whole(maps.catalogue)) : undefined} />
          <Fact name={w.reading} value={maps.toRead ? f.whole(maps.toRead) : w.done} sub={maps.toRead && maps.perSecond != null ? w.perSecond(f.decimal(maps.perSecond)) : undefined} progress={maps.known ? 1 - maps.toRead / maps.known : null} />
          <Fact name={w.accounts} value={f.whole(state.accounts.players)} sub={`${f.whole(state.accounts.sessions)} ${w.sessions.toLowerCase()}`} />
          <Fact name={w.friendsAllowed} value={f.whole(state.accounts.friends)} />
          <Fact name={w.feedback} value={f.whole(state.feedback.open)} sub={`${w.total.toLowerCase()} ${f.whole(state.feedback.total)}`} />
          {Object.entries(state.players).map(([mode, count]) => (
            <Fact key={mode} name={w.players(mode === "osu" ? "osu!" : mode)} value={f.whole(count)} />
          ))}
        </Facts>
        <Facts title={w.system}>
          <Fact name={w.processor} value={w.cores(system.cpus)} />
          <Fact name={w.load} value={system.load.map((value) => f.decimal(value)).join(" / ")} />
          <Fact name={`${w.memory}, ${w.site.toLowerCase()}`} value={f.bytes(system.memory.site)} sub={f.share(system.memory.site / system.memory.total)} />
          <Fact name="Node" value={system.node} />
          {system.folders == null ? (
            <Fact name={w.folders} value={w.measuring} />
          ) : (
            <div className="mon-folders">
              <span>
                {w.folders} <b>{f.bytes(system.folders.reduce((all, folder) => all + folder.bytes, 0))}</b>
              </span>
              <ul className="mon-rows">
                {system.folders.slice(0, 8).map((folder) => (
                  <li key={folder.name}>
                    <div>
                      <span className="mon-bar" style={{ width: `${(folder.bytes / biggest) * 100}%` }} />
                      <span className="mon-name">{folder.name}</span>
                      <span className="mon-figures size">
                        <b>{f.bytes(folder.bytes)}</b>
                        <small>{w.files(folder.files, f.short(folder.files))}</small>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Facts>
        <Facts title={w.sources}>
          {state.sources.map((source) => (
            <Fact key={source.name} name={source.name} value={<State level={source.resting ? "warn" : "good"}>{source.resting ? w.resting : w.ok}</State>} sub={`${f.whole(source.ok)} ok, ${f.whole(source.failed + source.limited)} ${w.callsFailed.toLowerCase()}${source.averageMs == null ? "" : `, ${f.ms(source.averageMs)}`}`} />
          ))}
        </Facts>
        <Facts title={w.mirrors}>
          {state.mirrors.map((mirror) => (
            <Fact key={mirror.name} name={mirror.name} value={<State level={mirror.down ? "bad" : "good"}>{mirror.down ? w.down : w.ok}</State>} sub={`${f.whole(mirror.ok)} ok, ${f.whole(mirror.failed)} ${w.callsFailed.toLowerCase()}${mirror.ms == null ? "" : `, ${f.ms(mirror.ms)}`}`} />
          ))}
        </Facts>
        <Table wide title={w.routes} rows={monitor.routes} columns={tallies(w.route)} id={(row) => row.key} sort="count" first={12} />
        <Table wide title={w.hosts} rows={monitor.hosts} columns={tallies(w.host)} id={(row) => row.key} sort="count" />
        <Table title={w.problems} rows={monitor.problems} columns={problems} id={problemId} sort="last" empty={w.noProblem} />
        <Table title={w.browserProblems} rows={monitor.browserProblems} columns={problems} id={problemId} sort="last" empty={w.noProblem} />
      </div>
    </>
  );
}
