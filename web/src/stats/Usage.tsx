import { useMemo, useState } from "react";
import type { StatsList, StatsResponse, StatsRow } from "@osu-pp/shared";
import { mapLink } from "../mapLink";
import { change, perHundred, startOf, sum, total, trendStarts } from "./figures";
import { useStats } from "./context";
import { useNames } from "./names";
import { Choices, Delta, Ranked, Tile } from "./parts";
import { PALETTE, Plot, type Series } from "./Plot";

const LISTS = ["events", "pages", "bot"] as const satisfies readonly StatsList[];
type Picked = { list: (typeof LISTS)[number] | "maps"; key: string; slot: number };

/** What visitors do once here: any line of the lists can be drawn over time, four at once. */
export function Usage(props: { stats: StatsResponse }) {
  const { w, f } = useStats();
  const names = useNames();
  const { stats } = props;
  const [picked, setPicked] = useState<readonly Picked[] | null>(null);
  const [per, setPer] = useState<"count" | "visits">("count");
  const visits = useMemo(() => total(stats.days).visits, [stats]);
  const visitsBefore = useMemo(() => total(stats.before).visits, [stats]);
  const drawn = stats.span > 1;

  // To begin with, what is done the most.
  const chosen = picked ?? stats.lists.events.slice(0, 3).map((row, slot): Picked => ({ list: "events", key: row.key, slot }));
  const pick = (list: Picked["list"], key: string) => {
    const without = chosen.filter((one) => one.list !== list || one.key !== key);
    if (without.length < chosen.length) return setPicked(without);
    // A colour stays with its line: the new one takes the free colour, or the oldest line's.
    const kept = without.length >= PALETTE.length ? without.slice(1) : without;
    const slot = PALETTE.findIndex((_, index) => !kept.some((one) => one.slot === index));
    setPicked([...kept, { list, key, slot }]);
  };
  const coloursOf = (list: Picked["list"]) => new Map(chosen.filter((one) => one.list === list).map((one) => [one.key, PALETTE[one.slot]!]));

  const chart = useMemo(() => {
    const columns = drawn ? Math.ceil(stats.days.length / stats.trendDays) : 0;
    const starts = trendStarts(stats.days, columns, stats.trendDays);
    const series = chosen.flatMap((one): Series[] => {
      const row: (StatsRow & { title?: string }) | undefined = one.list === "maps" ? stats.maps.find((map) => map.key === one.key) : stats.lists[one.list].find((item) => item.key === one.key);
      if (!row) return [];
      const values = per === "visits" ? perHundred(row.trend, stats.days, stats.trendDays) : row.trend;
      return [{ key: `${one.list}:${one.key}`, label: one.list === "maps" ? row.title || `#${row.key}` : names.plain[one.list](one.key), colour: PALETTE[one.slot]!, values, rest: per === "visits" ? (visits ? f.decimal((row.value / visits) * 100) : "–") : f.whole(sum(row.trend)) }];
    });
    return { at: starts.map((day) => startOf(day)), starts, series };
  }, [stats, chosen, per, drawn, names, visits, f]);

  const count = (list: StatsList, key: string, field: "value" | "before") => stats.lists[list].find((row) => row.key === key)?.[field] ?? 0;
  const rate = (key: string, field: "value" | "before") => {
    const of = field === "value" ? visits : visitsBefore;
    return of ? count("events", key, field) / of : null;
  };
  const perVisit = (label: string, key: string) => {
    const now = rate(key, "value");
    return <Tile label={label} value={now == null ? "–" : f.decimal(now)} sub={f.whole(count("events", key, "value"))} delta={<Delta value={change(now, rate(key, "before"))} title={w.before} />} trend={drawn ? stats.lists.events.find((row) => row.key === key)?.trend.slice(0, -1) : undefined} />;
  };
  const pins = (field: "value" | "before") => ["pin_farm", "pin_done", "pin_no"].reduce((all, key) => all + count("events", key, field), 0);
  const commands = (field: "value" | "before") => stats.lists.bot.reduce((all, row) => all + row[field], 0);
  const clicks = count("events", "login_click", "value");
  const logins = count("events", "login_done", "value");

  return (
    <>
      <div className="mon-tiles six">
        {perVisit(w.rates.searches, "search")}
        {perVisit(w.rates.opened, "map_open")}
        {perVisit(w.rates.previews, "preview_play")}
        <Tile label={w.rates.pins} value={f.whole(pins("value"))} delta={<Delta value={change(pins("value"), pins("before"))} title={w.before} />} />
        <Tile label={w.rates.login} value={f.whole(logins)} sub={w.loginNote(f.whole(clicks))} delta={<Delta value={change(logins, count("events", "login_done", "before"))} title={w.before} />} />
        <Tile label={w.rates.bot} value={f.whole(commands("value"))} delta={<Delta value={change(commands("value"), commands("before"))} title={w.before} />} />
      </div>

      {drawn && (
        <Plot
          wide
          title={w.compareTitle}
          note={w.pick}
          at={chart.at}
          when={(index) => {
            const from = chart.at[index]!;
            return stats.trendDays === 1 ? f.day(from) : `${f.dayShort(from)} – ${f.dayShort(index + 1 < chart.at.length ? chart.at[index + 1]! - 43_200_000 : startOf(stats.days[stats.days.length - 1]!.day, 12))}`;
          }}
          series={chart.series}
          format={per === "visits" ? f.decimal : f.whole}
          tick={per === "visits" ? f.decimal : f.short}
          unit={per === "visits" ? "decimal" : "count"}
          height={260}
          open={chart.at.length - 1}
          empty={w.pick}
          actions={
            <>
              {chosen.length > 0 && (
                <button type="button" className="mon-mini" onClick={() => setPicked([])}>
                  {w.clear}
                </button>
              )}
              <Choices small label={w.views} value={per} options={[{ value: "count", label: w.counted }, { value: "visits", label: w.hundred }]} onChange={setPer} />
            </>
          }
        />
      )}

      <div className="mon-grid">
        {LISTS.map((list) => (
          <Ranked
            key={list}
            title={w.lists[list]}
            rows={stats.lists[list]}
            first={12}
            name={(row) => names.shown(list, row.key)}
            plain={(row) => names.plain[list](row.key)}
            picked={drawn ? coloursOf(list) : undefined}
            onPick={drawn ? (key) => pick(list, key) : undefined}
          />
        ))}
        <Ranked
          title={w.maps}
          rows={stats.maps}
          first={12}
          whole={null}
          name={(row) => (
            <a {...mapLink({ id: Number(row.key) })} title={row.title}>
              {row.title || `#${row.key}`}
            </a>
          )}
          plain={(row) => row.title ?? ""}
        />
      </div>
    </>
  );
}
