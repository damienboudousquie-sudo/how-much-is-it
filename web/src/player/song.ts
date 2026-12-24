/** The longest song turned into plain sound: past that, it would fill the memory of a phone (or a computer). */
const LONGEST = 600;
const LONGEST_ON_PHONES = 330;

/** The sound itself, 16 bits, as a WAV file. */
export function wavOf(channels: readonly Float32Array[], rate: number): ArrayBuffer {
  const width = channels.length;
  const length = channels[0]?.length ?? 0;
  const size = length * width * 2;
  const out = new ArrayBuffer(44 + size);
  const view = new DataView(out);
  const text = (at: number, value: string) => [...value].forEach((sign, i) => view.setUint8(at + i, sign.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + size, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, width, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * width * 2, true);
  view.setUint16(32, width * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, size, true);
  // WAV files, and every machine a browser runs on, put the low byte first.
  const samples = new Int16Array(out, 44);
  channels.forEach((channel, c) => {
    for (let i = 0, at = c; i < length; i++, at += width) {
      const value = channel[i]!;
      samples[at] = value >= 1 ? 32767 : value <= -1 ? -32768 : Math.round(value * 32767);
    }
  });
  return out;
}

/** How long the song is, in seconds, without decoding it. */
function lengthOf(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    const done = () => {
      clearTimeout(timer);
      resolve(audio.duration);
      audio.removeAttribute("src");
    };
    const timer = setTimeout(done, 4000);
    audio.preload = "metadata";
    audio.onloadedmetadata = done;
    audio.onerror = done;
    audio.src = url;
  });
}

async function songFile(beatmapId: number, setId: number | null, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(`/api/audio/${beatmapId}${setId != null ? `?s=${setId}` : ""}`, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.blob();
}

/** Any sound file, as plain samples: one array per ear. */
export async function samplesOf(bytes: ArrayBuffer, rate: number): Promise<Float32Array[]> {
  const sound = await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes);
  return Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, i) => sound.getChannelData(i));
}

/** The whole song as plain samples, for a video. */
export async function songSamples(beatmapId: number, setId: number | null, rate: number, signal?: AbortSignal): Promise<Float32Array[]> {
  return samplesOf(await (await songFile(beatmapId, setId, signal)).arrayBuffer(), rate);
}

/**
 * The song of a map, as an address to play. Browsers only guess where a moment of an MP3 is:
 * after a jump they can be half a second off. In plain sound every moment is where it should be.
 */
export async function loadSong(beatmapId: number, setId: number | null, signal?: AbortSignal): Promise<string> {
  const file = await songFile(beatmapId, setId, signal);
  const url = URL.createObjectURL(file);
  try {
    const length = await lengthOf(url);
    // Not a number, or endless: better played as it is.
    if (!(length <= (matchMedia("(pointer: coarse)").matches ? LONGEST_ON_PHONES : LONGEST))) return url;
    const plain = URL.createObjectURL(new Blob([wavOf(await samplesOf(await file.arrayBuffer(), 44_100), 44_100)], { type: "audio/wav" }));
    URL.revokeObjectURL(url);
    return plain;
  } catch {
    // The browser can play it but not decode it: as it is, then.
    return url;
  }
}
