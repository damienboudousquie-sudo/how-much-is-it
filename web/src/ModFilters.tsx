import { cycleChoice, FINDER_MODS, type FinderMod, type ModChoice } from "@osu-pp/shared";
import { fill, useI18n } from "./i18n";

export type ModChoices = Record<FinderMod, ModChoice>;

/** Mods that cannot be played together. */
const APART: Partial<Record<FinderMod, FinderMod>> = { EZ: "HR", HR: "EZ", DT: "HT", HT: "DT" };

/**
 * The mods of a search: a click goes from without, to with, to either. `choices` null: nothing
 * chosen; `used` then says which mods the list comes from.
 */
export function ModFilters(props: { choices: ModChoices | null; used?: readonly string[]; onChange: (choices: ModChoices) => void }) {
  const { t } = useI18n();
  const { choices } = props;
  const now = (mod: FinderMod): ModChoice => choices?.[mod] ?? "off";
  const turn = (mod: FinderMod) => {
    const next = Object.fromEntries(FINDER_MODS.map((item) => [item, now(item)])) as ModChoices;
    next[mod] = cycleChoice(now(mod));
    const other = APART[mod];
    // Asked together, these two find nothing: the newest wins.
    if (other && next[mod] === "on" && next[other] === "on") next[other] = "off";
    props.onChange(next);
  };
  return (
    <div className="mod-filters">
      {FINDER_MODS.map((mod) => {
        const choice = choices ? now(mod) : props.used?.includes(mod) ? "any" : "off";
        const label = fill(t.modAria[choice], { mod });
        return (
          <button key={mod} type="button" className={`mod-filter mod-${mod} ${choice}`} aria-label={label} title={label} onClick={() => turn(mod)}>
            <strong>{mod}</strong>
            <small>{t.modState[choice]}</small>
          </button>
        );
      })}
    </div>
  );
}
