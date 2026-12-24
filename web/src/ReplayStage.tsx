import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { fetchLivePp } from "./api";
import { stopPreview } from "./audioPreview";
import { formatAccuracy, formatPp } from "./format";
import { fill, useI18n } from "./i18n";
import { OsuLoader } from "./OsuLoader";
import { readReplay, replayFrames, type ReplayFile } from "./osr";
import type { PlayerStatus } from "./player/engine";
import { parseOsu } from "./player/osuFile";
import { ReplayPlayer } from "./player/replayPlayer";
import type { ReplaySettings } from "./player/settings";
import { loadSkin, type Skin } from "./player/skin";
import { getSkin, type SkinChoice } from "./player/skins";
import type { SavedReplay } from "./player/store";
import { SpeedMenu } from "./SpeedMenu";
import { VolumeSlider } from "./VolumeSlider";
import { readJson, writeJson } from "./storage";

const VOLUME_KEY = "osu-pp-lookup:player-volume";
const MODE_NUMBERS: Record<string, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 };

const clockText = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** SS, S, A… as osu!stable gives them. */
function gradeOf(file: ReplayFile): string {
  const total = file.n300 + file.n100 + file.n50 + file.misses + (file.mode === "mania" ? file.geki + file.katu : 0) + (file.mode === "catch" ? file.katu : 0);
  if (file.mode === "mania" || file.mode === "catch") return "";
  const great = total ? file.n300 / total : 0;
  if (great === 1) return "SS";
  if (great > 0.9 && file.n50 / total <= 0.01 && file.misses === 0) return "S";
  if ((great > 0.8 && file.misses === 0) || great > 0.9) return "A";
  if ((great > 0.7 && file.misses === 0) || great > 0.8) return "B";
  return great > 0.6 ? "C" : "D";
}

export function ReplayStage(props: { replay: SavedReplay; skin: SkinChoice; settings: ReplaySettings }) {
  const { t } = useI18n();
  const { replay, settings } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fillBar = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const player = useRef<ReplayPlayer | null>(null);
  const [file] = useState<ReplayFile | null>(() => {
    try {
      return readReplay(replay.bytes);
    } catch {
      return null;
    }
  });
  const [state, setState] = useState<"loading" | "ready" | "error" | "empty">("loading");
  const [music, setMusic] = useState<"loading" | "on" | "silent">("loading");
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [volume, setVolume] = useState(() => Math.max(0, Math.min(1, Number(readJson<unknown>(VOLUME_KEY, 0.6)) || 0)));
  const [speed, setSpeed] = useState(1);
  const [full, setFull] = useState(false);
  const [marks, setMarks] = useState<{ at: number; miss: boolean }[]>([]);
  const [skinShare, setSkinShare] = useState<number | null>(null);
  const [skinBad, setSkinBad] = useState(false);
  const [plain, setPlain] = useState(false);
  const skins = useRef<{ now: Skin; own: Skin } | null>(null);
  /** A song that could not start by itself. */
  const waiting = useRef<string | null>(null);
  const latest = useRef(settings);
  latest.current = settings;

  // The player: once per replay. Skin and settings change while it plays.
  useEffect(() => {
    if (!file) return setState("error");
    let alive = true;
    let song: string | null = null;
    const cancel = new AbortController();
    const frames = (() => {
      try {
        return replayFrames(file);
      } catch {
        return [];
      }
    })();
    if (frames.length === 0) return setState("empty");
    stopPreview();
    const onStatus = (status: PlayerStatus) => {
      const span = status.duration - status.start || 1;
      if (fillBar.current) fillBar.current.style.width = `${Math.max(0, Math.min(100, ((status.time - status.start) / span) * 100))}%`;
      if (clock.current) clock.current.textContent = `${clockText(status.time)} / ${clockText(status.duration)}`;
      setPlaying((value) => (value === status.playing ? value : status.playing));
      if (status.playing) setEnded(false);
    };
    const start = async () => {
      const [text, own] = await Promise.all([
        fetch(`/api/osu/${replay.beatmapId}`, { signal: cancel.signal }).then((response) => {
          if (!response.ok) throw new Error(String(response.status));
          return response.text();
        }),
        loadSkin(),
      ]);
      let now = own;
      try {
        now = await getSkin(props.skin, setSkinShare, cancel.signal);
      } catch {
        if (alive) setSkinBad(true);
      }
      setSkinShare(null);
      if (!alive || !canvas.current) return;
      const map = parseOsu(text);
      if (map.objects.length === 0 || map.mode !== MODE_NUMBERS[file.mode]) throw new Error("map");
      skins.current = { now, own };
      const names = file.mods;
      const p = new ReplayPlayer(
        canvas.current,
        map,
        now,
        { frames, life: file.life, lazer: file.lazer, modNames: names, totals: file, player: replay.player, playedAt: replay.playedAt, pp: replay.pp, accuracy: replay.accuracy, maxCombo: replay.maxCombo },
        {
          rate: file.rate ?? (names.includes("DT") || names.includes("NC") ? 1.5 : names.includes("HT") || names.includes("DC") ? 0.75 : 1),
          hr: names.includes("HR"),
          ez: names.includes("EZ"),
          hd: names.includes("HD"),
          nc: names.includes("NC") || names.includes("DC"),
        },
        latest.current,
        onStatus,
        () => alive && setEnded(true),
      );
      player.current = p;
      p.setSkin(now, latest.current.skinSounds ? now : own);
      p.setVolume(volume);
      setMarks(p.missMarks);
      setState("ready");
      if (file.mode === "osu") {
        const { judged } = p;
        fetchLivePp({
          checksum: file.checksum,
          mode: file.mode,
          mods: file.mods,
          lazer: file.lazer,
          ...(file.rate ? { rate: file.rate } : {}),
          marks: judged.marks,
          combos: judged.combos,
          ...(file.lazer ? { ends: judged.ends, ticks: judged.ticks } : {}),
        })
          .then((curve) => alive && p.setLive(curve, replay.pp))
          .catch(() => undefined);
      }
      p.unlockAudio();
      try {
        const response = await fetch(`/api/audio/${replay.beatmapId}${replay.setId != null ? `?s=${replay.setId}` : ""}`, { signal: cancel.signal });
        if (!response.ok) throw new Error(String(response.status));
        song = URL.createObjectURL(await response.blob());
        if (!alive) return URL.revokeObjectURL(song);
        if (await p.playMusic(song, true)) return setMusic("on");
        // The browser wants a click first: the play button starts it.
        if (alive) setMusic("on");
        waiting.current = song;
      } catch {
        if (!alive) return;
        setMusic("silent");
        p.playSilent();
      }
    };
    start().catch(() => alive && setState("error"));
    return () => {
      alive = false;
      cancel.abort();
      player.current?.destroy();
      player.current = null;
      if (song) URL.revokeObjectURL(song);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay.id]);

  // Another skin.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const cancel = new AbortController();
    setSkinBad(false);
    setSkinShare(0);
    getSkin(props.skin, (share) => !cancel.signal.aborted && setSkinShare(share), cancel.signal)
      .then((next) => {
        if (cancel.signal.aborted || !skins.current) return;
        skins.current.now = next;
        player.current?.setSkin(next, latest.current.skinSounds ? next : skins.current.own);
      })
      .catch(() => !cancel.signal.aborted && setSkinBad(true))
      .finally(() => !cancel.signal.aborted && setSkinShare(null));
    return () => cancel.abort();
  }, [props.skin]);

  useEffect(() => {
    player.current?.setSettings(settings);
    if (skins.current) player.current?.setSkin(skins.current.now, settings.skinSounds ? skins.current.now : skins.current.own);
  }, [settings]);

  const toggle = () => {
    const p = player.current;
    if (!p || state !== "ready" || music === "loading") return;
    p.unlockAudio();
    if (p.togglePlay()) return;
    if (waiting.current) void p.playMusic(waiting.current, true).then((ok) => ok && (waiting.current = null));
  };
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void box.current?.requestFullscreen?.().catch(() => undefined);
  };
  const jump = (by: number) => {
    const p = player.current;
    if (!p || !bar.current) return;
    const span = p.span;
    p.seek((p.time + by - span.start) / (span.end - span.start || 1));
  };

  const act = useRef({ toggle, toggleFull, jump });
  act.current = { toggle, toggleFull, jump };
  useEffect(() => {
    const update = () => setFull(document.fullscreenElement != null && document.fullscreenElement === box.current);
    const key = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || (event.target as Element).closest?.("input, textarea, select, button, a, [role=dialog]")) return;
      if (event.key === " ") act.current.toggle();
      else if (event.key === "ArrowLeft") act.current.jump(-5000);
      else if (event.key === "ArrowRight") act.current.jump(5000);
      else if (event.key.toLowerCase() === "f") act.current.toggleFull();
      else return;
      event.preventDefault();
    };
    document.addEventListener("fullscreenchange", update);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const seek = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = bar.current?.getBoundingClientRect();
    if (!rect) return;
    const at = (x: number) => player.current?.seek((x - rect.left) / rect.width);
    at(event.clientX);
    const move = (e: PointerEvent) => at(e.clientX);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), { once: true });
  };

  const picture = replay.setId ? `https://assets.ppy.sh/beatmaps/${replay.setId}/covers/${plain ? "cover@2x" : "fullsize"}.jpg` : null;
  const grade = file ? gradeOf(file) : "";
  return (
    <div className={`replay-stage${full ? " full" : ""}`} ref={box} data-testid="replay-stage" data-sure={state === "ready" ? String(player.current?.judged.sure) : undefined}>
      <div className="replay-screen" onClick={toggle} onDoubleClick={toggleFull}>
        {settings.background && picture && <img className="replay-back" src={picture} alt="" style={{ opacity: ended && settings.results && file?.mode === "osu" ? Math.max(0.6, 1 - settings.dim) : 1 - settings.dim }} onError={() => setPlain(true)} />}
        <canvas ref={canvas} />
        {state === "loading" && (
          <div className="replay-over">
            <OsuLoader label={skinShare != null && skinShare > 0 ? fill(t.skinLoading, { pct: Math.round(skinShare * 100) }) : t.playerLoading} />
          </div>
        )}
        {(state === "error" || state === "empty") && <p className="replay-over">{state === "empty" ? t.replayEmpty : t.playerError}</p>}
        {state === "ready" && (music === "loading" || skinShare != null) && (
          <p className="replay-chip">
            <span className="spinner" aria-hidden="true" /> {skinShare != null ? fill(t.skinLoading, { pct: Math.round(skinShare * 100) }) : t.playerMusicLoading}
          </p>
        )}
        {skinBad && <p className="replay-chip is-bad">{t.skinError}</p>}
        {ended && settings.results && file?.mode === "osu" && (
          <button
            type="button"
            className="button replay-again"
            onClick={(event) => {
              event.stopPropagation();
              player.current?.replay();
            }}
          >
            {t.replayAgain}
          </button>
        )}
        {ended && settings.results && file && file.mode !== "osu" && (
          <div className="replay-results" onClick={(event) => event.stopPropagation()}>
            {grade && <strong className={`grade grade-${grade}`}>{grade}</strong>}
            <div>
              <b>{formatPp(replay.pp, 1)}pp</b>
              <span>
                {formatAccuracy(replay.accuracy)} · {replay.combo}/{replay.maxCombo}x
              </span>
              <span className="replay-hits">
                <i className="h300">{file.n300 + (file.mode === "mania" ? file.geki : 0)}</i>
                <i className="h100">{file.n100 + (file.mode === "mania" ? file.katu : 0)}</i>
                {file.mode !== "taiko" && <i className="h50">{file.n50}</i>}
                <i className="h0">{file.misses}</i>
              </span>
            </div>
            <button type="button" className="button" onClick={() => player.current?.replay()}>
              {t.replayAgain}
            </button>
          </div>
        )}
      </div>
      <div className="auto-controls">
        <button type="button" className="auto-play" aria-label={playing ? t.playerPause : t.playerPlay} disabled={state !== "ready" || music === "loading"} onClick={toggle}>
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            {playing ? <path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor" /> : <path d="M7.5 5.5v13l11-6.5z" fill="currentColor" />}
          </svg>
        </button>
        <div className="auto-bar" ref={bar} onPointerDown={seek}>
          <div className="auto-fill" ref={fillBar} />
          {marks.map((mark, index) => (
            <i key={index} className={mark.miss ? "miss-mark" : "miss-mark is-break"} style={{ left: `${mark.at * 100}%` }} />
          ))}
        </div>
        <span className="auto-clock" ref={clock}>
          0:00 / 0:00
        </span>
        <SpeedMenu
          value={speed}
          onChange={(value) => {
            setSpeed(value);
            player.current?.setSpeed(value);
          }}
        />
        <VolumeSlider
          value={volume}
          onChange={(value) => {
            setVolume(value);
            player.current?.setVolume(value);
            writeJson(VOLUME_KEY, value);
          }}
        />
        <button type="button" className="replay-full" aria-label={full ? t.exitFullscreen : t.fullscreen} title={full ? t.exitFullscreen : t.fullscreen} onClick={toggleFull}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d={full ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      {music === "silent" && <p className="replay-silent">{t.replaySilent}</p>}
    </div>
  );
}
