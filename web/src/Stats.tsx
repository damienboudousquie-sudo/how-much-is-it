import { useEffect, useMemo, useState } from "react";
import { MONITOR_RANGES, STATS_LISTS, type MonitorRange, type MonitorResponse, type StatsResponse } from "@osu-pp/shared";
import { useAccount } from "./account";
import { useI18n } from "./i18n";
import { readJson, writeJson } from "./storage";
import { Audience } from "./stats/Audience";
import { makeContext, Stats, useStats } from "./stats/context";
import { csv, sinceMeasured, sinceStart } from "./stats/figures";
import { Live } from "./stats/Live";
import { Choices } from "./stats/parts";
import { Server } from "./stats/Server";
import { Usage } from "./stats/Usage";
import { usePolled } from "./stats/usePolled";
import "./stats/stats.css";

const TABS = ["live", "audience", "usage", "server"] as const;
type Tab = (typeof TABS)[number];
const SPANS = [1, 7, 30, 90, 365] as const;
const KEPT = "osu-pp-lookup:stats-view";

interface View {
  tab: Tab;
  span: number;
  range: MonitorRange;
}

const START: View = { tab: "live", span: 30, range: "24h" };

/** What was looked at last, checked: an older version may have kept something else. */
function keptView(): View {
  const kept = readJson<Partial<View> | null>(KEPT, null);
  return {
    tab: TABS.find((tab) => tab === kept?.tab) ?? START.tab,
    span: SPANS.find((span) => span === kept?.span) ?? START.span,
    range: MONITOR_RANGES.find((range) => range === kept?.range) ?? START.range,
  };
}

function download(name: string, text: string): void {
  // The mark at the start tells spreadsheets it is UTF-8.
  const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const visitsCsv = (stats: StatsResponse): string =>
  csv([
    ["day", "visitors", "page_views", "one_page_visits", "seconds", "timed_visits", "signed_in", "actions", "load_ms", "loads"],
    ...stats.days.map((day) => [day.day, day.visits, day.views, day.bounces, day.seconds, day.timed, day.signedIn, day.events, day.loadMs, day.loads]),
  ]);

const listsCsv = (stats: StatsResponse): string =>
  csv([
    ["list", "key", "count", "period_before"],
    ...STATS_LISTS.flatMap((list) => stats.lists[list].map((row) => [list, row.key, row.value, row.before])),
    ...stats.maps.map((map) => ["maps", map.title ? `${map.title} (${map.id})` : map.key, map.value, map.before]),
  ]);

function monitorCsv(monitor: MonitorResponse): string {
  const keys = Object.keys(monitor.points[0] ?? {}).filter((key) => key !== "at") as Exclude<keyof MonitorResponse["points"][number], "at">[];
  return csv([["time", ...keys], ...monitor.points.map((point) => [new Date(point.at).toISOString(), ...keys.map((key) => point[key])])]);
}

/** How old the figures are, second by second. */
function Age(props: { at: number; paused: boolean }) {
  const { w, f } = useStats();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((count) => count + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!props.at) return null;
  return <span className={`mon-age${props.paused ? " paused" : ""}`}>{w.ago(f.long(Date.now() - props.at))}</span>;
}

/** The owner's view of who visits, what they do and how the server is doing: no personal data is kept. */
export function StatsPage() {
  const { t, lang } = useI18n();
  const account = useAccount();
  const context = useMemo(() => makeContext(lang), [lang]);
  const { w } = context;
  const [view, setView] = useState(keptView);
  const [paused, setPaused] = useState(false);
  const change = (part: Partial<View>) =>
    setView((before) => {
      const after = { ...before, ...part };
      writeJson(KEPT, after);
      return after;
    });

  const { tab } = view;
  const live = tab === "live";
  const stats = usePolled<StatsResponse>(account.admin && tab !== "server" ? `/api/stats?days=${live ? 1 : view.span}` : null, live ? 15_000 : 60_000, paused);
  const monitor = usePolled<MonitorResponse>(account.admin && (live || tab === "server") ? `/api/monitor?range=${live ? "1h" : view.range}` : null, live || view.range === "1h" ? 10_000 : 30_000, paused);

  // Figures of another tab or period are not those asked for: they stay, dimmed, until the new ones come.
  const visits = stats.data && (live ? stats.data.span === 1 : true) ? stats.data : null;
  const figures = monitor.data && (live ? monitor.data.range === "1h" : true) ? monitor.data : null;
  const drawn = useMemo(() => visits && sinceStart(visits), [visits]);
  const measured = useMemo(() => figures && { ...figures, points: sinceMeasured(figures.points) }, [figures]);

  if (!account.ready) return null;
  if (!account.admin) return <p className="notice">404</p>;

  const source = tab === "server" ? monitor : stats;
  const failed = (tab !== "server" && stats.failed) || ((live || tab === "server") && monitor.failed);
  const ready = live ? visits && figures : tab === "server" ? figures : visits;
  const save = () => {
    const day = new Date().toISOString().slice(0, 10);
    if (tab === "server" || live) return figures && download(`monitor-${figures.range}-${day}.csv`, monitorCsv(figures));
    if (visits) download(`${tab}-${visits.span}d-${day}.csv`, tab === "usage" ? listsCsv(visits) : visitsCsv(visits));
  };

  return (
    <Stats.Provider value={context}>
      <main className="mon">
        <div className="panel mon-top">
          <h2>{t.stats}</h2>
          <div className="tabs" role="tablist" aria-label={t.stats}>
            {TABS.map((one) => (
              <button key={one} type="button" role="tab" aria-selected={tab === one} className={`tab${tab === one ? " on" : ""}`} onClick={() => change({ tab: one })}>
                {w.tabs[one]}
              </button>
            ))}
          </div>
          <div className="mon-tools">
            {(tab === "audience" || tab === "usage") && <Choices label={w.period} value={view.span} options={SPANS.map((value) => ({ value: value as number, label: value === 1 ? w.today : w.days(value) }))} onChange={(span) => change({ span })} />}
            {tab === "server" && <Choices label={w.period} value={view.range} options={MONITOR_RANGES.map((value) => ({ value, label: w.ranges[value] }))} onChange={(range) => change({ range })} />}
            <Age at={source.at} paused={paused} />
            <button type="button" className={`mon-mini${paused ? " on" : ""}`} aria-pressed={paused} onClick={() => setPaused(!paused)}>
              {paused ? w.resume : w.pause}
            </button>
            <button type="button" className="mon-mini" disabled={!ready} onClick={save}>
              {w.csv}
            </button>
          </div>
        </div>
        {failed && (
          <p className="notice error" role="alert">
            {w.failed}
          </p>
        )}
        <div className={`mon-body${source.waiting ? " waiting" : ""}`} aria-busy={source.waiting || !ready}>
          {live && drawn && measured && <Live monitor={measured} stats={drawn} />}
          {tab === "audience" && drawn && <Audience stats={drawn} />}
          {tab === "usage" && drawn && <Usage stats={drawn} />}
          {tab === "server" && measured && <Server monitor={measured} />}
        </div>
      </main>
    </Stats.Provider>
  );
}
