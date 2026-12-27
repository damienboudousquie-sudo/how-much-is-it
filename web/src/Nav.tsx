import type { ReactNode } from "react";
import { askDraw } from "./draw";
import { useFriends, useFriendsWatch } from "./friendsStore";
import { useI18n } from "./i18n";
import { DiceIcon, FriendsIcon, MapsIcon, PlayersIcon, ReplayIcon } from "./Icons";
import { FOR_YOU_PATH, FRIENDS_PATH, PLAYERS_PATH, POPULAR_PATH, RANDOM_PATH, REPLAY_PATH, type AppRoute } from "./route";

type Page = AppRoute["page"];

/** Pages made of a list of maps: one tab in the menu, and a row of their own under it. */
const LISTS: Page[] = ["maps", "foryou", "popular"];

/**
 * The main pages, under the header: five tabs that fit on a phone without scrolling, icon
 * above the name there and beside it on a wide screen. The lists of maps share the first tab;
 * they are one click away in the row under it.
 */
export function MainNav(props: { page: Page; home: string }) {
  const { t } = useI18n();
  const { unread } = useFriends();
  useFriendsWatch();
  const { page } = props;
  const items: { path: string; label: string; icon: ReactNode; on: boolean; badge?: "beta" | "new"; count?: number; onClick?: () => void }[] = [
    { path: props.home, label: t.navMapsTab, icon: <MapsIcon />, on: LISTS.includes(page) },
    { path: RANDOM_PATH, label: "Random", icon: <DiceIcon />, on: page === "random", badge: "new", onClick: askDraw },
    { path: FRIENDS_PATH, label: t.navFriends, icon: <FriendsIcon />, on: page === "friends", badge: "new", count: unread },
    { path: PLAYERS_PATH, label: t.navPlayers, icon: <PlayersIcon />, on: page === "players" || page === "player" || page === "compare" },
    { path: REPLAY_PATH, label: t.navReplay, icon: <ReplayIcon />, on: page === "replay", badge: "beta" },
  ];
  const lists: { path: string; label: string; page: Page; beta?: boolean }[] = [
    { path: props.home, label: t.navFarm, page: "maps" },
    { path: FOR_YOU_PATH, label: t.navForYou, page: "foryou", beta: true },
    { path: POPULAR_PATH, label: t.navPopular, page: "popular", beta: true },
  ];
  return (
    <>
      <nav className="main-nav" aria-label={t.navLabel}>
        {items.map((item) => (
          <a key={item.path} href={item.path} className={item.on ? "on" : undefined} aria-current={item.on ? "page" : undefined} onClick={item.onClick}>
            <span className="nav-icon">
              {item.icon}
              {/* On its own key: the bubble pops again each time the number changes. */}
              {item.count ? (
                <span className="nav-count" key={item.count} aria-hidden="true">
                  {item.count > 99 ? "99+" : item.count}
                </span>
              ) : null}
            </span>
            <span className="nav-label">{item.label}</span>
            {item.badge && !item.count && <span className={item.badge === "new" ? "beta-badge is-new" : "beta-badge"}>{item.badge === "new" ? "New" : t.experimental}</span>}
            {item.count ? <span className="sr-only">({item.count})</span> : null}
          </a>
        ))}
      </nav>
      {LISTS.includes(page) && (
        <nav className="sub-nav" aria-label={t.navLists}>
          {lists.map((item) => (
            <a key={item.path} href={item.path} className={page === item.page ? "on" : undefined} aria-current={page === item.page ? "page" : undefined}>
              {item.label}
              {item.beta && <span className="beta-badge">{t.experimental}</span>}
            </a>
          ))}
        </nav>
      )}
    </>
  );
}
