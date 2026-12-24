import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Mode, SkinEntry } from "@osu-pp/shared";
import { fetchSkins } from "./api";
import { useI18n, type Copy } from "./i18n";
import { DEFAULTS, type ReplaySettings } from "./player/settings";
import { addOwnSkin, choiceOf, ownSkins, SITE_SKIN, type SkinChoice } from "./player/skins";

const PAGE = 12;
let known: SkinEntry[] | null = null;

export function SkinPanel(props: { current: SkinChoice; onChoose: (choice: SkinChoice) => void }) {
  const { t } = useI18n();
  const [skins, setSkins] = useState<SkinEntry[] | null>(known);
  const [mine, setMine] = useState<SkinChoice[]>([]);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [bad, setBad] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void ownSkins().then(setMine);
    if (known) return;
    fetchSkins()
      .then((answer) => setSkins((known = answer.skins)))
      .catch(() => setSkins([]));
  }, []);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (name: string, author: string) => words.every((word) => `${name} ${author}`.toLowerCase().includes(word));
  const own = [SITE_SKIN, ...mine].filter((skin) => match(skin.name, skin.author));
  const found = (skins ?? []).filter((skin) => match(skin.name, skin.author));

  const add = async (picked: File) => {
    setBad(false);
    try {
      const choice = await addOwnSkin(picked);
      setMine((now) => [choice, ...now.filter((item) => item.id !== choice.id)]);
      props.onChoose(choice);
    } catch {
      setBad(true);
    }
  };

  const card = (choice: SkinChoice, preview: string | null) => (
    <button key={choice.id} type="button" className="skin-card" aria-pressed={props.current.id === choice.id} onClick={() => props.onChoose(choice)}>
      {preview ? <img src={preview} alt="" loading="lazy" width={320} height={180} /> : <span className="skin-blank" aria-hidden="true">{choice.name.slice(0, 2)}</span>}
      <strong>{choice.name}</strong>
      {choice.author && <small>{choice.author}</small>}
    </button>
  );

  return (
    <div className="skin-panel">
      <div className="skin-tools">
        <input type="search" value={query} placeholder={t.skinSearch} aria-label={t.skinSearch} onChange={(event) => { setQuery(event.target.value); setShown(PAGE); }} />
        <button type="button" className="button small" onClick={() => file.current?.click()}>
          {t.skinOwn}
        </button>
        <input ref={file} type="file" accept=".osk,.zip" hidden data-testid="skin-file" onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ""; if (picked) void add(picked); }} />
      </div>
      {bad && <p className="notice error">{t.skinError}</p>}
      <div className="skin-grid">
        {own.map((choice) => card(choice, null))}
        {found.slice(0, shown).map((entry) => card(choiceOf(entry), entry.preview || null))}
      </div>
      {skins == null && <span className="spinner" aria-hidden="true" />}
      {skins?.length === 0 && <p className="empty">{t.skinNone}</p>}
      {found.length > shown && (
        <button type="button" className="ghost" onClick={() => setShown(shown + PAGE)}>
          {t.showMore}
        </button>
      )}
      <p className="skin-credit">
        <a href="https://ordr.issou.best/skins" target="_blank" rel="noreferrer">
          o!rdr
        </a>
      </p>
    </div>
  );
}

type Switch = { [K in keyof ReplaySettings]: ReplaySettings[K] extends boolean ? K : never }[keyof ReplaySettings];
type Slide = { [K in keyof ReplaySettings]: ReplaySettings[K] extends number ? K : never }[keyof ReplaySettings];

/** osu! (standard) only: the other modes have no such thing. */
const STANDARD = new Set<keyof ReplaySettings>(["score", "pp", "errorBar", "ur", "aimError", "hits300", "numbers", "followPoints", "snakeIn", "snakeOut", "cursorSize", "cursorCs", "trail"]);

export function SettingsPanel(props: { settings: ReplaySettings; mode: Mode; onChange: (patch: Partial<ReplaySettings>) => void }) {
  const { t, lang } = useI18n();
  const { settings } = props;
  const shown = (key: keyof ReplaySettings) => props.mode === "osu" || !STANDARD.has(key);
  const switches = (keys: [Switch, keyof Copy][]) => (
    <div className="setting-chips">
      {keys.filter(([key]) => shown(key)).map(([key, label]) => (
        <button key={key} type="button" role="switch" aria-checked={settings[key]} className="chip" onClick={() => props.onChange({ [key]: !settings[key] })}>
          {t[label] as string}
        </button>
      ))}
    </div>
  );
  const percent = (value: number) => `${Math.round(value * 100)} %`;
  /** As in the game's own options: x1, x1.5… */
  const times = (value: number) => `x${value.toLocaleString(lang, { maximumFractionDigits: 1 })}`;
  const signed = (value: number) => `${value > 0 ? "+" : ""}${value} ms`;
  const slide = (key: Slide, label: string, min: number, max: number, step = 0.05, text = percent) =>
    shown(key) && (
      <label key={key} className="setting-slide" style={{ "--at": (settings[key] - min) / (max - min) } as CSSProperties}>
        <span>{label}</span>
        <output>{text(settings[key])}</output>
        <input type="range" min={min} max={max} step={step} value={settings[key]} aria-valuetext={text(settings[key])} onChange={(event) => props.onChange({ [key]: Number(event.target.value) })} />
      </label>
    );
  return (
    <div className="setting-panel">
      <h3>{t.setScreen}</h3>
      {switches([["pp", "setPp"], ["score", "setScore"], ["accuracy", "setAccuracy"], ["combo", "setCombo"], ["hp", "setHp"], ["keys", "setKeys"], ["counts", "setCounts"], ["mods", "mods"], ["errorBar", "setErrorBar"], ["ur", "setUr"], ["aimError", "setAim"], ["results", "setResults"]])}
      {props.mode === "osu" && (
        <>
          <h3>{t.setPlay}</h3>
          {switches([["hits300", "setHits300"], ["numbers", "setNumbers"], ["followPoints", "setFollow"], ["snakeIn", "setSnakeIn"], ["snakeOut", "setSnakeOut"]])}
        </>
      )}
      <h3>{t.setSkin}</h3>
      {switches([["skinSounds", "setSkinSounds"], ["mapColours", "setMapColours"], ["trail", "setTrail"], ["cursorCs", "setCursorCs"]])}
      {slide("cursorSize", t.setCursorSize, 0.5, 2, 0.1, times)}
      <h3>{t.setPicture}</h3>
      {switches([["background", "setBackground"]])}
      {slide("dim", t.setDim, 0, 1)}
      {slide("music", t.setMusic, 0, 1)}
      {slide("effects", t.setEffects, 0, 1)}
      {slide("soundDelay", t.setSoundDelay, -300, 300, 5, signed)}
      <h3>{t.videoButton}</h3>
      <div className="setting-chips" role="radiogroup" aria-label={t.videoButton}>
        {[720, 1080].map((height) => (
          <button key={height} type="button" role="radio" aria-checked={settings.video === height} className="chip" onClick={() => props.onChange({ video: height })}>
            {height}p
          </button>
        ))}
      </div>
      <button type="button" className="ghost small" onClick={() => props.onChange(DEFAULTS)}>
        {t.setReset}
      </button>
    </div>
  );
}
