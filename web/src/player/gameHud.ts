import { modIcon } from "./modIcons";
import { tinted, type Skin, type Sprite } from "./skin";

/**
 * The interface of the game around the playfield, with the skin's own pictures: health bar,
 * score, accuracy, progress, combo, keys, mods and the results screen. Everything is placed
 * as osu! does, on a screen 768 units high. What the skin does not have is drawn plainly.
 */

export interface Hud {
  ctx: CanvasRenderingContext2D;
  skin: Skin;
  /** Canvas pixels per unit, and the width of the screen in units. */
  s: number;
  width: number;
  image: (name: string, age?: number, once?: boolean) => Sprite | undefined;
  /** Digits in a font of the skin, natural size × `scale`. Positions in units; returns the width in units. */
  digits: (text: string, font: "combo" | "score", x: number, y: number, scale: number, how?: DigitStyle) => number;
}

export interface DigitStyle {
  /** `x` is the right edge, or the middle, rather than the left edge. */
  align?: "right" | "middle";
  alpha?: number;
  /** Every digit takes the room of a 5. */
  even?: boolean;
  /** Pixels between digits, in place of the skin's. */
  overlap?: number;
}

const HEIGHT = 768;

/** `ox`, `oy`: the point of the picture placed at x, y (0 left or top, 0.5 middle, 1 right or bottom). */
export function put(hud: Hud, sprite: Sprite | undefined, x: number, y: number, k = 1, ox = 0, oy = 0, alpha = 1): void {
  if (!sprite || alpha <= 0 || sprite.w < 2 || sprite.h < 2) return;
  const { ctx, s } = hud;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, alpha);
  ctx.drawImage(sprite.image, (x - sprite.w * k * ox) * s, (y - sprite.h * k * oy) * s, sprite.w * k * s, sprite.h * k * s);
  ctx.restore();
}

export function write(hud: Hud, text: string, x: number, y: number, size: number, style: string, align: CanvasTextAlign = "left", weight = 700, shadow = true): void {
  const { ctx, s } = hud;
  ctx.save();
  ctx.font = `${weight} ${size * s}px Aller, Inter, system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  if (shadow) {
    ctx.fillStyle = "rgba(0,0,0,.6)";
    ctx.fillText(text, (x + 1.5) * s, (y + 1.5) * s);
  }
  ctx.fillStyle = style;
  ctx.fillText(text, x * s, y * s);
  ctx.restore();
}

export function drawHealth(hud: Hud, life: number, time: number): void {
  const { ctx, s, skin } = hud;
  const back = hud.image("scorebar-bg");
  const bar = hud.image("scorebar-colour", time);
  put(hud, back, 0, 0);
  if (!bar && !back) {
    // No bar in the skin: osu!'s place and size, in plain white.
    ctx.fillStyle = "rgba(0,0,0,.45)";
    ctx.beginPath();
    ctx.roundRect(12 * s, 13 * s, 645 * s, 10 * s, 5 * s);
    ctx.fill();
    ctx.fillStyle = life < 0.2 ? "#ff4d5e" : life < 0.5 ? "#ffd9a0" : "#fff";
    ctx.beginPath();
    ctx.roundRect(12 * s, 13 * s, Math.max(10, 645 * life) * s, 10 * s, 5 * s);
    ctx.fill();
    return;
  }
  // Newer skins have a marker at the end of the bar, older ones a "ki" that changes with danger.
  const modern = Boolean(skin.sprites["scorebar-marker"]);
  const [x, y] = modern ? [12, 12.5] : [4.8, 16];
  if (bar && bar.w > 1) {
    const shown = bar.w * life;
    const natural = (bar.image as { width: number }).width / bar.w;
    if (shown > 0.5) ctx.drawImage(bar.image, 0, 0, shown * natural, bar.h * natural, x * s, y * s, shown * s, bar.h * s);
    if (modern) put(hud, hud.image("scorebar-marker"), x + shown, y + bar.h / 2, 1, 0.5, 0.5);
    else put(hud, hud.image(life < 0.2 ? "scorebar-kidanger2" : life < 0.5 ? "scorebar-kidanger" : "scorebar-ki"), x + shown, y, 1, 0.5, 0.5);
  }
}

/** The circle that fills up beside the accuracy. */
export function drawProgress(hud: Hud, x: number, y: number, share: number, intro: boolean): void {
  const { ctx, s } = hud;
  const r = 15;
  ctx.save();
  ctx.translate(x * s, y * s);
  ctx.fillStyle = intro ? "rgba(199,255,47,.6)" : "rgba(255,255,255,.6)";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  if (intro) ctx.arc(0, 0, r * s, -Math.PI / 2, -Math.PI / 2 - Math.PI * 2 * (1 - share), true);
  else ctx.arc(0, 0, r * s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * share);
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.arc(0, 0, (r + 1) * s, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(0, 0, 2 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const REDUCES = new Set(["EZ", "NF", "HT", "DC"]);

/** Not in the skin: a hexagon like the game's, in the colour of the kind of mod. `x`, `y`: its middle. */
function hexagon(hud: Hud, mod: string, x: number, y: number): void {
  const { ctx, s } = hud;
  const [w, h] = [58, 44];
  ctx.save();
  ctx.translate(x * s, y * s);
  ctx.beginPath();
  for (const [i, [px, py]] of ([[-0.5, 0], [-0.32, -0.5], [0.32, -0.5], [0.5, 0], [0.32, 0.5], [-0.32, 0.5]] as const).entries()) ctx[i ? "lineTo" : "moveTo"](px * w * s, py * h * s);
  ctx.closePath();
  ctx.fillStyle = REDUCES.has(mod) ? "#88b300" : /^(HR|SD|PF|DT|NC|HD|FL)$/.test(mod) ? "#e0455a" : "#6f63c9";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3 * s;
  ctx.strokeStyle = "rgba(255,255,255,.9)";
  ctx.stroke();
  ctx.fill();
  ctx.restore();
  write(hud, mod, x, y + 8, 22, "#fff", "center", 800, false);
}

const shownMods = (mods: readonly string[]) => mods.filter((mod) => mod !== "CL");

/** Mods from right to left, `x` being the right edge and `y` the top. */
export function drawMods(hud: Hud, mods: readonly string[], x: number, y: number): void {
  let right = x;
  for (const mod of shownMods(mods).reverse()) {
    const icon = hud.image(modIcon(mod));
    if (icon) put(hud, icon, right, y, 1, 1, 0);
    else hexagon(hud, mod, right - 29, y + 22);
    right -= icon ? icon.w * 0.92 : 62;
  }
}

/** On the results screen they lie half over each other. */
function drawResultMods(hud: Hud, mods: readonly string[]): void {
  let x = hud.width - 64;
  const list = shownMods(mods);
  // Side by side, they are read from left to right.
  if (!list.some((mod) => hud.image(modIcon(mod)))) list.reverse();
  for (const mod of list) {
    const icon = hud.image(modIcon(mod));
    if (icon) put(hud, icon, x, 416, 1, 0.5, 0.5);
    else hexagon(hud, mod, x, 416);
    x -= icon ? 32 : 62;
  }
}

export interface Key {
  name: string;
  down: boolean;
  count: number;
  /** ms since it went down or up, to ease its size. */
  since: number;
}

/** The four keys on the right edge. */
export function drawKeys(hud: Hud, keys: readonly Key[]): void {
  const { ctx, s, width, skin } = hud;
  const top = 320;
  const back = hud.image("inputoverlay-background");
  if (back) {
    // Lies on its side: its width runs down the screen.
    ctx.save();
    ctx.translate(width * s, top * s);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(back.image, 0, 0, back.w * 1.05 * s, back.h * s);
    ctx.restore();
  }
  const own = skin.sprites["inputoverlay-key"]?.length;
  keys.forEach((key, i) => {
    const x = width - 24.5;
    const y = top + 30 + i * 47.8;
    const ease = Math.min(1, key.since / 80);
    const k = key.down ? 1 - 0.25 * ease : 0.75 + 0.25 * ease;
    const lit = i < 2 ? "rgb(255,222,0)" : "rgb(248,0,158)";
    if (own) put(hud, key.down ? tinted(skin, "inputoverlay-key", lit) : hud.image("inputoverlay-key"), x, y, k, 0.5, 0.5);
    else {
      const size = 42 * k;
      ctx.fillStyle = key.down ? lit : "rgba(255,255,255,.92)";
      ctx.beginPath();
      ctx.roundRect((x - size / 2) * s, (y - size / 2) * s, size * s, size * s, 6 * s);
      ctx.fill();
    }
    const text = key.count ? String(key.count) : key.name;
    write(hud, text, x, y + (text.length > 3 ? 5.5 : 6.5) * k, (text.length > 3 ? 15 : 18) * k, skin.keyText, "center", 700, false);
  });
}

/** Combo, bottom left: it swells for a moment at each hit, with a bigger ghost behind. */
export function drawCombo(hud: Hud, combo: number, since: number): void {
  const zero = hud.image("combo-0");
  if (!zero) return;
  const text = `${combo}x`;
  const at = (scale: number, alpha: number) => hud.digits(text, "combo", 10, HEIGHT - 10 - zero.h * scale, scale, { alpha });
  if (combo > 0 && since < 200) {
    hud.ctx.save();
    hud.ctx.globalCompositeOperation = "lighter";
    at(1.28 * (1.57 - 0.57 * (since / 200)), 0.45 * (1 - since / 200));
    hud.ctx.restore();
  }
  at(1.28 * (combo > 0 && since < 100 ? 1 + 0.1 * (1 - since / 100) : 1), 1);
}

export interface Results {
  title: string;
  creator: string;
  player: string;
  date: string;
  score: string;
  accuracy: number;
  combo: number;
  perfect: boolean;
  grade: string;
  n300: number;
  n100: number;
  n50: number;
  misses: number;
  geki: number;
  katu: number;
  mods: readonly string[];
  life: readonly [number, number][];
  pp: number;
}

const GRADES: Record<string, string> = { X: "#ffd84d", XH: "#dfe6ee", S: "#ffd84d", SH: "#dfe6ee", A: "#7be36b", B: "#66a6ff", C: "#c77dff", D: "#ff5d6c" };

/**
 * The results screen. Skins paint their frame for exact places on a screen 768 units high: the
 * figures go where osu! puts them, at the size the skin's digits have, which is what makes them
 * fall inside. Skins of version 1 have the whole frame higher. `age`: ms since it opened.
 */
export function drawResults(hud: Hud, r: Results, age: number): void {
  const { ctx, s, width, skin } = hud;
  const old = skin.version < 2;
  ctx.save();
  ctx.globalAlpha = Math.min(1, age / 350);
  const panel = hud.image("ranking-panel");
  if (panel) put(hud, panel, 0, old ? 74 : 102);
  else {
    ctx.fillStyle = "rgba(20,16,20,.82)";
    for (const [y, h] of [[108, 86], [204, 392]] as const) {
      ctx.beginPath();
      ctx.roundRect(8 * s, y * s, 616 * s, h * s, 10 * s);
      ctx.fill();
    }
  }
  const graph = hud.image("ranking-graph");
  const graphTop = old ? 576 : 608;
  if (graph) put(hud, graph, 256, graphTop);
  else {
    ctx.fillStyle = "rgba(20,16,20,.82)";
    ctx.beginPath();
    ctx.roundRect(260 * s, (graphTop + 4) * s, 308 * s, 148 * s, 8 * s);
    ctx.fill();
  }

  const zero = hud.image("score-0");
  const high = zero?.h ?? 46;
  // The score rolls up to its value.
  const roll = 1 - (1 - Math.min(1, age / 900)) ** 3;
  const score = String(Math.round(Number(r.score) * roll)).padStart(r.score.length, "0");
  hud.digits(score, "score", 352, 150.4 - (high * 1.3) / 2, 1.3, { align: "middle", even: true, overlap: -2 });

  const SCALE = 1.12;
  const lift = old ? 40 : 25.6;
  const count = (name: string, x: number, y: number, value: number, fallback: string, colour: string) => {
    const sprite = hud.image(`still-${name}`);
    if (sprite) put(hud, sprite, x, y, 0.5, 0.5, 0.5);
    else if (fallback) write(hud, fallback, x, y + 11, 32, colour, "center", 800);
    hud.digits(`${value}x`, "score", x + 64, y - lift, SCALE);
  };
  count("hit300", 64, 256, r.n300, "300", "#66ccff");
  count("hit100", 64, 352, r.n100, "100", "#7be36b");
  count("hit50", 64, 448, r.n50, "50", "#ffcc4d");
  if (hud.image("still-hit300g")) count("hit300g", 384, 256, r.geki, "", "");
  if (hud.image("still-hit100k")) count("hit100k", 384, 352, r.katu, "", "");
  count("hit0", 384, 448, r.misses, "miss", "#ff4d5e");
  const label = (name: string, text: string, x: number) => {
    const sprite = hud.image(name);
    if (sprite) put(hud, sprite, x, old ? 500 : 480);
    else write(hud, text, x + 8, old ? 522 : 510, 22, "rgba(255,255,255,.8)", "left", 600);
  };
  label("ranking-maxcombo", "Combo", 8);
  label("ranking-accuracy", "Accuracy", 291);
  hud.digits(`${r.combo}x`, "score", 24, 528, SCALE);
  hud.digits(`${r.accuracy.toFixed(2)}%`, "score", 310.4, 528, SCALE);

  drawLife(hud, r.life, 264, graphTop + (old ? 16 : 8), Math.min(1, age / 1200));

  // The letter drops in, then the mods and the pp.
  const middle = width - 192;
  if (r.grade) {
    const drop = Math.max(0, Math.min(1, (age - 500) / 260));
    const sprite = hud.image(`ranking-${r.grade}`);
    if (drop > 0) {
      ctx.globalAlpha = drop;
      const k = 1.35 - 0.35 * drop;
      if (sprite) put(hud, sprite, middle, old ? 272 : 320, k, 0.5, 0.5);
      else drawGrade(hud, r.grade, middle, 320, k);
    }
  }
  ctx.globalAlpha = Math.max(0, Math.min(1, (age - 750) / 250));
  if (ctx.globalAlpha > 0) {
    if (r.perfect) put(hud, hud.image("ranking-perfect"), old ? 320 : 416, 688, 1, 0.5, 0.5);
    drawResultMods(hud, r.mods);
    const pp = String(Math.round(r.pp));
    // Big digits are brought down so that the pp never touch the letter or the button.
    const k = Math.min(SCALE, 58 / high);
    const wide = hud.digits(pp, "score", -9999, 0, k);
    const left = middle - (wide + 46) / 2;
    hud.digits(pp, "score", left, 578, k);
    write(hud, "pp", left + wide + 6, 578 + high * k * 0.84, 32, "#ff8ec4", "left", 800);
  }

  // The band at the top lies over everything.
  ctx.globalAlpha = Math.min(1, age / 350);
  ctx.fillStyle = "rgba(0,0,0,.8)";
  ctx.fillRect(0, 0, width * s, 96 * s);
  put(hud, hud.image("ranking-title"), width - 32, 0, 1, 1, 0);
  write(hud, r.title, 6, 31, 28, "#fff", "left", 500, false);
  write(hud, r.creator, 6, 57, 20, "#fff", "left", 500, false);
  write(hud, `${r.player}${r.date ? ` · ${r.date}` : ""}`, 6, 82, 20, "#fff", "left", 500, false);
  ctx.restore();
}

/** The letter, for a skin without one: its colour fades to white at the top, over a soft light. */
function drawGrade(hud: Hud, grade: string, x: number, y: number, k: number): void {
  const { ctx, s } = hud;
  const colour = GRADES[grade] ?? "#ffffff";
  const text = grade.replace("H", "").replace("X", "SS");
  const size = 270 * k * s;
  ctx.save();
  ctx.font = `800 ${size}px Aller, Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fill = ctx.createLinearGradient(0, y * s - size * 0.36, 0, y * s + size * 0.36);
  fill.addColorStop(0, "#ffffff");
  fill.addColorStop(0.75, colour);
  ctx.shadowColor = colour;
  ctx.shadowBlur = 34 * s;
  ctx.fillStyle = fill;
  ctx.fillText(text, x * s, y * s);
  ctx.restore();
}

/** Health along the play, in the box of the graph: green above half, red below. */
function drawLife(hud: Hud, life: readonly [number, number][], left: number, top: number, until: number): void {
  if (life.length < 3) return;
  const { ctx, s } = hud;
  const [w, h] = [298, 137.6];
  const from = life[0]![0];
  const span = life[life.length - 1]![0] - from || 1;
  // About a hundred points, like the game: the lowest of each stretch, so that no dip is lost.
  const size = Math.max(1, Math.ceil(life.length / 100));
  const points: [number, number][] = [];
  for (let i = 0; i < life.length; i += size) {
    const part = life.slice(i, i + size);
    const lowest = part.reduce((low, point) => (point[1] < low[1] ? point : low));
    points.push([(lowest[0] - from) / span, Math.max(0, Math.min(1, lowest[1]))]);
  }
  points.push([1, Math.max(0, Math.min(1, life[life.length - 1]![1]))]);
  ctx.save();
  ctx.lineWidth = 2.5 * s;
  ctx.lineCap = "round";
  for (let i = 1; i < points.length && points[i]![0] <= until; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    ctx.strokeStyle = (a[1] + b[1]) / 2 > 0.5 ? "rgb(51,255,51)" : "rgb(255,51,51)";
    ctx.beginPath();
    ctx.moveTo((left + a[0] * w) * s, (top + 2 + (1 - a[1]) * (h - 4)) * s);
    ctx.lineTo((left + b[0] * w) * s, (top + 2 + (1 - b[1]) * (h - 4)) * s);
    ctx.stroke();
  }
  ctx.restore();
}
