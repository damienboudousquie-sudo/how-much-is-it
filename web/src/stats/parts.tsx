import { useMemo, useState, type ReactNode } from "react";
import type { StatsRow } from "@osu-pp/shared";
import { change } from "./figures";
import { useStats } from "./context";
import { COLOURS } from "./Plot";

/** The pieces the owner's page is made of, besides its charts over time. */

/* ---------- small marks ---------- */

/** A curve without a scale: the shape of what the figure beside it did. */
export function Spark(props: { values: readonly (number | null)[]; colour?: string; fill?: boolean }) {
  const path = useMemo(() => {
    const known = props.values.filter((value): value is number => value != null);
    if (known.length < 2) return null;
    const most = Math.max(...known, 1e-9);
    const last = props.values.length - 1;
    let line = "";
    let broken = true;
    props.values.forEach((value, index) => {
      if (value == null) {
        broken = true;
        return;
      }
      line += `${broken ? "M" : "L"}${((index / last) * 100).toFixed(2)} ${(27 - (value / most) * 24).toFixed(2)}`;
      broken = false;
    });
    return line;
  }, [props.values]);
  return (
    <svg className="mon-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      {path && props.fill && !props.values.includes(null) && <path d={`${path}L100 28L0 28Z`} fill={props.colour ?? COLOURS.pink} opacity="0.12" />}
      {path && <path d={path} fill="none" stroke={props.colour ?? COLOURS.pink} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/** Change from the period before. Green is good news, whichever way the figure went. */
export function Delta(props: { value: number | null; lowerIsBetter?: boolean; neutral?: boolean; title?: string }) {
  const { f } = useStats();
  if (props.value == null) return null;
  if (Math.abs(props.value) < 0.005) {
    return (
      <span className="mon-delta" title={props.title}>
        =
      </span>
    );
  }
  const up = props.value > 0;
  const tone = props.neutral ? "" : up !== Boolean(props.lowerIsBetter) ? " good" : " bad";
  // "+4 300 %" says no more than "×44", and does not fit.
  const text = props.value >= 9.995 ? `×${f.whole(props.value + 1)}` : `${f.whole(Math.abs(props.value) * 100)} %`;
  return (
    <span className={`mon-delta${tone}`} title={props.title}>
      <span aria-hidden="true">{up ? "▲" : "▼"}</span> <span className="sr-only">{up ? "+" : "−"}</span>
      {text}
    </span>
  );
}

export interface Choice<T extends string | number> {
  value: T;
  label: string;
}

/** One choice out of a few, side by side. */
export function Choices<T extends string | number>(props: { label: string; value: T; options: readonly Choice<T>[]; onChange: (value: T) => void; small?: boolean }) {
  return (
    <div className={`mon-choices${props.small ? " small" : ""}`} role="group" aria-label={props.label}>
      {props.options.map((option) => (
        <button key={option.value} type="button" aria-pressed={props.value === option.value} onClick={() => props.onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- tiles ---------- */

interface TileProps {
  label: string;
  value: string;
  sub?: ReactNode;
  delta?: ReactNode;
  trend?: readonly (number | null)[];
  colour?: string;
  live?: boolean;
  state?: "warn" | "bad";
  /** Part of a whole, 0 to 1, drawn as a gauge. */
  gauge?: number | null;
  picked?: boolean;
  onPick?: () => void;
}

export function Tile(props: TileProps) {
  const body = (
    <>
      <span className="mon-tile-name">{props.label}</span>
      <strong className={props.live ? "live" : ""}>{props.value}</strong>
      {(props.delta || props.sub) && (
        <span className="mon-tile-sub">
          {props.delta}
          {props.sub}
        </span>
      )}
      {props.trend && <Spark values={props.trend} colour={props.colour} fill />}
      {props.gauge != null && <Gauge value={props.gauge} />}
    </>
  );
  const name = `panel mon-tile${props.picked ? " on" : ""}${props.state ? ` ${props.state}` : ""}`;
  return props.onPick ? (
    <button type="button" className={name} aria-pressed={Boolean(props.picked)} onClick={props.onPick}>
      {body}
    </button>
  ) : (
    <div className={name}>{body}</div>
  );
}

/** How full something is: the colour only changes when it deserves a look. */
export function Gauge(props: { value: number; warn?: number; bad?: number; label?: string }) {
  const value = Math.max(0, Math.min(1, props.value));
  const state = value >= (props.bad ?? 0.96) ? " bad" : value >= (props.warn ?? 0.9) ? " warn" : "";
  return (
    <span className={`mon-gauge${state}`} role="meter" aria-label={props.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <i style={{ width: `${value * 100}%` }} />
    </span>
  );
}

/* ---------- ranked lists ---------- */

interface RankedProps {
  title: string;
  rows: readonly (StatsRow & { title?: string })[];
  name: (row: StatsRow & { title?: string }) => ReactNode;
  /** The same as plain text, to search in. */
  plain?: (row: StatsRow & { title?: string }) => string;
  /** What the shares are of: the sum of the rows when left out, none when null. */
  whole?: number | null;
  first?: number;
  /** Rows shown in the chart above, by key, with their colour. */
  picked?: ReadonlyMap<string, string>;
  onPick?: (key: string) => void;
  wide?: boolean;
  /** What the change is against; null when there is nothing to compare with. */
  compare?: string | null;
}

export function Ranked(props: RankedProps) {
  const { w, f, lang } = useStats();
  const [all, setAll] = useState(false);
  const [text, setText] = useState("");
  const { rows } = props;
  const first = props.first ?? 8;
  const most = Math.max(1, ...rows.map((row) => row.value));
  const whole = props.whole === null ? 0 : (props.whole ?? rows.reduce((total, row) => total + row.value, 0));
  const wanted = text.trim().toLocaleLowerCase(lang);
  const found = all && wanted ? rows.filter((row) => `${props.plain?.(row) ?? ""} ${row.key}`.toLocaleLowerCase(lang).includes(wanted)) : rows;
  const shown = all ? found : rows.slice(0, first);
  const trends = rows.some((row) => row.trend.length > 2);
  const compared = props.compare !== null && rows.some((row) => row.before > 0);
  return (
    <section className={`panel mon-card${props.wide ? " wide" : ""}`}>
      <header className="mon-head">
        <h3>{props.title}</h3>
        {all && rows.length > 12 && <input className="mon-find" type="search" value={text} placeholder={w.find} aria-label={`${props.title} : ${w.find}`} onChange={(event) => setText(event.target.value)} />}
      </header>
      {rows.length === 0 ? (
        <p className="mon-empty">{w.empty}</p>
      ) : (
        <ul className={`mon-rows${all ? " all" : ""}`}>
          {shown.map((row) => {
            const colour = props.picked?.get(row.key);
            const inside = (
              <>
                <span className="mon-bar" style={{ width: `${(row.value / most) * 100}%`, background: colour }} />
                <span className="mon-name">{props.name(row)}</span>
                {/* Without today, which is not over and would look like a fall. */}
                {trends && <Spark values={row.trend.slice(0, -1)} colour={colour ?? "#a3919a"} />}
                <span className={`mon-figures${compared ? "" : " plain"}`}>
                  <b>{f.whole(row.value)}</b>
                  {whole > 0 && <small>{f.share(row.value / whole)}</small>}
                  {compared && <Delta value={change(row.value, row.before)} neutral title={`${props.compare ?? w.before} : ${f.whole(row.before)}`} />}
                </span>
              </>
            );
            return (
              <li key={row.key} className={trends ? "with-trend" : ""}>
                {props.onPick ? (
                  <button type="button" aria-pressed={colour != null} onClick={() => props.onPick!(row.key)}>
                    {inside}
                  </button>
                ) : (
                  <div>{inside}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > first && (
        <button type="button" className="mon-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? w.seeLess : w.seeAll(rows.length)}
        </button>
      )}
    </section>
  );
}

/* ---------- tables ---------- */

export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => number | string;
  show?: (row: T) => ReactNode;
  /** Asks for a look at this row's figure. */
  alert?: (row: T) => boolean;
}

/** A table sorted by the column clicked. */
export function Table<T>(props: { title: string; rows: readonly T[]; columns: readonly Column<T>[]; id: (row: T) => string; sort: string; first?: number; empty?: string; wide?: boolean }) {
  const { w, lang } = useStats();
  const [sort, setSort] = useState({ key: props.sort, down: true });
  const [all, setAll] = useState(false);
  const first = props.first ?? 10;
  const column = props.columns.find((one) => one.key === sort.key) ?? props.columns[0]!;
  const rows = [...props.rows].sort((a, b) => {
    const [x, y] = [column.value(a), column.value(b)];
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), lang);
    return sort.down ? -order : order;
  });
  return (
    <section className={`panel mon-card${props.wide ? " wide" : ""}`}>
      <header className="mon-head">
        <h3>{props.title}</h3>
      </header>
      {rows.length === 0 ? (
        <p className="mon-empty">{props.empty ?? w.empty}</p>
      ) : (
        <div className={`mon-scroll${all ? " tall" : ""}`}>
          <table className="mon-table">
            <thead>
              <tr>
                {props.columns.map((one) => (
                  <th key={one.key} scope="col" aria-sort={sort.key === one.key ? (sort.down ? "descending" : "ascending") : undefined}>
                    <button type="button" onClick={() => setSort({ key: one.key, down: sort.key === one.key ? !sort.down : typeof (props.rows[0] && one.value(props.rows[0])) === "number" })}>
                      {one.label}
                      <span aria-hidden="true">{sort.key === one.key ? (sort.down ? " ↓" : " ↑") : ""}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(all ? rows : rows.slice(0, first)).map((row) => (
                <tr key={props.id(row)}>
                  {props.columns.map((one, index) => {
                    const Cell = index === 0 ? "th" : "td";
                    return (
                      <Cell key={one.key} scope={index === 0 ? "row" : undefined} className={one.alert?.(row) ? "alert" : undefined}>
                        {one.show ? one.show(row) : one.value(row)}
                      </Cell>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > first && (
        <button type="button" className="mon-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? w.seeLess : w.seeAll(rows.length)}
        </button>
      )}
    </section>
  );
}

/* ---------- groups ---------- */

/** How visits are spread over a few groups, in their order. */
export function Spread(props: { title: string; labels: readonly string[]; values: readonly number[]; note?: string }) {
  const { w, f } = useStats();
  const all = props.values.reduce((sum, value) => sum + value, 0);
  const most = Math.max(1, ...props.values);
  return (
    <section className="panel mon-card">
      <header className="mon-head">
        <h3>
          {props.title}
          {props.note && <small>{props.note}</small>}
        </h3>
      </header>
      {all === 0 ? (
        <p className="mon-empty">{w.empty}</p>
      ) : (
        <ul className="mon-rows">
          {props.values.map((value, index) => (
            <li key={index}>
              <div>
                <span className="mon-bar" style={{ width: `${(value / most) * 100}%` }} />
                <span className="mon-name">{props.labels[index]}</span>
                <span className="mon-figures plain">
                  <b>{f.whole(value)}</b>
                  <small>{f.share(value / all)}</small>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A week by the hour: the darker the square, the fewer came. */
export function Heatmap(props: { title: string; note: string; rows: readonly (readonly (number | null)[])[]; actions?: ReactNode }) {
  const { f, w, lang } = useStats();
  const [at, setAt] = useState<{ day: number; hour: number } | null>(null);
  const most = Math.max(1e-9, ...props.rows.flat().map((value) => value ?? 0));
  const names = useMemo(() => {
    const day = (style: "short" | "long") => Array.from({ length: 7 }, (_, index) => new Date(Date.UTC(2024, 0, 1 + index)).toLocaleDateString(lang, { weekday: style, timeZone: "UTC" }));
    return { short: day("short"), long: day("long") };
  }, [lang]);
  const hour = (value: number) => `${value} h`;
  const spot = at ?? props.rows.reduce<{ day: number; hour: number; value: number } | null>((best, row, day) => row.reduce((found, value, h) => (value != null && value > (found?.value ?? 0) ? { day, hour: h, value } : found), best), null);
  const value = spot ? props.rows[spot.day]![spot.hour] : null;
  return (
    <section className="panel mon-card wide">
      <header className="mon-head">
        <h3>
          {props.title}
          <small>{props.note}</small>
        </h3>
        <div className="mon-actions">{props.actions}</div>
      </header>
      <div className="mon-legend">
        <span>
          {!at && spot && `${w.best} : `}
          {spot && `${names.long[spot.day]}, ${hour(spot.hour)} – ${hour((spot.hour + 1) % 24)}`}
          <b>{value == null ? "–" : f.decimal(value)}</b>
        </span>
      </div>
      <table className="mon-heat" onPointerLeave={() => setAt(null)}>
        <thead>
          <tr>
            <td />
            {Array.from({ length: 24 }, (_, h) => (
              <th key={h} scope="col" aria-label={hour(h)}>
                {h % 3 === 0 ? h : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row, day) => (
            <tr key={day}>
              <th scope="row">{names.short[day]}</th>
              {row.map((cell, h) => (
                <td key={h} className={at?.day === day && at.hour === h ? "on" : ""} onPointerEnter={() => setAt({ day, hour: h })} onPointerDown={() => setAt({ day, hour: h })}>
                  {/* One hue from the card's own colour up: a square without visits nearly disappears. */}
                  <i style={{ opacity: cell == null ? 0 : 0.06 + 0.94 * (cell / most) ** 0.8 }} />
                  <span className="sr-only">{cell == null ? "–" : f.decimal(cell)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Names and figures, two by two. */
export function Facts(props: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={`panel mon-card${props.wide ? " wide" : ""}`}>
      <header className="mon-head">
        <h3>{props.title}</h3>
      </header>
      <div className="mon-facts">{props.children}</div>
    </section>
  );
}

export function Fact(props: { name: string; value: ReactNode; sub?: ReactNode; progress?: number | null }) {
  return (
    <div className="mon-fact">
      <span>{props.name}</span>
      <b>{props.value}</b>
      {props.sub && <small>{props.sub}</small>}
      {/* Nearly done is no alarm. */}
      {props.progress != null && <Gauge value={props.progress} warn={2} bad={2} label={props.name} />}
    </div>
  );
}

/** A state said with a mark and a word, never by its colour alone. */
export function State(props: { level: "good" | "warn" | "bad"; children: ReactNode }) {
  return (
    <span className={`mon-state ${props.level}`}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {props.level === "good" ? <path d="M3.5 8.5l3 3 6-7" /> : props.level === "warn" ? <path d="M8 4v5M8 11.7v.1" /> : <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />}
      </svg>
      {props.children}
    </span>
  );
}
