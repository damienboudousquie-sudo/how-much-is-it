import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import type { DiscoverHit, LookupResponse, MapMeta, Mode } from "@osu-pp/shared";
import { fetchLookup } from "./api";
import { BeatmapView, type MapPreview, type PlayPreset } from "./BeatmapView";
import { Finder } from "./Finder";
import { plainClick } from "./format";
import { useI18n } from "./i18n";
import { LangMenu } from "./LangMenu";
import { InfoButton } from "./InfoButton";
import { LegalPage } from "./Legal";
import { PreviewDock } from "./PreviewDock";
import { FeedbackInbox, TopLinks } from "./Feedback";
import { ForYou } from "./Recommend";
import { ProfilePage } from "./Profile";
import { ChangelogPage } from "./Changelog";
import { StatsPage } from "./Stats";
import { trackView } from "./track";
import { AccountButton, LoginError } from "./Marks";
import { beatmapPath, FEEDBACK_PATH, FOR_YOU_PATH, CHANGELOG_PATH, LEGAL_PATH, PROFILE_PATH, STATS_PATH, mapsPath, parseRoute, PINNED_PATH, type AppRoute } from "./route";
import { PinnedMaps } from "./Pinned";
import { SearchBox, type OpenTarget } from "./SearchBox";
import { Triangles } from "./Triangles";
import { readJson, writeJson } from "./storage";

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

/** Also in index.html: what search engines and link previews show. */
const HOME_TITLE = "how much is it ? · osu! pp calculator & farm map finder";

export function App() {
  const { t } = useI18n();
  const [route, setRoute] = useState<AppRoute>(() => parseRoute(window.location.hash, window.location.search));
  // One page view per page shown (the owner's own stats page is not counted).
  const routeKey = route.page === "beatmap" ? `beatmap:${route.id}` : route.page === "maps" ? `maps:${route.mode}` : route.page;
  useEffect(() => {
    if (route.page !== "stats") trackView(window.location.hash || "#/");
  }, [routeKey]);
  const [recent, setRecent] = useState<RecentMap[]>(readRecent);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const nav = useRef<Navigation | null>(null);
  const routeRef = useRef(route);
  const fromList = useRef(false);
  /** Where each list was scrolled to when it was left, by page. */
  const scrolls = useRef<Record<string, number>>({});
  const mapsMode = useRef<Mode>(route.page === "maps" ? route.mode : "osu");
  routeRef.current = route;

  useEffect(() => {
    // Old links used ?b=123. Keep them working, then show the canonical hash.
    const initial = parseRoute(window.location.hash, window.location.search);
    const canonical = initial.page === "beatmap" ? beatmapPath(initial.mode, initial.id) : initial.page === "pinned" ? PINNED_PATH : initial.page === "feedback" ? FEEDBACK_PATH : initial.page === "foryou" ? FOR_YOU_PATH : initial.page === "stats" ? STATS_PATH : initial.page === "legal" ? LEGAL_PATH : initial.page === "profile" ? PROFILE_PATH : initial.page === "changelog" ? CHANGELOG_PATH : mapsPath(initial.mode);
    const url = new URL(window.location.href);
    url.searchParams.delete("b");
    const target = `${url.pathname}${url.search}${canonical}`;
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== target) window.history.replaceState(null, "", target);

    function onHash() {
      const next = parseRoute(window.location.hash, "");
      const previous = routeRef.current;
      const isList = (page: AppRoute["page"]) => page === "maps" || page === "pinned" || page === "foryou" || page === "profile";
      if (previous.page !== next.page) {
        if (isList(previous.page)) scrolls.current[previous.page] = window.scrollY;
        if (next.page === "beatmap") fromList.current = isList(previous.page);
        // Back on a list, where it was left; any other page opens at its top.
        const back = next.page === "maps" || (previous.page === "beatmap" && isList(next.page));
        const top = back ? (scrolls.current[next.page] ?? 0) : 0;
        window.requestAnimationFrame(() => window.scrollTo(0, top));
      }
      // Until the next map has loaded, the tab must not carry the name of the last one.
      if (next.page === "beatmap" && !(previous.page === "beatmap" && previous.id === next.id)) setTitle(null);
      routeRef.current = next;
      setRoute(next);
    }
    // Scrolling is put back here, once the list is on screen again.
    window.history.scrollRestoration = "manual";
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.title = route.page === "beatmap" && title ? `${title} · how much is it ?` : HOME_TITLE;
  }, [route, title]);

  function open(target: OpenTarget, preset: PlayPreset | null = null, prefetched: LookupResponse | null = null, preview: MapPreview | null = null) {
    nav.current = { id: target.id, setId: target.setId, preset, prefetched, preview };
    const path = beatmapPath(target.mode, target.id);
    if (window.location.hash === path) {
      // Same map: remount the view so a new preset applies.
      setRoute({ page: "beatmap", mode: target.mode, id: target.id });
      return;
    }
    window.location.hash = path;
  }

  async function openSet(setId: number) {
    setResolving(true);
    setResolveError(null);
    try {
      const data = await fetchLookup({ beatmapsetId: setId, mods: [], clockRate: null, accuracy: 100, misses: 0, combo: null });
      open({ id: data.meta.beatmapId, mode: data.meta.mode, setId }, null, data);
    } catch (caught) {
      setResolveError(caught instanceof Error ? caught.message : t.searchFailed);
    } finally {
      setResolving(false);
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
    const path = beatmapPath(meta.mode, meta.beatmapId);
    // A converted or redirected map: fix the address without adding history.
    if (routeRef.current.page === "beatmap" && window.location.hash !== path) {
      window.history.replaceState(null, "", path);
      const next = { page: "beatmap" as const, mode: meta.mode, id: meta.beatmapId };
      routeRef.current = next;
      setRoute(next);
    }
  }, []);

  function openHit(hit: DiscoverHit) {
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
  }

  function setFinderMode(mode: Mode) {
    if (window.location.hash !== mapsPath(mode)) window.history.replaceState(null, "", mapsPath(mode));
    const next = { page: "maps" as const, mode };
    routeRef.current = next;
    setRoute(next);
  }

  function backToMaps(event: MouseEvent<HTMLAnchorElement>, mode: Mode) {
    if (!plainClick(event)) return;
    event.preventDefault();
    if (fromList.current) window.history.back();
    else window.location.hash = mapsPath(mode);
  }

  const pending = nav.current && route.page === "beatmap" && nav.current.id === route.id ? nav.current : null;
  if (route.page === "maps") mapsMode.current = route.mode;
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
        <AccountButton onPinned={() => (window.location.hash = PINNED_PATH)} onFeedback={() => (window.location.hash = FEEDBACK_PATH)} onForYou={() => (window.location.hash = FOR_YOU_PATH)} onStats={() => (window.location.hash = STATS_PATH)} onProfile={() => (window.location.hash = PROFILE_PATH)} />
        <LangMenu />
        <InfoButton />
      </header>

      <LoginError />
      <SearchBox compact={route.page === "beatmap"} busy={resolving} onOpen={(target) => open(target)} onOpenSet={(setId) => void openSet(setId)} />
      {resolveError && (
        <p className="notice error" role="alert">
          {resolveError}
        </p>
      )}

      {route.page === "feedback" && (
        <>
          <a className="back" href={mapsPath(finderMode)}>
            ← {t.backToMaps}
          </a>
          <FeedbackInbox />
        </>
      )}

      {route.page === "changelog" && (
        <>
          <a className="back" href={mapsPath(finderMode)}>
            ← {t.backToMaps}
          </a>
          <ChangelogPage />
        </>
      )}

      {route.page === "legal" && (
        <>
          <a className="back" href={mapsPath(finderMode)}>
            ← {t.backToMaps}
          </a>
          <LegalPage />
        </>
      )}

      {route.page === "stats" && (
        <>
          <a className="back" href={mapsPath(finderMode)}>
            ← {t.backToMaps}
          </a>
          <StatsPage />
        </>
      )}

      {route.page === "profile" && (
        <>
          <a className="back" href={mapsPath(finderMode)}>
            ← {t.backToMaps}
          </a>
          <ProfilePage onOpen={(choke, mode) => open({ id: choke.beatmapId, mode, setId: choke.setId ?? undefined }, { mods: choke.mods })} />
        </>
      )}

      {route.page === "foryou" && (
        <>
          <a className="back" href={mapsPath(finderMode)}>
            ← {t.backToMaps}
          </a>
          <ForYou onOpen={openHit} />
        </>
      )}

      {route.page === "pinned" && (
        <>
          <a className="back" href={mapsPath(finderMode)}>
            ← {t.backToMaps}
          </a>
          <PinnedMaps onOpen={openHit} />
        </>
      )}

      {route.page === "maps" && recent.length > 0 && (
        <nav className="recent" aria-label={t.recent}>
          <span className="label">{t.recent}</span>
          <div className="recent-list">
            {recent.map((item) => (
              <a
                key={item.id}
                href={beatmapPath(item.mode, item.id)}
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
          <a className="back" href={mapsPath(route.mode)} onClick={(event) => backToMaps(event, route.mode)}>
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
      <div hidden={route.page !== "maps"}>
        <Finder
          mode={finderMode}
          onMode={setFinderMode}
          onOpen={openHit}
        />
      </div>

      {route.page === "maps" && (
        <footer className="site-foot">
          {t.unofficialShort} · <a href={LEGAL_PATH}>{t.legalLink}</a>
        </footer>
      )}

      <PreviewDock />
    </div>
  );
}
