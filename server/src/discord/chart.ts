import { box, line, toPng } from "../og";

/** A curve or bars drawn as a picture, for /graph. */

const W = 1000;
const H = 420;
const [LEFT, RIGHT, TOP, BOTTOM] = [92, 28, 74, 56];

export interface ChartInput {
  title: string;
  values: number[];
  /** Labels under the first, middle and last values. */
  labels: [string, string, string];
  kind: "line" | "bars";
  /** Ranks: the smallest at the top. */
  upside?: boolean;
  format: (value: number) => string;
}

/** Round steps between two values. */
export function steps(low: number, high: number, count = 4): number[] {
  if (high <= low) return [low];
  const raw = (high - low) / count;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * base).find((value) => value >= raw) ?? raw;
  const out: number[] = [];
  for (let value = Math.ceil(low / step) * step; value <= high + step * 1e-6; value += step) out.push(Math.round(value * 1e6) / 1e6);
  return out;
}

export function chartSvg(input: ChartInput): string {
  const { values, kind, upside } = input;
  const highest = Math.max(...values);
  const lowest = kind === "bars" ? 0 : Math.min(...values);
  const pad = kind === "bars" ? 0 : (highest - lowest || highest * 0.05 || 1) * 0.08;
  const [low, high] = [Math.max(0, lowest - pad), highest + (highest - lowest || highest || 1) * 0.08];
  const y = (value: number) => {
    const share = (value - low) / (high - low || 1);
    return upside ? TOP + share * (H - TOP - BOTTOM) : H - BOTTOM - share * (H - TOP - BOTTOM);
  };
  const wide = W - LEFT - RIGHT;
  const x = (index: number) => LEFT + (values.length > 1 ? (index / (values.length - 1)) * wide : wide / 2);
  const grid = steps(low, high).map((value) => `<path d="M${LEFT} ${y(value).toFixed(1)}H${W - RIGHT}" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1.5"/>${line(input.format(value), LEFT - 14, y(value) + 6, 18, 600, "#b3a5ac", "end")}`);
  let body: string;
  if (kind === "bars") {
    const slot = wide / values.length;
    const width = Math.max(1.5, slot * 0.72);
    body = values.map((value, i) => box(LEFT + slot * i + (slot - width) / 2, y(value), width, Math.max(1, H - BOTTOM - y(value)), Math.min(4, width / 2), "url(#fill)")).join("");
  } else {
    const points = values.map((value, i) => `${x(i).toFixed(1)} ${y(value).toFixed(1)}`);
    const last = values.length - 1;
    body = `<path d="M${points.join("L")}L${x(last).toFixed(1)} ${H - BOTTOM}L${LEFT} ${H - BOTTOM}Z" fill="url(#fade)"/><path d="M${points.join("L")}" fill="none" stroke="#ff66ab" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(last)}" cy="${y(values[last]!)}" r="7" fill="#fff" stroke="#ff66ab" stroke-width="4"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff66ab" stop-opacity="0.34"/><stop offset="1" stop-color="#ff66ab" stop-opacity="0.02"/></linearGradient>
<linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff8ec4"/><stop offset="1" stop-color="#a55bff"/></linearGradient></defs>
${box(0, 0, W, H, 18, "#1f191c")}
${line(input.title, LEFT, 44, 26, 800, "#ffffff")}
${grid.join("")}
${body}
${line(input.labels[0], LEFT, H - 20, 18, 600, "#b3a5ac")}${line(input.labels[1], LEFT + wide / 2, H - 20, 18, 600, "#b3a5ac", "middle")}${line(input.labels[2], W - RIGHT, H - 20, 18, 600, "#b3a5ac", "end")}
</svg>`;
}

export const drawChart = (input: ChartInput): Promise<Buffer> => toPng(chartSvg(input));
