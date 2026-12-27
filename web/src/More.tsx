import { useI18n } from "./i18n";
import { WorthAhead } from "./Worth";
import type { WorthTarget } from "./worthStore";

/** Shown at once; the rest on request, so that a long list stays light. */
export const PAGE = 40;

export function More(props: { shown: number; total: number; onMore: () => void; maps: readonly WorthTarget[] }) {
  const { t } = useI18n();
  if (props.shown >= props.total) return null;
  return (
    <div className="more">
      <WorthAhead maps={props.maps} shown={props.shown} step={PAGE} />
      <button type="button" className="ghost" onClick={props.onMore}>
        {t.showMore}
      </button>
    </div>
  );
}
