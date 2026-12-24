import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReplayResponse } from "@osu-pp/shared";
import { sendReplay } from "./api";
import { ModBadges, StarPill } from "./Badges";
import { formatAccuracy, formatPp } from "./format";
import { fill, useI18n } from "./i18n";
import { ReplayError, readReplay, type ReplayFile } from "./osr";
import { beatmapPath } from "./route";
import { trackEvent } from "./track";

/**
 * Drop a .osr anywhere on the site (or pick one): its pp, and what the same score would give
 * as a full combo. The file is read here; only its judgements are sent.
 */

const EVENT = "hmi:replay";
const MAX_BYTES = 20 * 1024 * 1024;

export function ReplayButton() {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="replay-button" title={t.replayHelp} onClick={() => input.current?.click()}>
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <path d="M12 16V4m0 0L7 9m5-5 5 5M4 20h16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t.replayButton}
      </button>
      <input
        ref={input}
        type="file"
        accept=".osr"
        hidden
        data-testid="replay-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) window.dispatchEvent(new CustomEvent<File>(EVENT, { detail: file }));
        }}
      />
    </>
  );
}

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

export function ReplayDrop() {
  const { t } = useI18n();
  const [over, setOver] = useState(false);
  const [replay, setReplay] = useState<ReplayFile | null>(null);
  const [result, setResult] = useState<ReplayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const depth = useRef(0);
  const turn = useRef(0);

  const close = useCallback(() => {
    turn.current += 1;
    setOpen(false);
  }, []);

  const read = useCallback(
    async (file: File) => {
      const mine = ++turn.current;
      setOpen(true);
      setReplay(null);
      setResult(null);
      setError(null);
      trackEvent("replay_read");
      try {
        if (!/\.osr$/i.test(file.name) || file.size > MAX_BYTES) throw new ReplayError("file");
        const parsed = readReplay(await file.arrayBuffer());
        if (mine !== turn.current) return;
        setReplay(parsed);
        const { player: _player, ...counts } = parsed;
        const answer = await sendReplay(counts);
        if (mine === turn.current) setResult(answer);
      } catch (caught) {
        if (mine !== turn.current) return;
        setError(caught instanceof ReplayError ? (caught.message === "auto" ? t.replayAuto : t.replayBad) : caught instanceof Error ? caught.message : t.searchFailed);
      }
    },
    [t],
  );

  useEffect(() => {
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    };
    const hold = (event: DragEvent) => hasFiles(event) && event.preventDefault();
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth.current = 0;
      setOver(false);
      // The collection window takes its own files.
      if ((event.target as Element | null)?.closest?.("[data-own-drop]")) return;
      const file = event.dataTransfer?.files[0];
      if (file) void read(file);
    };
    const picked = (event: Event) => void read((event as CustomEvent<File>).detail);
    const key = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", hold);
    window.addEventListener("drop", drop);
    window.addEventListener(EVENT, picked);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", hold);
      window.removeEventListener("drop", drop);
      window.removeEventListener(EVENT, picked);
      window.removeEventListener("keydown", key);
    };
  }, [read, close]);

  if (over) {
    return createPortal(
      <div className="drop-shade">
        <p>{t.replayDrop}</p>
      </div>,
      document.body,
    );
  }
  if (!open) return null;
  const lost = result ? result.fc.pp - result.pp : 0;
  return createPortal(
    <div className="modal-shade" onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div className="feedback-dialog replay-dialog" role="dialog" aria-label={t.replayTitle}>
        <div className="feedback-head">
          <h2>{t.replayTitle}</h2>
          <button type="button" className="auto-close" aria-label="×" onClick={close}>
            ×
          </button>
        </div>
        {error ? (
          <p className="feedback-error">{error}</p>
        ) : !result ? (
          <p className="replay-wait">
            <span className="spinner" aria-hidden="true" /> {replay ? fill(t.replayReading, { player: replay.player || "?" }) : "…"}
          </p>
        ) : (
          <>
            <div className="replay-map" style={result.meta.cover ? { backgroundImage: `linear-gradient(rgba(20,16,18,.55), rgba(20,16,18,.92)), url(${result.meta.cover})` } : undefined}>
              <strong>{result.meta.title}</strong>
              <span>
                {result.meta.artist} · [{result.meta.version}]
              </span>
              <span className="choke-tags">
                <StarPill stars={result.stats.stars} />
                <ModBadges mods={result.mods} nm={t.nm} />
                {replay?.player && <span>{replay.player}</span>}
              </span>
            </div>
            <div className="replay-figures">
              <div>
                <span className="pcard-label">{t.replayScore}</span>
                <b data-testid="replay-pp">{formatPp(result.pp, 1)}pp</b>
                <span>
                  {formatAccuracy(result.accuracy)} · {result.combo}/{result.stats.maxCombo}x · {result.misses} miss
                </span>
              </div>
              <div className="is-fc">
                <span className="pcard-label">{t.replayFc}</span>
                <b>{formatPp(result.fc.pp, 1)}pp</b>
                <span>
                  {formatAccuracy(result.fc.accuracy)}{lost >= 0.05 ? ` · +${formatPp(lost, 1)}pp` : ""}
                </span>
              </div>
              <div>
                <span className="pcard-label">SS</span>
                <b>{formatPp(result.ss, 1)}pp</b>
                <span>100 %</span>
              </div>
            </div>
            {result.meta.status !== "ranked" && result.meta.status !== "approved" && <p className="notice warn">{t.profileLoved}</p>}
            {replay?.lazer && <p className="help">{t.replayLazer}</p>}
            <a className="button" href={beatmapPath(result.meta.beatmapId)} onClick={close}>
              {t.replayOpen}
            </a>
          </>
        )}
        <p className="help">{t.replayPrivate}</p>
      </div>
    </div>,
    document.body,
  );
}
