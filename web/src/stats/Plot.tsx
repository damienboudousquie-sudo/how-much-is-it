import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { scale, timeMarks, type Unit } from "./figures";
import { useStats } from "./context";

/**
 * A chart over time: lines, areas or bars on one scale. Pointing at it (or the arrow keys)
 * reads every series at that moment, dragging across it zooms in, each name in the legend
 * hides its series, and the same figures can be read as a table.
 */

export const COLOURS = { pink: "#f0509f", blue: "#3f95f0", yellow: "#d08c00", aqua: "#00a888", violet: "#9887ef" } as const;
/** In this order for series without a colour of their own: checked for colour blindness side by side. */
export const PALETTE = [COLOURS.pink, COLOURS.blue, COLOURS.yellow, COLOURS.aqua] as const;
/** The period before, behind the one looked at. */
export const QUIET = "#c9bcc3";
/** Kept for states, never for a mere series. */
export const STATES = { good: "#0aac23", warn: "#fbb315", serious: "#f18a59", bad: "#dc3c3d" } as const;

export interface Series {
  key: string;
  label: string;
  colour: string;
  values: readonly (number | null)[];
  kind?: "line" | "area" | "bar";
  /** The period before: thinner, dashed, behind the rest. */
  quiet?: boolean;
  /** What its name shows while nothing is pointed at: a total, the latest value… */
  rest?: string;
}

/** The moment pointed at, shared by the charts of a page: they all read the same one. */
export interface Cursor {
  get: () => number | null;
  set: (index: number | null) => void;
  subscribe: (listener: () => void) => () => void;
}

function makeCursor(): Cursor {
  let index: number | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => index,
    set: (next) => {
      if (next === index) return;
      index = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const useCursor = (): Cursor => useState(makeCursor)[0];

/** The width an element really has: a drawing stretched to fit would stretch its text too. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Measured at once: the observer only speaks with the next frame, which a page in the background does not draw.
    setWidth(element.clientWidth);
    const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

const PAD = { right: 14, top: 12, bottom: 24 };

interface PlotProps {
  title: string;
  /** Beside the title, quieter: what one point counts. */
  note?: string;
  at: readonly number[];
  /** Full name of a moment. */
  when: (index: number) => string;
  series: readonly Series[];
  format: (value: number) => string;
  /** Shorter, for the axis. */
  tick?: (value: number) => string;
  unit?: Unit;
  limit?: { value: number; label: string };
  /** The scale goes at least this high. */
  floor?: number;
  /** The point still being filled: today, this hour. */
  open?: number | null;
  /** When the server was off: drawn as grey bands, and said in the reading. */
  off?: readonly boolean[];
  height?: number;
  cursor?: Cursor;
  onZoom?: (from: number, to: number) => void;
  actions?: ReactNode;
  foot?: ReactNode;
  /** In place of the chart when there is nothing to draw. */
  empty?: string;
  wide?: boolean;
}

export function Plot(props: PlotProps) {
  const { w, f } = useStats();
  const { at, series, format, unit = "count", height = 200, off, open = null } = props;
  const own = useCursor();
  const cursor = props.cursor ?? own;
  const pointed = useSyncExternalStore(cursor.subscribe, cursor.get);
  const hover = pointed != null && pointed < at.length ? pointed : null;
  const [here, setHere] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [table, setTable] = useState(false);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const [ref, width] = useWidth();
  const titleId = useId();

  const shown = useMemo(() => series.filter((one) => !hidden.has(one.key)), [series, hidden]);
  const count = at.length;
  const tick = props.tick ?? format;

  const frame = useMemo(() => {
    let most = props.floor ?? 0;
    for (const one of shown) for (const value of one.values) if (value != null && value > most) most = value;
    const values = scale(most, unit, height < 170 ? 3 : 4);
    const top = values[values.length - 1]!;
    const left = Math.round(Math.max(...values.map((value) => tick(value).length)) * 6.4) + 14;
    const inner = Math.max(1, width - left - PAD.right);
    const band = inner / Math.max(1, count);
    return { values, top, left, inner, band, x: (index: number) => left + (index + 0.5) * band, y: (value: number) => PAD.top + (1 - value / top) * (height - PAD.top - PAD.bottom) };
  }, [shown, props.floor, unit, height, width, count, tick]);

  const drawing = useMemo(() => {
    if (width < 40) return null;
    const { values, left, inner, band, x, y } = frame;
    const ground = y(0);
    const marks = timeMarks(at, Math.floor(inner / 62));
    const bands: { from: number; to: number }[] = [];
    for (let index = 0; off && index < count; index++) {
      if (!off[index]) continue;
      const from = index;
      while (index + 1 < count && off[index + 1]) index += 1;
      bands.push({ from, to: index });
    }
    const runs = (one: Series) => {
      const list: { index: number; value: number }[][] = [];
      let run: { index: number; value: number }[] = [];
      one.values.forEach((value, index) => {
        if (value == null) {
          if (run.length) list.push(run);
          run = [];
        } else run.push({ index, value });
      });
      if (run.length) list.push(run);
      return list;
    };
    const draw = (one: Series) => {
      const bar = one.kind === "bar" && band >= 4;
      if (bar) {
        const thick = Math.min(24, Math.max(2, band - 2));
        return (
          <g key={one.key} fill={one.colour}>
            {one.values.map((value, index) => {
              if (!value) return null;
              const tall = Math.max(1.5, ground - y(value));
              const r = Math.min(4, thick / 2, tall);
              const x0 = x(index) - thick / 2;
              const y0 = ground - tall;
              return <path key={index} d={`M${x0} ${ground}V${y0 + r}Q${x0} ${y0} ${x0 + r} ${y0}H${x0 + thick - r}Q${x0 + thick} ${y0} ${x0 + thick} ${y0 + r}V${ground}Z`} opacity={index === open ? 0.5 : 1} />;
            })}
          </g>
        );
      }
      return (
        <g key={one.key}>
          {runs(one).map((run) => {
            const points = run.map(({ index, value }) => `${x(index).toFixed(1)} ${y(value).toFixed(1)}`);
            const line = `M${points.join("L")}`;
            // What is not finished would look like a fall: that step is only dotted.
            const loose = run.length > 1 && run[run.length - 1]!.index === open;
            const firm = loose ? `M${points.slice(0, -1).join("L")}` : line;
            if (run.length === 1) return <circle key={run[0]!.index} cx={x(run[0]!.index)} cy={y(run[0]!.value)} r={one.quiet ? 2 : 2.5} fill={one.colour} />;
            return (
              <g key={run[0]!.index}>
                {one.kind && one.kind !== "line" && !one.quiet && <path d={`${line}L${x(run[run.length - 1]!.index).toFixed(1)} ${ground}L${x(run[0]!.index).toFixed(1)} ${ground}Z`} fill={one.colour} opacity="0.12" />}
                <path d={firm} fill="none" stroke={one.colour} strokeWidth={one.quiet ? 1.5 : 2} strokeDasharray={one.quiet ? "4 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
                {loose && <path d={`M${points.slice(-2).join("L")}`} fill="none" stroke={one.colour} strokeWidth={one.quiet ? 1 : 1.5} strokeDasharray="1 5" strokeLinecap="round" />}
              </g>
            );
          })}
        </g>
      );
    };
    const behind = shown.filter((one) => one.quiet && one.kind !== "bar");
    const bars = shown.filter((one) => one.kind === "bar" && band >= 4 && !one.quiet);
    const rest = shown.filter((one) => !behind.includes(one) && !bars.includes(one));
    return (
      <>
        {bands.map(({ from, to }) => (
          <rect key={from} x={left + from * band} y={PAD.top} width={(to - from + 1) * band} height={ground - PAD.top} className="mon-gap" />
        ))}
        {values.map((value) => (
          <g key={value}>
            <line x1={left} x2={left + inner} y1={Math.round(y(value)) + 0.5} y2={Math.round(y(value)) + 0.5} className={value === 0 ? "mon-ground" : "mon-rule"} />
            <text x={left - 8} y={y(value)} dy="0.35em" textAnchor="end" className="mon-tick">
              {tick(value)}
            </text>
          </g>
        ))}
        {marks.map(({ index, kind }) => {
          const place = x(index);
          const edge = place < left + 18 ? "start" : place > left + inner - 18 ? "end" : "middle";
          return (
            <text key={index} x={edge === "start" ? left : edge === "end" ? left + inner + PAD.right - 2 : place} y={height - 6} textAnchor={edge} className="mon-tick">
              {kind === "hour" ? f.clock(at[index]!) : kind === "day" ? f.dayShort(at[index]!) : f.month(at[index]!)}
            </text>
          );
        })}
        {bars.map(draw)}
        {behind.map(draw)}
        {rest.map(draw)}
        {props.limit && props.limit.value <= frame.top && (
          <g>
            <line x1={left} x2={left + inner} y1={y(props.limit.value)} y2={y(props.limit.value)} className="mon-limit" />
            <text x={left + inner} y={y(props.limit.value) - 6} textAnchor="end" className="mon-limit-name">
              {props.limit.label}
            </text>
          </g>
        )}
      </>
    );
  }, [frame, shown, at, count, width, height, off, open, props.limit?.value, props.limit?.label, tick, f]);

  const indexAt = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(count - 1, Math.floor((event.clientX - box.left - frame.left) / frame.band)));
  };
  const zoomable = props.onZoom != null && count > 3;
  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    const index = indexAt(event);
    setHere(true);
    cursor.set(index);
    if (drag) setDrag({ ...drag, to: index });
  };
  const leave = () => {
    if (drag) return;
    setHere(false);
    cursor.set(null);
  };
  const down = (event: ReactPointerEvent<SVGSVGElement>) => {
    move(event);
    // A finger reads the figures by sliding; a mouse, which can hover, zooms by dragging.
    if (!zoomable || event.pointerType === "touch" || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const index = indexAt(event);
    setDrag({ from: index, to: index });
  };
  const up = () => {
    if (drag && Math.abs(drag.to - drag.from) >= 2) {
      cursor.set(null);
      props.onZoom!(Math.min(drag.from, drag.to), Math.max(drag.from, drag.to));
    }
    setDrag(null);
  };
  const key = (event: KeyboardEvent) => {
    const from = hover ?? count;
    const next = event.key === "ArrowLeft" ? Math.max(0, from - 1) : event.key === "ArrowRight" ? Math.min(count - 1, hover == null ? 0 : from + 1) : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : null;
    if (event.key === "Escape") cursor.set(null);
    if (next == null) return;
    event.preventDefault();
    setHere(true);
    cursor.set(next);
  };

  const unfinished = (index: number) => index === open;
  const stopped = hover != null && off?.[hover];
  const silent = hover != null && shown.every((one) => one.values[hover] == null);
  const nothing = series.every((one) => one.values.every((value) => value == null));
  const right = hover != null && frame.x(hover) > width / 2;
  const toggle = (name: string) =>
    setHidden((before) => {
      const after = new Set(before);
      if (after.has(name)) after.delete(name);
      // The last one stays: an empty chart tells nothing.
      else if (series.length - after.size > 1) after.add(name);
      return after;
    });
  const reading = (one: Series) => (hover != null ? (one.values[hover] == null ? "–" : format(one.values[hover]!)) : one.rest);

  return (
    <section className={`panel mon-card${props.wide ? " wide" : ""}`}>
      <header className="mon-head">
        <h3 id={titleId}>
          {props.title}
          {props.note && <small>{props.note}</small>}
        </h3>
        <div className="mon-actions">
          {props.actions}
          <button type="button" className={`mon-mini${table ? " on" : ""}`} aria-pressed={table} onClick={() => setTable(!table)}>
            {w.table}
          </button>
        </div>
      </header>
      <div className="mon-legend">
        {series.map((one) =>
          series.length > 1 ? (
            <button key={one.key} type="button" aria-pressed={!hidden.has(one.key)} className={hidden.has(one.key) ? "off" : ""} onClick={() => toggle(one.key)}>
              <i className={one.quiet ? "dash" : one.kind === "bar" ? "box" : ""} style={{ color: one.colour }} />
              {one.label}
              {reading(one) != null && <b>{reading(one)}</b>}
            </button>
          ) : (
            reading(one) != null && (
              <span key={one.key}>
                <b>{reading(one)}</b>
              </span>
            )
          ),
        )}
      </div>
      {table ? (
        <div className="mon-scroll tall">
          <table className="mon-table">
            <thead>
              <tr>
                <th scope="col">{w.time}</th>
                {shown.map((one) => (
                  <th key={one.key} scope="col">
                    {one.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {at
                .map((_, index) => index)
                .reverse()
                .map((index) => (
                  <tr key={index}>
                    <th scope="row">
                      {props.when(index)}
                      {unfinished(index) && <small> {w.ongoing}</small>}
                    </th>
                    {shown.map((one) => (
                      <td key={one.key}>{one.values[index] == null ? "–" : format(one.values[index]!)}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="mon-plot" style={{ height }}>
          <svg
            width={width}
            height={height}
            role="img"
            aria-labelledby={titleId}
            tabIndex={0}
            className={zoomable ? "zoomable" : ""}
            onPointerMove={move}
            onPointerDown={down}
            onPointerUp={up}
            onPointerCancel={() => setDrag(null)}
            onPointerLeave={leave}
            onKeyDown={key}
            onBlur={leave}
          >
            {drawing}
            {hover != null && (
              <g pointerEvents="none">
                <line x1={frame.x(hover)} x2={frame.x(hover)} y1={PAD.top} y2={height - PAD.bottom} className="mon-cross" />
                {shown.map((one) => one.values[hover] != null && !(one.kind === "bar" && frame.band >= 4) && <circle key={one.key} cx={frame.x(hover)} cy={frame.y(one.values[hover]!)} r="4" fill={one.colour} className="mon-dot" />)}
              </g>
            )}
            {drag && drag.from !== drag.to && <rect x={frame.left + Math.min(drag.from, drag.to) * frame.band} y={PAD.top} width={(Math.abs(drag.to - drag.from) + 1) * frame.band} height={height - PAD.top - PAD.bottom} className="mon-select" />}
          </svg>
          {nothing && <p className="mon-none">{props.empty ?? w.noMeasure}</p>}
          {here && hover != null && !nothing && (
            <div className="mon-tip" role="status" style={{ left: frame.x(hover) + (right ? -12 : 12), transform: right ? "translateX(-100%)" : undefined }}>
              <span>
                {props.when(hover)}
                {unfinished(hover) && ` (${w.ongoing})`}
              </span>
              {stopped || silent ? (
                <em>{stopped ? w.off : w.unmeasured}</em>
              ) : (
                shown.map((one) => (
                  <div key={one.key}>
                    <i className={one.quiet ? "dash" : ""} style={{ color: one.colour }} />
                    <b>{one.values[hover] == null ? "–" : format(one.values[hover]!)}</b>
                    {one.label}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
      {props.foot}
    </section>
  );
}
