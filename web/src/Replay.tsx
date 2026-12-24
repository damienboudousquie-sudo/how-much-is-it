import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "./i18n";
import { navigate, REPLAY_PATH } from "./route";

/** Drop a .osr anywhere on the site: it opens in the Replay page. */

const EVENT = "hmi:replay";
let waiting: File | null = null;

export function openReplay(file: File): void {
  waiting = file;
  navigate(REPLAY_PATH);
  window.dispatchEvent(new Event(EVENT));
}

/** Calls back with each file given to openReplay, the one given before the page was there included. */
export function onReplayFile(callback: (file: File) => void): () => void {
  const take = () => {
    const file = waiting;
    waiting = null;
    if (file) callback(file);
  };
  take();
  window.addEventListener(EVENT, take);
  return () => window.removeEventListener(EVENT, take);
}

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

export function ReplayDrop() {
  const { t } = useI18n();
  const [over, setOver] = useState(false);
  const depth = useRef(0);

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
      if (file) openReplay(file);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", hold);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", hold);
      window.removeEventListener("drop", drop);
    };
  }, []);

  if (!over) return null;
  return createPortal(
    <div className="drop-shade">
      <p>{t.replayDrop}</p>
    </div>,
    document.body,
  );
}
