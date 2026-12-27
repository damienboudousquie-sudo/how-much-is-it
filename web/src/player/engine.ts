import { drawCatch, drawMania, drawTaiko } from "./modes";
import { pointAt, stackNotes, timingAt, type HitObject, type OsuMap, type Point } from "./osuFile";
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

export interface SoundEvent {
  time: number;
  bits: number;
  tick: boolean;
  set: string;
  volume: number;
}

/**
 * Slowed down with its pitch kept, a song comes out of Chrome ahead of the time Chrome gives:
 * by this much of the song, in ms (measured from 0.25× to 0.8×). Faster, it is on time.
 */
const CHROME = typeof navigator !== "undefined" && /Chrom(e|ium)\//.test(navigator.userAgent);
export const earlyBy = (rate: number, pitchKept: boolean, chrome = CHROME): number => (chrome && pitchKept && rate < 1 ? 41 - 16.5 * rate : 0);

/** The skin's sounds heard together for one event. */
export function soundNames(event: SoundEvent): string[] {
  if (event.bits < 0) return ["combobreak"];
  if (event.tick) return [`${event.set}-slidertick`];
  const names = [`${event.set}-hitnormal`];
  if (event.bits & 2) names.push(`${event.set}-hitwhistle`);
  if (event.bits & 4) names.push(`${event.set}-hitfinish`);
  if (event.bits & 8) names.push(`${event.set}-hitclap`);
  return names;
}
/** How loud a hitsound is next to the song, before the settings. */
export const soundGain = (event: SoundEvent): number => (event.volume / 100) * 0.55;

const SETS: Record<number, string> = { 1: "normal", 2: "soft", 3: "drum" };
/** A note that was hit grows and fades for this long. */
export const HIT_FADE = 240;

/** How a note was played: by auto, or by the player of a replay. */
export interface Played {
  /** When it was clicked; null: never. */
  at: number | null;
  /** When it goes if it was not clicked. */
  gone: number;
  /** The click counted. */
  hit: boolean;
  /** Sliders: when the ball was followed. */
  follow: readonly (readonly [number, number])[];
  /** Sliders: whether the tick, turn or end at this time was collected. */
  got: (kind: "tick" | "turn" | "end", time: number) => boolean;
  snakeIn: boolean;
  snakeOut: boolean;
  numbers: boolean;
}

export const easeOut = (k: number): number => 1 - (1 - k) * (1 - k);
const share = (value: number): number => Math.max(0, Math.min(1, value));
/** The small bounce slider ticks appear with. */
const bounce = (k: number): number => (k >= 1 ? 1 : 2 ** (-10 * k) * Math.sin((0.5 * k - 0.075) * 20.943951023931955) + 1);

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
  /** Until when pictures are drawn although nothing plays: a change was just made. */
  private awake = 0;
  /** The last new reading of the music clock, and when it came. */
  private heard = { at: -Infinity, time: 0 };
  /** How long a picture lasts on this screen, in ms: what is drawn now is seen that much later. */
  private pictureTime = 16;
  /** How much later than the browser thinks the sound is heard (wireless headphones…), in ms. */
  private soundDelay = 0;
  /** Hitsounds handed over but not heard yet. */
  private coming: { source: AudioBufferSourceNode; at: number; time: number }[] = [];
  /** Map time up to which hitsounds were handed over; null: start from now. */
  private handedTo: number | null = null;
  /** The song being started. */
  private starting: HTMLAudioElement | null = null;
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
  private readonly track = document.createElement("canvas");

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

  /** Something changed: it must show, even while the map is stopped. */
  protected wake(ms = 1000): void {
    this.awake = Math.max(this.awake, performance.now() + ms);
  }

  /** For a video: nothing moves by itself any more, and the picture has this size in pixels. */
  protected freeze(width: number, height: number): void {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.fit(width, height, 1);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.starting = null;
    this.stopMusic();
    void this.audio?.close().catch(() => undefined);
    this.audio = null;
  }

  setMods(mods: PlayerMods): void {
    this.wake();
    if (mods.rate !== this.mods.rate) this.hush();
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
    this.hush();
    this.speed = speed;
    if (this.music) this.music.playbackRate = this.mods.rate * speed;
  }

  /** Repeats a part of the map (null: the whole map again). Needs the whole song, like seeking. */
  setLoop(loop: { from: number; to: number } | null): void {
    this.loop = loop && loop.to - loop.from >= 200 ? loop : null;
    if (this.loop && this.fullSong && this.music && (this.time < this.loop.from || this.time >= this.loop.to)) this.jump(this.loop.from);
  }

  protected jump(time: number): void {
    this.wake();
    this.time = time;
    this.hush();
    this.handedTo = null;
    if (!this.music) return;
    this.place(this.music);
    // The song had stopped before the end of the map.
    if (this.clock == null) return;
    this.clock = null;
    if (this.playing) void this.music.play().catch(() => undefined);
  }

  /** Map time per real time. */
  private get pace(): number {
    return this.mods.rate * this.speed;
  }

  /** The map time that goes with a moment of the song's clock, in seconds. */
  private mapTime(moment: number): number {
    return this.musicBase + moment * 1000 + earlyBy(this.pace, !this.mods.nc);
  }

  /** Puts the song where the map is. */
  private place(music: HTMLAudioElement): void {
    music.currentTime = Math.max(0, (this.time + this.soundDelay * this.pace - this.mapTime(0)) / 1000);
    // The map waits for the song to really move.
    this.heard = { at: -Infinity, time: music.currentTime };
  }

  /** Sound that takes its time to reach the ears: the picture waits for it. In ms. */
  setSoundDelay(delay: number): void {
    this.soundDelay = delay;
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
    this.wake();
    if (this.clock != null) {
      this.playing = !this.playing;
      if (!this.playing) this.hush();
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
    else {
      this.music.pause();
      this.hush();
    }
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
   * preview clip jumps the map to where that clip starts. False: the browser wants a click first.
   */
  async playMusic(url: string, fullSong: boolean): Promise<boolean> {
    this.stopMusic();
    const audio = new Audio(url);
    this.starting = audio;
    audio.preservesPitch = !this.mods.nc;
    audio.playbackRate = this.mods.rate * this.speed;
    audio.volume = this.volume * this.musicVolume;
    this.fullSong = fullSong;
    if (fullSong) {
      this.musicBase = -this.map.songLag;
    } else {
      this.time = this.map.previewTime > 0 ? this.map.previewTime : this.map.start;
      this.musicBase = this.time - this.map.songLag;
    }
    this.place(audio);
    try {
      await audio.play();
    } catch (error) {
      // Not a sound the browser can play. Otherwise, it only wants a click first.
      if ((error as DOMException).name === "NotSupportedError") throw error;
      return false;
    }
    // Closed, or another song asked for, while this one was starting.
    if (this.starting !== audio) {
      audio.pause();
      return false;
    }
    audio.addEventListener("ended", () => {
      if (this.music !== audio) return;
      if (!fullSong) {
        // The clip is over: the map stops with it.
        this.playing = false;
        return this.stopMusic();
      }
      // The song can be shorter than the map: the rest plays without it.
      this.clock = performance.now();
    });
    this.clock = null;
    this.handedTo = null;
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
    this.wake();
    if (!this.music) return;
    this.music.pause();
    this.music = null;
    this.hush();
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

  protected tick = (now: number): void => {
    const since = now - this.lastTick;
    if (since > 1 && since < 40) this.pictureTime += (since - this.pictureTime) * 0.1;
    this.lastTick = now;
    // Back on this tab: what changed meanwhile was never drawn.
    if (since > 300) this.wake();
    if (this.playing) {
      const { pace } = this;
      // This picture is seen a little after it is drawn, and the sound can be heard later than it is played.
      const ahead = (this.pictureTime - this.soundDelay) * pace;
      let sounding: number | null = null;
      if (this.music && !this.music.paused) {
        // The map follows the music clock only: while the song starts or loads, it waits. That clock
        // can move in small jumps: the time shown follows it smoothly, and only catches up at once
        // when they are really apart (a seek, a pause in the download).
        const wall = performance.now();
        const read = this.music.currentTime;
        const waited = wall - this.heard.at > 80;
        if (read !== this.heard.time) this.heard = { at: wall, time: read };
        if (wall - this.heard.at > 80 || this.music.readyState < 3) this.time = this.mapTime(read) - this.soundDelay * pace;
        else {
          sounding = this.mapTime(read) + (now - this.heard.at) * pace;
          const next = this.time + Math.min(100, since) * pace;
          const apart = sounding + ahead - next;
          this.time = waited || Math.abs(apart) > 45 * pace ? sounding + ahead : next + apart * 0.08;
        }
      } else if (this.clock != null) {
        this.time += Math.max(0, Math.min(100, now - this.clock)) * pace;
        this.clock = now;
        sounding = this.time - ahead;
      }
      if (this.loop && ((this.fullSong && this.music) || this.clock != null) && this.time >= this.loop.to) this.jump(this.loop.from);
      else if (this.time > this.map.duration) {
        if (this.atEnd()) return this.next();
        if (!this.music || this.fullSong) this.jump(this.map.start);
        else this.time = this.map.start;
      } else if (sounding != null) this.handSounds(sounding, now);
    }
    this.next();
  };

  protected next(): void {
    // A stopped map does not change: drawing it again 60 times a second only heats the computer.
    if (this.playing || performance.now() < this.awake) {
      this.draw();
      this.report();
    }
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
    // The same for every approach rate, except the very fast ones.
    this.fadeIn = 400 * Math.min(1, this.preempt / 450);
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
      const point = map.timing[timingAt(map.timing, time + 2)];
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

  /** The moment of the audio clock being heard at `now`, in seconds: it runs ahead of the speakers. */
  private audible(audio: AudioContext, now: number): number {
    const stamp = audio.getOutputTimestamp?.();
    if (stamp?.contextTime && stamp.performanceTime) {
      const at = stamp.contextTime + (now - stamp.performanceTime) / 1000;
      const ahead = audio.currentTime - at;
      if (ahead > -0.05 && ahead < 0.6) return at;
    }
    return audio.currentTime - (audio.outputLatency || audio.baseLatency || 0);
  }

  /** Hands the coming hitsounds over ahead of time, so that they are heard on the beat of the song. */
  private handSounds(sounding: number, now: number): void {
    const { audio, pace } = this;
    if (!this.hitsounds || audio?.state !== "running") {
      this.handedTo = null;
      return;
    }
    const zero = this.audible(audio, now);
    let from = this.handedTo ?? sounding - 1;
    // The page was asleep: what was missed stays silent.
    if (from < sounding - 60 * pace) from = sounding;
    let to = sounding + (Math.max(0, audio.currentTime - zero) * 1000 + 70) * pace;
    if (this.loop) to = Math.min(to, this.loop.to);
    if (to <= from) return;
    this.handedTo = to;
    const events = this.sounds;
    let lo = 0;
    let hi = events.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid]!.time <= from) lo = mid + 1;
      else hi = mid;
    }
    this.coming = this.coming.filter((sound) => sound.at > audio.currentTime);
    for (let i = lo; i < events.length && events[i]!.time <= to; i++) {
      const e = events[i]!;
      const at = zero + (e.time - sounding) / pace / 1000;
      for (const name of soundNames(e)) this.play(name, e, at);
    }
  }

  private play(name: string, event: SoundEvent, at: number): void {
    const { audio } = this;
    const buffer = this.buffers[name];
    if (!buffer || !audio) return;
    const source = audio.createBufferSource();
    const gain = audio.createGain();
    gain.gain.value = soundGain(event) * this.volume * this.soundVolume;
    source.buffer = buffer;
    source.connect(gain).connect(audio.destination);
    source.start(Math.max(0, at));
    this.coming.push({ source, at, time: event.time });
  }

  /** Takes back the hitsounds that have not started (a pause, a jump, another speed). */
  private hush(): void {
    const from = (this.audio?.currentTime ?? 0) + 0.02;
    for (const sound of this.coming) {
      if (sound.at <= from) continue;
      sound.source.stop();
      // They come back when the map goes on from here.
      if (this.handedTo != null) this.handedTo = Math.min(this.handedTo, sound.time - 0.01);
    }
    this.coming = [];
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
    this.fit(box.width, box.height, window.devicePixelRatio || 1);
  }

  private fit(width: number, height: number, dpr: number): void {
    this.wake();
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.scale = Math.min(width / 640, height / 480) * dpr;
    this.ox = (this.canvas.width - 512 * this.scale) / 2;
    this.oy = (this.canvas.height - 384 * this.scale) / 2 + 8 * this.scale;
  }

  protected X(x: number): number {
    return this.ox + x * this.scale;
  }

  protected Y(y: number): number {
    return this.oy + (this.mods.hr ? 384 - y : y) * this.scale;
  }

  /** `add`: its light is added to what is under it. `mirror`: turned over from left to right. */
  protected sprite(sprite: Sprite | undefined, x: number, y: number, k: number, alpha = 1, rotation = 0, add = false, mirror = false): void {
    if (!sprite || alpha <= 0 || k <= 0) return;
    const w = sprite.w * k * this.scale;
    const h = sprite.h * k * this.scale;
    if (w <= 0 || h <= 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    if (add) ctx.globalCompositeOperation = "lighter";
    ctx.translate(this.X(x), this.Y(y));
    if (rotation) ctx.rotate(rotation);
    if (mirror) ctx.scale(-1, 1);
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

  protected drawNumber(n: number, x: number, y: number, alpha: number, grow = 1): void {
    const digits = String(n)
      .split("")
      .map((d) => this.image(`default-${d}`))
      .filter((d): d is Sprite => d != null);
    if (digits.length === 0) return;
    const k = (this.radius / 64) * 0.8 * grow;
    const overlap = this.skin.hitCircleOverlap * k;
    const widths = digits.map((d) => d.w * k);
    const total = widths.reduce((a, b) => a + b, 0) - overlap * (digits.length - 1);
    let cx = x - total / 2;
    digits.forEach((d, i) => {
      this.sprite(d, cx + widths[i] / 2, y, k, alpha);
      cx += widths[i] - overlap;
    });
  }

  /**
   * A circle: tinted with the combo colour, then its overlay, not tinted. Sliders may have
   * pictures of their own for their two ends; the overlay always goes with the circle used.
   */
  protected drawHitCircle(o: HitObject, p: Point, alpha: number, kind: "circle" | "head" | "end", grow = 1, number: { alpha: number; grow: number } | null = null): void {
    const { sprites } = this.skin;
    const k = (this.radius / 64) * grow;
    const own = kind === "head" ? "sliderstartcircle" : kind === "end" ? "sliderendcircle" : "hitcircle";
    const name = sprites[own] ? own : "hitcircle";
    const over = this.image(`${name}overlay`, this.time);
    const digits = () => number && this.drawNumber(o.combo, p.x, p.y, number.alpha, number.grow);
    this.sprite(tinted(this.skin, name, this.colour(o)), p.x, p.y, k, alpha);
    if (this.skin.overlayAboveNumber) digits();
    this.sprite(over, p.x, p.y, k, alpha);
    if (!this.skin.overlayAboveNumber) digits();
  }

  /** Slider bodies already drawn, for as long as nothing about them changes. */
  protected bodies = new Map<HitObject, { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number; key: string }>();

  /**
   * The body is drawn on its own canvas, then laid on the playfield.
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
      const w = Math.min(8000, Math.ceil(Math.max(...points.map((p) => p.x)) + margin) - left);
      const h = Math.min(8000, Math.ceil(Math.max(...points.map((p) => p.y)) + margin) - top);
      const canvas = whole ? document.createElement("canvas") : this.layer;
      const ctx = blank(canvas, w, h);
      const track = blank(this.track, w, h);
      if (!ctx || !track) return;
      ctx.translate(-left, -top);
      track.translate(-left, -top);
      this.strokeSliderBody(ctx, track, points, this.skin.sliderTrack ?? this.colour(o));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 0.7;
      ctx.drawImage(this.track, 0, 0, w, h, 0, 0, w, h);
      ctx.globalAlpha = 1;
      body = { canvas, x: left, y: top, w, h, key };
      if (whole) {
        this.bodies.set(o, body);
        // Only the sliders around the current moment are kept: each one is a big picture.
        for (const old of this.bodies.keys()) if (old.endTime + HIT_FADE < this.time || old.time - this.preempt > this.time) this.bodies.delete(old);
        if (this.bodies.size > 40) this.bodies.delete(this.bodies.keys().next().value!);
      }
    }
    this.ctx.save();
    this.ctx.globalAlpha = Math.min(1, alpha);
    this.ctx.drawImage(body.canvas, 0, 0, body.w, body.h, body.x, body.y, body.w, body.h);
    this.ctx.restore();
  }

  /**
   * As osu! shades it, from the outside in: a soft shadow, the border, fully opaque, then the
   * track, lighter towards the middle, which lets 30 % of what is behind show through.
   */
  protected strokeSliderBody(ctx: CanvasRenderingContext2D, inner: CanvasRenderingContext2D, points: Point[], track: string): void {
    const width = this.radius * 2 * this.scale;
    const [r, g, b] = (track.match(/\d+/g) ?? ["0", "0", "0"]).map(Number) as [number, number, number];
    for (const pen of [ctx, inner]) {
      pen.lineCap = "round";
      pen.lineJoin = "round";
      pen.beginPath();
      points.forEach((p, i) => (i ? pen.lineTo(p.x, p.y) : pen.moveTo(p.x, p.y)));
      // A slider with no length is a dot, not nothing.
      if (points.length === 1) pen.lineTo(points[0].x + 0.01, points[0].y);
    }
    ctx.strokeStyle = "rgba(0,0,0,.08)";
    for (const k of [1, 0.974, 0.948]) {
      ctx.lineWidth = width * k;
      ctx.stroke();
    }
    ctx.strokeStyle = this.skin.sliderBorder;
    ctx.lineWidth = (width * 59) / 64;
    ctx.stroke();
    ctx.globalCompositeOperation = "destination-out";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = Math.max(0.5, width * 0.8125 - 1);
    ctx.stroke();
    const STEPS = 16;
    for (let i = 0; i < STEPS; i++) {
      const k = i / (STEPS - 1);
      const shade = (c: number) => Math.round((c / 1.1) * (1 - k) + Math.min(255, c * 1.125 + 63.75) * k);
      inner.strokeStyle = `rgb(${shade(r)},${shade(g)},${shade(b)})`;
      inner.lineWidth = width * 0.8125 * (1 - k * 0.96);
      inner.stroke();
    }
  }

  /** Opacity of a circle before it is hit: it fades in, and with HD fades out right after. */
  protected circleAlpha(o: HitObject, t: number): number {
    const appear = o.time - this.preempt;
    if (!this.mods.hd) return share((t - appear) / this.fadeIn);
    const fadeIn = this.preempt * 0.4;
    return Math.min(share((t - appear) / fadeIn), 1 - share((t - appear - fadeIn) / (this.preempt * 0.3)));
  }

  /** A circle or a slider, from its first glimpse to its last. The approach circles come later, over everything. */
  protected drawObject(o: HitObject, t: number, play: Played): void {
    const p = this.startPos(o);
    const slider = o.kind === "slider";
    if (slider) {
      const appear = o.time - this.preempt;
      const grown = play.snakeIn ? share((t - appear) / (this.preempt / 3)) : 1;
      let from = 0;
      let to = grown;
      if (play.snakeOut && t > o.endTime - o.slideTime) {
        const k = share((t - (o.endTime - o.slideTime)) / (o.slideTime || 1));
        if (o.slides % 2) from = Math.min(k, 0.999);
        else to = Math.max(1 - k, 0.001);
      }
      let body = share((t - appear) / this.fadeIn);
      if (this.mods.hd) {
        const start = appear + this.fadeIn;
        body = Math.min(body, (1 - share((t - start) / (o.endTime - start || 1))) ** 2);
      } else if (t > o.endTime) body = 1 - (t - o.endTime) / (play.snakeOut ? 40 : HIT_FADE);
      this.drawSliderBody(o, body, from, to);
      this.drawEnds(o, t, play, false);
      this.drawTicks(o, t, play);
    }
    const kind = slider ? "head" : "circle";
    const gone = play.at ?? play.gone;
    if (t < gone) {
      const alpha = this.circleAlpha(o, t);
      this.drawHitCircle(o, p, alpha, kind, 1, play.numbers ? { alpha, grow: 1 } : null);
    } else if (!this.mods.hd && t < gone + HIT_FADE) {
      const k = (t - gone) / HIT_FADE;
      if (play.hit) {
        const grow = 1 + 0.4 * easeOut(k);
        // Newer skins make the number vanish at once, older ones let it grow with the circle.
        const number = this.skin.version > 1 ? { alpha: 1 - k * 4, grow: 1 } : { alpha: 1 - k, grow };
        this.drawHitCircle(o, p, 1 - k, kind, grow, play.numbers && number.alpha > 0 ? number : null);
      } else {
        const alpha = 1 - (t - gone) / 100;
        if (alpha > 0) this.drawHitCircle(o, p, alpha, kind, 1, play.numbers ? { alpha, grow: 1 } : null);
      }
    }
    if (slider) {
      this.drawEnds(o, t, play, true);
      if (t >= o.time) {
        this.drawFollow(o, t, play);
        if (t <= o.endTime) this.drawBall(o, t);
      }
    }
  }

  /** The circle that closes in on a note, in its colour. */
  protected drawApproach(o: HitObject, t: number, play: Played): void {
    if (o.kind === "spinner" || this.mods.hd || t >= Math.min(play.at ?? Infinity, o.time + 50)) return;
    const appear = o.time - this.preempt;
    const alpha = t < o.time ? 0.9 * share((t - appear) / Math.min(this.fadeIn * 2, this.preempt)) : 0.9 * (1 - (t - o.time) / 50);
    const p = this.startPos(o);
    this.sprite(tinted(this.skin, "approachcircle", this.colour(o)), p.x, p.y, (this.radius / 64) * (1 + 3 * share((o.time - t) / this.preempt)), alpha);
  }

  /**
   * The circles at the ends of a slider (`arrows` false), then its reverse arrows. The first
   * end comes with the slider; each of the others when the ball leaves for it.
   */
  private drawEnds(o: HitObject, t: number, play: Played, arrows: boolean): void {
    const appear = o.time - this.preempt;
    const off = this.offset(o);
    const flip = this.mods.hr ? -1 : 1;
    const near = Math.min(6, o.length / 2);
    // From the last to the first: the next one waits behind the one still there.
    for (let i = arrows ? o.slides - 1 : o.slides; i >= 1; i--) {
      const time = o.time + i * o.slideTime;
      const from = i === 1 ? appear + (play.snakeIn ? this.preempt / 3 : 0) : time - 2 * o.slideTime;
      const last = arrows ? Math.min(300, o.slideTime || 300) : HIT_FADE;
      if (t < from || t > time + last) continue;
      const atEnd = i % 2 === 1;
      const e = pointAt(o, atEnd ? o.length : 0);
      const at = { x: e.x - off, y: e.y - this.offsetY(o) };
      const got = play.got(i === o.slides ? "end" : "turn", time);
      const after = t > time ? (t - time) / last : 0;
      if (arrows) {
        const q = pointAt(o, atEnd ? o.length - near : near);
        // Pointing back along the slider; a slider with no length points left.
        let angle = near > 0.5 ? Math.atan2((q.y - e.y) * flip, q.x - e.x) : Math.PI;
        const beat = (((t - from) % 300) + 300) % 300 / 300;
        const old = this.skin.version <= 1;
        const pulse = after > 0 ? (got ? 1 + 0.4 * easeOut(after) : 1) : 1.3 - 0.3 * (old ? beat : easeOut(beat));
        if (old && after === 0) angle += ((5.625 - 11.25 * beat) * Math.PI) / 180;
        const alpha = after > 0 ? (this.mods.hd ? 0 : 1 - (got ? easeOut(after) : after)) : share((t - from) / Math.min(150, i === 1 ? 150 : o.slideTime || 150));
        this.sprite(this.image("reversearrow"), at.x, at.y, (this.radius / 64) * pulse, alpha, angle);
      } else if (after > 0) {
        if (!this.mods.hd) this.drawHitCircle(o, at, got ? 1 - after : 1 - (t - time) / 100, "end", got ? 1 + 0.4 * easeOut(after) : 1);
      } else {
        const shown = i === 1 ? share((t - from) / (this.mods.hd ? this.preempt * 0.4 : this.fadeIn)) : 1;
        this.drawHitCircle(o, at, this.mods.hd ? Math.min(shown, this.circleAlpha(o, t)) : shown, "end");
      }
    }
  }

  protected drawTicks(o: HitObject, t: number, play: Played): void {
    const tick = this.image("sliderscorepoint");
    if (!tick || o.tickDist <= 0 || o.tickDist >= o.length || t > o.endTime + 150) return;
    const off = this.offset(o);
    // osu! drops a tick that would fall in the last 10 ms of a slide.
    const edge = o.length - (o.length / (o.slideTime || 1)) * 10;
    for (let s = 0; s < o.slides; s++) {
      const start = o.time + s * o.slideTime;
      for (let d = o.tickDist; d < edge; d += o.tickDist) {
        const time = start + (s % 2 ? 1 - d / o.length : d / o.length) * o.slideTime;
        const ahead = (time - start) / 2 + (s > 0 ? 200 : this.preempt * 0.66);
        const age = t - (time - ahead);
        if (age < 0 || t > time + 150) continue;
        let alpha = share(age / 150);
        let grow = 0.5 + 0.5 * bounce(share(age / 600));
        if (t > time) {
          const k = (t - time) / 150;
          alpha = (1 - k) ** 5;
          if (play.got("tick", time)) grow = 1 + 0.5 * easeOut(k);
        } else if (this.mods.hd) {
          const fade = Math.max(1, Math.min(ahead - 150, 1000));
          alpha = Math.min(alpha, share((time - t) / fade));
        }
        const p = pointAt(o, d);
        this.sprite(tick, p.x - off, p.y - this.offsetY(o), (this.radius / 64) * grow, alpha);
      }
    }
  }

  /** The ring around the ball while it is followed: it opens, beats at each tick, and closes at the end. */
  protected drawFollow(o: HitObject, t: number, play: Played): void {
    const now = play.follow.find(([from, to]) => t >= from && t <= to + 200);
    if (!now) return;
    const [from, to] = now;
    let size = 1 + easeOut(share((t - from) / Math.max(1, Math.min(180, o.endTime - from))));
    let alpha = share((t - from) / 60);
    if (t > to && to >= o.endTime - 1) {
      const k = (t - to) / 200;
      size = 2 - 0.4 * easeOut(k);
      alpha = 1 - k * k;
    } else if (t > to) {
      const k = (t - to) / 100;
      if (k >= 1) return;
      size = 2 + 2 * k;
      alpha = 1 - k;
    } else if (size >= 1.999) {
      const beat = this.lastPart(o, t);
      if (beat && beat.time > from && t - beat.time < 200 && play.got(beat.kind, beat.time)) size = 2.2 - (0.2 * (t - beat.time)) / 200;
    }
    const at = this.objectPos(o, t);
    this.sprite(this.image("sliderfollowcircle", t - from), at.x, at.y, (this.radius / 64) * (size / 2), alpha);
  }

  /** The tick or turn the ball went over last. */
  private lastPart(o: HitObject, t: number): { kind: "tick" | "turn"; time: number } | null {
    const s = Math.min(o.slides - 1, Math.max(0, Math.floor((t - o.time) / (o.slideTime || 1))));
    const start = o.time + s * o.slideTime;
    let best: { kind: "tick" | "turn"; time: number } | null = s > 0 ? { kind: "turn", time: start } : null;
    if (o.tickDist > 0) {
      const edge = o.length - (o.length / (o.slideTime || 1)) * 10;
      for (let d = o.tickDist; d < edge; d += o.tickDist) {
        const time = start + (s % 2 ? 1 - d / o.length : d / o.length) * o.slideTime;
        if (time <= t && (!best || time > best.time)) best = { kind: "tick", time };
      }
    }
    return best;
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
      if (o.kind === "spinner") {
        if (t <= o.endTime) this.drawSpinner(o, t, t > o.time ? (t - o.time) / 90 : 0, share((t - o.time) / (o.endTime - o.time || 1)));
      } else this.drawObject(o, t, perfect(o));
    }
    for (let i = visible.length - 1; i >= 0; i--) this.drawApproach(visible[i], t, perfect(visible[i]));

    this.drawCursor(t);
    this.drawCombo(combo);
  }

  /** Spinners are drawn on a screen 768 units high, whatever the size of the circles. */
  protected drawSpinner(o: HitObject, t: number, angle: number, progress: number): void {
    const { sprites, spinnerColour } = this.skin;
    const fade = share((t - (o.time - this.fadeIn)) / this.fadeIn);
    const left = 1 - share((t - o.time) / (o.endTime - o.time || 1));
    const size = this.spinnerSize();
    if (sprites["spinner-top"] && !sprites["spinner-background"]) {
      // The newer kind opens a little as it is spun, and its middle turns red with time.
      const open = size * (0.8 + 0.2 * easeOut(progress));
      const turn = angle * (sprites["spinner-middle2"] ? 0.5 : 1);
      const red = Math.round(255 * left);
      this.sprite(tinted(this.skin, "spinner-glow", "rgb(3,151,255)"), 256, 192, open, fade * progress, 0, true);
      this.sprite(this.image("spinner-bottom"), 256, 192, open, fade, turn / 3);
      this.sprite(this.image("spinner-top"), 256, 192, open, fade, turn);
      this.sprite(this.image("spinner-middle2"), 256, 192, open, fade, angle);
      this.sprite(tinted(this.skin, "spinner-middle", `rgb(255,${red - (red % 32)},${red - (red % 32)})`), 256, 192, open, fade);
    } else {
      this.sprite(tinted(this.skin, "spinner-background", spinnerColour), 256, 192, size, fade);
      this.sprite(this.image("spinner-circle"), 256, 192, size, fade, angle);
      this.drawMetre(fade, progress);
    }
    if (!this.mods.hd) this.sprite(this.image("spinner-approachcircle"), 256, 192, size * (0.1 + 1.76 * left), fade);
  }

  protected spinnerSize(): number {
    return Math.min(0.625, 349 / (this.skin.sprites["spinner-circle"]?.[0]?.h || 689));
  }

  /** The bars on the sides of old-style spinners, lit from the bottom. */
  private drawMetre(alpha: number, progress: number): void {
    const metre = this.image("spinner-metre");
    if (!metre || metre.w < 2) return;
    const s = this.canvas.height / 768;
    const bars = Math.min(10, Math.floor(progress * 10)) / 10;
    const high = 692 * bars;
    const natural = (metre.image as { height: number }).height / metre.h;
    const top = Math.max(0, 692 - high);
    const shown = Math.min(metre.h, 692) - top;
    if (shown <= 0) return;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(metre.image, 0, top * natural, metre.w * natural, shown * natural, this.canvas.width / 2 - 512 * s, (46 + top) * s, metre.w * s, shown * s);
    this.ctx.restore();
  }

  /** The ball: turned along the path, mirrored on the way back, its pictures as fast as it moves. */
  protected drawBall(o: HitObject, t: number): void {
    const list = this.skin.sprites.sliderb;
    if (!list?.length) return;
    const e = Math.min(t, o.endTime) - o.time;
    const slide = Math.min(o.slides - 1, Math.max(0, Math.floor(e / (o.slideTime || 1))));
    let d = ((e - slide * o.slideTime) / (o.slideTime || 1)) * o.length;
    if (slide % 2) d = o.length - d;
    const a = pointAt(o, Math.max(0, d - 1));
    const b = pointAt(o, Math.min(o.length, d + 1));
    const angle = Math.hypot(b.x - a.x, b.y - a.y) > 0.01 ? Math.atan2((b.y - a.y) * (this.mods.hr ? -1 : 1), b.x - a.x) : 0;
    const every = Math.max(1, 0.15 / (o.length / (o.slideTime || 1) || 0.15)) * (1000 / 60);
    const frame = Math.floor(Math.max(0, e) / every) % list.length;
    const tint = this.skin.tintBall ? this.colour(o) : this.skin.ballColour;
    const at = this.objectPos(o, t);
    this.sprite(tint ? tinted(this.skin, "sliderb", tint, frame) : list[frame], at.x, at.y, this.radius / 64, 1, angle, false, slide % 2 === 1 && this.skin.ballFlip);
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

  /**
   * A number in one of the skin's fonts. `x` is its left edge, or its right one with `right`. Returns its width.
   * `even`: every digit takes the room of a 5, so a moving score does not shake. `overlap`: in place of the skin's.
   */
  protected drawDigits(text: string, font: "combo" | "score", x: number, y: number, height: number, right = false, alpha = 1, even = false, overlapBy?: number): number {
    const names: Record<string, string> = { ".": "score-dot", ",": "score-comma", "%": "score-percent", x: `${font}-x` };
    const signs = [...text].map((sign) => ({ sprite: this.image(names[sign] ?? `${font}-${sign}`), digit: sign >= "0" && sign <= "9" })).filter((sign): sign is { sprite: Sprite; digit: boolean } => sign.sprite != null && sign.sprite.h > 0);
    const tallest = this.image(`${font}-0`)?.h || 1;
    const k = height / tallest;
    const overlap = (overlapBy ?? (font === "combo" ? this.skin.comboOverlap : this.skin.scoreOverlap)) * k;
    const cell = this.image(`${font}-5`)?.w ?? 0;
    const room = (sign: { sprite: Sprite; digit: boolean }) => (even && sign.digit && cell ? cell : sign.sprite.w) * k;
    const total = signs.reduce((sum, sign) => sum + room(sign) - overlap, overlap);
    let at = right ? x - total : x;
    this.ctx.save();
    this.ctx.globalAlpha *= alpha;
    for (const sign of signs) {
      const { sprite } = sign;
      // Every sign hangs from the same line, as osu! places them: skins leave the room needed above a dot.
      this.ctx.drawImage(sprite.image, at + (room(sign) - sprite.w * k) / 2, y, sprite.w * k, sprite.h * k);
      at += room(sign) - overlap;
    }
    this.ctx.restore();
    return total;
  }

  protected drawCombo(n: number): void {
    const h = 30 * this.dpr;
    this.drawDigits(`${n}x`, "combo", 12 * this.dpr, this.canvas.height - h - 10 * this.dpr, h);
  }
}

/** Auto clicks everything on time. */
const perfect = (o: HitObject): Played => ({ at: o.time, gone: o.time, hit: true, follow: [[o.time, o.endTime]], got: () => true, snakeIn: false, snakeOut: false, numbers: true });

/** A canvas at least this big, cleared. Kept as large as it once was: making it again at each picture is slow. */
function blank(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width === 300 ? 0 : canvas.width, w);
    canvas.height = Math.max(canvas.height === 150 ? 0 : canvas.height, h);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

/** The part of a slider's path between two shares of its length. */
function partOf(o: HitObject, from: number, to: number): Point[] {
  const a = from * o.length;
  const b = to * o.length;
  const inside = o.path.filter((_, i) => (o.cum[i] ?? 0) > a && (o.cum[i] ?? 0) < b);
  return [pointAt(o, a), ...inside, pointAt(o, b)];
}
