import { useEffect, useRef, useState } from "react";
import { formatDay, LAST_UPDATE } from "./day";
import { useI18n } from "./i18n";
import { CHANGELOG_PATH, LEGAL_PATH } from "./route";
import { trackEvent } from "./track";

/** A small "?" in the top-right corner: how the pp are computed and the last update, on hover or tap. */
export function InfoButton() {
  const { t, lang } = useI18n();
  const [pinned, setPinned] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pinned) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setPinned(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setPinned(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [pinned]);

  return (
    <div className={pinned ? "info open" : "info"} ref={box}>
      <button type="button" className="info-button" aria-label={t.infoLabel} aria-expanded={pinned} onClick={() => setPinned((value) => !value)}>
        {/* Drawn, not typed: a "?" character sits differently in each font. */}
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d="M8.8 8.6a3.3 3.3 0 0 1 6.4 1.1c0 2.2-3.2 2.6-3.2 4.8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="12" cy="18.6" r="1.45" fill="currentColor" />
        </svg>
      </button>
      <div className="info-card" role="tooltip">
        <p>{t.footer}</p>
        <p>{t.ppDisclaimer}</p>
        <p className="info-legal">
          {t.unofficial}{" "}
          <a href={LEGAL_PATH} onClick={() => setPinned(false)}>
            {t.legalLink}
          </a>
        </p>
        <p className="info-legal">
          {t.updatedOn}{" "}
          <a
            href={CHANGELOG_PATH}
            title={t.changelogTitle}
            onClick={() => {
              setPinned(false);
              trackEvent("changelog_open");
            }}
          >
            {formatDay(LAST_UPDATE, lang)}
          </a>
        </p>
      </div>
    </div>
  );
}
