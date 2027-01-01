import { useMemo, type ReactNode } from "react";
import { STATS_DEPTHS, STATS_LENGTHS, type MonitorAlert, type StatsList } from "@osu-pp/shared";
import { Flag } from "../Flag";
import { useStats } from "./context";

/** What the keys of the lists are called on screen. */
export function useNames() {
  const { w, f, lang } = useStats();
  return useMemo(() => {
    const names = (type: "region" | "language") => {
      try {
        const list = new Intl.DisplayNames([lang], { type });
        return (code: string) => list.of(code) ?? code;
      } catch {
        return (code: string) => code;
      }
    };
    const region = names("region");
    const language = names("language");
    const capital = (text: string) => text.charAt(0).toLocaleUpperCase(lang) + text.slice(1);
    const safe = (read: (code: string) => string, code: string) => {
      try {
        return capital(read(code));
      } catch {
        // Made-up codes are sent too.
        return code;
      }
    };
    const plain: Record<StatsList, (key: string) => string> = {
      countries: (key) => (key === "??" ? w.unknown : safe(region, key)),
      sources: (key) => (key === "direct" ? w.direct : key),
      referrers: (key) => key,
      campaigns: (key) => key,
      pages: (key) => w.pages[key] ?? key,
      langs: (key) => (key === "?" ? w.unknown : safe(language, key)),
      browserLangs: (key) => (key === "?" ? w.unknown : safe(language, key)),
      browsers: (key) => (key === "Other" ? w.other : key),
      systems: (key) => (key === "Other" ? w.other : key),
      devices: (key) => w.devices[key] ?? key,
      screens: (key) => (key === "?" ? w.unknown : `${key} px`),
      events: (key) => w.events[key] ?? key,
      bot: (key) => `/${key}`,
    };
    const shown = (list: StatsList, key: string): ReactNode =>
      list === "countries" ? (
        <>
          {/^[A-Z]{2}$/.test(key) ? <Flag className="mon-flag" code={key} /> : <span className="mon-flag" />}
          {plain.countries(key)}
        </>
      ) : (
        plain[list](key)
      );
    const group = (bounds: readonly number[], index: number, show: (value: number) => string) => {
      const from = bounds[index]!;
      const next = bounds[index + 1];
      return next == null ? `${show(from)} +` : next - from === 1 ? show(from) : `${show(from)} – ${show(next)}`;
    };
    const lengths = STATS_LENGTHS.map((_, index) => group(STATS_LENGTHS, index, f.seconds));
    // Whole pages: "3 – 5", not "3 – 6".
    const depths = STATS_DEPTHS.map((from, index) => {
      const next = STATS_DEPTHS[index + 1];
      return next == null ? `${from} +` : next - from === 1 ? String(from) : `${from} – ${next - 1}`;
    });
    const alert = (one: MonitorAlert): string => {
      switch (one.key) {
        case "errors":
          return w.alerts.errors(f.share(one.value));
        case "slow":
          return w.alerts.slow(f.ms(one.value));
        case "lag":
          return w.alerts.lag(f.ms(one.value));
        case "memory":
          return w.alerts.memory(f.share(one.value));
        case "disk":
          return w.alerts.disk(f.share(one.value));
        case "osu":
          return w.alerts.osu(f.whole(one.value));
        case "host":
          return w.alerts.host(f.share(one.value), one.name ?? "");
      }
    };
    return { plain, shown, lengths, depths, alert };
  }, [w, f, lang]);
}
