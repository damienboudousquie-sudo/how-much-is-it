import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fill, useI18n } from "./i18n";
import type { ReplaySettings } from "./player/settings";
import type { SkinChoice } from "./player/skins";
import type { SavedReplay } from "./player/store";
import type { Video, VideoJob } from "./player/video";

const make = async (job: VideoJob): Promise<Video> => (await import("./player/video")).makeVideo(job);

/** The video of a replay being made, then ready to watch and to keep. */
export function ReplayVideo(props: { replay: SavedReplay; skin: SkinChoice; settings: ReplaySettings; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { replay } = props;
  const screen = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState(0);
  const [done, setDone] = useState<(Video & { url: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const words = useRef(t);
  words.current = t;

  useEffect(() => {
    const cancel = new AbortController();
    let url: string | null = null;
    let awake: { release: () => Promise<void> } | null = null;
    let over = false;
    // A phone left alone would switch itself off half-way.
    void navigator.wakeLock
      ?.request("screen")
      .then((lock) => (over || cancel.signal.aborted ? lock.release() : void (awake = lock)))
      .catch(() => undefined);
    make({
      replay,
      skin: props.skin,
      settings: props.settings,
      signal: cancel.signal,
      onProgress: setShare,
      onCanvas: (canvas) => !cancel.signal.aborted && screen.current?.replaceChildren(canvas),
    })
      .then((video) => {
        if (cancel.signal.aborted) return;
        url = URL.createObjectURL(video.blob);
        setDone({ ...video, url });
      })
      .catch((caught: unknown) => {
        if (cancel.signal.aborted) return;
        setError((caught as Error | null)?.name === "NoVideoError" ? words.current.videoNo : words.current.videoError);
      })
      .finally(() => {
        over = true;
        void awake?.release().catch(() => undefined);
      });
    return () => {
      cancel.abort();
      if (url) URL.revokeObjectURL(url);
    };
    // One video per opening, with the skin and settings of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = !done && !error;
  // Leaving the page by mistake would lose the work.
  useEffect(() => {
    if (!busy) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [busy]);
  const { onClose } = props;
  useEffect(() => {
    if (busy) return;
    const key = (event: KeyboardEvent) => event.key === "Escape" && !document.fullscreenElement && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, onClose]);

  const percent = Math.floor(share * 100);
  const size = done ? `${(done.blob.size / 1_000_000).toLocaleString(lang, { maximumFractionDigits: done.blob.size < 1e7 ? 1 : 0 })} ${lang === "fr" ? "Mo" : lang === "ru" ? "МБ" : "MB"}` : "";
  return createPortal(
    <div className="modal-shade" onPointerDown={(event) => !busy && event.target === event.currentTarget && onClose()}>
      <div className="feedback-dialog video-dialog" role="dialog" aria-modal="true" aria-label={fill(t.videoMake, { title: replay.title })} data-testid="replay-video">
        <div className="feedback-head">
          <h2>
            {replay.title} <span>[{replay.version}]</span>
          </h2>
          <button type="button" className="auto-close" aria-label={busy ? t.cancel : "×"} onClick={onClose}>
            ×
          </button>
        </div>
        {error ? (
          <p className="notice error" role="alert">
            {error}
          </p>
        ) : done ? (
          <>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video className="video-screen" src={done.url} controls playsInline />
            <a className="button" href={done.url} download={done.name}>
              {t.videoSave} <small>{size}</small>
            </a>
          </>
        ) : (
          <>
            <div className="video-screen" ref={screen} />
            <div className="video-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t.videoMaking}>
              <i style={{ width: `${share * 100}%` }} />
            </div>
            <div className="video-foot">
              <span>{t.videoMaking}</span>
              <b>{percent} %</b>
              <button type="button" className="ghost small" onClick={onClose}>
                {t.cancel}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
