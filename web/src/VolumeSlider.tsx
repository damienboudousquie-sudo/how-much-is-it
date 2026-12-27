import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { follow } from "./drag";

/** A clean volume control: speaker icon (click to mute) and a thin bar you drag or click. */
export function VolumeSlider(props: { value: number; onChange: (value: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState(0.6);
  const value = Math.max(0, Math.min(1, props.value));

  const setFrom = (x: number) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect) return;
    props.onChange(Math.round(Math.max(0, Math.min(1, (x - rect.left) / rect.width)) * 100) / 100);
  };

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    setFrom(event.clientX);
    follow((e) => setFrom(e.clientX));
  };

  const toggleMute = () => {
    if (value > 0) {
      setBefore(value);
      props.onChange(0);
    } else props.onChange(before || 0.6);
  };

  return (
    <div className="volume">
      <button type="button" className="volume-icon" aria-label="Volume" onClick={toggleMute}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="currentColor" />
          {value > 0 && <path d="M15 9.5a3.5 3.5 0 0 1 0 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
          {value > 0.5 && <path d="M17.5 7a7 7 0 0 1 0 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
          {value === 0 && <path d="M15.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
        </svg>
      </button>
      <div
        className="volume-track"
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Volume"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        onPointerDown={down}
        onKeyDown={(event) => {
          const step = event.key === "ArrowRight" || event.key === "ArrowUp" ? 0.05 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -0.05 : 0;
          if (!step) return;
          // The page must not scroll, nor the replay jump, at the same time.
          event.preventDefault();
          event.stopPropagation();
          props.onChange(Math.round(Math.max(0, Math.min(1, value + step)) * 100) / 100);
        }}
      >
        <div className="volume-fill" style={{ width: `${value * 100}%` }} />
        <div className="volume-knob" style={{ left: `${value * 100}%` }} />
      </div>
    </div>
  );
}
