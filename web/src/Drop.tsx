import { useState, type ReactNode } from "react";
import type { DiscoverHit } from "@osu-pp/shared";
import { useAccount } from "./account";
import { fill, useI18n } from "./i18n";
import { pinSource } from "./Marks";
import { trackEvent } from "./track";

/** "Not for me": the map goes at once and is never suggested again, with a way back for a slip of the finger. */
export function useDrop(): { drop(hit: DiscoverHit): void; toast: ReactNode } {
  const { t } = useI18n();
  const account = useAccount();
  const [dropped, setDropped] = useState<DiscoverHit | null>(null);
  const drop = (hit: DiscoverHit) => {
    // On a map already put away, the cross takes it back.
    if (account.markOf(hit.beatmapId) === "no") return account.setMark(hit.beatmapId, null);
    trackEvent("pin_no");
    account.setMark(hit.beatmapId, "no", pinSource(hit));
    setDropped(hit);
  };
  const toast = dropped && account.markOf(dropped.beatmapId) === "no" && (
    <div className="toast" role="status">
      <span>{fill(t.dropped, { title: dropped.title })}</span>
      <button
        type="button"
        onClick={() => {
          account.setMark(dropped.beatmapId, null);
          setDropped(null);
        }}
      >
        {t.undo}
      </button>
      <button type="button" className="toast-close" aria-label="×" onClick={() => setDropped(null)}>
        ×
      </button>
    </div>
  );
  return { drop, toast };
}
