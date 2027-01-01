import { useCallback, useEffect, useRef, useState } from "react";
import type { Mode } from "@osu-pp/shared";
import { sendReplay } from "./api";
import { ModBadges, StarPill } from "./Badges";
import { formatAccuracy, formatPp } from "./format";
import { fill, useI18n } from "./i18n";
import { OsuLoader } from "./OsuLoader";
import { ReplayError, readReplay } from "./osr";
import { loadSettings, saveSettings, type ReplaySettings } from "./player/settings";
import { saveChoice, savedChoice, type SkinChoice } from "./player/skins";
import { allOf, drop, keep, type SavedReplay } from "./player/store";
import { onReplayFile } from "./Replay";
import { SettingsPanel, SkinPanel } from "./ReplayPanels";
import { ReplayStage } from "./ReplayStage";
import { ReplayVideo } from "./ReplayVideo";
import { mapLink } from "./mapLink";
import { trackEvent } from "./track";
import "./replay.css";

/** The player's own replays: added from their files, kept in this browser, played with the skin and settings of their choice. */

const MAX_BYTES = 20 * 1024 * 1024;
const KEPT = 60;

async function idOf(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-1", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function FilmIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path d="M4 6.5h10.5v11H4zM14.5 10.5l5.5-3v9l-5.5-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function ReplayPage() {
  const { t, lang } = useI18n();
  const [list, setList] = useState<SavedReplay[] | null>(null);
  const [current, setCurrent] = useState<SavedReplay | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skin, setSkin] = useState<SkinChoice>(savedChoice);
  const [settings, setSettings] = useState<ReplaySettings>(loadSettings);
  const [tab, setTab] = useState<"skin" | "settings">("skin");
  /** The replay being turned into a video. */
  const [filmed, setFilmed] = useState<SavedReplay | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const turn = useRef(0);

  useEffect(() => {
    allOf("replays")
      .then((saved) => setList((now) => [...(now ?? []), ...saved.filter((item) => !now?.some((other) => other.id === item.id))].sort((a, b) => b.addedAt - a.addedAt)))
      .catch(() => setList((now) => now ?? []));
  }, []);

  const read = useCallback(
    async (file: File) => {
      const mine = ++turn.current;
      setReading(true);
      setError(null);
      trackEvent("replay_read");
      try {
        if (!/\.osr$/i.test(file.name) || file.size > MAX_BYTES) throw new ReplayError("file");
        const bytes = await file.arrayBuffer();
        const parsed = readReplay(bytes);
        const { player, score: _score, playedAt, life: _life, packed: _packed, ...counts } = parsed;
        const answer = await sendReplay(counts);
        const saved: SavedReplay = {
          id: await idOf(bytes),
          bytes,
          addedAt: Date.now(),
          playedAt,
          beatmapId: answer.meta.beatmapId,
          setId: answer.meta.beatmapsetId ?? null,
          title: answer.meta.title,
          artist: answer.meta.artist,
          version: answer.meta.version,
          cover: answer.meta.cover ?? null,
          mode: parsed.mode,
          player,
          mods: answer.mods,
          stars: answer.stats.stars,
          pp: answer.pp,
          accuracy: answer.accuracy,
          combo: answer.combo,
          maxCombo: answer.stats.maxCombo,
          misses: answer.misses,
          fcPp: answer.fc.pp,
          ssPp: answer.ss,
        };
        await keep("replays", saved).catch(() => undefined);
        // In the list in any case: only the last file given is opened.
        setList((now) => {
          const next = [saved, ...(now ?? []).filter((item) => item.id !== saved.id)];
          for (const old of next.slice(KEPT)) void drop("replays", old.id).catch(() => undefined);
          return next.slice(0, KEPT);
        });
        if (mine === turn.current) setCurrent(saved);
      } catch (caught) {
        if (mine !== turn.current) return;
        setError(caught instanceof ReplayError || caught instanceof RangeError ? (caught.message === "auto" ? t.replayAuto : t.replayBad) : caught instanceof Error ? caught.message : t.searchFailed);
      } finally {
        if (mine === turn.current) setReading(false);
      }
    },
    [t],
  );
  useEffect(() => onReplayFile((file) => void read(file)), [read]);

  const change = (patch: Partial<ReplaySettings>) =>
    setSettings((now) => {
      const next = { ...now, ...patch };
      saveSettings(next);
      return next;
    });
  const choose = (choice: SkinChoice) => {
    saveChoice(choice);
    setSkin(choice);
    trackEvent("replay_skin");
  };
  const remove = (replay: SavedReplay) => {
    void drop("replays", replay.id).catch(() => undefined);
    setList((now) => now?.filter((item) => item.id !== replay.id) ?? null);
    if (current?.id === replay.id) setCurrent(null);
  };
  const film = (replay: SavedReplay) => {
    setFilmed(replay);
    trackEvent("replay_video");
  };
  const stopFilm = useCallback(() => setFilmed(null), []);
  const select = (replay: SavedReplay) => {
    setError(null);
    setCurrent(replay);
    // Space and the arrows are for the player now.
    (document.activeElement as HTMLElement | null)?.blur?.();
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="replay-page" ref={top}>
      <input
        ref={input}
        type="file"
        accept=".osr"
        hidden
        data-testid="replay-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void read(file);
        }}
      />
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {reading ? (
        <OsuLoader label={t.replayLoading} />
      ) : current ? (
        <>
          <header className="replay-head">
            <div className="replay-title">
              <h1>
                <a {...mapLink({ id: current.beatmapId })}>{current.title}</a> <span>[{current.version}]</span>
              </h1>
              <p>
                <StarPill stars={current.stars} />
                <ModBadges mods={current.mods} nm={t.nm} />
                <span>{current.player || "?"}</span>
              </p>
            </div>
            <dl className="replay-pp">
              <div>
                <dt>{t.replayScore}</dt>
                <dd data-testid="replay-pp">{formatPp(current.pp, 1)}pp</dd>
              </div>
              <div className="is-fc">
                <dt>{t.replayFc}</dt>
                <dd>{formatPp(current.fcPp, 1)}pp</dd>
              </div>
              <div>
                <dt>SS</dt>
                <dd>{formatPp(current.ssPp, 1)}pp</dd>
              </div>
            </dl>
            <button type="button" className="button replay-film" title={fill(t.videoMake, { title: current.title })} onClick={() => film(current)}>
              <FilmIcon /> {t.videoButton}
            </button>
          </header>
          <div className="replay-layout">
            <ReplayStage key={current.id} replay={current} skin={skin} settings={settings} quiet={filmed != null} />
            <aside className="panel replay-side">
              <div className="mode-switch small" role="tablist">
                {(["skin", "settings"] as const).map((item) => (
                  <button key={item} type="button" role="tab" aria-selected={tab === item} className={tab === item ? "is-on" : undefined} onClick={() => setTab(item)}>
                    {item === "skin" ? t.replaySkin : t.replaySettings}
                  </button>
                ))}
              </div>
              {tab === "skin" ? <SkinPanel current={skin} onChoose={choose} /> : <SettingsPanel settings={settings} mode={current.mode as Mode} onChange={change} />}
            </aside>
          </div>
        </>
      ) : (
        <button type="button" className="replay-zone" onClick={() => input.current?.click()}>
          <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true">
            <path d="M12 16V4m0 0L7 9m5-5 5 5M4 20h16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <strong>{t.replayZone}</strong>
          <span>.osr</span>
        </button>
      )}

      {list && list.length > 0 && (
        <section className="replay-library">
          <header>
            <h2>{t.replayMine}</h2>
            {current && (
              <button type="button" className="button small" onClick={() => input.current?.click()}>
                {t.replayAdd}
              </button>
            )}
          </header>
          <ul>
            {list.map((replay) => (
              <li key={replay.id} className={replay.id === current?.id ? "is-on" : undefined} style={replay.cover ? { backgroundImage: `linear-gradient(90deg, rgba(24,20,22,.94), rgba(24,20,22,.66)), url(${replay.cover})` } : undefined}>
                <button type="button" className="replay-open" aria-current={replay.id === current?.id || undefined} onClick={() => select(replay)}>
                  <strong>{replay.title}</strong>
                  <span className="replay-sub">
                    [{replay.version}]{replay.playedAt ? ` · ${new Date(replay.playedAt).toLocaleDateString(lang, { day: "numeric", month: "short", year: "numeric" })}` : ""}
                  </span>
                  <span className="replay-row">
                    <ModBadges mods={replay.mods} nm={t.nm} />
                    <span>{formatAccuracy(replay.accuracy)}</span>
                    <span>{replay.misses ? `${replay.misses} miss` : "FC"}</span>
                  </span>
                  <b>{formatPp(replay.pp, 0)}pp</b>
                </button>
                <button type="button" className="replay-to-film" aria-label={fill(t.videoMake, { title: replay.title })} title={fill(t.videoMake, { title: replay.title })} onClick={() => film(replay)}>
                  <FilmIcon />
                </button>
                <button type="button" className="replay-remove" aria-label={fill(t.replayRemove, { title: replay.title })} title={fill(t.replayRemove, { title: replay.title })} onClick={() => remove(replay)}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {filmed && <ReplayVideo key={filmed.id} replay={filmed} skin={skin} settings={settings} onClose={stopFilm} />}
    </div>
  );
}
