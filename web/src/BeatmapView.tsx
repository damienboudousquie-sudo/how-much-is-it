import { PinButton, PlayerBadges, pinSource } from "./Marks";
import { trackEvent } from "./track";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  MODS_BY_MODE,
  defaultClockRate,
  primaryStyle,
  secondaryStyles,
  modRate,
  modeLabel,
  ppGain,
  sanitizeMods,
  styleScores,
  toggleMod,
  type BeatmapStatus,
  type LookupResponse,
  type MapMeta,
  type MapStats,
  type Mode,
  type ModId,
  type ScoreResult,
} from "@osu-pp/shared";
import { ApiError, fetchCalculate, fetchLookup } from "./api";
import { formatBpm, formatLength, formatPercent, formatPp, formatRate, formatStars, formatStat, numberLocaleOf, osuDirectUrl, osuMapUrl } from "./format";
import { StarPill } from "./Badges";
import { togglePreview, usePreviewPlaying } from "./audioPreview";
import { fill, useI18n, type Copy } from "./i18n";
import { useAccount } from "./account";
import { PageBoundary } from "./Safety";

// Under the figures of the map: arrives just after them.
// The player that draws the map: a big file, only for those who watch it.
const AutoPlayerPopup = lazy(() => import("./AutoPlayerPanel").then((module) => ({ default: module.AutoPlayerPopup })));
const MapNeed = lazy(() => import("./Need").then((module) => ({ default: module.MapNeed })));

export interface PlayPreset {
  mods: string[];
}

/** What the list already knows about a map, shown at once while the full sheet loads. */
export interface MapPreview {
  title: string;
  artist: string;
  version: string;
  creator: string;
  cover: string | null;
  stars: number;
  pp: number;
  mods: string[];
}

function rateKind(mods: readonly string[]): "DT" | "HT" | null {
  if (mods.includes("HT")) return "HT";
  if (mods.includes("DT") || mods.includes("NC")) return "DT";
  return null;
}

function statItems(mode: Mode, stats: MapStats, t: Copy): { key: string; label: string; value: string }[] {
  const items = [
    { key: "stars", label: t.stars, value: `${formatStars(stats.stars)}★` },
    { key: "length", label: t.length, value: formatLength(stats.lengthSeconds) },
    { key: "bpm", label: t.bpm, value: formatBpm(stats.bpm) },
    { key: "combo", label: t.maxCombo, value: `${stats.maxCombo}x` },
  ];
  if (mode === "osu") {
    items.push(
      { key: "cs", label: "CS", value: formatStat(stats.cs) },
      { key: "ar", label: "AR", value: formatStat(stats.ar) },
      { key: "od", label: "OD", value: formatStat(stats.od) },
      { key: "hp", label: "HP", value: formatStat(stats.hp) },
    );
  } else if (mode === "taiko") {
    items.push({ key: "od", label: "OD", value: formatStat(stats.od) });
  } else if (mode === "catch") {
    items.push({ key: "cs", label: "CS", value: formatStat(stats.cs) }, { key: "ar", label: "AR", value: formatStat(stats.ar) });
  } else {
    items.push({ key: "keys", label: t.keys, value: stats.cs == null ? "—" : `${Math.round(stats.cs)}K` }, { key: "od", label: "OD", value: formatStat(stats.od) });
  }
  return items;
}

function breakdown(mode: Mode, score: ScoreResult, t: Copy): [string, number][] {
  const parts: [string, number][] = [];
  if (mode === "osu") {
    if (score.aim != null) parts.push([t.aim, score.aim]);
    if (score.speed != null) parts.push([t.speed, score.speed]);
    if (score.accuracyPp != null) parts.push([t.precision, score.accuracyPp]);
    if (score.flashlight != null && score.flashlight > 0.05) parts.push([t.flashlight, score.flashlight]);
  } else if (mode === "taiko") {
    if (score.difficultyPp != null) parts.push([t.difficulty, score.difficultyPp]);
    if (score.accuracyPp != null) parts.push([t.precision, score.accuracyPp]);
  } else if (score.difficultyPp != null) {
    parts.push([t.difficulty, score.difficultyPp]);
  }
  return parts;
}

function profileFor(status: BeatmapStatus, t: Copy): string | null {
  if (status === "loved" || status === "pending" || status === "graveyard" || status === "wip") return t.profileLoved;
  if (status === "qualified") return t.profileQualified;
  return null;
}

function parseAccuracy(text: string): number | null {
  const value = Number(text.replace(",", ".").trim());
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

function parseCount(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

export function BeatmapView(props: {
  id: number;
  setId?: number | null;
  preset: PlayPreset | null;
  preview: MapPreview | null;
  prefetched: LookupResponse | null;
  onOpen: (id: number, mode: Mode, setId?: number | null) => void;
  onLoaded: (meta: MapMeta) => void;
}) {
  const { t, lang } = useI18n();
  const [data, setData] = useState<LookupResponse | null>(null);
  const [mods, setMods] = useState<string[]>(() => props.preset?.mods ?? []);
  const [clockRate, setClockRate] = useState<number | null>(() => {
    const mods = props.preset?.mods ?? [];
    return rateKind(mods) ? defaultClockRate(mods) : null;
  });
  const [accuracyText, setAccuracyText] = useState("100");
  const [missesText, setMissesText] = useState("0");
  const [endsText, setEndsText] = useState("0");
  const [comboText, setComboText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const calcGen = useRef(0);
  const [showAuto, setShowAuto] = useState(false);
  const autoButton = useRef<HTMLButtonElement>(null);
  const closeAuto = useCallback(() => setShowAuto(false), []);
  const previewing = usePreviewPlaying(data?.meta.beatmapsetId ?? null);

  const accuracy = parseAccuracy(accuracyText);
  const misses = parseCount(missesText) ?? 0;
  const combo = parseCount(comboText);
  // Missed slider ends only count on osu!lazer: CL (stable) greys the field out.
  const classic = mods.includes("CL");
  const endsParsed = parseCount(endsText) ?? 0;
  const sliderEndMisses = classic || !Number.isInteger(endsParsed) ? 0 : endsParsed;
  const playValid = accuracy != null && Number.isInteger(misses) && (combo == null || Number.isInteger(combo)) && !(accuracy === 100 && misses > 0);

  // Load the map once per id. Mods and score fields are sent so the first answer is complete.
  useEffect(() => {
    let cancelled = false;
    setError(null);
    if (props.prefetched && props.prefetched.meta.beatmapId === props.id) {
      setData(props.prefetched);
      props.onLoaded(props.prefetched.meta);
      return;
    }
    setData(null);
    fetchLookup({
      beatmapId: props.id,
      beatmapsetId: props.setId ?? undefined,
      mods,
      clockRate,
      accuracy: accuracy ?? 100,
      misses: accuracy === 100 ? 0 : Number.isInteger(misses) ? misses : 0,
      combo: combo != null && Number.isInteger(combo) ? combo : null,
    })
      .then((response) => {
        if (cancelled) return;
        const clean = sanitizeMods(mods, response.meta.mode);
        if (clean.join() !== mods.join()) setMods(clean);
        setData(response);
        props.onLoaded(response.meta);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof ApiError ? caught.message : t.searchFailed);
      });
    return () => {
      cancelled = true;
    };
    // Only a new map triggers a lookup; score changes go through calculate below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.id]);

  // Recalculate when mods, speed or the score change.
  const loadedId = data?.meta.beatmapId;
  const loadedMode = data?.meta.mode;
  const firstCalc = useRef(true);
  useEffect(() => {
    if (loadedId == null || loadedMode == null) return;
    if (firstCalc.current) {
      firstCalc.current = false;
      return;
    }
    if (!playValid) return;
    const id = ++calcGen.current;
    const timer = window.setTimeout(() => {
      setCalculating(true);
      fetchCalculate({ beatmapId: loadedId, mode: loadedMode, mods, clockRate, accuracy: accuracy!, misses, combo, sliderEndMisses })
        .then((response) => {
          if (id !== calcGen.current) return;
          setData((current) => (current ? { ...current, ...response, meta: current.meta } : current));
          setError(null);
        })
        .catch((caught: unknown) => {
          if (id === calcGen.current) setError(caught instanceof Error ? caught.message : t.searchFailed);
        })
        .finally(() => {
          if (id === calcGen.current) setCalculating(false);
        });
    }, 90);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedId, loadedMode, mods.join(), clockRate, accuracy, misses, combo, sliderEndMisses]);

  async function copyValue(value: number, key: string) {
    try {
      await navigator.clipboard.writeText(value.toFixed(2));
      setCopied(key);
      window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1200);
    } catch {
      setError(t.copyFailed);
      window.setTimeout(() => setError((current) => (current === t.copyFailed ? null : current)), 2500);
    }
  }

  function onToggle(mod: ModId) {
    if (!data) return;
    const next = toggleMod(mods, mod, data.meta.mode);
    const before = rateKind(mods);
    const after = rateKind(next);
    setMods(next);
    if (after == null) setClockRate(null);
    else if (before !== after) setClockRate(defaultClockRate(next));
  }

  if (!data) {
    if (error) {
      return (
        <p className="notice error" role="alert" data-testid="error">
          {error}
        </p>
      );
    }
    const preview = props.preview;
    return (
      <div className="sheet loading" aria-busy="true">
        {preview ? (
          <section className="hero" style={preview.cover ? { backgroundImage: `url(${preview.cover})` } : undefined}>
            <div className="hero-shade" />
            <div className="hero-body">
              <p className="kicker">
                <span className="badge plain">
                  <span className="spinner small" aria-hidden="true" /> {t.loading}
                </span>
              </p>
              <h1>{preview.title}</h1>
              <p className="hero-sub">
                {preview.artist} · <strong>{preview.version}</strong> · {preview.creator}
              </p>
              <p className="pattern">
                {formatStars(preview.stars)}★ · {formatPp(preview.pp)} pp SS{preview.mods.length > 0 ? ` · ${preview.mods.join("")}` : ""}
              </p>
            </div>
          </section>
        ) : (
          <div className="hero skeleton" />
        )}
        <div className="stats skeleton-row" aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className="skeleton" />
          ))}
        </div>
        <div className="columns" aria-hidden="true">
          <div className="card skeleton tall" />
          <div className="card skeleton tall" />
        </div>
      </div>
    );
  }

  const { meta: rawMeta, stats, curve, score, warnings, pattern, styles } = data;
  // Maps from the farm list come from a ranked-only database: if the set lookup failed, they are still ranked.
  const meta = rawMeta.status === "unknown" && props.preview ? { ...rawMeta, status: "ranked" as const } : rawMeta;
  const shownRate = clockRate ?? defaultClockRate(mods);
  const parts = breakdown(meta.mode, score, t);
  const profile = profileFor(meta.status, t);
  // Types depend on speed: re-score with the current mods (DT turns fast streams into speed).
  const rate = shownRate ?? modRate(mods);
  const scored = pattern ? styleScores(pattern, { version: meta.version }, rate) : styles;
  // Main type first, then its secondary tag (Hybrid · Tech, Stream · Speed).
  const main = scored ? primaryStyle(scored) : null;
  const types = scored && main ? [main, ...secondaryStyles(scored, main)] : [];
  const best = curve[0]?.pp ?? 1;
  const numberLocale = numberLocaleOf(lang);

  return (
    <main className={calculating ? "sheet busy" : "sheet"}>
      <section className="hero" style={meta.cover ? { backgroundImage: `url(${meta.cover})` } : undefined}>
        <div className="hero-shade" />
        <div className="hero-body">
          <p className="kicker">
            <span className={`badge status-${meta.status}`}>{t.status[meta.status]}</span>
            <span className="badge plain">{modeLabel(meta.mode)}</span>
            {types.map((style) => (
              <span key={style} className={`badge type-${style}`} title={t.typeHelp[style]}>
                {t.styles[style]}
              </span>
            ))}
          </p>
          <h1>{meta.title}</h1>
          <p className="hero-sub">
            {meta.artist} · <strong>{meta.version}</strong> · {meta.creator}
          </p>
          <p className="hero-marks">
            <PinButton
              beatmapId={meta.beatmapId}
              large
              map={pinSource({
                beatmapId: meta.beatmapId,
                beatmapsetId: meta.beatmapsetId,
                mode: meta.mode,
                title: meta.title,
                artist: meta.artist,
                version: meta.version,
                creator: meta.creator,
                cover: meta.cover,
                stars: stats.stars,
                pp: best,
                mods,
                lengthSeconds: stats.lengthSeconds,
                bpm: stats.bpm,
                ar: stats.ar,
                style: types[0] ?? null,
                tags: types.slice(1),
              })}
            />
            {score && <PlayerBadges beatmapId={meta.beatmapId} mode={meta.mode} pp={curve[0]?.pp ?? score.pp} />}
          </p>
          {pattern && (
            <p className="pattern">
              {[
                pattern.streamShare >= 0.05 ? fill(t.patternStream, { share: formatPercent(pattern.streamShare) }) : null,
                pattern.longestStream >= 9 ? fill(t.patternLongest, { count: pattern.longestStream }) : null,
                pattern.jumpShare >= 0.05 ? fill(t.patternJump, { share: formatPercent(pattern.jumpShare) }) : null,
                fill(t.patternSliders, { share: formatPercent(pattern.sliderShare) }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <div className="hero-actions">
            <a className="button" href={osuMapUrl(meta.beatmapsetId, meta.beatmapId, meta.mode)} target="_blank" rel="noreferrer">
              {t.openOnOsu} ↗
            </a>
            <a className="button ghost" href={osuDirectUrl(meta.beatmapsetId, meta.beatmapId)}>
              {t.osuDirect}
            </a>
            <button
              ref={autoButton}
              type="button"
              className={showAuto ? "button ghost on" : "button ghost"}
              aria-pressed={showAuto}
              onClick={() => {
                if (!showAuto) trackEvent("auto_open");
                setShowAuto(!showAuto);
              }}
            >
              {showAuto ? t.hideAuto : `▶ ${t.watchAuto}`}
            </button>
            {meta.beatmapsetId != null && (
              <button type="button" className={previewing ? "button ghost on" : "button ghost"} aria-pressed={previewing} onClick={() => togglePreview(meta.beatmapsetId!, { title: meta.title, artist: meta.artist, cover: meta.cover })}>
                {previewing ? `■ ${t.previewStop}` : `♪ ${t.previewPlay}`}
              </button>
            )}
          </div>
          {profile && <p className="profile">{profile}</p>}
        </div>
      </section>

      {showAuto && (
        <PageBoundary at={String(meta.beatmapId)} quiet>
          <Suspense fallback={null}>
            <AutoPlayerPopup
              key={meta.beatmapId}
              anchor={autoButton.current}
              title={`${meta.artist} - ${meta.title} [${meta.version}]`}
              beatmapId={meta.beatmapId}
              setId={meta.beatmapsetId ?? null}
              mods={mods}
              rate={rate}
              onClose={closeAuto}
            />
          </Suspense>
        </PageBoundary>
      )}

      {meta.difficulties.length > 1 && (
        <div className="diffs" aria-label={t.difficulties}>
          {meta.difficulties.map((chip) => (
            <button
              type="button"
              key={chip.id}
              className={chip.id === meta.beatmapId ? "chip on" : "chip"}
              onClick={() => chip.id !== meta.beatmapId && props.onOpen(chip.id, chip.mode, meta.beatmapsetId)}
            >
              {chip.stars != null && <StarPill stars={chip.stars} />}
              {chip.version}
              {chip.mode !== meta.mode && <small>{modeLabel(chip.mode)}</small>}
            </button>
          ))}
        </div>
      )}

      <dl className="stats">
        {statItems(meta.mode, stats, t).map((item) => (
          <div key={item.key}>
            <dt>{item.label}</dt>
            <dd data-testid={item.key === "stars" ? "stars" : undefined}>{item.value}</dd>
          </div>
        ))}
      </dl>

      <div className="play-mods">
        <div className="mods" role="group" aria-label={t.mods}>
          {MODS_BY_MODE[meta.mode].map((mod) => (
            <button
              type="button"
              key={mod}
              data-testid={`mod-${mod}`}
              aria-pressed={mods.includes(mod)}
              className={`mod mod-${mod}${mods.includes(mod) ? " on" : ""}`}
              title={mod === "CL" ? (meta.mode === "osu" ? t.modClassicHelp : "Classic (osu!stable)") : undefined}
              onClick={() => onToggle(mod)}
            >
              {mod}
            </button>
          ))}
        </div>
        {shownRate != null && (
          <label className="speed">
            <span>{fill(t.speedLabel, { rate: formatRate(shownRate) })}</span>
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.05}
              value={shownRate}
              aria-valuetext={formatRate(shownRate)}
              onChange={(event) => setClockRate(Number(event.target.value))}
            />
          </label>
        )}
      </div>

      <div className="columns">
        <section className="card">
          <header className="card-head">
            <h2>{t.fullCombo}</h2>
          </header>
          <div className="curve" data-testid="curve">
            {curve.map((point) => {
              const selected = score.misses === 0 && combo == null && accuracy != null && Math.abs(accuracy - point.accuracy) < 0.001;
              return (
                <button
                  type="button"
                  key={point.accuracy}
                  className={selected ? "curve-row on" : "curve-row"}
                  onClick={() => void copyValue(point.pp, `curve-${point.accuracy}`)}
                >
                  <span className="curve-acc">{point.accuracy}%</span>
                  <span className="curve-bar">
                    <span style={{ width: `${Math.max(2, (point.pp / best) * 100)}%` }} />
                  </span>
                  <span className="curve-pp">{copied === `curve-${point.accuracy}` ? t.copied : `${formatPp(point.pp, 2)} pp`}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="card sim">
          <header className="card-head">
            <h2>{t.simulated}</h2>
          </header>
          <div className="fields">
            <label>
              <span>{t.accuracy}</span>
              <input
                data-testid="accuracy"
                inputMode="decimal"
                value={accuracyText}
                aria-invalid={accuracy == null}
                onChange={(event) => setAccuracyText(event.target.value)}
              />
            </label>
            <label>
              <span>{t.combo}</span>
              <input
                data-testid="combo"
                inputMode="numeric"
                placeholder={`${stats.maxCombo}`}
                value={comboText}
                aria-invalid={combo != null && !Number.isInteger(combo)}
                onChange={(event) => setComboText(event.target.value)}
              />
            </label>
            <label>
              <span>{t.misses}</span>
              <input
                data-testid="misses"
                inputMode="numeric"
                value={missesText}
                aria-invalid={!Number.isInteger(misses)}
                onChange={(event) => setMissesText(event.target.value)}
              />
            </label>
            {meta.mode === "osu" && (
              <label className={classic ? "off" : undefined} title={classic ? t.sliderEndsClassic : t.sliderEndsHelp}>
                <span>{t.sliderEnds}</span>
                <input
                  data-testid="slider-ends"
                  inputMode="numeric"
                  value={classic ? "" : endsText}
                  placeholder={classic ? "—" : "0"}
                  disabled={classic}
                  aria-invalid={!classic && !Number.isInteger(endsParsed)}
                  onChange={(event) => setEndsText(event.target.value)}
                />
              </label>
            )}
          </div>
          <button type="button" className="pp" data-testid="pp-value" onClick={() => void copyValue(score.pp, "pp")}>
            <strong>{formatPp(score.pp, 2)}</strong>
            <span>{copied === "pp" ? t.copied : "pp"}</span>
          </button>
          <p className="score-line">
            {fill(t.scoreLine, {
              accuracy: score.accuracy.toLocaleString(numberLocale, { maximumFractionDigits: 2 }),
              combo: score.combo,
              max: stats.maxCombo,
              misses: score.misses,
            })}
          </p>
          <ProfileImpact mode={meta.mode} beatmapId={meta.beatmapId} pp={score.pp} />
          {parts.length > 0 && (
            <div className="parts">
              {parts.map(([label, value]) => (
                <span key={label}>
                  <small>{label}</small>
                  {formatPp(value)}
                </span>
              ))}
            </div>
          )}
          {combo != null && !Number.isInteger(combo) && <p className="notice warn">{t.comboInteger}</p>}
          {accuracy == null && <p className="notice warn">{t.accuracyRange}</p>}
          {accuracy === 100 && misses > 0 && <p className="notice warn">{t.ssMisses}</p>}
          {warnings.map((warning) => (
            <p className="notice warn" key={warning}>
              {warning}
            </p>
          ))}
          {error && (
            <p className="notice error" role="alert" data-testid="error">
              {error}
            </p>
          )}
        </section>
      </div>

      <PageBoundary at={String(meta.beatmapId)} quiet>
        <Suspense fallback={null}>
          <MapNeed key={meta.beatmapId} meta={meta} mods={mods} rate={clockRate} />
        </Suspense>
      </PageBoundary>
    </main>
  );
}

/**
 * What this score would do to the signed-in player's profile: raw pp gained (with the 95 %
 * weighting of the top 100) and the global rank that total would have. "≈" when the rank is
 * estimated (beyond the top 10,000, where osu! publishes no list).
 */
function ProfileImpact(props: { mode: Mode; beatmapId: number; pp: number }) {
  const { t, lang } = useI18n();
  const account = useAccount();
  const profile = account.profile;
  const current = profile?.pp ?? 0;
  const gain = current > 0 && account.top.length > 0 ? ppGain(account.top, props.beatmapId, props.pp) : 0;
  const total = current + gain;
  const [rank, setRank] = useState<{ rank: number; exact: boolean } | null>(null);
  const key = Math.round(total * 10);

  useEffect(() => {
    setRank(null);
    if (!(gain > 0)) return;
    const control = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/rank?pp=${total.toFixed(2)}`, { signal: control.signal, cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((answer: { result?: { rank: number; exact: boolean } | null } | null) => setRank(answer?.result ?? null))
        .catch(() => undefined);
    }, 350);
    return () => {
      window.clearTimeout(timer);
      control.abort();
    };
  }, [key, gain > 0]);

  // The player's pp, rank and top plays are those of their main mode on osu!.
  if (!profile || current <= 0 || account.top.length === 0 || (profile.mode ?? "osu") !== props.mode) return null;
  const locale = numberLocaleOf(lang);
  const number = (value: number) => value.toLocaleString(locale);
  if (!(gain > 0)) return <p className="impact none">{t.impactNone}</p>;
  return (
    <p className="impact" data-testid="impact">
      <span className="impact-gain">
        +{gain.toLocaleString(locale, { maximumFractionDigits: 1 })} pp <small>{t.impactRaw}</small>
      </span>
      {profile.rank != null && (
        <span className="impact-rank" title={rank && !rank.exact ? t.impactEstimated : undefined}>
          #{number(profile.rank)} → {rank ? <strong>{(rank.exact ? "#" : "≈ #") + number(rank.rank)}</strong> : <small>…</small>}
        </span>
      )}
    </p>
  );
}
