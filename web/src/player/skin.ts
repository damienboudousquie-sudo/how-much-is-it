import { MOD_ICONS } from "./modIcons";
import { Zip } from "./zip";

/**
 * Skins: vv_idke_trail, served by the site, and any .osk file. Both end up as the same set of
 * sprites, named after osu!'s own files, whatever fonts or folders the skin uses.
 */

/** A picture and its size in osu! units: a "@2x" file is drawn at half its pixels. */
export interface Sprite {
  image: CanvasImageSource;
  w: number;
  h: number;
}

export interface Skin {
  name: string;
  author: string;
  /** Pictures by name; several when the skin animates them. */
  sprites: Record<string, Sprite[]>;
  /** Raw sound files, decoded once an AudioContext exists. */
  sounds: Record<string, ArrayBuffer>;
  colours: string[];
  sliderBorder: string;
  /** Null: the track takes the combo colour, as osu! does. */
  sliderTrack: string | null;
  hitCircleOverlap: number;
  scoreOverlap: number;
  comboOverlap: number;
  /** The number is drawn under the overlay (true) or over it. */
  overlayAboveNumber: boolean;
  cursorCentre: boolean;
  cursorRotate: boolean;
  cursorExpand: boolean;
  tintBall: boolean;
  /** The slider ball is mirrored on the way back. */
  ballFlip: boolean;
  /** Colour laid on the slider ball when it does not take the combo colour. */
  ballColour: string | null;
  /** Colour laid on the background of old-style spinners. */
  spinnerColour: string;
  /** Pictures per second of the animations; null: osu!'s own pace. */
  framerate: number | null;
  /** Below 2, some pictures of the results screen sit lower. */
  version: number;
  /** Colour of the letters on the key overlay. */
  keyText: string;
}

const BASE = "/skin/vv/";

/** File on the site → name in osu!. */
const OWN: Record<string, string> = {
  hitcircle: "hitcircle",
  hitcircleoverlay: "hitcircleoverlay",
  approachcircle: "approachcircle",
  cursor: "cursor",
  cursortrail: "cursortrail",
  "reversearrow@2x": "reversearrow",
  "sliderb0@2x": "sliderb",
  "sliderfollowcircle@2x": "sliderfollowcircle",
  sliderscorepoint: "sliderscorepoint",
  "spinner-circle": "spinner-circle",
  "spinner-approachcircle": "spinner-approachcircle",
  "spinner-background": "spinner-background",
  "spinner-glow": "spinner-glow",
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`default-${i}`, `default-${i}`])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`berlin-${i}`, `combo-${i}`])),
};

const SETS = ["normal", "soft", "drum"];
const HITS = ["hitnormal", "hitclap", "hitwhistle", "hitfinish", "slidertick"];
const SOUNDS = SETS.flatMap((set) => HITS.map((hit) => `${set}-${hit}`)).filter((name) => name !== "soft-slidertick" && name !== "drum-slidertick");

let loading: Promise<Skin> | null = null;

/** The skin of the site: vv_idke_trail. Loaded once, on first use of a player. */
export function loadSkin(): Promise<Skin> {
  loading ??= (async () => {
    const sprites: Record<string, Sprite[]> = {};
    const sounds: Record<string, ArrayBuffer> = {};
    await Promise.all([
      ...Object.entries(OWN).map(
        ([file, name]) =>
          new Promise<void>((done) => {
            const image = new Image();
            image.onload = () => {
              const k = file.endsWith("@2x") ? 0.5 : 1;
              sprites[name] = [{ image, w: image.width * k, h: image.height * k }];
              done();
            };
            image.onerror = () => done();
            image.src = `${BASE}${file}.png`;
          }),
      ),
      ...SOUNDS.map(async (name) => {
        try {
          const response = await fetch(`${BASE}${name}.wav`);
          if (response.ok) sounds[name] = await response.arrayBuffer();
        } catch {
          // A missing hitsound only means that sound stays silent.
        }
      }),
    ]);
    // Its digits are outlines: the signs that go with them too.
    sprites["combo-x"] = sign("x", 17, 24);
    sprites["score-dot"] = sign(".", 9, 27);
    sprites["score-comma"] = sign(",", 9, 27);
    sprites["score-percent"] = sign("%", 27, 22);
    // One font for the score, the combo and the results.
    for (let i = 0; i < 10; i++) if (sprites[`combo-${i}`]) sprites[`score-${i}`] = sprites[`combo-${i}`]!;
    sprites["score-x"] = sprites["combo-x"];
    // Nothing on a 300 and no circle at the end of sliders, like most skins of this kind.
    for (const name of ["hit300", "hit300g", "hit300k", "sliderendcircle"]) sprites[name] = nothing();
    sprites.hit100 = small("100", "#8ff07a");
    sprites.hit50 = small("50", "#ffd56b");
    sprites.hit0 = cross();
    sprites.hit100k = sprites.hit100;
    // The results screen names every count, and halves the pictures.
    for (const [name, text, style] of [["hit300", "300", "#7fd4ff"], ["hit300g", "300", "#ffd84d"], ["hit100", "100", "#8ff07a"], ["hit100k", "100", "#4fd8c0"], ["hit50", "50", "#ffd56b"]] as const) sprites[`still-${name}`] = small(text, style, 2.4);
    sprites["still-hit0"] = cross(2.2);
    return complete({
      name: "vv_idke_trail",
      author: "[Garin] + Aristia + Various",
      sprites,
      sounds,
      colours: ["rgb(26,116,242)", "rgb(164,32,240)", "rgb(37,185,239)", "rgb(23,209,116)", "rgb(255,75,255)"],
      sliderBorder: "rgb(120,120,120)",
      sliderTrack: "rgb(3,3,12)",
      hitCircleOverlap: 6,
      scoreOverlap: 2,
      comboOverlap: 2,
      overlayAboveNumber: true,
      cursorCentre: true,
      cursorRotate: false,
      cursorExpand: false,
      tintBall: true,
      ballFlip: true,
      ballColour: null,
      spinnerColour: "rgb(100,100,100)",
      framerate: null,
      keyText: "#1a1417",
      version: 2.4,
    });
  })();
  return loading;
}

/* ---------- .osk ---------- */

/** Pictures the players draw. The ones marked true may be animated: name-0, name-1… */
const WANTED: [string, boolean][] = [
  ["hitcircle", false],
  ["hitcircleoverlay", true],
  ["sliderstartcircle", false],
  ["sliderstartcircleoverlay", true],
  ["sliderendcircle", false],
  ["sliderendcircleoverlay", true],
  ["sliderb-nd", false],
  ["sliderb-spec", false],
  ["approachcircle", false],
  ["reversearrow", false],
  ["sliderfollowcircle", true],
  ["sliderscorepoint", false],
  ["cursor", false],
  ["cursormiddle", false],
  ["cursortrail", false],
  ["followpoint", true],
  ["hit0", true],
  ["hit50", true],
  ["hit100", true],
  ["hit300", true],
  ["hit300k", true],
  ["spinner-circle", false],
  ["spinner-metre", false],
  ["spinner-background", false],
  ["spinner-approachcircle", false],
  ["spinner-glow", false],
  ["spinner-bottom", false],
  ["spinner-top", false],
  ["spinner-middle", false],
  ["spinner-middle2", false],
  ["spinner-spin", false],
  ["spinner-clear", false],
  ["spinner-rpm", false],
  // Around the playfield.
  ["scorebar-bg", false],
  ["scorebar-colour", true],
  ["scorebar-marker", false],
  ["scorebar-ki", false],
  ["scorebar-kidanger", false],
  ["scorebar-kidanger2", false],
  ["inputoverlay-background", false],
  ["inputoverlay-key", false],
  ["section-pass", false],
  ["section-fail", false],
  ["play-warningarrow", false],
  ...MOD_ICONS.map((name): [string, boolean] => [name, false]),
  // Results.
  ["ranking-panel", false],
  ["ranking-title", false],
  ["ranking-graph", false],
  ["ranking-maxcombo", false],
  ["ranking-accuracy", false],
  ["ranking-perfect", false],
  ["hit300g", true],
  ["hit100k", true],
  ...["XH", "X", "SH", "S", "A", "B", "C", "D"].map((grade): [string, boolean] => [`ranking-${grade}`, false]),
];

/** Judgements shown on the results screen. */
const STILL = ["hit300", "hit100", "hit50", "hit0", "hit300g", "hit100k"];
const MAX_FRAMES = 60;
const MAX_SIDE = 4096;

function readIni(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    const head = line.match(/^\[(.+)\]$/);
    if (head) section = head[1]!.toLowerCase();
    else if (section === "mania") continue;
    else {
      const at = line.indexOf(":");
      if (at > 0) out[`${section}.${line.slice(0, at).trim().toLowerCase()}`] ??= line.slice(at + 1).trim();
    }
  }
  return out;
}

const colour = (value: string | undefined): string | null => {
  const parts = value?.split(",").map((part) => Number(part.trim()));
  return parts && parts.length >= 3 && parts.slice(0, 3).every((part) => part >= 0 && part <= 255) ? `rgb(${parts.slice(0, 3).join(",")})` : null;
};

export async function skinFromOsk(bytes: ArrayBuffer, name: string, author = ""): Promise<Skin> {
  const zip = new Zip(new Uint8Array(bytes));
  // Some skins are zipped with their folder: everything is read from where skin.ini (or the circles) is.
  const lower = zip.entries.map((entry) => ({ entry, path: entry.name.toLowerCase() }));
  const anchor = lower.filter((item) => /(^|\/)(skin\.ini|hitcircle(@2x)?\.png)$/.test(item.path)).sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
  if (!anchor) throw new Error("skin");
  const root = anchor.path.slice(0, anchor.path.lastIndexOf("/") + 1);
  const files = new Map(lower.filter((item) => item.path.startsWith(root)).map((item) => [item.path.slice(root.length), item.entry]));

  const iniFile = files.get("skin.ini");
  const ini = iniFile ? readIni(new TextDecoder().decode(await zip.read(iniFile))) : {};

  const picture = async (file: string): Promise<Sprite | null> => {
    for (const [suffix, k] of [["@2x.png", 0.5], [".png", 1], ["@2x.jpg", 0.5], [".jpg", 1]] as const) {
      const entry = files.get(file + suffix);
      if (!entry) continue;
      try {
        const image = await createImageBitmap(new Blob([await zip.read(entry)]));
        if (image.width > MAX_SIDE || image.height > MAX_SIDE) return null;
        return { image, w: image.width * k, h: image.height * k };
      } catch {
        // A broken picture: the plain version, if the skin has one.
      }
    }
    return null;
  };
  const exists = (file: string) => [".png", "@2x.png", ".jpg", "@2x.jpg"].some((suffix) => files.has(file + suffix));

  const sprites: Record<string, Sprite[]> = {};
  const frames = async (key: string, file: string, dash = "-") => {
    const list: Sprite[] = [];
    for (let i = 0; i < MAX_FRAMES && exists(`${file}${dash}${i}`); i++) {
      const one = await picture(`${file}${dash}${i}`);
      if (one) list.push(one);
    }
    if (list.length === 0) {
      const one = await picture(file);
      if (one) list.push(one);
    }
    if (list.length) sprites[key] = list;
  };
  const single = async (key: string, file: string) => {
    const one = await picture(file);
    if (one) sprites[key] = [one];
  };
  const font = (key: string, fallback: string) => (ini[`fonts.${key}`] || fallback).toLowerCase().replace(/\\/g, "/");
  const circleFont = font("hitcircleprefix", "default");
  const scoreFont = font("scoreprefix", "score");
  const comboFont = font("comboprefix", "score");
  await Promise.all([
    ...WANTED.map(([name, animated]) => (animated ? frames(name, name.toLowerCase()) : single(name, name.toLowerCase()))),
    frames("sliderb", "sliderb", ""),
    ...Array.from({ length: 10 }, (_, i) => single(`default-${i}`, `${circleFont}-${i}`)),
    ...Array.from({ length: 10 }, (_, i) => single(`score-${i}`, `${scoreFont}-${i}`)),
    ...Array.from({ length: 10 }, (_, i) => single(`combo-${i}`, `${comboFont}-${i}`)),
    single("score-dot", `${scoreFont}-dot`),
    single("score-comma", `${scoreFont}-comma`),
    single("score-percent", `${scoreFont}-percent`),
    single("score-x", `${scoreFont}-x`),
    single("combo-x", `${comboFont}-x`),
    // On the results screen osu! shows the still picture, even when the skin animates it.
    ...STILL.map((name) => single(`still-${name}`, name)),
  ]);
  for (const name of STILL) sprites[`still-${name}`] ??= sprites[name]?.slice(0, 1) ?? [];
  // A font of its own that leaves a sign out: osu! writes nothing there.
  for (const [key, file, plain] of [["score", scoreFont, "score"], ["combo", comboFont, "score"]] as const) {
    if (file !== plain && sprites[`${key}-0`]) for (const sign of ["x", "dot", "comma", "percent"]) if (sign === "x" || key === "score") sprites[`${key}-${sign}`] ??= nothing();
  }

  const own = await loadSkin();
  // A sound the skin leaves out is taken from the site's skin; an empty file means "no sound".
  const sounds: Record<string, ArrayBuffer> = { ...own.sounds };
  await Promise.all(
    [...SETS.flatMap((set) => HITS.map((hit) => `${set}-${hit}`)), "combobreak"].map(async (sound) => {
      const entry = [".wav", ".ogg", ".mp3"].map((suffix) => files.get(sound + suffix)).find(Boolean);
      if (!entry) return;
      try {
        sounds[sound] = (await zip.read(entry)).buffer;
      } catch {
        // Keeps the site's own sound.
      }
    }),
  );

  const colours = Array.from({ length: 8 }, (_, i) => colour(ini[`colours.combo${i + 1}`])).filter((item): item is string => item != null);
  const number = (key: string, fallback: number) => {
    const value = Number(ini[key]);
    return ini[key] != null && Number.isFinite(value) ? value : fallback;
  };
  return complete({
    name: name || ini["general.name"] || "?",
    author: author || ini["general.author"] || "",
    sprites,
    sounds,
    // Combo1 is the second colour osu! uses: the first note takes the last of the list.
    colours: colours.length ? [...colours.slice(1), colours[0]!] : ["rgb(255,192,0)", "rgb(0,202,0)", "rgb(18,124,255)", "rgb(242,24,57)"],
    sliderBorder: colour(ini["colours.sliderborder"]) ?? "rgb(255,255,255)",
    sliderTrack: colour(ini["colours.slidertrackoverride"]),
    hitCircleOverlap: number("fonts.hitcircleoverlap", -2),
    scoreOverlap: number("fonts.scoreoverlap", 0),
    comboOverlap: number("fonts.combooverlap", 0),
    overlayAboveNumber: (ini["general.hitcircleoverlayabovenumber"] ?? ini["general.hitcircleoverlayabovenumer"] ?? "1") !== "0",
    cursorCentre: ini["general.cursorcentre"] !== "0",
    cursorRotate: ini["general.cursorrotate"] !== "0",
    cursorExpand: ini["general.cursorexpand"] !== "0",
    tintBall: ini["general.allowsliderballtint"] === "1",
    ballFlip: ini["general.sliderballflip"] !== "0",
    ballColour: colour(ini["colours.sliderball"]),
    spinnerColour: colour(ini["colours.spinnerbackground"]) ?? "rgb(100,100,100)",
    framerate: number("general.animationframerate", -1) > 0 ? number("general.animationframerate", -1) : null,
    // No skin.ini: the newest rules. A skin.ini that says nothing: the oldest.
    version: !iniFile || ini["general.version"] === "latest" ? 2.7 : number("general.version", 1),
    keyText: colour(ini["colours.inputoverlaytext"]) ?? "rgb(0,0,0)",
  });
}

/* ---------- what a skin leaves out ---------- */

function drawn(size: number, draw: (g: CanvasRenderingContext2D, middle: number) => void, wide = size): Sprite[] {
  const canvas = document.createElement("canvas");
  canvas.width = wide * 2;
  canvas.height = size * 2;
  const g = canvas.getContext("2d");
  if (g) {
    g.scale(2, 2);
    draw(g, size / 2);
  }
  return [{ image: canvas, w: wide, h: size }];
}

const ring = (g: CanvasRenderingContext2D, middle: number, radius: number, width: number, style: string) => {
  g.beginPath();
  g.arc(middle, middle, radius, 0, Math.PI * 2);
  g.lineWidth = width;
  g.strokeStyle = style;
  g.stroke();
};

const disc = (g: CanvasRenderingContext2D, middle: number, radius: number, style: string) => {
  g.beginPath();
  g.arc(middle, middle, radius, 0, Math.PI * 2);
  g.fillStyle = style;
  g.fill();
};

const letter = (text: string, size: number, wide: number, style = "#fff", weight = 800) =>
  drawn(
    size,
    (g) => {
      g.font = `${weight} ${size * 0.86}px Inter, system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = style;
      g.fillText(text, wide / 2, size * 0.54);
    },
    wide,
  );

/** A picture that shows nothing. */
const nothing = (): Sprite[] => [{ image: drawn(1, () => undefined)[0]!.image, w: 0, h: 0 }];

/** Small figures with a soft shadow, for the judgements of the site's skin. */
const small = (text: string, style: string, k = 1) =>
  drawn(
    40 * k,
    (g) => {
      g.scale(k, k);
      g.font = "700 25px Inter, system-ui, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.shadowColor = "rgba(0,0,0,.75)";
      g.shadowBlur = 8;
      g.fillStyle = style;
      g.fillText(text, 36, 21);
    },
    72 * k,
  );

/** A sign drawn as an outline, on the line of 35-pixel digits. */
const sign = (text: string, wide: number, size: number) =>
  drawn(
    35,
    (g) => {
      g.font = `700 ${size}px Inter, system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      g.lineJoin = "round";
      g.lineWidth = 3.4;
      g.strokeStyle = "#fff";
      g.strokeText(text, wide / 2, 31.5);
      g.fillStyle = "#1c1c1c";
      g.fillText(text, wide / 2, 31.5);
    },
    wide,
  );

const cross = (k = 1) =>
  drawn(56 * k, (g) => {
    const m = 28;
    g.scale(k, k);
    g.shadowColor = "rgba(0,0,0,.75)";
    g.shadowBlur = 8;
    g.strokeStyle = "#ff5262";
    g.lineWidth = 5;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(m - 11, m - 11);
    g.lineTo(m + 11, m + 11);
    g.moveTo(m + 11, m - 11);
    g.lineTo(m - 11, m + 11);
    g.stroke();
  });

/** Dots that light up one after the other between two notes. */
const steps = (): Sprite[] =>
  Array.from({ length: 10 }, (_, i) =>
    drawn(
      16,
      (g) => {
        g.globalAlpha = Math.min(1, i / 4) * (i > 7 ? 0.6 : 1);
        g.fillStyle = "rgba(255,255,255,.8)";
        g.beginPath();
        g.roundRect(4, 6.8, 20, 2.4, 1.2);
        g.fill();
      },
      28,
    ),
  ).flat();

/** Plain shapes for the pictures a skin does not have (osu! would take them from its default skin). */
function complete(skin: Skin): Skin {
  const { sprites } = skin;
  const need = (name: string, make: () => Sprite[]) => {
    if (!sprites[name]?.length) sprites[name] = make();
  };
  if (!sprites.hitcircle) sprites.hitcircleoverlay ??= drawn(128, (g, m) => ring(g, m, 56, 5, "#fff"));
  need("followpoint", steps);
  need("hitcircle", () => drawn(128, (g, m) => disc(g, m, 57, "#e9e9e9")));
  need("hitcircleoverlay", () => drawn(128, () => undefined));
  need("approachcircle", () => drawn(128, (g, m) => ring(g, m, 60, 4, "#fff")));
  need("reversearrow", () =>
    drawn(128, (g, m) => {
      g.beginPath();
      g.moveTo(m - 18, m - 26);
      g.lineTo(m + 14, m);
      g.lineTo(m - 18, m + 26);
      g.lineWidth = 11;
      g.lineJoin = "round";
      g.lineCap = "round";
      g.strokeStyle = "#fff";
      g.stroke();
    }),
  );
  need("sliderb", () => drawn(128, (g, m) => ring(g, m, 50, 8, "#fff")));
  need("sliderfollowcircle", () => drawn(256, (g, m) => ring(g, m, 118, 6, "rgba(255,255,255,.75)")));
  need("sliderscorepoint", () => drawn(16, (g, m) => disc(g, m, 6, "#fff")));
  if (!sprites.cursor) {
    sprites.cursor = drawn(56, (g, m) => {
      disc(g, m, 24, "rgba(255,102,171,.35)");
      disc(g, m, 13, "#fff");
    });
    sprites.cursortrail ??= drawn(20, (g, m) => disc(g, m, 7, "rgba(255,142,196,.8)"));
  }
  if (!sprites["spinner-circle"] && !sprites["spinner-bottom"] && !sprites["spinner-top"]) {
    sprites["spinner-circle"] = drawn(512, (g, m) => {
      ring(g, m, 240, 6, "rgba(255,255,255,.7)");
      for (let i = 0; i < 6; i++) {
        g.save();
        g.translate(m, m);
        g.rotate((i * Math.PI) / 3);
        g.fillStyle = "rgba(255,255,255,.35)";
        g.fillRect(-3, 40, 6, 150);
        g.restore();
      }
      disc(g, m, 12, "#fff");
    });
  }
  need("spinner-approachcircle", () => drawn(384, (g, m) => ring(g, m, 186, 5, "#fff")));
  need("hit0", () => letter("×", 92, 92, "#ff4d5e", 900));
  need("hit50", () => letter("50", 44, 70, "#ffcc4d"));
  need("hit100", () => letter("100", 44, 90, "#7be36b"));
  need("hit300", () => letter("300", 44, 90, "#66ccff"));
  for (let i = 0; i < 10; i++) {
    need(`default-${i}`, () => letter(String(i), 52, 34));
    need(`score-${i}`, () => letter(String(i), 46, 29));
    need(`combo-${i}`, () => sprites[`score-${i}`]!);
  }
  need("score-dot", () => letter(".", 46, 14));
  need("score-comma", () => letter(",", 46, 14));
  need("score-percent", () => letter("%", 46, 42));
  need("combo-x", () => letter("x", 46, 28));
  need("score-x", () => sprites["combo-x"]!);
  for (const name of STILL) if (!sprites[`still-${name}`]?.length) sprites[`still-${name}`] = sprites[name]?.slice(-1) ?? nothing();
  return skin;
}

const tints = new WeakMap<Skin, Map<string, Sprite>>();

/** A copy of a sprite multiplied by a colour, as osu! tints hit circles with the combo colour. */
export function tinted(skin: Skin, name: string, tint: string, frame = 0): Sprite | undefined {
  const list = skin.sprites[name];
  const source = list?.[frame % list.length];
  if (!source || source.w < 1 || source.h < 1) return source;
  let known = tints.get(skin);
  if (!known) tints.set(skin, (known = new Map()));
  const key = `${name}|${frame}|${tint}`;
  const kept = known.get(key);
  if (kept) return kept;
  const canvas = document.createElement("canvas");
  const { width, height } = source.image as HTMLCanvasElement;
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  if (!g) return source;
  g.drawImage(source.image, 0, 0);
  // Pixel by pixel: the canvas's own "multiply" paints the plain colour wherever the picture is
  // see-through, which makes the dark, half-transparent circles of many skins bright.
  const [r, green, b] = (tint.match(/\d+/g) ?? ["255", "255", "255"]).map((part) => Number(part) / 255) as [number, number, number];
  const pixels = g.getImageData(0, 0, width, height);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i]! * r;
    data[i + 1] = data[i + 1]! * green;
    data[i + 2] = data[i + 2]! * b;
  }
  g.putImageData(pixels, 0, 0);
  const made = { image: canvas, w: source.w, h: source.h };
  known.set(key, made);
  return made;
}
