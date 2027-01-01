import { useCallback, useEffect, useRef, useState } from "react";
import type { RandomPick } from "@osu-pp/shared";
import { useAccount } from "./account";
import { ApiError, fetchRandom, prefetchMap } from "./api";
import { ModBadges, StarPill } from "./Badges";
import { drawNext, hasAfter, hasBefore, newDeck, ready, walk, type Deck } from "./deck";
import { takeDraw } from "./draw";
import { PreviewButton } from "./Finder";
import { formatBpm, formatLength, formatPp, formatStat } from "./format";
import { useI18n } from "./i18n";
import { BackIcon, DiceIcon, ForwardIcon } from "./Icons";
import { PinButton, PlayerBadges, pinSource } from "./Marks";
import { mapLink } from "./mapLink";
import { OsuLoader } from "./OsuLoader";
import { Phrase } from "./People";
import { loginPath, RANDOM_PATH, type AppRoute } from "./route";
import { readJson, writeJson } from "./storage";
import { trackEvent } from "./track";
import { useCardWorth, WorthBar, WorthLine } from "./Worth";

/**
 * "Random": one map at the player's level per click. A few are drawn ahead by the server, so
 * the next one is there at once. The ones already drawn stay one click away.
 */

const SHOWN_KEY = "osu-pp-lookup:random-shown";
const MAX_SHOWN = 200;
/** Draws left when more are asked for. */
const LOW = 3;

/** Kept while the site is open: coming back from a map shows the same one. */
let deck: Deck = newDeck(0);
let asking: Promise<void> | null = null;

function more(player: number): Promise<void> {
  asking ??= fetchRandom([...new Set([...readJson<number[]>(SHOWN_KEY, []), ...deck.picks.map((pick) => pick.hit.beatmapId)])].slice(-MAX_SHOWN))
    .then((answer) => {
      if (deck.player !== player) return;
      const known = new Set(deck.picks.map((pick) => pick.hit.beatmapId));
      deck.picks.push(...answer.picks.filter((pick) => !known.has(pick.hit.beatmapId)));
    })
    .finally(() => (asking = null));
  return asking;
}

export function RandomPage(props: { turn: AppRoute }) {
  const { t } = useI18n();
  const account = useAccount();
  const player = account.profile?.id ?? 0;
  const [, refresh] = useState(0);
  const [state, setState] = useState<"idle" | "drawing" | "empty">("idle");
  const [error, setError] = useState<string | null>(null);
  /** Where the map on screen comes in from. */
  const [from, setFrom] = useState<"deck" | "left" | "right">("deck");
  const alive = useRef(true);
  const busy = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const draw = useCallback(async () => {
    if (busy.current || !player) return;
    busy.current = true;
    setError(null);
    try {
      if (deck.player !== player) deck = newDeck(player);
      if (ready(deck) <= 0) {
        setState("drawing");
        await more(player);
      }
      if (drawNext(deck)) {
        const shown = deck.picks[deck.at]!.hit;
        writeJson(SHOWN_KEY, [...readJson<number[]>(SHOWN_KEY, []).filter((id) => id !== shown.beatmapId), shown.beatmapId].slice(-MAX_SHOWN));
        trackEvent("random_draw");
        prefetchMap(shown.beatmapId, shown.beatmapsetId);
        if (alive.current) {
          setState("idle");
          setFrom("deck");
        }
        if (ready(deck) < LOW) void more(player).catch(() => undefined).then(() => alive.current && refresh((value) => value + 1));
      } else if (alive.current) setState("empty");
    } catch (caught) {
      if (!alive.current) return;
      setState("idle");
      setError(caught instanceof ApiError ? caught.message : String(caught));
    } finally {
      busy.current = false;
      if (alive.current) refresh((value) => value + 1);
    }
  }, [player]);

  const go = (step: -1 | 1) => {
    setError(null);
    // "No map found" comes after the last map: one step back shows that one again.
    if (state === "empty") setState("idle");
    else walk(deck, step);
    setFrom(step < 0 ? "left" : "right");
    refresh((value) => value + 1);
  };

  // A click on the tab draws, even from this page; the back button does not.
  useEffect(() => {
    if (!player) return;
    const clicked = takeDraw();
    if (clicked || deck.player !== player || deck.at < 0) void draw();
  }, [player, draw, props.turn]);

  const pick = deck.player === player ? deck.picks[deck.at] : undefined;
  // The next cover is loaded ahead, so that it does not pop in late.
  const next = deck.player === player ? deck.picks[deck.last + 1] : undefined;
  useEffect(() => {
    if (next?.hit.beatmapsetId) new Image().src = bannerOf(next.hit.beatmapsetId);
  }, [next]);

  if (!account.ready) return null;

  return (
    <section className="random">
      <header className="random-head">
        <h2>Random</h2>
      </header>
      {!player ? (
        <div className="panel gate">
          <p>{t.randomSignIn}</p>
          <a className="login-osu" href={loginPath(RANDOM_PATH)} title={t.loginSafe} onClick={() => trackEvent("login_click")}>
            {t.login}
          </a>
        </div>
      ) : (
        <>
          {error && <p className="notice error">{error}</p>}
          <div className="random-stage" aria-live="polite" aria-busy={state === "drawing"}>
            {state === "drawing" || (!pick && !error && state === "idle") ? (
              <OsuLoader label={t.randomLoading} />
            ) : pick && state !== "empty" ? (
              <RandomCard key={pick.hit.beatmapId} pick={pick} from={from} />
            ) : (
              !error && <p className="friends-calm">{t.randomEmpty}</p>
            )}
          </div>
          <div className="random-actions">
            <button type="button" className="button ghost random-step" disabled={state === "drawing" || !pick || !(state === "empty" || hasBefore(deck))} title={t.randomBefore} aria-label={t.randomBefore} onClick={() => go(-1)}>
              <BackIcon />
            </button>
            <button type="button" className="button random-draw" disabled={state === "drawing"} onClick={() => void draw()}>
              <span className="random-dice" key={deck.last}>
                <DiceIcon />
              </span>
              {t.randomDraw}
            </button>
            <button type="button" className="button ghost random-step" disabled={state !== "idle" || !pick || !hasAfter(deck)} title={t.randomAfter} aria-label={t.randomAfter} onClick={() => go(1)}>
              <ForwardIcon />
            </button>
          </div>
          {pick && state !== "drawing" && <WorthBar />}
        </>
      )}
    </section>
  );
}

function bannerOf(setId: number): string {
  return `https://assets.ppy.sh/beatmaps/${setId}/covers/cover.jpg`;
}

function RandomCard(props: { pick: RandomPick; from: "deck" | "left" | "right" }) {
  const { t } = useI18n();
  const { hit, like } = props.pick;
  const worth = useCardWorth(hit);
  const [coverFailed, setCoverFailed] = useState(false);
  const link = mapLink({ id: hit.beatmapId, setId: hit.beatmapsetId, mods: hit.mods }, hit);
  return (
    <article className={`random-card from-${props.from}`}>
      <a
        className="random-link"
        {...link}
        onClick={() => {
          trackEvent("random_open");
          link.onClick();
        }}
      >
        <span className="random-cover">
          {hit.beatmapsetId != null && !coverFailed && <img src={bannerOf(hit.beatmapsetId)} alt="" decoding="async" onError={() => setCoverFailed(true)} />}
          {hit.beatmapsetId != null && <PreviewButton hit={hit} />}
        </span>
        <span className="random-body">
          <span className="random-title">{hit.title}</span>
          <span className="map-sub">
            {hit.artist} · <em>{hit.version}</em> · {hit.creator}
          </span>
          <span className="map-tags">
            <StarPill stars={hit.stars} />
            <ModBadges mods={hit.mods} nm={t.nm} />
            {hit.style && <span className={`tag type-${hit.style}`}>{t.styles[hit.style]}</span>}
            {hit.style &&
              (hit.tags ?? []).map((tag) => (
                <span key={tag} className={`tag sub type-${tag}`}>
                  {t.styles[tag]}
                </span>
              ))}
            <PlayerBadges hit={hit} ss={hit.pp} />
          </span>
          <span className="map-stats">
            <span title={t.length}>{formatLength(hit.lengthSeconds)}</span>
            <span>
              {hit.bpm != null ? formatBpm(hit.bpm) : "—"} <small>BPM</small>
            </span>
            {hit.ar != null && (
              <span>
                <small>AR</small> {formatStat(hit.ar)}
              </span>
            )}
          </span>
        </span>
        <span className="random-side">
          <PinButton beatmapId={hit.beatmapId} map={pinSource(hit)} />
          <span className="map-pp">
            {formatPp(hit.pp)}
            <small>pp</small>
          </span>
        </span>
        <WorthLine worth={worth} mode={hit.mode} />
      </a>
      <p className="random-like">
        <Phrase text={t.randomLike} parts={{ map: `${like.title}${like.version ? ` [${like.version}]` : ""}${like.mods.length ? ` ${like.mods.join("")}` : ""}` }} />
      </p>
    </article>
  );
}
