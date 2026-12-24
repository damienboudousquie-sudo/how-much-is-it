import type { Frame } from "../osr";
import { AutoPlayer, type PlayerMods, type PlayerStatus } from "./engine";
import { ballAt, cursorIn, indexAt, judge, keysOf, type Judged, type Moment, type NoteResult } from "./judge";
import { judgeOther } from "./judgeModes";
import { drawCatch, drawMania, drawTaiko } from "./modes";
import type { HitObject, OsuMap, Point } from "./osuFile";
import type { ReplaySettings } from "./settings";
import { tinted, type Skin, type Sprite } from "./skin";

/** A replay played back: the player's own cursor and keys, their hits, and the counters of the game. */

export interface ReplaySource {
  frames: Frame[];
  life: [number, number][];
  lazer: boolean;
  modNames: string[];
  totals: { n300: number; n100: number; n50: number; geki: number; katu: number; misses: number; combo: number; score: number };
}

const FADE = 240;
const BURST = 700;
const COLOURS = { 300: "#66ccff", 100: "#7be36b", 50: "#ffcc4d", 0: "#ff4d5e" } as const;
const SCORE_RATES: Record<string, number> = { NF: 0.5, EZ: 0.5, HT: 0.3, HR: 1.06, DT: 1.12, NC: 1.12, HD: 1.06, FL: 1.12, SO: 0.9 };

export class ReplayPlayer extends AutoPlayer {
  judged: Judged;
  private readonly frames: Frame[];
  private readonly noteOf = new Map<HitObject, NoteResult>();
  private errors: { time: number; error: number; mark: number; aim: Point }[] = [];
  private live: { step: number; pp: number[]; final: number } | null = null;
  private ended = false;

  constructor(
    canvas: HTMLCanvasElement,
    map: OsuMap,
    skin: Skin,
    private readonly source: ReplaySource,
    mods: PlayerMods,
    private settings: ReplaySettings,
    onStatus: (status: PlayerStatus) => void,
    private readonly onEnd: () => void,
  ) {
    super(canvas, map, skin, onStatus);
    // On an HR map the cursor is written as seen, so turned over: back to the map's own coordinates.
    this.frames = mods.hr && map.mode === 0 ? source.frames.map((frame) => ({ ...frame, y: 384 - frame.y })) : source.frames;
    super.setMods(mods);
    this.judged = this.judgeAll();
    map.objects.forEach((o, i) => this.noteOf.set(o, this.judged.notes[i]!));
    for (const note of this.judged.notes) if (note.error != null && note.hitAt != null && note.aim) this.errors.push({ time: note.hitAt, error: note.error, mark: note.mark, aim: note.aim });
    this.errors.sort((a, b) => a.time - b.time);
    this.sounds = this.playedSounds();
    this.setSettings(settings);
  }

  private judgeAll(): Judged {
    const { map, source } = this;
    if (map.mode !== 0) return judgeOther(map, this.frames, { ez: this.mods.ez, hr: this.mods.hr, totals: source.totals, radius: this.radius });
    let od = map.od;
    if (this.mods.hr) od = Math.min(10, od * 1.4);
    if (this.mods.ez) od *= 0.5;
    return judge(map, this.frames, {
      od,
      preempt: this.preempt,
      radius: this.radius,
      rate: this.mods.rate,
      lazer: source.lazer && !source.modNames.includes("CL"),
      place: (o) => this.startPos(o),
      shift: (o, p) => ({ x: p.x - this.offset(o), y: p.y - this.offsetY(o) }),
      totals: source.totals,
      scoreRate: source.modNames.reduce((rate, mod) => rate * (SCORE_RATES[mod] ?? 1), 1),
    });
  }

  setSettings(settings: ReplaySettings): void {
    this.settings = settings;
    this.musicVolume = settings.music;
    this.soundVolume = settings.effects;
    this.setVolume(this.volume);
    this.colours = settings.mapColours && this.map.colours.length ? this.map.colours : this.skin.colours;
  }

  /** Another skin (and the one whose sounds are played), without stopping. */
  setSkin(skin: Skin, sounds: Skin): void {
    if (this.skin !== skin) {
      this.skin = skin;
      this.bodies.clear();
      this.setSettings(this.settings);
    }
    if (this.soundSkin !== sounds) {
      this.soundSkin = sounds;
      this.loadSounds();
    }
  }

  setLive(curve: { step: number; pp: number[] }, final: number): void {
    this.live = { ...curve, final };
  }

  override seek(fraction: number): void {
    this.ended = false;
    super.seek(fraction);
  }

  replay(): void {
    this.seek(0);
    if (!this.playing) this.togglePlay();
  }

  protected override atEnd(): boolean {
    if (!this.ended) {
      this.ended = true;
      this.time = this.map.duration;
      if (this.playing) this.togglePlay();
      this.onEnd();
    }
    return true;
  }

  override togglePlay(): boolean {
    // Played to the end: play starts over.
    if (this.ended && !this.playing) this.seek(0);
    return super.togglePlay();
  }

  /** Times of the misses (and lost combos), as shares of the map: marks on the seek bar. */
  get missMarks(): { at: number; miss: boolean }[] {
    const span = this.map.duration - this.map.start || 1;
    const out: { at: number; miss: boolean }[] = [];
    this.judged.moments.forEach((moment, i, all) => {
      const before = all[i - 1];
      if (!before) return;
      if (moment.misses > before.misses) out.push({ at: (moment.time - this.map.start) / span, miss: true });
      else if (moment.breaks > before.breaks) out.push({ at: (moment.time - this.map.start) / span, miss: false });
    });
    return out;
  }

  // ---------- sounds: only what was really hit ----------

  private playedSounds(): typeof this.sounds {
    if (this.map.mode !== 0) return this.sounds;
    const out: typeof this.sounds = [];
    const all = this.sounds;
    const near = (time: number, tick: boolean) => all.find((sound) => Math.abs(sound.time - time) < 2 && sound.tick === tick);
    this.map.objects.forEach((o) => {
      const note = this.noteOf.get(o)!;
      if (o.kind === "spinner") {
        const sound = note.mark ? near(o.endTime, false) : null;
        if (sound) out.push(sound);
        return;
      }
      const head = near(o.time, false);
      if (head && note.hitAt != null && (note.head || (o.kind === "circle" && note.mark))) out.push({ ...head, time: note.hitAt });
      for (const part of note.parts) {
        if (!part.hit) continue;
        const sound = near(part.kind === "end" ? o.endTime : part.time, part.kind === "tick");
        if (sound) out.push(sound);
      }
    });
    this.judged.moments.forEach((moment, i, moments) => {
      if (moment.combo === 0 && (moments[i - 1]?.combo ?? 0) >= 20) out.push({ time: moment.time, bits: -1, tick: false, set: "", volume: 100 });
    });
    return out.sort((a, b) => a.time - b.time);
  }

  // ---------- drawing ----------

  protected override cursorAt(t: number): Point {
    return cursorIn(this.frames, t);
  }

  private momentAt(t: number): Moment {
    return this.judged.moments[Math.max(0, indexAt(this.judged.moments, t))]!;
  }

  private frameAt(t: number): Frame | undefined {
    return this.frames[indexAt(this.frames, t)];
  }

  protected override draw(): void {
    // The first picture is drawn before the judgements are known.
    if (!this.judged) return;
    const { ctx, time: t } = this;
    if (this.map.mode !== 0) {
      const view = { ctx, width: this.canvas.width, height: this.canvas.height, dpr: this.dpr, colours: this.colours };
      const frame = this.frameAt(t);
      const play = { notes: this.judged.notes, presses: this.judged.presses, keys: this.map.mode === 3 ? Math.round(frame?.x ?? 0) : (frame?.keys ?? 0), x: this.cursorAt(t).x };
      if (this.map.mode === 1) drawTaiko(view, this.map, t, play);
      else if (this.map.mode === 2) drawCatch(view, this.map, t, this.preempt, play, this.mods.hr);
      else drawMania(view, this.map, t, this.mods.rate, play);
      this.drawHud(t);
      return;
    }
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const objects = this.map.objects;
    const visible: HitObject[] = [];
    for (const o of objects) {
      if (o.time - this.preempt > t) break;
      if (Math.max(o.endTime, this.noteOf.get(o)!.at) + BURST < t) continue;
      visible.push(o);
    }
    if (this.settings.followPoints) this.drawFollowPoints(t);
    // Judgements lie under the notes, except misses.
    for (const o of visible) this.drawBurst(o, t);
    for (let i = visible.length - 1; i >= 0; i--) this.drawNote(visible[i]!, t);
    this.drawPlayedCursor(t);
    this.drawHud(t);
  }

  private drawNote(o: HitObject, t: number): void {
    const note = this.noteOf.get(o)!;
    const p = this.startPos(o);
    if (o.kind === "spinner") {
      if (t > o.endTime) return;
      const share = Math.max(0, Math.min(1, (t - o.time) / (o.endTime - o.time || 1)));
      this.drawSpinner(o, t, note.turns * 2 * Math.PI * share, share);
      return;
    }
    const hit = o.kind === "circle" ? note.mark > 0 : note.head;
    // Gone once clicked; a missed note stays until its time is up.
    const gone = note.hitAt ?? Math.min(note.at, o.time + 200);
    const alpha = this.fadeOf(o, t, gone);
    if (o.kind === "slider") {
      const over = t > o.endTime ? 1 - (t - o.endTime) / FADE : 1;
      const body = this.mods.hd && t > o.time - this.preempt * 0.6 ? 1 - (t - (o.time - this.preempt * 0.6)) / (o.endTime - (o.time - this.preempt * 0.6) || 1) : Math.min(this.fadeIn_(o, t), over);
      const grown = this.settings.snakeIn ? Math.max(0, Math.min(1, (t - (o.time - this.preempt)) / (this.preempt / 3))) : 1;
      let from = 0;
      let to = grown;
      if (this.settings.snakeOut && t > o.endTime - o.slideTime) {
        const k = Math.max(0, Math.min(1, (t - (o.endTime - o.slideTime)) / (o.slideTime || 1)));
        if (o.slides % 2) from = Math.min(k, 0.999);
        else to = Math.max(1 - k, 0.001);
      }
      this.drawSliderBody(o, Math.max(0, body), from, to);
      this.drawTicks(o, t, t > o.endTime ? 0 : Math.max(0, body));
    }
    if (t < gone) this.drawHitCircle(o, p, alpha, o.kind === "slider", 1, this.settings.numbers);
    else if (t < gone + FADE && !this.mods.hd) {
      const k = (t - gone) / FADE;
      if (hit) this.drawHitCircle(o, p, 1 - k, o.kind === "slider", 1 + 0.4 * k, false);
      else if (k < 0.4) this.drawHitCircle(o, p, 1 - k / 0.4, o.kind === "slider", 1, this.settings.numbers);
    }
    if (o.kind === "slider") {
      this.drawReverseArrows(o, t, this.fadeIn_(o, t));
      if (t >= o.time && t <= o.endTime) {
        const ball = ballAt(o, t);
        const at = { x: ball.x - this.offset(o), y: ball.y - this.offsetY(o) };
        this.drawBall(o, t, at);
        const follow = note.follow.find(([from, to]) => t >= from && t <= to);
        if (follow) {
          const grow = Math.min(1, (t - follow[0]) / 100);
          this.sprite(this.image("sliderfollowcircle", t - follow[0]), at.x, at.y, (this.radius / 64) * (0.5 + 0.5 * grow), grow);
        }
      }
    }
    if (t < o.time && t < gone && !this.mods.hd) {
      const k = (o.time - t) / this.preempt;
      this.sprite(tinted(this.skin, "approachcircle", this.colour(o)), p.x, p.y, (this.radius / 64) * (1 + 3 * k), Math.min(0.9, alpha * 1.2));
    }
  }

  private fadeIn_(o: HitObject, t: number): number {
    return Math.max(0, Math.min(1, (t - (o.time - this.preempt)) / this.fadeIn));
  }

  private fadeOf(o: HitObject, t: number, gone: number): number {
    if (!this.mods.hd) return this.fadeIn_(o, t);
    const appear = o.time - this.preempt;
    const fadeIn = this.preempt * 0.4;
    const out = 1 - Math.max(0, (t - appear - fadeIn) / (this.preempt * 0.3));
    return t > gone ? 0 : Math.max(0, Math.min(1, (t - appear) / fadeIn, out));
  }

  private drawBurst(o: HitObject, t: number): void {
    const note = this.noteOf.get(o)!;
    const age = t - note.at;
    if (age < 0 || age > BURST || (note.mark === 300 && !this.settings.hits300)) return;
    const name = `hit${note.mark}`;
    const sprite = this.image(name, age, true);
    if (!sprite) return;
    const animated = (this.skin.sprites[name]?.length ?? 0) > 1;
    const p = o.kind === "slider" ? this.endPos(o) : this.startPos(o);
    const alpha = Math.min(1, age / 100) * (age > 450 ? 1 - (age - 450) / (BURST - 450) : 1);
    const pop = animated ? 1 : age < 120 ? 0.6 + 0.5 * (age / 120) : age < 180 ? 1.1 - 0.1 * ((age - 120) / 60) : 1;
    const fall = note.mark === 0 && !animated ? (age / BURST) ** 2 * 26 * (this.mods.hr ? -1 : 1) : 0;
    this.sprite(sprite, p.x, p.y + fall, (this.radius / 64) * pop, alpha, note.mark === 0 && !animated ? (((o.time % 7) - 3) / 3) * 0.14 : 0);
  }

  private drawFollowPoints(t: number): void {
    if (!this.skin.sprites.followpoint) return;
    const objects = this.map.objects;
    const lead = 800 * Math.min(1, this.preempt / 450);
    for (let i = 0; i < objects.length - 1; i++) {
      const a = objects[i]!;
      const b = objects[i + 1]!;
      if (a.endTime - lead > t) break;
      if (b.time + 200 < t || b.newCombo || a.kind === "spinner" || b.kind === "spinner") continue;
      const from = this.endPos(a);
      const to = this.startPos(b);
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const angle = Math.atan2((to.y - from.y) * (this.mods.hr ? -1 : 1), to.x - from.x);
      for (let d = 48; d < length - 32; d += 32) {
        const f = d / length;
        const out = a.endTime + f * (b.time - a.endTime);
        const start = out - lead;
        if (t < start || t > out + 200) continue;
        const alpha = Math.min(1, (t - start) / 200) * (t > out ? 1 - (t - out) / 200 : 1);
        this.sprite(this.image("followpoint", t - start, true), from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f, 0.625, alpha, angle);
      }
    }
  }

  private drawPlayedCursor(t: number): void {
    const k = 0.625 * this.settings.cursorSize * (this.settings.cursorCs ? this.radius / 36.48 : 1);
    const long = this.skin.sprites.cursormiddle != null;
    const trail = this.image("cursortrail");
    if (trail && this.settings.trail && trail.w > 1) {
      // Skins with a cursormiddle have a long smooth trail, the others drop a picture 60 times a second.
      const span = (long ? 260 : 150) * this.mods.rate;
      const step = (long ? 6 : 1000 / 60) * this.mods.rate;
      const base = Math.floor(t / step) * step;
      let last: Point | null = null;
      for (let at = base - Math.floor(span / step) * step; at <= t; at += step) {
        const p = this.cursorAt(at);
        const life = Math.max(0, 1 - (t - at) / span);
        if (long && last) {
          const gap = Math.hypot(p.x - last.x, p.y - last.y);
          const n = Math.min(40, Math.max(1, Math.ceil(gap / Math.max(1.5, (trail.w * k) / 6))));
          for (let j = 1; j <= n; j++) this.sprite(trail, last.x + ((p.x - last.x) * j) / n, last.y + ((p.y - last.y) * j) / n, k, life);
        } else if (!long) this.sprite(trail, p.x, p.y, k, life * 0.9);
        last = p;
      }
    }
    const frame = this.frameAt(t);
    const down = frame != null && (frame.keys & 15) !== 0;
    const p = this.cursorAt(t);
    const cursor = this.image("cursor");
    const turn = this.skin.cursorRotate ? ((t / this.mods.rate / 10_000) % 1) * Math.PI * 2 : 0;
    const grow = this.skin.cursorExpand && down ? 1.15 : 1;
    const off = (sprite: Sprite | undefined) => (this.skin.cursorCentre || !sprite ? 0 : (sprite.w * k) / 2);
    this.sprite(cursor, p.x + off(cursor), p.y + off(cursor) * (this.mods.hr ? -1 : 1), k * grow, 1, turn);
    const middle = this.image("cursormiddle");
    this.sprite(middle, p.x + off(middle), p.y + off(middle) * (this.mods.hr ? -1 : 1), k, 1);
  }

  // ---------- counters ----------

  private text(text: string, x: number, y: number, size: number, style: string, align: CanvasTextAlign = "left", weight = 800): void {
    const { ctx } = this;
    ctx.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.lineWidth = size * 0.16;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(0,0,0,.55)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = style;
    ctx.fillText(text, x, y);
  }

  private ppAt(moment: Moment): number | null {
    if (!this.live) return null;
    if (moment.judged >= this.judged.notes.length) return this.live.final;
    const at = Math.floor(moment.judged / this.live.step) - 1;
    return at < 0 ? 0 : (this.live.pp[Math.min(at, this.live.pp.length - 1)] ?? 0);
  }

  private drawHud(t: number): void {
    const s = this.settings;
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    // Everything is sized for a 720 pixel high picture, a little bigger on a small one.
    const u = Math.max(H / 720, Math.min(this.dpr * 0.62, W / 700));
    const pad = 14 * u;
    const now = this.momentAt(t);
    const sure = this.judged.sure || this.map.mode === 0;
    ctx.save();
    let left = pad;
    if (s.hp && this.source.life.length > 1) {
      const life = this.lifeAt(t);
      const w = Math.min(W * 0.36, 380 * u);
      ctx.fillStyle = "rgba(0,0,0,.45)";
      ctx.beginPath();
      ctx.roundRect(pad, pad, w, 9 * u, 5 * u);
      ctx.fill();
      ctx.fillStyle = life > 0.5 ? "#ffffff" : life > 0.25 ? "#ffcc4d" : "#ff4d5e";
      ctx.beginPath();
      ctx.roundRect(pad, pad, Math.max(9 * u, w * life), 9 * u, 5 * u);
      ctx.fill();
      left += 20 * u;
    }
    const pp = s.pp ? this.ppAt(now) : null;
    if (pp != null) {
      const h = 30 * u;
      const w = this.drawDigits(String(Math.round(pp)), "score", pad, left, h);
      this.text("pp", pad + w + 5 * u, left + h * 0.9, 19 * u, "#ff8ec4");
      left += h + 12 * u;
    }
    if (s.counts && sure) {
      const rows: [string, number, string][] =
        this.map.mode === 3
          ? [["miss", now.misses, COLOURS[0]]]
          : this.map.mode === 2
            ? [["drops", now.drops, COLOURS[50]], ["miss", now.misses, COLOURS[0]]]
            : [["100", now.n100, COLOURS[100]], ...(this.map.mode === 0 ? ([["50", now.n50, COLOURS[50]]] as [string, number, string][]) : []), ["miss", now.misses, COLOURS[0]]];
      if (this.map.mode === 0 && now.breaks > 0) rows.push(["SB", now.breaks, "#c9a2ff"]);
      let y = H * 0.42;
      for (const [name, value, style] of rows) {
        this.text(String(value), pad, y, 22 * u, style);
        this.text(name, pad + 13 * u * String(value).length + 9 * u, y, 13 * u, "rgba(255,255,255,.65)", "left", 700);
        y += 28 * u;
      }
    }
    let right = pad;
    if (s.score && this.map.mode === 0) {
      this.drawDigits(String(Math.round(now.score)).padStart(this.source.lazer ? 6 : 8, "0"), "score", W - pad, right, 34 * u, true);
      right += 42 * u;
    }
    if (s.accuracy && sure) {
      this.drawDigits(`${now.accuracy.toFixed(2)}%`, "score", W - pad, right, 22 * u, true);
      right += 31 * u;
    }
    if (s.mods && this.source.modNames.length) {
      let x = W - pad;
      for (const mod of [...this.source.modNames].reverse()) {
        ctx.font = `italic 800 ${14 * u}px Inter, system-ui, sans-serif`;
        const w = ctx.measureText(mod).width + 14 * u;
        ctx.fillStyle = /^(EZ|HT|NF|DC)$/.test(mod) ? "#b2ff66" : /^(HR|DT|NC|HD|FL|SD|PF)$/.test(mod) ? "#ff6666" : "#d5d0d2";
        ctx.beginPath();
        ctx.roundRect(x - w, right, w, 21 * u, 5 * u);
        ctx.fill();
        ctx.fillStyle = "#1a1417";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(mod, x - w / 2, right + 11.5 * u);
        x -= w + 5 * u;
      }
    }
    if (s.combo) {
      const h = 42 * u;
      const pulse = Math.max(0, 1 - (t - now.time) / 120);
      const grown = h * (1 + (now.combo > 0 ? 0.08 * pulse : 0));
      this.drawDigits(`${now.combo}x`, "combo", pad, H - pad - grown, grown);
    }
    if (s.keys && this.map.mode < 2) this.drawKeys(t, W, H, u, pad);
    if (this.map.mode === 0 && (s.errorBar || s.ur)) this.drawErrors(t, W, H, u);
    if (this.map.mode === 0 && s.aimError) this.drawAim(t, W, H, u, pad);
    ctx.restore();
  }

  private lifeAt(t: number): number {
    const { life } = this.source;
    let lo = 0;
    let hi = life.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (life[mid]![0] <= t) lo = mid;
      else hi = mid - 1;
    }
    const a = life[lo]!;
    const b = life[lo + 1];
    if (!b || t <= a[0]) return a[1];
    return a[1] + (b[1] - a[1]) * Math.min(1, (t - a[0]) / (b[0] - a[0] || 1));
  }

  private drawKeys(t: number, W: number, H: number, u: number, pad: number): void {
    const { ctx } = this;
    const held = keysOf(this.frameAt(t)?.keys ?? 0, this.map.mode === 1);
    const size = 38 * u;
    const counts = [0, 0, 0, 0];
    for (const press of this.judged.presses) {
      if (press.time > t) break;
      counts[press.key]!++;
    }
    const names = ["K1", "K2", "M1", "M2"];
    names.forEach((name, i) => {
      const x = W - pad - size;
      const y = H / 2 - size * 2.15 + i * size * 1.08;
      const inset = held[i] ? 2.5 * u : 0;
      ctx.fillStyle = held[i] ? (i < 2 ? "#ffcc22" : "#ff66ab") : "rgba(20,16,18,.62)";
      ctx.strokeStyle = "rgba(255,255,255,.5)";
      ctx.lineWidth = 1.5 * u;
      ctx.beginPath();
      ctx.roundRect(x + inset, y + inset, size - inset * 2, size - inset * 2, 7 * u);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = held[i] ? "#1a1417" : "#fff";
      ctx.font = `800 ${(counts[i]! > 999 ? 11 : 13) * u}px Inter, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(counts[i] ? String(counts[i]) : name, x + size / 2, y + size / 2 + u);
    });
  }

  private drawErrors(t: number, W: number, H: number, u: number): void {
    const { ctx } = this;
    let od = this.map.od;
    if (this.mods.hr) od = Math.min(10, od * 1.4);
    if (this.mods.ez) od *= 0.5;
    const windows = [200 - 10 * od, 140 - 8 * od, 80 - 6 * od] as const;
    const half = 118 * u;
    const y = H - 24 * u;
    const middle = W / 2;
    const end = this.errorsUntil(t);
    if (this.settings.errorBar) {
      const tones = ["rgba(255,204,77,.85)", "rgba(123,227,107,.85)", "rgba(102,204,255,.95)"];
      windows.forEach((window, i) => {
        const w = (window / windows[0]) * half;
        ctx.fillStyle = tones[i]!;
        ctx.fillRect(middle - w, y - 2.5 * u, w * 2, 5 * u);
      });
      ctx.fillStyle = "#fff";
      ctx.fillRect(middle - u, y - 11 * u, 2 * u, 22 * u);
      let sum = 0;
      let seen = 0;
      for (let i = end - 1; i >= 0 && t - this.errors[i]!.time < 6000; i--) {
        const { time, error, mark } = this.errors[i]!;
        const x = middle + (Math.max(-windows[0], Math.min(windows[0], error)) / windows[0]) * half;
        ctx.globalAlpha = (1 - (t - time) / 6000) * 0.75;
        ctx.fillStyle = COLOURS[mark as 300];
        ctx.fillRect(x - 1.2 * u, y - 9 * u, 2.4 * u, 18 * u);
        if (seen < 20) {
          sum += error;
          seen++;
        }
      }
      ctx.globalAlpha = 1;
      if (seen) {
        const x = middle + (sum / seen / windows[0]) * half;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.moveTo(x, y - 11 * u);
        ctx.lineTo(x - 5 * u, y - 18 * u);
        ctx.lineTo(x + 5 * u, y - 18 * u);
        ctx.fill();
      }
    }
    if (this.settings.ur && end > 1) this.text(`${this.unstableRate(end).toFixed(0)} UR`, middle, y - (this.settings.errorBar ? 24 : -4) * u, 15 * u, "#fff", "center");
  }

  private errorsUntil(t: number): number {
    return indexAt(this.errors, t) + 1;
  }

  /** Ten times the spread of the hits, in real time (so divided by the speed of DT). */
  unstableRate(count = this.errors.length): number {
    if (count < 2) return 0;
    let mean = 0;
    let square = 0;
    for (let i = 0; i < count; i++) {
      const value = this.errors[i]!.error;
      const step = value - mean;
      mean += step / (i + 1);
      square += step * (value - mean);
    }
    return (Math.sqrt(square / count) * 10) / this.mods.rate;
  }

  private drawAim(t: number, W: number, H: number, u: number, pad: number): void {
    const { ctx } = this;
    const r = 46 * u;
    const x = W - pad - r;
    const y = H - pad - r;
    ctx.fillStyle = "rgba(20,16,18,.6)";
    ctx.strokeStyle = "rgba(255,255,255,.6)";
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = u;
    ctx.strokeStyle = "rgba(255,255,255,.25)";
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
    for (let i = this.errorsUntil(t) - 1; i >= 0 && t - this.errors[i]!.time < 8000; i--) {
      const { time, aim, mark } = this.errors[i]!;
      ctx.globalAlpha = 1 - (t - time) / 8000;
      ctx.fillStyle = COLOURS[mark as 300];
      ctx.beginPath();
      ctx.arc(x + aim.x * r, y + aim.y * r * (this.mods.hr ? -1 : 1), 3 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
