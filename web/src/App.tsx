import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import type { DiscoverHit, LookupResponse, MapMeta, Mode, ProfileChoke } from "@osu-pp/shared";
import { fetchHealth, fetchLookup } from "./api";
import { BeatmapView, type MapPreview, type PlayPreset } from "./BeatmapView";
import { Finder } from "./Finder";
import { plainClick } from "./format";
import { OsuLoader } from "./OsuLoader";
import { useI18n } from "./i18n";
import { LangMenu } from "./LangMenu";
import { InfoButton } from "./InfoButton";
import { PreviewDock } from "./PreviewDock";
import { FeedbackInbox, TopLinks } from "./Feedback";
import { trackEvent, trackView } from "./track";
import { AccountButton, LoginError } from "./Marks";
import { MainNav } from "./Nav";
import { PageBoundary } from "./Safety";
import { ReplayDrop } from "./Replay";
import { beatmapPath, FEEDBACK_PATH, FOR_YOU_PATH, LEGAL_PATH, mapsPath, navigate, onNavigate, parseRoute, pathOf, PINNED_PATH, playerPath, PROFILE_PATH, STATS_PATH, TERMS_PATH, type AppRoute } from "./route";
import { SearchBox, type OpenTarget } from "./SearchBox";
import { Triangles } from "./Triangles";
import { readJson, writeJson } from "./storage";

// Pages other than the finder and the map sheet arrive when they are opened.
const ForYou = lazy(() => import("./Recommend").then((module) => ({ default: module.ForYou })));
const ProfilePage = lazy(() => import("./Profile").then((module) => ({ default: module.ProfilePage })));
const PinnedMaps = lazy(() => import("./Pinned").then((module) => ({ default: module.PinnedMaps })));
const ReplayPage = lazy(() => import("./ReplayPage").then((module) => ({ default: module.ReplayPage })));
const RandomPage = lazy(() => import("./Random").then((module) => ({ default: module.RandomPage })));
const FriendsPage = lazy(() => import("./Friends").then((module) => ({ default: module.FriendsPage })));
const PopularPage = lazy(() => import("./Lists").then((module) => ({ default: module.PopularPage })));
const PlayersPage = lazy(() => import("./Players").then((module) => ({ default: module.PlayersPage })));
const PlayerPage = lazy(() => import("./Players").then((module) => ({ default: module.PlayerPage })));
const ComparePage = lazy(() => import("./Players").then((module) => ({ default: module.ComparePage })));
const LegalPage = lazy(() => import("./Legal").then((module) => ({ default: module.LegalPage })));
const TermsPage = lazy(() => import("./Terms").then((module) => ({ default: module.TermsPage })));
const ChangelogPage = lazy(() => import("./Changelog").then((module) => ({ default: module.ChangelogPage })));
const StatsPage = lazy(() => import("./Stats").then((module) => ({ default: module.StatsPage })));

interface RecentMap {
  id: number;
  mode: Mode;
  setId: number | null;
  title: string;
  artist: string;
  version: string;
}

const RECENT_KEY = "osu-pp-lookup:recent";

function readRecent(): RecentMap[] {
  const parsed = readJson<unknown>(RECENT_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is RecentMap => Boolean(item) && typeof (item as RecentMap).id === "number")
    .map((item) => ({ ...item, mode: item.mode ?? "osu", setId: item.setId ?? null }))
    .slice(0, 8);
}

interface Navigation {
  id: number;
  setId?: number | null;
  preset: PlayPreset | null;
  preview: MapPreview | null;
  prefetched: LookupResponse | null;
}

/** Also in index.html and server/src/pages.ts: what search engines and link previews show. */
const HOME_TITLE = "how much is it ? · osu! pp calculator & farm map finder";

/** Pages holding a list, found again where it was left. */
const LISTS = new Set<AppRoute["page"]>(["maps", "pinned", "foryou", "profile", "popular", "player", "compare", "friends", "random"]);

export function App() {
  const { t } = useI18n();
  const [route, setRoute] = useState<AppRoute>(() => parseRoute(window.location));
  const [recent, setRecent] = useState<RecentMap[]>(readRecent);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [discord, setDiscord] = useState<string | null>(null);
  const nav = useRef<Navigation | null>(null);
  const routeRef = useRef(route);
  /** Number of the last mapset asked for: only that one may open a page. */
  const lastSet = useRef(0);
  const fromList = useRef(false);
  /** Where each list was scrolled to when it was left, by address. */
  const scrolls = useRef<Record<string, number>>({});
  /** Where the next page opens. */
  const landing = useRef<number | null>(null);
  const mapsMode = useRef<Mode>(route.page === "maps" ? route.mode : "osu");
  // The finder starts with the first visit of its page, then stays: results and scroll survive.
  const finderSeen = useRef(route.page === "maps");
  routeRef.current = route;

  useEffect(() => {
    // Addresses from before (#/osu/b/123, ?b=123) lead to the same page, under its real address.
    const initial = parseRoute(window.location);
    if (window.location.hash.startsWith("#/") || new URLSearchParams(window.location.search).has("b")) {
      const params = new URLSearchParams(window.location.search);
      params.delete("b");
      window.history.replaceState(null, "", `${pathOf(initial)}${params.size ? `?${params}` : ""}`);
    }

    function onChange() {
      const next = parseRoute(window.location);
      const previous = routeRef.current;
      const [before, after] = [pathOf(previous), pathOf(next)];
      if (before !== after) {
        if (LISTS.has(previous.page)) scrolls.current[before] = window.scrollY;
        if (next.page === "beatmap") fromList.current = LISTS.has(previous.page);
        // Back on a list, where it was left; any other page opens at its top.
        const back = next.page === "maps" ? previous.page !== "maps" : previous.page === "beatmap" && LISTS.has(next.page);
        const top = back ? (scrolls.current[after] ?? 0) : 0;
        if (previous.page !== "maps" || next.page !== "maps") landing.current = top;
        // Until the next page has loaded, the tab must not carry the name of the last one.
        setTitle(null);
      }
      setResolveError(null);
      routeRef.current = next;
      setRoute(next);
    }
    // Scrolling is put back here, once the list is on screen again.
    window.history.scrollRestoration = "manual";
    return onNavigate(onChange);
  }, []);

  // Once the page has changed and before it is seen: it never shows at the place of the last one.
  useLayoutEffect(() => {
    if (landing.current == null) return;
    window.scrollTo(0, landing.current);
    landing.current = null;
  }, [route]);

  // Every plain link to a page of the site opens it without loading everything again.
  useEffect(() => {
    function onClick(event: globalThis.MouseEvent) {
      if (event.defaultPrevented || !plainClick(event)) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download") || link.origin !== window.location.origin) return;
      if (/^\/(api|og|assets)\//.test(link.pathname) || /\.[a-z0-9]{2,5}$/i.test(link.pathname)) return;
      // A place on the page already open: the browser knows how to go there.
      if (link.hash && link.pathname === window.location.pathname) return;
      event.preventDefault();
      navigate(`${link.pathname}${link.search}${link.hash}`);
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // One page view per page shown (the owner's own stats page is not counted).
  const routeKey = pathOf(route);
  useEffect(() => {
    if (route.page !== "stats") trackView(routeKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey]);

  useEffect(() => {
    fetchHealth()
      .then((health) => setDiscord(health.discordInvite))
      .catch(() => undefined);
  }, []);

  const pageTitles: Partial<Record<AppRoute["page"], string>> = {
    popular: t.popularTitle,
    random: "Random",
    friends: t.friendsTitle,
    replay: t.navReplay,
    players: t.playersTitle,
    foryou: t.forYou,
    profile: t.myProfile,
    pinned: t.pinnedMaps,
    changelog: t.changelogTitle,
    legal: t.legalLink,
    privacy: t.legalLink,
    terms: t.termsLink,
    stats: t.stats,
    feedback: t.feedbackInbox,
  };
  const shownTitle = title ?? pageTitles[route.page];
  useEffect(() => {
    document.title = shownTitle ? `${shownTitle} · how much is it ?` : HOME_TITLE;
  }, [shownTitle]);

  // The same functions from one render to the next: the cards of a list are then left alone.
  const open = useCallback((target: OpenTarget, preset: PlayPreset | null = null, prefetched: LookupResponse | null = null, preview: MapPreview | null = null) => {
    nav.current = { id: target.id, setId: target.setId, preset, prefetched, preview };
    const current = routeRef.current;
    // Same map: show it again so that a new preset applies.
    if (current.page === "beatmap" && current.id === target.id) return setRoute({ page: "beatmap", id: target.id });
    navigate(beatmapPath(target.id));
  }, []);

  async function openSet(setId: number) {
    const turn = ++lastSet.current;
    const from = routeRef.current;
    // The visitor may have gone elsewhere meanwhile: they are not pulled back.
    const late = () => turn !== lastSet.current || routeRef.current !== from;
    setResolving(true);
    setResolveError(null);
    try {
      const data = await fetchLookup({ beatmapsetId: setId, mods: [], clockRate: null, accuracy: 100, misses: 0, combo: null });
      if (!late()) open({ id: data.meta.beatmapId, mode: data.meta.mode, setId }, null, data);
    } catch (caught) {
      if (!late()) setResolveError(caught instanceof Error ? caught.message : t.searchFailed);
    } finally {
      if (turn === lastSet.current) setResolving(false);
    }
  }

  const onLoaded = useCallback((meta: MapMeta) => {
    setTitle(`${meta.artist} - ${meta.title} [${meta.version}]`);
    setRecent((current) => {
      const next = [
        { id: meta.beatmapId, mode: meta.mode, setId: meta.beatmapsetId, title: meta.title, artist: meta.artist, version: meta.version },
        ...current.filter((item) => item.id !== meta.beatmapId),
      ].slice(0, 8);
      writeJson(RECENT_KEY, next);
      return next;
    });
  }, []);
  const onPageTitle = useCallback((name: string) => setTitle(name), []);

  const openHit = useCallback((hit: DiscoverHit) => {
    open({ id: hit.beatmapId, mode: hit.mode, setId: hit.beatmapsetId }, { mods: hit.mods }, null, {
      title: hit.title,
      artist: hit.artist,
      version: hit.version,
      creator: hit.creator,
      cover: hit.cover,
      stars: hit.stars,
      pp: hit.pp,
      mods: hit.mods,
    });
  }, [open]);

  const openChoke = useCallback((choke: Pick<ProfileChoke, "beatmapId" | "setId" | "mods">, mode: Mode) => {
    open({ id: choke.beatmapId, mode, setId: choke.setId ?? undefined }, { mods: choke.mods });
  }, [open]);
  const pickMode = useCallback((mode: Mode) => navigate(mapsPath(mode), { replace: true }), []);

  function backToMaps(event: MouseEvent<HTMLAnchorElement>, mode: Mode) {
    if (!plainClick(event)) return;
    event.preventDefault();
    if (fromList.current) window.history.back();
    else navigate(mapsPath(mode));
  }

  const pending = nav.current && route.page === "beatmap" && nav.current.id === route.id ? nav.current : null;
  if (route.page === "maps") {
    mapsMode.current = route.mode;
    finderSeen.current = true;
  }
  const finderMode = mapsMode.current;

  return (
    <div className="app">
      <Triangles />
      <div className="backdrop" aria-hidden="true" />
      <header className="topbar">
        <a className="brand" aria-label="how much is it ?" href={mapsPath(finderMode)} onClick={(event) => route.page === "beatmap" && backToMaps(event, finderMode)}>
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 64 64">
              <circle cx="32" cy="32" r="30" />
              <text x="32" y="32" dy="0.35em" textAnchor="middle">
                how
              </text>
            </svg>
          </span>
          <span className="brand-text">
            much is it <span className="brand-q">?</span>
          </span>
        </a>
        <TopLinks />
        <AccountButton
          onPinned={() => navigate(PINNED_PATH)}
          onFeedback={() => navigate(FEEDBACK_PATH)}
          onForYou={() => navigate(FOR_YOU_PATH)}
          onStats={() => navigate(STATS_PATH)}
          onProfile={() => navigate(PROFILE_PATH)}
        />
        <LangMenu />
        <InfoButton />
      </header>

      <MainNav page={route.page} home={mapsPath(finderMode)} />
      <LoginError />
      <SearchBox
        compact={route.page === "beatmap"}
        busy={resolving}
        onOpen={(target) => open(target)}
        onOpenSet={(setId) => void openSet(setId)}
        onOpenUser={(name, mode) => navigate(`${playerPath(name)}${mode ? `?mode=${mode}` : ""}`)}
      />
      {resolveError && (
        <p className="notice error" role="alert">
          {resolveError}
        </p>
      )}

      <PageBoundary at={routeKey}>
      <Suspense fallback={<div className="page-wait" aria-busy="true"><OsuLoader /></div>}>
        {route.page === "feedback" && <FeedbackInbox />}
        {route.page === "changelog" && <ChangelogPage />}
        {(route.page === "legal" || route.page === "privacy") && <LegalPage />}
        {route.page === "terms" && <TermsPage />}
        {route.page === "stats" && <StatsPage />}
        {route.page === "profile" && <ProfilePage onOpen={openChoke} />}
        {route.page === "foryou" && <ForYou onOpen={openHit} />}
        {route.page === "random" && <RandomPage turn={route} onOpen={openHit} />}
        {route.page === "friends" && <FriendsPage onOpen={openChoke} />}
        {route.page === "popular" && <PopularPage onOpen={openHit} />}
        {route.page === "pinned" && <PinnedMaps onOpen={openHit} />}
        {route.page === "replay" && <ReplayPage />}
        {route.page === "players" && <PlayersPage />}
        {route.page === "player" && <PlayerPage key={route.name} name={route.name} onOpen={openChoke} onTitle={onPageTitle} />}
        {route.page === "compare" && <ComparePage key={`${route.a}|${route.b}`} a={route.a} b={route.b} onTitle={onPageTitle} />}
      </Suspense>
      </PageBoundary>

      {route.page === "maps" && recent.length > 0 && (
        <nav className="recent" aria-label={t.recent}>
          <span className="label">{t.recent}</span>
          <div className="recent-list">
            {recent.map((item) => (
              <a
                key={item.id}
                href={beatmapPath(item.id)}
                onClick={(event) => {
                  if (!plainClick(event)) return;
                  event.preventDefault();
                  open({ id: item.id, mode: item.mode, setId: item.setId });
                }}
              >
                <strong>{item.title}</strong>
                <small>{item.version}</small>
              </a>
            ))}
          </div>
        </nav>
      )}

      {route.page === "beatmap" && (
        <>
          <a className="back" href={mapsPath(finderMode)} onClick={(event) => backToMaps(event, finderMode)}>
            ← {t.backToMaps}
          </a>
          <BeatmapView
            key={`${route.id}:${pending ? "nav" : "url"}:${pending?.preset?.mods.join("") ?? ""}`}
            id={route.id}
            setId={pending?.setId}
            preset={pending?.preset ?? null}
            preview={pending?.preview ?? null}
            prefetched={pending?.prefetched ?? null}
            onOpen={(id, mode, setId) => open({ id, mode, setId })}
            onLoaded={onLoaded}
          />
        </>
      )}

      {/* Kept mounted so results and scroll survive a visit to a map. */}
      {finderSeen.current && (
        <div hidden={route.page !== "maps"}>
          <Finder mode={finderMode} onMode={pickMode} onOpen={openHit} />
        </div>
      )}

      <footer className="site-foot">
        {discord && (
          <a className="foot-discord" href={discord} target="_blank" rel="noreferrer" onClick={() => trackEvent("discord_click")}>
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
              <path d="M4 5h16a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 20 17h-7l-4.5 4v-4H4a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 5Z" fill="currentColor" />
            </svg>
            {t.discordAdd}
          </a>
        )}
        <span>
          {t.unofficialShort} · <a href={LEGAL_PATH}>{t.legalLink}</a> · <a href={TERMS_PATH}>{t.termsLink}</a>
        </span>
      </footer>

      <ReplayDrop />
      <PreviewDock />
    </div>
  );
}
