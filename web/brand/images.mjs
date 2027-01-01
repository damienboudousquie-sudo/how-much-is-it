/**
 * The two pictures of the site's name, drawn here and kept in web/public:
 *   og.png      1200 × 630, under a link on Discord, X, Reddit…
 *   banner.png  2000 × 400, for an osu! profile page
 * The name is a slider: "how" is its first circle, and it slides to the answer, a number of pp.
 *
 * node web/brand/images.mjs [folder]
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ?? join(here, "..", "public");
const font = { fontFiles: [600, 800].map((weight) => join(here, `../../server/fonts/Inter-${weight}-latin.ttf`)), loadSystemFonts: false, defaultFontFamily: "Inter" };

const BACK = "#1c1318";
const PINK = "#ff66b3";
const LIGHT = "#f3d5e2";

const text = (value, x, y, size, { weight = 800, fill = "#fff", anchor = "start", tight = -0.03 } = {}) =>
  `<text x="${x}" y="${y}" font-family="Inter" font-weight="${weight}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" letter-spacing="${(size * tight).toFixed(2)}">${value}</text>`;

/** osu!'s triangles: upright, flat, a shade away from the background. Each one: middle, top, side, shade. */
const SHADES = ["#241820", "#2b1c26", "#33212d"];
const triangles = (list) => list.map(([x, y, side, shade]) => `<path d="M${x} ${y}l${side / 2} ${side * 0.866}h${-side}z" fill="${SHADES[shade]}"/>`).join("");

/** A slider's body along `path`, and the ticks on the way to its end. */
function body(path, width, ticks) {
  const stroke = (color, size) => `<path d="${path}" fill="none" stroke="${color}" stroke-width="${size.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  return stroke(PINK, width) + stroke("#541d3b", width * 0.9) + ticks.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${width * 0.05}" fill="${PINK}"/>`).join("");
}

const circle = (x, y, radius, fill, ring, more = "") => `<circle cx="${x}" cy="${y}" r="${radius}" fill="${fill}" stroke="${ring}" ${more}/>`;

/** The logo: the site's own mark. */
const how = (x, y, radius) => circle(x, y, radius * 0.95, PINK, "#fff", `stroke-width="${radius * 0.1}"`) + text("how", x - radius * 0.02, y + radius * 0.25, radius * 0.7, { anchor: "middle", tight: -0.04 });

/** The answer, and the approach circle about to close on it. */
const answer = (x, y, radius, ring) =>
  circle(x, y, ring, "none", PINK, `stroke-width="${radius * 0.07}"`) +
  circle(x, y, radius * 0.95, "#fff", PINK, `stroke-width="${radius * 0.1}"`) +
  text("727", x - radius * 0.02, y + radius * 0.17, radius * 0.82, { anchor: "middle", fill: "#33001a", tight: -0.05 }) +
  text("pp", x, y + radius * 0.56, radius * 0.38, { anchor: "middle", fill: "#d6307f", tight: -0.02 });

const picture = (width, height, inside) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${BACK}"/>${inside}</svg>`;

function preview() {
  const [x, y, w] = [152, 170, 184];
  const [endX, endY] = [962, 420];
  const path = `M${x} ${y} H812 A150 150 0 0 1 962 320 V${endY}`;
  return picture(1200, 630, [
    triangles([[1090, -150, 620, 0], [600, 300, 560, 0], [1130, 250, 330, 1], [760, 470, 250, 1], [1180, 470, 210, 2], [30, -70, 260, 1], [540, -60, 150, 1]]),
    body(path, w, [[850, 175], [931, 229]]),
    how(x, y, w / 2),
    text("much is it ?", 272, y + 34, 98, { tight: -0.035 }),
    answer(endX, endY, w / 2, 134),
    text("The pp of any osu! map,", 62, 372, 50),
    text("and the easiest ones to farm.", 62, 434, 50),
    text("how-much-is-it.com", 62, 556, 36, { fill: PINK, tight: -0.01 }),
  ].join(""));
}

function banner() {
  const [x, y, w] = [80, 72, 96];
  const [endX, endY] = [902, 114];
  const path = `M${x} ${y} H560 C680 ${y} 700 ${endY} 820 ${endY} H${endX}`;
  return picture(1000, 200, [
    triangles([[700, -90, 340, 0], [960, 20, 260, 1], [610, 110, 150, 1], [1000, -40, 110, 2], [20, -60, 150, 1]]),
    body(path, w, [[500, 72], [590, 73], [680, 90], [769, 111]]),
    how(x, y, w / 2),
    text("much is it ?", 143, y + 18, 52, { tight: -0.035 }),
    answer(endX, endY, w / 2, 68),
    text("how-much-is-it.com", 34, 164, 24, { fill: PINK, tight: -0.01 }),
    text("Find the easiest pp for your level", 298, 164, 21, { weight: 600, fill: LIGHT, tight: -0.01 }),
  ].join(""));
}

const png = (svg, width) => new Resvg(svg, { font, fitTo: { mode: "width", value: width } }).render().asPng();
writeFileSync(join(out, "og.png"), png(preview(), 1200));
writeFileSync(join(out, "banner.png"), png(banner(), 2000));
