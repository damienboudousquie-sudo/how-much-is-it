import type { Frame } from "../osr";
import { AutoPlayer, type PlayerMods, type PlayerStatus } from "./engine";
import { drawCombo, drawHealth, drawKeys, drawMods, drawProgress, drawResults, put, write, type Hud, type Key } from "./gameHud";
import { lifeOf } from "./health";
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
  player: string;
  playedAt: number;
  pp: number;
  accuracy: number;
  maxCombo: number;
  totals: { n300: number; n100: number; n50: number; geki: number; katu: number; misses: number; combo: number; score: number };
}

const FADE = 240;
const BURST = 700;
const COLOURS = { 300: "#66ccff", 100: "#7be36b", 50: "#ffcc4d", 0: "#ff4d5e" } as const;
/** osu!'s own colours on the error bar. */
const BAR = { 300: "rgb(50,188,231)", 100: "rgb(87,227,19)", 50: "rgb(218,174,70)" } as const;
const SCORE_RATES: Record<string, number> = { NF: 0.5, EZ: 0.5, HT: 0.3, HR: 1.06, DT: 1.12, NC: 1.12, HD: 1.06, FL: 1.12, SO: 0.9 };

export class ReplayPlayer extends AutoPlayer {
  judged: Judged;
  private readonly frames: Frame[];
  private readonly noteOf = new Map<HitObject, NoteResult>();
  private errors: { time: number; error: number; mark: number; aim: Point }[] = [];
  private live: { step: number; pp: number[]; final: number } | null = null;
  private ended = false;
  private endedAt = 0;
  private readonly life: [number, number][];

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
    this.life = source.life.length > 1 ? source.life : map.mode === 0 ? lifeOf(map, this.judged, Math.min(10, map.hp * (mods.hr ? 1.4 : mods.ez ? 0.5 : 1))) : [];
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
      this.endedAt = performance.now();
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
    if (this.ended && this.settings.results) return this.drawEnd();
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
    this.drawHud(t);
    this.drawPlayedCursor(t);
  }

  private drawNote(o: HitObject, t: number): void {
    const note = this.noteOf.get(o)!;
    const p = this.startPos(o);
    if (o.kind === "spinner") {
      if (t > o.endTime) return;
      const share = Math.max(0, Math.min(1, (t - o.time) / (o.endTime - o.time || 1)));
      this.drawSpinner(o, t, note.turns * 2 * Math.PI * share, share);
      this.drawSpinnerText(o, note, t, share);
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

  /** "Spin!", "Clear!" and the turns per minute. */
  private drawSpinnerText(o: HitObject, note: NoteResult, t: number, share: number): void {
    const hud = this.hud();
    const middle = hud.width / 2;
    if (t < o.time + 500) put(hud, hud.image("spinner-spin"), middle, 590, 1, 0.5, 0.5, Math.min(1, (t - o.time + 300) / 200) * (t > o.time + 250 ? 1 - (t - o.time - 250) / 250 : 1));
    if (note.mark > 0 && share > 0.55) put(hud, hud.image("spinner-clear"), middle, 235, 1, 0.5, 0.5, Math.min(1, (share - 0.55) / 0.08));
    const plate = hud.image("spinner-rpm");
    if (!plate || t < o.time) return;
    put(hud, plate, middle, 768, 1, 0.5, 1);
    const minutes = (o.endTime - o.time) / this.mods.rate / 60_000 || 1;
    hud.digits(String(Math.round(note.turns / minutes)), "score", middle + 128, 768 - 48, 0.85, true);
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

  // ---------- the interface of the game ----------

  private hud(): Hud {
    const s = this.canvas.height / 768;
    return {
      ctx: this.ctx,
      skin: this.skin,
      s,
      width: this.canvas.width / s,
      image: (name, age, once) => this.image(name, age, once),
      digits: (text, font, x, y, scale, right, alpha) => this.drawDigits(text, font, x * s, y * s, (this.image(`${font}-0`)?.h ?? 46) * scale * s, right, alpha) / s,
    };
  }

  private ppAt(moment: Moment): number | null {
    if (!this.live) return null;
    if (moment.judged >= this.judged.notes.length) return this.live.final;
    const at = Math.floor(moment.judged / this.live.step) - 1;
    return at < 0 ? 0 : (this.live.pp[Math.min(at, this.live.pp.length - 1)] ?? 0);
  }

  private drawHud(t: number): void {
    const { settings: set, map, ctx } = this;
    const hud = this.hud();
    const { width } = hud;
    const now = this.momentAt(t);
    const sure = this.judged.sure || map.mode === 0;
    const first = map.objects[0]!.time;
    const last = map.objects[map.objects.length - 1]!.endTime;
    ctx.save();
    if (map.mode === 0) this.drawBreak(hud, t);
    if (set.hp && this.life.length > 1) drawHealth(hud, this.lifeAt(t), t);

    // Score, then accuracy and progress on the line below, then the mods.
    const digit = hud.image("score-0")?.h ?? 46;
    let y = 10;
    if (set.score && map.mode === 0) {
      hud.digits(String(Math.round(now.score)).padStart(this.source.lazer ? 6 : 8, "0"), "score", width - 10, y, 0.96, true);
      y += digit * 0.96 + 8;
    }
    if (set.accuracy && sure) {
      const wide = hud.digits(`${now.accuracy.toFixed(2)}%`, "score", width - 10, y, 0.576, true);
      const intro = t < first;
      drawProgress(hud, width - 10 - wide - 28, y + (digit * 0.576) / 2, intro ? Math.max(0, Math.min(1, (t - map.start) / (first - map.start || 1))) : Math.min(1, (t - first) / (last - first || 1)), intro);
      y += digit * 0.576 + 12;
    }
    if (set.mods && this.source.modNames.length) drawMods(hud, this.source.modNames, width - 8, Math.max(y, 88));

    const pp = set.pp ? this.ppAt(now) : null;
    if (pp != null) {
      const wide = hud.digits(String(Math.round(pp)), "score", 12, 84, 0.78);
      write(hud, "pp", 12 + wide + 5, 84 + digit * 0.7, 24, "#fff", "left", 800);
    }
    if (set.counts && sure) {
      const rows: [string, number][] =
        map.mode === 3
          ? [[COLOURS[0], now.misses]]
          : map.mode === 2
            ? [[COLOURS[50], now.drops], [COLOURS[0], now.misses]]
            : [[COLOURS[100], now.n100], ...(map.mode === 0 ? ([[COLOURS[50], now.n50]] as [string, number][]) : []), [COLOURS[0], now.misses]];
      if (now.breaks > 0 && map.mode === 0) rows.push(["#c9a2ff", now.breaks]);
      rows.forEach(([colour, value], i) => this.tintedDigits(hud, String(value), 12, 340 + i * 38, 32 / digit, colour));
    }
    if (set.combo) drawCombo(hud, now.combo, t - now.time);
    if (set.keys && map.mode < 2) drawKeys(hud, this.keysAt(t));
    if (map.mode === 0 && (set.errorBar || set.ur)) this.drawErrors(hud, t);
    if (map.mode === 0 && set.aimError) this.drawAim(hud, t);
    ctx.restore();
  }

  /** Digits of the score font in one colour, for the counts of 100, 50 and misses. */
  private tintedDigits(hud: Hud, text: string, x: number, y: number, scale: number, colour: string): void {
    let at = x;
    const rgb = colour.replace(/^#(..)(..)(..)$/, (_, r: string, g: string, b: string) => `rgb(${parseInt(r, 16)},${parseInt(g, 16)},${parseInt(b, 16)})`);
    for (const sign of text) {
      const sprite = tinted(this.skin, `score-${sign}`, rgb);
      put(hud, sprite, at, y, scale);
      at += ((sprite?.w ?? 20) - this.skin.scoreOverlap) * scale;
    }
  }

  /** In a long rest, the game says how it is going, and warns when the notes come back. */
  private drawBreak(hud: Hud, t: number): void {
    const rest = this.map.breaks.find(([from, to]) => t >= from && t <= to);
    if (!rest) return;
    const [from, to] = rest;
    if (to - from > 2880) {
      const age = t - (from + to) / 2;
      // Blinks twice, stays for a second, then goes.
      if (age > 0 && age < 1200 && !(age > 60 && age < 120) && !(age > 180 && age < 230)) {
        const name = this.lifeAt(t) < 0.5 ? "section-fail" : "section-pass";
        put(hud, hud.image(name), hud.width / 2, 384, 1, 0.5, 0.5, age > 1000 ? 1 - (age - 1000) / 200 : 1);
      }
    }
    const left = to - t;
    const arrow = hud.image("play-warningarrow");
    if (left < 1000 && Math.floor(left / 125) % 2 === 0 && arrow) {
      for (const y of [257, 592]) {
        put(hud, arrow, 160, y, 1, 0.5, 0.5);
        hud.ctx.save();
        hud.ctx.translate((hud.width - 160) * hud.s, y * hud.s);
        hud.ctx.scale(-1, 1);
        hud.ctx.drawImage(arrow.image, (-arrow.w / 2) * hud.s, (-arrow.h / 2) * hud.s, arrow.w * hud.s, arrow.h * hud.s);
        hud.ctx.restore();
      }
    }
  }

  private drawEnd(): void {
    const { source, map } = this;
    const { totals } = source;
    const age = performance.now() - this.endedAt;
    const silver = source.modNames.some((mod) => mod === "HD" || mod === "FL");
    const total = totals.n300 + totals.n100 + totals.n50 + totals.misses || 1;
    const great = totals.n300 / total;
    const plain =
      great === 1 ? "X"
      : great > 0.9 && totals.n50 / total <= 0.01 && totals.misses === 0 ? "S"
      : (great > 0.8 && totals.misses === 0) || great > 0.9 ? "A"
      : (great > 0.7 && totals.misses === 0) || great > 0.8 ? "B"
      : great > 0.6 ? "C" : "D";
    drawResults(this.hud(), {
      title: `${map.artist} - ${map.title} [${map.version}]`,
      creator: map.creator,
      player: source.player,
      date: source.playedAt ? new Date(source.playedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "",
      score: String(Math.round(totals.score)).padStart(source.lazer ? 6 : 8, "0"),
      accuracy: source.accuracy,
      combo: totals.combo,
      perfect: totals.combo >= source.maxCombo && totals.misses === 0,
      grade: silver && (plain === "X" || plain === "S") ? `${plain}H` : plain,
      n300: totals.n300, n100: totals.n100, n50: totals.n50, misses: totals.misses, geki: totals.geki, katu: totals.katu,
      mods: source.modNames,
      life: this.life,
      pp: source.pp,
    }, age);
  }

  private lifeAt(t: number): number {
    const { life } = this;
    if (life.length === 0) return 1;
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

  private keysAt(t: number): Key[] {
    const held = keysOf(this.frameAt(t)?.keys ?? 0, this.map.mode === 1);
    const count = [0, 0, 0, 0];
    const since = [Infinity, Infinity, Infinity, Infinity];
    for (const press of this.judged.presses) {
      if (press.time > t) break;
      count[press.key]!++;
      since[press.key] = press.up <= t ? t - press.up : t - press.time;
    }
    return ["K1", "K2", "M1", "M2"].map((name, i) => ({ name, down: held[i]!, count: count[i]!, since: since[i]! / this.mods.rate }));
  }

  private drawErrors(hud: Hud, t: number): void {
    const { ctx, s, width } = hud;
    let od = this.map.od;
    if (this.mods.hr) od = Math.min(10, od * 1.4);
    if (this.mods.ez) od *= 0.5;
    const windows = [200 - 10 * od, 140 - 8 * od, 80 - 6 * od] as const;
    // A little wider on easier maps, like the game's.
    const half = Math.min(170, windows[0] * 1.15);
    const middle = width / 2;
    const y = 750;
    const box = (x: number, top: number, w: number, h: number, style: string) => {
      ctx.fillStyle = style;
      ctx.fillRect(x * s, top * s, w * s, h * s);
    };
    const end = this.errorsUntil(t);
    if (this.settings.errorBar) {
      box(middle - half, y - 12, half * 2, 24, "rgba(0,0,0,.55)");
      ([50, 100, 300] as const).forEach((mark, i) => {
        const w = (windows[i]! / windows[0]) * half;
        box(middle - w, y - 3, w * 2, 6, BAR[mark]);
      });
      let sum = 0;
      let seen = 0;
      for (let i = end - 1; i >= 0 && t - this.errors[i]!.time < 8000; i--) {
        const { time, error, mark } = this.errors[i]!;
        const x = middle + (Math.max(-windows[0], Math.min(windows[0], error)) / windows[0]) * half;
        ctx.globalAlpha = (1 - (t - time) / 8000) * 0.7;
        box(x - 1.5, y - 12, 3, 24, BAR[mark as 300] ?? "#fff");
        if (seen < 20) {
          sum += error;
          seen++;
        }
      }
      ctx.globalAlpha = 1;
      box(middle - 1.5, y - 12, 3, 24, "#fff");
      if (seen) {
        const x = (middle + (sum / seen / windows[0]) * half) * s;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.moveTo(x, (y - 13) * s);
        ctx.lineTo(x - 6 * s, (y - 21) * s);
        ctx.lineTo(x + 6 * s, (y - 21) * s);
        ctx.fill();
      }
    }
    if (this.settings.ur && end > 1) write(hud, `${this.unstableRate(end).toFixed(0)} UR`, middle, y - (this.settings.errorBar ? 28 : -6), 21, "#fff", "center", 700);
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

  private drawAim(hud: Hud, t: number): void {
    const { ctx, s, width } = hud;
    const r = 58 * s;
    const x = (width - 72) * s;
    const y = (768 - 72) * s;
    ctx.fillStyle = "rgba(0,0,0,.5)";
    ctx.strokeStyle = "rgba(255,255,255,.75)";
    ctx.lineWidth = 2.5 * s;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1.5 * s;
    ctx.strokeStyle = "rgba(255,255,255,.3)";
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
      ctx.arc(x + aim.x * r, y + aim.y * r * (this.mods.hr ? -1 : 1), 3.5 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
