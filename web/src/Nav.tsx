import { useEffect, useRef } from "react";
import { useI18n } from "./i18n";
import { FOR_YOU_PATH, PLAYERS_PATH, POPULAR_PATH, REPLAY_PATH, type AppRoute } from "./route";

/** The main pages, under the header. Scrolls sideways on a phone. */
export function MainNav(props: { page: AppRoute["page"]; home: string }) {
  const { t } = useI18n();
  const items: { path: string; label: string; on: boolean; beta?: boolean }[] = [
    { path: props.home, label: t.navMaps, on: props.page === "maps" },
    { path: POPULAR_PATH, label: t.navPopular, on: props.page === "popular", beta: true },
    { path: FOR_YOU_PATH, label: t.forYou, on: props.page === "foryou", beta: true },
    { path: PLAYERS_PATH, label: t.navPlayers, on: props.page === "players" || props.page === "player" || props.page === "compare" },
    { path: REPLAY_PATH, label: t.navReplay, on: props.page === "replay", beta: true },
  ];
  // On a phone the row is wider than the screen: bring the current page into view, without moving the page itself.
  const row = useRef<HTMLDivElement>(null);
  const current = items.find((item) => item.on)?.path;
  useEffect(() => {
    const list = row.current;
    const link = list?.querySelector<HTMLElement>("a.on");
    if (list && link) list.scrollLeft = link.offsetLeft - list.offsetLeft - (list.clientWidth - link.clientWidth) / 2;
  }, [current, t]);
  return (
    <nav className="main-nav" aria-label={t.navLabel}>
      <div className="main-nav-list" ref={row}>
        {items.map((item) => (
          <a key={item.path} href={item.path} className={item.on ? "on" : undefined} aria-current={item.on ? "page" : undefined}>
            {item.label}
            {item.beta && <span className="beta-badge">{t.experimental}</span>}
          </a>
        ))}
      </div>
    </nav>
  );
}
