import { useEffect, useRef, useState } from "react";
import { useI18n } from "./i18n";

const SPEEDS = [1.5, 1.25, 1, 0.75, 0.5, 0.25];

/** Playback speed: a small button that opens the list just above it. */
export function SpeedMenu(props: { value: number; onChange: (speed: number) => void }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const name = (speed: number) => `${speed.toLocaleString(lang)}×`;

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const close = () => {
    setOpen(false);
    box.current?.querySelector("button")?.focus();
  };
  return (
    <div
      className="speed-menu"
      ref={box}
      onKeyDown={(event) => {
        if (!open) return;
        const items = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
        const at = items.indexOf(document.activeElement as HTMLElement);
        if (event.key === "Escape") close();
        else if (event.key === "ArrowDown") items[Math.min(items.length - 1, at + 1)]?.focus();
        else if (event.key === "ArrowUp") items[Math.max(0, at - 1)]?.focus();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <button type="button" className={`speed-button${props.value === 1 ? "" : " is-changed"}`} aria-haspopup="menu" aria-expanded={open} aria-label={`${t.playerSpeed} : ${name(props.value)}`} title={t.playerSpeed} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <path d="M4.2 17.5a9 9 0 1 1 15.6 0M12 14l4-5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="12" cy="14.5" r="1.6" fill="currentColor" />
        </svg>
        {name(props.value)}
      </button>
      {open && (
        <div className="speed-list" role="menu" aria-label={t.playerSpeed} ref={list}>
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              role="menuitemradio"
              aria-checked={speed === props.value}
              onClick={() => {
                props.onChange(speed);
                close();
              }}
            >
              {name(speed)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
