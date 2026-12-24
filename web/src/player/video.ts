import { AudioSample, AudioSampleSource, BufferTarget, canEncodeVideo, CanvasSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, Quality, WebMOutputFormat } from "mediabunny";
import { soundGain, soundNames } from "./engine";
import { mixer, songReader, type Channels, type Hit } from "./mix";
import { fileOf, framesOf, liveOf, mapOf, playerOf } from "./open";
import type { ReplaySettings } from "./settings";
import { loadSkin, type Skin } from "./skin";
import { getSkin, type SkinChoice } from "./skins";
import { samplesOf, songSamples } from "./song";
import type { SavedReplay } from "./store";

/**
 * A replay turned into a video file, in the browser: every picture is drawn and encoded one
 * after the other, as fast as the computer can, with the skin and the settings of the page.
 * Loaded only when a video is asked for: the part that writes the files is large.
 */

export interface VideoJob {
  replay: SavedReplay;
  skin: SkinChoice;
  settings: ReplaySettings;
  /** Given once: the picture being made. */
  onCanvas: (canvas: HTMLCanvasElement) => void;
  /** From 0 to 1. */
  onProgress: (share: number) => void;
  signal: AbortSignal;
}

export interface Video {
  blob: Blob;
  name: string;
}

/** This browser has nothing to make videos with. */
export class NoVideoError extends Error {
  override name = "NoVideoError";
}

const FPS = 60;
const RATE = 48_000;
/** Results stay this long on screen, in ms; without them, the play just ends. */
const RESULTS = 6000;
const ENDING = 1000;
const FADE = 1200;
/** Bits per second, by height. */
const BITS: Record<number, number> = { 720: 5_000_000, 1080: 9_000_000 };
/** The file is made in memory: a marathon is packed tighter to stay under this many bytes. */
const LARGEST = 450 * 1024 * 1024;
/** H.264 levels fit for 60 pictures per second at these heights. */
const LEVELS: Record<number, string> = { 720: "avc1.640020", 1080: "avc1.64002a" };

/** Lets the page breathe. Unlike a timer, this is not slowed down when the tab is in the background. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });
}

/** The map's background, already dimmed and cut to the picture. Null without one. */
async function backdrop(setId: number, width: number, height: number, signal: AbortSignal): Promise<HTMLCanvasElement | null> {
  try {
    const response = await fetch(`/api/backdrop/${setId}`, { signal });
    if (!response.ok) return null;
    const image = await createImageBitmap(await response.blob());
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [width, height];
    const scale = Math.max(width / image.width, height / image.height);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2, image.width * scale, image.height * scale);
    image.close();
    return canvas;
  } catch {
    return null;
  }
}

/** A file name every system takes. */
export function videoName(replay: Pick<SavedReplay, "player" | "title" | "version">, extension: string): string {
  const clean = `${replay.player ? `${replay.player} - ` : ""}${replay.title} [${replay.version}]`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  return `${[...clean].slice(0, 120).join("").trim() || "replay"}.${extension}`;
}

export async function makeVideo(job: VideoJob): Promise<Video> {
  const { replay, settings, signal } = job;
  const height = settings.video === 720 ? 720 : 1080;
  const width = (height * 16) / 9;
  if (typeof VideoEncoder === "undefined") throw new NoVideoError();

  // What this browser can write: MP4 with H.264 plays everywhere, the rest is second best.
  const level = LEVELS[height]!;
  const sharp = await canEncodeVideo("avc", { width, height, bitrate: BITS[height]!, frameRate: FPS, fullCodecString: level });
  const codec = sharp ? "avc" : await getFirstEncodableVideoCodec(["avc", "vp9", "av1", "vp8"], { width, height, bitrate: BITS[height]!, frameRate: FPS });
  if (!codec) throw new NoVideoError();
  const mp4 = codec === "avc";
  const voice = await getFirstEncodableAudioCodec(mp4 ? ["aac", "opus", "mp3", "pcm-s16"] : ["opus"], { numberOfChannels: 2, sampleRate: RATE, bitrate: 192_000 });

  const file = fileOf(replay);
  const frames = file ? framesOf(file) : [];
  if (!file || frames.length === 0) throw new Error("replay");
  const own = loadSkin();
  const [map, skin, ownSkin, song, back] = await Promise.all([
    mapOf(replay, signal),
    getSkin(job.skin, () => undefined, signal).catch((): Promise<Skin> => own),
    own,
    songSamples(replay.beatmapId, replay.setId, RATE, signal).catch(() => null),
    settings.background && replay.setId ? backdrop(replay.setId, width, height, signal) : null,
  ]);
  signal.throwIfAborted();

  const play = document.createElement("canvas");
  const player = playerOf(play, { replay, file, frames, map, skin, settings });
  try {
    player.prepareStills(width, height);
    const curve = await liveOf(file, player);
    if (curve) player.setLive(curve, replay.pp);
    signal.throwIfAborted();

    const { rate, nc } = player.modsInUse;
    const played = (map.duration - map.start) / rate;
    const results = settings.results && replay.mode === "osu";
    const total = Math.ceil(((played + (results ? RESULTS : ENDING)) / 1000) * FPS);
    const seconds = total / FPS;

    // The hitsounds, from the time of the map to the samples of the video.
    const heard: Record<string, Channels> = {};
    const sounds = settings.skinSounds ? skin.sounds : ownSkin.sounds;
    await Promise.all(
      Object.entries(sounds).map(async ([name, bytes]) => {
        if (bytes.byteLength < 45) return;
        const samples = await samplesOf(bytes.slice(0), RATE).catch(() => null);
        if (samples?.[0]?.length) heard[name] = samples;
      }),
    );
    const hits: Hit[] = player.heardSounds.flatMap((event) =>
      soundNames(event).flatMap((name) => (heard[name] ? [{ at: Math.max(0, Math.round(((event.time - map.start) / rate / 1000) * RATE)), gain: soundGain(event) * settings.effects, sound: heard[name] }] : [])),
    );
    const reader = song?.[0]?.length ? songReader(song, ((map.start + map.songLag) / 1000) * RATE, rate, !nc, RATE) : null;
    const mix = mixer(reader, settings.music, hits, Math.round(seconds * RATE), Math.round((FADE / 1000) * RATE));

    const stage = document.createElement("canvas");
    [stage.width, stage.height] = [width, height];
    const ctx = stage.getContext("2d", { alpha: false })!;
    const drawAt = (ms: number) => {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#050405";
      ctx.fillRect(0, 0, width, height);
      if (back) {
        // The results let more of the picture through, as on the page.
        const seen = 1 - settings.dim;
        ctx.globalAlpha = results ? seen + (Math.max(0.6, seen) - seen) * Math.max(0, Math.min(1, (ms - played) / 500)) : seen;
        ctx.drawImage(back, 0, 0);
        ctx.globalAlpha = 1;
      }
      player.still(ms);
      ctx.drawImage(play, 0, 0);
    };
    drawAt(0);
    job.onCanvas(stage);

    const format = mp4 ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat();
    const target = new BufferTarget();
    const output = new Output({ format, target });
    const bitrate = Math.round(Math.min(BITS[height]!, (LARGEST * 8) / seconds - 192_000));
    const pictures = new CanvasSource(stage, { codec, quality: new Quality({ bitrate }), keyFrameInterval: 2, ...(sharp ? { fullCodecString: level } : {}) });
    output.addVideoTrack(pictures, { frameRate: FPS });
    const sound = voice ? new AudioSampleSource({ codec: voice, ...(voice === "pcm-s16" ? {} : { quality: new Quality({ bitrate: 192_000 }) }) }) : null;
    if (sound) output.addAudioTrack(sound);
    await output.start();
    try {
      let rested = performance.now();
      for (let i = 0; i < total; i++) {
        if (sound && i % FPS === 0) {
          // One second of sound, then its pictures.
          const count = Math.min(RATE, Math.round(seconds * RATE) - (i / FPS) * RATE);
          const [left, right] = mix(count);
          const data = new Float32Array(count * 2);
          data.set(left);
          data.set(right, count);
          const sample = new AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate: RATE, timestamp: i / FPS });
          await sound.add(sample);
          sample.close();
        }
        drawAt((i * 1000) / FPS);
        await pictures.add(i / FPS, 1 / FPS);
        if (performance.now() - rested > 30) {
          job.onProgress(i / total);
          await breathe();
          rested = performance.now();
        }
        signal.throwIfAborted();
      }
      await output.finalize();
    } catch (error) {
      await output.cancel().catch(() => undefined);
      throw error;
    }
    signal.throwIfAborted();
    job.onProgress(1);
    if (!target.buffer) throw new Error("video");
    return { blob: new Blob([target.buffer], { type: mp4 ? "video/mp4" : "video/webm" }), name: videoName(replay, mp4 ? "mp4" : "webm") };
  } finally {
    player.destroy();
  }
}
