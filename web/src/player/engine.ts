import { drawCatch, drawMania, drawTaiko } from "./modes";
import { pointAt, stackNotes, type HitObject, type OsuMap, type Point } from "./osuFile";
import { tinted, type Skin, type Sprite } from "./skin";

export interface PlayerMods {
  /** Clock rate: 1.5 for DT, 0.75 for HT. */
  rate: number;
  hr: boolean;
  ez: boolean;
  hd: boolean;
  /** Nightcore: the song speeds up with its pitch. DT and HT keep the pitch. */
  nc: boolean;
}

export interface PlayerStatus {
  time: number;
  start: number;
  duration: number;
  playing: boolean;
  music: boolean;
}

interface SoundEvent {
  time: number;
  bits: number;
  tick: boolean;
  set: string;
  volume: number;
}

const SETS: Record<number, string> = { 1: "normal", 2: "soft", 3: "drum" };
const HIT_FADE = 240;

const unit = (x: number, y: number): Point | null => {
  const l = Math.hypot(x, y);
  return l < 1e-6 ? null : { x: x / l, y: y / l };
};

/** Draws an osu!standard map on a canvas, played by auto, with the skin's sprites and hitsounds. */
export class AutoPlayer {
  time: number;
  /** Starts paused: the map only moves once the music plays, so it never runs on hitsounds alone. */
  playing = false;
  dance = true;
  hitsounds = true;
  /** Overall volume, music and hitsounds together (0–1). */
  protected volume = 0.6;
  /** Practice speed, on top of the mods: 0.5 plays everything at half speed. */
  protected speed = 1;
  /** Part of the map played over and over, in map time. */
  protected loop: { from: number; to: number } | null = null;
  protected mods: PlayerMods = { rate: 1, hr: false, ez: false, hd: false, nc: false };
  protected frame = 0;
  protected scale = 1;
  protected ox = 0;
  protected oy = 0;
  protected dpr = 1;
  protected radius = 32;
  protected preempt = 1200;
  protected fadeIn = 800;
  protected sounds: SoundEvent[];
  /** Music and hitsounds, each on top of the overall volume. */
  protected soundSkin: Skin;
  protected musicVolume = 1;
  protected soundVolume = 1;
  /** Without any music, a replay runs on this clock instead: the last moment read from it. */
  protected clock: number | null = null;
  /** When the last picture was drawn, to glide between two readings of the music clock. */
  private lastTick = 0;
  private heard = { at: 0, time: -1 };
  protected audio: AudioContext | null = null;
  protected buffers: Record<string, AudioBuffer> = {};
  protected music: HTMLAudioElement | null = null;
  protected musicBase = 0;
  /** True when the music is the whole song, so map time is the song time. */
  protected fullSong = false;
  protected observer: ResizeObserver | null = null;
  /** Combo colours in use: the skin's. */
  protected colours: string[];
  protected readonly ctx: CanvasRenderingContext2D;
  /** Slider bodies are drawn here first, then laid on the playfield see-through. */
  protected readonly layer = document.createElement("canvas");

  constructor(
    protected readonly canvas: HTMLCanvasElement,
    protected readonly map: OsuMap,
    protected skin: Skin,
    protected readonly onStatus: (status: PlayerStatus) => void,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available.");
    this.ctx = ctx;
    this.colours = skin.colours;
    this.soundSkin = skin;
    this.time = map.start;
    this.sounds = this.soundEvents();
    this.applyMods();
    this.resize();
    if (typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(canvas);
    }
    this.frame = requestAnimationFrame(this.tick);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.stopMusic();
    void this.audio?.close().catch(() => undefined);
    this.audio = null;
  }

  setMods(mods: PlayerMods): void {
    this.mods = mods;
    if (this.music) {
      this.music.playbackRate = mods.rate * this.speed;
      this.music.preservesPitch = !mods.nc;
    }
    this.applyMods();
  }

  /** Browsers only allow sound after a click: call this from one. */
  unlockAudio(): void {
    if (this.audio) {
      if (this.audio.state === "suspended") void this.audio.resume();
      return;
    }
    try {
      this.audio = new AudioContext();
    } catch {
      return;
    }
    this.loadSounds();
  }

  /** Decodes the sounds of the skin in use. */
  protected loadSounds(): void {
    const { audio, soundSkin: skin } = this;
    if (!audio) return;
    this.buffers = {};
    for (const [name, data] of Object.entries(skin.sounds)) {
      if (data.byteLength < 45) continue;
      audio
        .decodeAudioData(data.slice(0))
        .then((buffer) => {
          if (this.soundSkin === skin) this.buffers[name] = buffer;
        })
        .catch(() => undefined);
    }
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    if (this.music) this.music.playbackRate = this.mods.rate * speed;
  }

  /** Repeats a part of the map (null: the whole map again). Needs the whole song, like seeking. */
  setLoop(loop: { from: number; to: number } | null): void {
    this.loop = loop && loop.to - loop.from >= 200 ? loop : null;
    if (this.loop && this.fullSong && this.music && (this.time < this.loop.from || this.time >= this.loop.to)) this.jump(this.loop.from);
  }

  protected jump(time: number): void {
    this.time = time;
    if (this.music) this.music.currentTime = Math.max(0, time / 1000);
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.music) this.music.volume = this.volume * this.musicVolume;
  }

  /**
   * Play / pause. The map only moves with its music: without music (not started yet, or
   * the clip ended) this does nothing and returns false, so the caller starts the music.
   */
  togglePlay(): boolean {
    if (this.clock != null) {
      this.playing = !this.playing;
      this.clock = performance.now();
      this.report();
      return true;
    }
    if (!this.music) {
      this.playing = false;
      this.report();
      return false;
    }
    this.playing = !this.playing;
    if (this.playing) void this.music.play().catch(() => undefined);
    else this.music.pause();
    this.report();
    return true;
  }

  /** Seeking needs the whole song (the 10 s clip only covers its own part of the map). */
  seek(fraction: number): void {
    if (this.clock == null && (!this.music || !this.fullSong)) return;
    this.jump(this.map.start + Math.max(0, Math.min(1, fraction)) * (this.map.duration - this.map.start));
  }

  /**
   * Plays music under the map. The whole song keeps the map where it is; the 10 s osu!
   * preview clip jumps the map to where that clip starts.
   */
  async playMusic(url: string, fullSong: boolean): Promise<boolean> {
    this.stopMusic();
    const audio = new Audio(url);
    audio.preservesPitch = !this.mods.nc;
    audio.playbackRate = this.mods.rate * this.speed;
    audio.volume = this.volume * this.musicVolume;
    this.fullSong = fullSong;
    if (fullSong) {
      this.musicBase = 0;
      audio.currentTime = Math.max(0, this.time / 1000);
    } else {
      this.musicBase = this.map.previewTime > 0 ? this.map.previewTime : this.map.start;
      this.time = this.musicBase;
    }
    try {
      await audio.play();
    } catch {
      return false;
    }
    audio.addEventListener("ended", () => {
      if (this.music !== audio) return;
      if (!fullSong) {
        // The clip is over: the map stops with it.
        this.playing = false;
        return this.stopMusic();
      }
      // Loop the whole map, like the silent player does.
      this.time = this.map.start;
      audio.currentTime = Math.max(0, this.map.start / 1000);
      void audio.play().catch(() => undefined);
    });
    this.music = audio;
    this.playing = true;
    this.report();
    return true;
  }

  /** Plays without music, on the computer's own clock (the song could not be found). */
  playSilent(): void {
    this.stopMusic();
    this.clock = performance.now();
    this.playing = true;
    this.report();
  }

  stopMusic(): void {
    if (!this.music) return;
    this.music.pause();
    this.music = null;
    this.report();
  }

  /** First and last moment of the map shown. */
  get span(): { start: number; end: number } {
    return { start: this.map.start, end: this.map.duration };
  }

  get hasMusic(): boolean {
    return this.music != null;
  }

  // ---------- timing ----------

  protected tick = (): void => {
    if (this.playing) {
      const before = this.time;
      // The map follows the music clock only: while the song loads or buffers, it waits.
      const wall = performance.now();
      if (this.music && !this.music.paused) {
        // The music clock moves in small jumps: the time shown follows it smoothly, and only
        // catches up at once when they are really apart (a seek, a pause in the download).
        const heard = this.musicBase + this.music.currentTime * 1000;
        if (heard !== this.heard.time) this.heard = { at: wall, time: heard };
        const stuck = wall - this.heard.at > 80 || this.music.readyState < 3;
        const next = this.time + Math.min(100, wall - this.lastTick) * this.music.playbackRate;
        const apart = heard - next;
        this.time = stuck || Math.abs(apart) > 45 * this.music.playbackRate ? heard : next + apart * 0.08;
      } else if (this.clock != null) {
        const now = performance.now();
        this.time += Math.min(100, now - this.clock) * this.mods.rate * this.speed;
        this.clock = now;
      }
      if (this.loop && ((this.fullSong && this.music) || this.clock != null) && this.time >= this.loop.to) this.jump(this.loop.from);
      else if (this.time > this.map.duration) {
        if (this.atEnd()) return this.next();
        this.time = this.map.start;
        if (this.music && this.fullSong) this.music.currentTime = Math.max(0, this.map.start / 1000);
      } else this.playSounds(before, this.time);
    }
    this.lastTick = performance.now();
    this.next();
  };

  protected next(): void {
    this.draw();
    this.report();
    this.frame = requestAnimationFrame(this.tick);
  }

  /** What happens after the last note: the map starts again, unless this says it is dealt with. */
  protected atEnd(): boolean {
    return false;
  }

  protected report(): void {
    this.onStatus({ time: this.time, start: this.map.start, duration: this.map.duration, playing: this.playing, music: this.music != null });
  }

  protected applyMods(): void {
    const m = this.map;
    let cs = m.cs;
    let ar = m.ar;
    if (this.mods.hr) {
      cs = Math.min(10, cs * 1.3);
      ar = Math.min(10, ar * 1.4);
    }
    if (this.mods.ez) {
      cs *= 0.5;
      ar *= 0.5;
    }
    this.preempt = ar < 5 ? 1200 + (600 * (5 - ar)) / 5 : 1200 - (750 * (ar - 5)) / 5;
    this.fadeIn = ar < 5 ? 800 + (400 * (5 - ar)) / 5 : 800 - (500 * (ar - 5)) / 5;
    this.radius = 54.4 - 4.48 * cs;
    stackNotes(this.map, this.preempt);
  }

  // ---------- hitsounds ----------

  protected soundEvents(): SoundEvent[] {
    const map = this.map;
    const general = SETS[{ Normal: 1, Soft: 2, Drum: 3 }[map.sampleSet] ?? 1] ?? "normal";
    const out: SoundEvent[] = [];
    let index = 0;
    const objects = [...map.objects];
    const at = (time: number) => {
      let point = null;
      for (const p of map.timing) {
        if (p.time > time + 2) break;
        point = p;
      }
      return { set: (point && SETS[point.sampleSet]) || general, volume: point ? point.volume : 100 };
    };
    const push = (time: number, bits: number, tick = false) => out.push({ time, bits, tick, ...at(time) });
    for (const o of objects) {
      index += 1;
      if (o.kind === "circle" || o.kind === "hold") push(o.time, o.sound);
      else if (o.kind === "spinner") push(o.endTime, o.sound);
      else {
        for (let i = 0; i <= o.slides; i++) push(o.time + i * o.slideTime, o.edges ? (o.edges[i] ?? o.sound) : o.sound);
        if (o.tickDist > 0 && o.tickDist < o.length) {
          for (let s = 0; s < o.slides; s++) {
            for (let d = o.tickDist; d < o.length - 10; d += o.tickDist) {
              const f = s % 2 ? (o.length - d) / o.length : d / o.length;
              push(o.time + (s + f) * o.slideTime, 0, true);
            }
          }
        }
      }
    }
    return index > 0 ? out.sort((a, b) => a.time - b.time) : out;
  }

  protected play(name: string, volume: number): void {
    const buffer = this.buffers[name];
    if (!buffer || !this.audio) return;
    const source = this.audio.createBufferSource();
    const gain = this.audio.createGain();
    gain.gain.value = (volume / 100) * 0.55 * this.volume * this.soundVolume;
    source.buffer = buffer;
    source.connect(gain).connect(this.audio.destination);
    source.start();
  }

  protected playSounds(from: number, to: number): void {
    if (!this.hitsounds || !this.audio || to <= from || to - from > 250) return;
    const events = this.sounds;
    let lo = 0;
    let hi = events.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid].time <= from) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < events.length && events[i].time <= to; i++) {
      const e = events[i];
      if (e.bits < 0) {
        this.play("combobreak", e.volume);
        continue;
      }
      if (e.tick) {
        this.play(`${e.set}-slidertick`, e.volume);
        continue;
      }
      this.play(`${e.set}-hitnormal`, e.volume);
      if (e.bits & 2) this.play(`${e.set}-hitwhistle`, e.volume);
      if (e.bits & 4) this.play(`${e.set}-hitfinish`, e.volume);
      if (e.bits & 8) this.play(`${e.set}-hitclap`, e.volume);
    }
  }

  // ---------- positions ----------

  protected offset(o: HitObject): number {
    return (o.stack * this.radius) / 10;
  }

  /** Upwards on the screen, so the other way on a map turned over by HR. */
  protected offsetY(o: HitObject): number {
    return this.mods.hr ? -this.offset(o) : this.offset(o);
  }

  protected objectPos(o: HitObject, t: number): Point {
    const off = this.offset(o);
    if (o.kind === "slider" && t >= o.time) {
      const e = Math.min(t, o.endTime) - o.time;
      const slide = Math.min(o.slides - 1, Math.floor(e / (o.slideTime || 1)));
      let f = (e - slide * o.slideTime) / (o.slideTime || 1);
      if (slide % 2 === 1) f = 1 - f;
      const p = pointAt(o, f * o.length);
      return { x: p.x - off, y: p.y - this.offsetY(o) };
    }
    if (o.kind === "spinner" && t >= o.time) {
      const a = (t - o.time) / 30;
      const r = 55 * Math.min(1, (t - o.time) / 200);
      return { x: 256 + r * Math.cos(a), y: 192 + r * Math.sin(a) };
    }
    return { x: o.x - off, y: o.y - this.offsetY(o) };
  }

  protected endPos(o: HitObject): Point {
    if (o.kind === "slider") {
      const p = pointAt(o, o.slides % 2 ? o.length : 0);
      const off = this.offset(o);
      return { x: p.x - off, y: p.y - this.offsetY(o) };
    }
    if (o.kind === "spinner") return this.objectPos(o, o.endTime);
    return this.startPos(o);
  }

  protected startPos(o: HitObject): Point {
    if (o.kind === "spinner") return { x: 256, y: 192 };
    const off = this.offset(o);
    return { x: o.x - off, y: o.y - this.offsetY(o) };
  }

  /**
   * Danser-style "momentum" move: leave each note in the direction the cursor was already
   * going and arrive heading towards the note after, so the path flows.
   */
  protected curve(from: Point, to: Point, before: Point, after: Point, k: number): Point {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const d = Math.hypot(dx, dy);
    if (!this.dance || d < 2) return { x: from.x + dx * k, y: from.y + dy * k };
    const dirIn = unit(from.x - before.x, from.y - before.y) ?? unit(dx, dy)!;
    const dirOut = unit(after.x - to.x, after.y - to.y) ?? unit(dx, dy)!;
    const reach = Math.min(d * 0.32, 140);
    const c1 = { x: from.x + dirIn.x * reach, y: from.y + dirIn.y * reach };
    const c2 = { x: to.x - dirOut.x * reach, y: to.y - dirOut.y * reach };
    const u = 1 - k;
    return {
      x: u * u * u * from.x + 3 * u * u * k * c1.x + 3 * u * k * k * c2.x + k * k * k * to.x,
      y: u * u * u * from.y + 3 * u * u * k * c1.y + 3 * u * k * k * c2.y + k * k * k * to.y,
    };
  }

  protected cursorAt(t: number): Point {
    const objs = this.map.objects;
    let lo = 0;
    let hi = objs.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (objs[mid].time <= t) {
        idx = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (idx < 0) return objs[0] ? this.startPos(objs[0]) : { x: 256, y: 192 };
    const o = objs[idx];
    if (t <= o.endTime) return this.objectPos(o, t);
    const next = objs[idx + 1];
    const from = this.endPos(o);
    if (!next) return from;
    const gap = next.time - o.endTime;
    const start = Math.max(o.endTime, next.time - Math.max(120, Math.min(gap, 600)));
    if (t < start) return from;
    let k = (t - start) / (next.time - start || 1);
    k = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    const before = o.kind === "slider" ? this.objectPos(o, o.endTime - 12) : idx > 0 ? this.endPos(objs[idx - 1]) : from;
    const after = next.kind === "slider" ? this.objectPos(next, next.time + 12) : objs[idx + 2] ? this.startPos(objs[idx + 2]) : this.startPos(next);
    return this.curve(from, this.startPos(next), before, after, k);
  }

  // ---------- drawing ----------

  protected resize(): void {
    const box = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(box.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(box.height * this.dpr));
    const s = Math.min(box.width / 640, box.height / 480);
    this.scale = s * this.dpr;
    this.ox = (this.canvas.width - 512 * this.scale) / 2;
    this.oy = (this.canvas.height - 384 * this.scale) / 2 + 8 * this.scale;
  }

  protected X(x: number): number {
    return this.ox + x * this.scale;
  }

  protected Y(y: number): number {
    return this.oy + (this.mods.hr ? 384 - y : y) * this.scale;
  }

  protected sprite(sprite: Sprite | undefined, x: number, y: number, k: number, alpha = 1, rotation = 0): void {
    if (!sprite || alpha <= 0) return;
    const w = sprite.w * k * this.scale;
    const h = sprite.h * k * this.scale;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.translate(this.X(x), this.Y(y));
    if (rotation) ctx.rotate(rotation);
    ctx.drawImage(sprite.image, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  /** The picture of the skin with this name (the right one of an animation, `age` ms after it started). */
  protected image(name: string, age = 0, once = false): Sprite | undefined {
    const list = this.skin.sprites[name];
    if (!list || list.length < 2) return list?.[0];
    const at = Math.floor((Math.max(0, age) / 1000) * (this.skin.framerate ?? (once ? 60 : list.length)));
    return list[once ? Math.min(list.length - 1, at) : at % list.length];
  }

  protected colour(o: HitObject): string {
    const list = this.colours;
    return list[((o.colour % list.length) + list.length) % list.length];
  }

  protected drawNumber(n: number, x: number, y: number, alpha: number): void {
    const digits = String(n)
      .split("")
      .map((d) => this.image(`default-${d}`))
      .filter((d): d is Sprite => d != null);
    if (digits.length === 0) return;
    const k = (this.radius / 64) * 0.8;
    const overlap = this.skin.hitCircleOverlap * k;
    const widths = digits.map((d) => d.w * k);
    const total = widths.reduce((a, b) => a + b, 0) - overlap * (digits.length - 1);
    let cx = x - total / 2;
    digits.forEach((d, i) => {
      this.sprite(d, cx + widths[i] / 2, y, k, alpha);
      cx += widths[i] - overlap;
    });
  }

  protected drawHitCircle(o: HitObject, p: Point, alpha: number, slider: boolean, grow = 1, number = true): void {
    const k = (this.radius / 64) * grow;
    const head = slider && this.skin.sprites.sliderstartcircle ? "sliderstartcircle" : "hitcircle";
    const over = slider && this.skin.sprites.sliderstartcircleoverlay ? "sliderstartcircleoverlay" : head === "hitcircle" ? "hitcircleoverlay" : "";
    this.sprite(tinted(this.skin, head, this.colour(o)), p.x, p.y, k, alpha);
    if (number && this.skin.overlayAboveNumber) this.drawNumber(o.combo, p.x, p.y, alpha);
    if (over) this.sprite(this.image(over, this.time), p.x, p.y, k, alpha);
    if (number && !this.skin.overlayAboveNumber) this.drawNumber(o.combo, p.x, p.y, alpha);
  }

  /** Slider bodies already drawn, for as long as nothing about them changes. */
  protected bodies = new Map<HitObject, { canvas: HTMLCanvasElement; x: number; y: number; key: string }>();

  /**
   * The body is drawn opaque on its own canvas, then laid on the playfield see-through, so
   * notes under the end of a slider stay visible without the border showing through.
   * `from`–`to`: the part of the path shown, for sliders that grow in or shrink out.
   */
  protected drawSliderBody(o: HitObject, alpha: number, from = 0, to = 1): void {
    if (alpha <= 0 || to <= from || o.path.length === 0) return;
    const whole = from === 0 && to === 1;
    const key = `${this.scale}|${this.ox}|${this.oy}|${this.radius}|${this.mods.hr}|${o.stack}|${this.colour(o)}`;
    let body = whole ? this.bodies.get(o) : undefined;
    if (!body || body.key !== key) {
      const path = whole ? o.path : partOf(o, from, to);
      const offX = this.offset(o);
      const offY = this.offsetY(o);
      const points = path.map((p) => ({ x: this.X(p.x - offX), y: this.Y(p.y - offY) }));
      const margin = this.radius * this.scale + 2;
      const left = Math.floor(Math.min(...points.map((p) => p.x)) - margin);
      const top = Math.floor(Math.min(...points.map((p) => p.y)) - margin);
      const canvas = whole ? document.createElement("canvas") : this.layer;
      canvas.width = Math.min(8000, Math.ceil(Math.max(...points.map((p) => p.x)) + margin) - left);
      canvas.height = Math.min(8000, Math.ceil(Math.max(...points.map((p) => p.y)) + margin) - top);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.translate(-left, -top);
      this.strokeSliderBody(ctx, points, this.skin.sliderTrack ?? this.colour(o));
      body = { canvas, x: left, y: top, key };
      if (whole) {
        this.bodies.set(o, body);
        // Only the sliders around the current moment are kept.
        if (this.bodies.size > 40) this.bodies.delete(this.bodies.keys().next().value!);
      }
    }
    this.ctx.save();
    this.ctx.globalAlpha = Math.min(1, alpha) * 0.7;
    this.ctx.drawImage(body.canvas, body.x, body.y);
    this.ctx.restore();
  }

  /** Border, then the track from its darker edge to its lighter middle, as osu! shades it. */
  protected strokeSliderBody(ctx: CanvasRenderingContext2D, points: Point[], track: string): void {
    const width = this.radius * 2 * this.scale;
    const [r, g, b] = (track.match(/\d+/g) ?? ["0", "0", "0"]).map(Number) as [number, number, number];
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    // A slider with no length is a dot, not nothing.
    if (points.length === 1) ctx.lineTo(points[0].x + 0.01, points[0].y);
    ctx.strokeStyle = this.skin.sliderBorder;
    ctx.lineWidth = width * 0.96;
    ctx.stroke();
    const STEPS = 12;
    for (let i = 0; i < STEPS; i++) {
      const k = i / (STEPS - 1);
      const shade = (c: number) => Math.round((c / 1.1) * (1 - k) + Math.min(255, c * 1.125 + 48) * k);
      ctx.strokeStyle = `rgb(${shade(r)},${shade(g)},${shade(b)})`;
      ctx.lineWidth = width * 0.83 * (1 - k * 0.92);
      ctx.stroke();
    }
  }

  protected drawTicks(o: HitObject, t: number, alpha: number): void {
    const tick = this.image("sliderscorepoint");
    if (!tick || o.tickDist <= 0 || o.tickDist >= o.length) return;
    if (t >= o.time && Math.floor((t - o.time) / o.slideTime) % 2 === 1) return;
    const ball = t < o.time ? -1 : (((Math.min(t, o.endTime) - o.time) / o.slideTime) % 1) * o.length;
    const off = this.offset(o);
    for (let d = o.tickDist; d < o.length - 10; d += o.tickDist) {
      if (d <= ball) continue;
      const p = pointAt(o, d);
      this.sprite(tick, p.x - off, p.y - this.offsetY(o), (this.radius / 64) * 0.8, alpha);
    }
  }

  /**
   * Reverse arrows at each end that still has a turn to come: at the tail before the
   * slider is hit, and at the head too once the ball has left it.
   */
  protected drawReverseArrows(o: HitObject, t: number, alpha: number): void {
    if (o.slides < 2 || t >= o.endTime || alpha <= 0) return;
    const off = this.offset(o);
    const flip = this.mods.hr ? -1 : 1;
    const pulse = 1 + 0.12 * Math.max(0, 1 - ((((t % o.beat) + o.beat) % o.beat) / o.beat) * 2);
    let tailTurn = false;
    let headTurn = false;
    for (let i = 1; i < o.slides; i++) {
      if (o.time + i * o.slideTime <= t) continue;
      if (i % 2 === 1) tailTurn = true;
      else headTurn = true;
    }
    const near = Math.min(6, o.length / 2);
    const draw = (atEnd: boolean) => {
      const e = pointAt(o, atEnd ? o.length : 0);
      const q = pointAt(o, atEnd ? o.length - near : near);
      // Pointing back along the slider; a slider with no length points left.
      const angle = near > 0.5 ? Math.atan2((q.y - e.y) * flip, q.x - e.x) : Math.PI;
      this.sprite(this.image("reversearrow"), e.x - off, e.y - this.offsetY(o), (this.radius / 64) * pulse, alpha, angle);
    };
    if (tailTurn) draw(true);
    if (headTurn && t >= o.time) draw(false);
  }

  /** Opacity of a note: fades in, and with HD fades out before it is hit. */
  protected opacity(o: HitObject, t: number): number {
    const appear = o.time - this.preempt;
    if (this.mods.hd) {
      const fadeIn = this.preempt * 0.4;
      const inAlpha = Math.min(1, (t - appear) / fadeIn);
      const outStart = appear + fadeIn;
      const outAlpha = 1 - Math.min(1, Math.max(0, (t - outStart) / (this.preempt * 0.3)));
      return Math.max(0, Math.min(inAlpha, o.kind === "slider" && t > o.time ? 1 : outAlpha));
    }
    const inAlpha = Math.min(1, (t - appear) / this.fadeIn);
    const out = t > o.endTime ? 1 - (t - o.endTime) / HIT_FADE : 1;
    return Math.max(0, Math.min(inAlpha, out));
  }

  protected draw(): void {
    if (this.map.mode !== 0) {
      // taiko, catch, mania: their own playfields (player/modes.ts).
      const view = { ctx: this.ctx, width: this.canvas.width, height: this.canvas.height, dpr: this.dpr, colours: this.colours };
      if (this.map.mode === 1) drawTaiko(view, this.map, this.time);
      else if (this.map.mode === 2) drawCatch(view, this.map, this.time, this.preempt, undefined, this.mods.hr);
      else drawMania(view, this.map, this.time, 1);
      return;
    }
    const ctx = this.ctx;
    const t = this.time;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    const objs = this.map.objects;
    const visible: HitObject[] = [];
    let combo = 0;
    for (const o of objs) {
      if (o.time <= t) combo += 1;
      if (o.time - this.preempt > t) break;
      if (o.endTime + HIT_FADE < t) continue;
      visible.push(o);
    }

    for (let i = visible.length - 1; i >= 0; i--) {
      const o = visible[i];
      const alpha = this.opacity(o, t);
      const p = this.startPos(o);
      if (o.kind === "spinner") {
        if (t > o.endTime) continue;
        this.drawSpinner(o, t, t > o.time ? (t - o.time) / 90 : 0, Math.max(0, Math.min(1, (t - o.time) / (o.endTime - o.time || 1))));
        continue;
      }
      if (o.kind === "slider") {
        const bodyAlpha = this.mods.hd && t > o.time ? Math.max(0, 1 - (t - o.time) / (o.endTime - o.time || 1)) : alpha;
        this.drawSliderBody(o, bodyAlpha);
        this.drawTicks(o, t, bodyAlpha);
        if (t < o.time) this.drawHitCircle(o, p, alpha, true);
        else if (!this.mods.hd && t < o.time + HIT_FADE) {
          const k = (t - o.time) / HIT_FADE;
          this.drawHitCircle(o, p, 1 - k, false, 1 + 0.4 * k, false);
        }
        // Over the head circle (on buzz sliders, sliders that go back and forth on the
        // spot, the arrows sit right on the head and were hidden under it), under the ball.
        this.drawReverseArrows(o, t, bodyAlpha);
        if (t >= o.time && t <= o.endTime) {
          const b = this.objectPos(o, t);
          const grow = Math.min(1, (t - o.time) / 120);
          this.sprite(this.image("sliderfollowcircle", t - o.time), b.x, b.y, (this.radius / 64) * (0.6 + 0.4 * grow), grow);
          this.drawBall(o, t, b);
        }
      } else if (t <= o.time) {
        this.drawHitCircle(o, p, alpha, false);
      } else if (!this.mods.hd) {
        const k = (t - o.time) / HIT_FADE;
        this.drawHitCircle(o, p, 1 - k, false, 1 + 0.4 * k, false);
      }
      if (t < o.time && !this.mods.hd) {
        const k = (o.time - t) / this.preempt;
        this.sprite(tinted(this.skin, "approachcircle", this.colour(o)), p.x, p.y, (this.radius / 64) * (1 + 3 * k), Math.min(1, alpha * 1.2));
      }
    }

    this.drawCursor(t);
    this.drawCombo(combo);
  }

  protected drawSpinner(o: HitObject, t: number, angle: number, progress: number): void {
    const { sprites } = this.skin;
    const fade = Math.min(1, (t - (o.time - this.preempt)) / this.fadeIn);
    const left = Math.max(0, Math.min(1, (t - o.time) / (o.endTime - o.time || 1)));
    // Skins draw spinners on a 1024 × 768 screen: 0.625 brings that back to the playfield.
    const size = sprites["spinner-circle"] ? Math.min(0.625, 349 / (sprites["spinner-circle"][0].h || 689)) : 0.625;
    this.sprite(this.image("spinner-glow"), 256, 192, size, fade * 0.35 * progress);
    this.sprite(this.image("spinner-background"), 256, 192, size, fade * 0.8);
    this.sprite(this.image("spinner-bottom"), 256, 192, size, fade, angle / 3);
    this.sprite(this.image("spinner-top"), 256, 192, size, fade, angle / 2);
    this.sprite(this.image("spinner-middle2"), 256, 192, size, fade, angle);
    this.sprite(this.image("spinner-middle"), 256, 192, size, fade);
    this.sprite(this.image("spinner-circle"), 256, 192, size, fade, angle);
    const ring = this.image("spinner-approachcircle");
    if (ring && !this.mods.hd) this.sprite(ring, 256, 192, (size * 1.7 * 349 * (1 - left)) / (ring.h * size || 1) + 0.01, fade);
  }

  protected drawBall(o: HitObject, t: number, at: Point): void {
    const list = this.skin.sprites.sliderb;
    if (!list?.length) return;
    const frame = list.length > 1 ? Math.floor(((t - o.time) / 1000) * 60) % list.length : 0;
    this.sprite(this.skin.tintBall ? tinted(this.skin, "sliderb", this.colour(o), frame) : list[frame], at.x, at.y, this.radius / 64, 1);
  }

  protected drawCursor(t: number): void {
    const step = 4 * this.mods.rate;
    const points: Point[] = [];
    for (let back = 0; back <= 110 * this.mods.rate; back += step) points.push(this.cursorAt(t - back));
    const trail = this.image("cursortrail");
    for (let i = points.length - 1; i >= 1; i--) {
      const a = points[i];
      const b = points[i - 1];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2.2));
      for (let j = 0; j < n; j++) {
        const k = j / n;
        const life = 1 - (i - k) / points.length;
        this.sprite(trail, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, 0.62, life * 0.9);
      }
    }
    this.sprite(this.image("cursor"), points[0].x, points[0].y, 0.62, 1);
  }

  /** A number in one of the skin's fonts. `x` is its left edge, or its right one with `right`. Returns its width. */
  protected drawDigits(text: string, font: "combo" | "score", x: number, y: number, height: number, right = false, alpha = 1): number {
    const names: Record<string, string> = { ".": "score-dot", ",": "score-comma", "%": "score-percent", x: "combo-x" };
    const signs = [...text].map((sign) => this.image(names[sign] ?? `${font}-${sign}`)).filter((sign): sign is Sprite => sign != null && sign.h > 0);
    const tallest = this.image(`${font}-0`)?.h || 1;
    const k = height / tallest;
    const overlap = (font === "combo" ? this.skin.comboOverlap : this.skin.scoreOverlap) * k;
    const total = signs.reduce((sum, sign) => sum + sign.w * k - overlap, overlap);
    let at = right ? x - total : x;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    for (const sign of signs) {
      // Signs smaller than the digits (dot, comma, x) stand on the same line.
      this.ctx.drawImage(sign.image, at, y + (tallest - sign.h) * k, sign.w * k, sign.h * k);
      at += sign.w * k - overlap;
    }
    this.ctx.restore();
    return total;
  }

  protected drawCombo(n: number): void {
    const h = 30 * this.dpr;
    this.drawDigits(`${n}x`, "combo", 12 * this.dpr, this.canvas.height - h - 10 * this.dpr, h);
  }
}

/** The part of a slider's path between two shares of its length. */
function partOf(o: HitObject, from: number, to: number): Point[] {
  const a = from * o.length;
  const b = to * o.length;
  const inside = o.path.filter((_, i) => (o.cum[i] ?? 0) > a && (o.cum[i] ?? 0) < b);
  return [pointAt(o, a), ...inside, pointAt(o, b)];
}
