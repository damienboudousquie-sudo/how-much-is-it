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
  digits: (text: string, font: "combo" | "score", x: number, y: number, scale: number, right?: boolean, alpha?: number) => number;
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

/** Mods from right to left, `x` being the right edge. Returns how low they go. */
export function drawMods(hud: Hud, mods: readonly string[], x: number, y: number, k = 1): number {
  const { ctx, s } = hud;
  let right = x;
  let low = y;
  for (const mod of [...mods].filter((item) => item !== "CL").reverse()) {
    const icon = hud.image(modIcon(mod));
    if (icon && icon.w > 4) {
      put(hud, icon, right, y, k, 1, 0);
      right -= icon.w * k * 0.92;
      low = Math.max(low, y + icon.h * k);
      continue;
    }
    // Not in the skin: a hexagon like the game's, in the colour of the kind of mod.
    const w = 58 * k;
    const h = 44 * k;
    ctx.save();
    ctx.translate((right - w / 2) * s, (y + h / 2) * s);
    ctx.beginPath();
    for (const [i, [px, py]] of ([[-0.5, 0], [-0.32, -0.5], [0.32, -0.5], [0.5, 0], [0.32, 0.5], [-0.32, 0.5]] as const).entries()) ctx[i ? "lineTo" : "moveTo"](px * w * s, py * h * s);
    ctx.closePath();
    ctx.fillStyle = REDUCES.has(mod) ? "#88b300" : /^(HR|SD|PF|DT|NC|HD|FL)$/.test(mod) ? "#e0455a" : "#6f63c9";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3 * s * k;
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    write(hud, mod, right - w / 2, y + h * 0.68, 22 * k, "#fff", "center", 800, false);
    right -= w * 1.08;
    low = Math.max(low, y + h);
  }
  return low;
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
  const at = (scale: number, alpha: number) => hud.digits(text, "combo", 10, HEIGHT - 10 - zero.h * scale, scale, false, alpha);
  if (combo > 0 && since < 200) at(1.28 * (1.57 - 0.57 * (since / 200)), 0.45 * (1 - since / 200));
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

/** The results screen. `age`: ms since it opened. */
export function drawResults(hud: Hud, r: Results, age: number): void {
  const { ctx, s, width } = hud;
  const show = Math.min(1, age / 350);
  ctx.save();
  ctx.globalAlpha = show;
  ctx.fillStyle = "rgba(0,0,0,.55)";
  ctx.fillRect(0, 0, width * s, HEIGHT * s);
  const panel = hud.image("ranking-panel");
  if (panel && panel.w > 4) put(hud, panel, 0, 102);
  else {
    ctx.fillStyle = "rgba(20,16,20,.78)";
    for (const [y, h] of [[112, 70], [197, 400]] as const) {
      ctx.beginPath();
      ctx.roundRect(10 * s, y * s, 602 * s, h * s, 8 * s);
      ctx.fill();
    }
  }
  ctx.fillStyle = "rgba(0,0,0,.8)";
  ctx.fillRect(0, 0, width * s, 96 * s);
  put(hud, hud.image("ranking-title"), width - 32, 0, 1, 1, 0);
  write(hud, r.title, 8, 32, 30, "#fff", "left", 500, false);
  write(hud, r.creator, 8, 59, 21, "#fff", "left", 500, false);
  write(hud, `${r.player}${r.date ? ` · ${r.date}` : ""}`, 8, 84, 21, "#fff", "left", 500, false);

  const zero = hud.image("score-0");
  const high = zero?.h ?? 46;
  // The score rolls up to its value.
  const roll = Math.min(1, age / 900);
  const score = String(Math.round(Number(r.score) * (1 - (1 - roll) ** 3))).padStart(r.score.length, "0");
  const big = 60 / high;
  const scoreWidth = hud.digits(score, "score", -9999, 0, big);
  hud.digits(score, "score", 392 - scoreWidth / 2, (hud.skin.version < 2 ? 175 : 147) - 30, big);

  const row = (index: number) => 256 + index * 88;
  const mark = (name: string, column: number, line: number, value: number, fallback: string, colour: string) => {
    const x = column ? 384 : 64;
    const sprite = hud.image(name, 1e6, true);
    if (sprite && sprite.w > 4) put(hud, sprite, x, row(line), Math.min(1, 108 / sprite.w, 66 / sprite.h), 0.5, 0.5);
    else write(hud, fallback, x, row(line) + 12, 34, colour, "center", 800);
    hud.digits(`${value}x`, "score", x + 64, row(line) - 25, 50 / high);
  };
  mark("hit300", 0, 0, r.n300, "300", "#66ccff");
  mark("hit100", 0, 1, r.n100, "100", "#7be36b");
  mark("hit50", 0, 2, r.n50, "50", "#ffcc4d");
  if (hud.skin.sprites.hit300g) mark("hit300g", 1, 0, r.geki, "", "");
  if (hud.skin.sprites.hit100k) mark("hit100k", 1, 1, r.katu, "", "");
  mark("hit0", 1, 2, r.misses, "miss", "#ff4d5e");
  const label = (name: string, text: string, x: number) => {
    const sprite = hud.image(name);
    if (sprite && sprite.w > 4) put(hud, sprite, x, 478);
    else write(hud, text, x + 12, 512, 24, "rgba(255,255,255,.8)", "left", 600);
  };
  label("ranking-maxcombo", "Combo", 12);
  label("ranking-accuracy", "Accuracy", 290);
  hud.digits(`${r.combo}x`, "score", 24, 530, 50 / high);
  hud.digits(`${r.accuracy.toFixed(2)}%`, "score", 306, 530, 50 / high);

  // Health along the play, in the box under the panel.
  const graph = hud.image("ranking-graph");
  if (graph && graph.w > 4) put(hud, graph, 256, 608);
  if (r.life.length > 2) {
    const [x, y, w, h] = [265, 617, 301, 134];
    const from = r.life[0]![0];
    const span = r.life[r.life.length - 1]![0] - from || 1;
    const until = Math.min(1, age / 1200);
    ctx.lineWidth = 3 * s;
    ctx.lineJoin = "round";
    let before: [number, number] | null = null;
    const every = Math.max(1, Math.floor(r.life.length / 300));
    for (let i = 0; i < r.life.length; i += every) {
      const [time, value] = r.life[i]!;
      const share = (time - from) / span;
      if (share > until) break;
      const point: [number, number] = [(x + 6 + share * (w - 12)) * s, (y + 8 + (1 - value) * (h - 16)) * s];
      if (before) {
        ctx.strokeStyle = value > 0.5 ? "#9acd32" : "#ff3b4e";
        ctx.beginPath();
        ctx.moveTo(...before);
        ctx.lineTo(...point);
        ctx.stroke();
      }
      before = point;
    }
  }

  // The letter drops in, then the pp and the mods.
  if (r.grade) {
    const drop = Math.max(0, Math.min(1, (age - 500) / 260));
    const sprite = hud.image(`ranking-${r.grade}`);
    const x = width - 215;
    if (drop > 0) {
      ctx.globalAlpha = drop;
      if (sprite && sprite.w > 4) put(hud, sprite, x, 330, (1.35 - 0.35 * drop) * Math.min(1, 430 / sprite.h), 0.5, 0.5);
      else write(hud, r.grade.replace("H", "").replace("X", "SS"), x, 420, 260 * (1.35 - 0.35 * drop), GRADES[r.grade] ?? "#fff", "center", 900);
    }
  }
  ctx.globalAlpha = Math.max(0, Math.min(1, (age - 750) / 250));
  if (ctx.globalAlpha > 0) {
    if (r.perfect) put(hud, hud.image("ranking-perfect"), 320, 688, 1, 0.5, 0.5);
    const pp = String(Math.round(r.pp));
    const wide = hud.digits(pp, "score", -9999, 0, 60 / high);
    hud.digits(pp, "score", width - 215 - wide / 2 - 22, 590, 60 / high);
    write(hud, "pp", width - 215 + wide / 2 - 16, 640, 34, "#ff8ec4", "left", 800);
    const shown = r.mods.filter((mod) => mod !== "CL");
    drawMods(hud, shown, width - 215 + shown.length * 31, 535);
  }
  ctx.restore();
}
