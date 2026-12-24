import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchChecksums } from "./api";
import { addTo, readCollections, writeCollections, type CollectionDb } from "./collectionDb";
import { fill, useI18n } from "./i18n";
import { trackEvent } from "./track";

/**
 * Pinned maps as an osu! collection. The player gives their own collection.db, the maps are
 * added to it here in the browser, and the new file is saved: nothing else in it changes.
 */
export function CollectionDialog(props: { ids: number[]; name: string; onClose: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(props.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ added: number; missing: number } | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { onClose } = props;

  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const build = async (file: File | null) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      let base: CollectionDb | null = null;
      if (file) {
        try {
          base = readCollections(await file.arrayBuffer());
        } catch {
          setError(t.collectionBad);
          return;
        }
      }
      const { checksums } = await fetchChecksums(props.ids);
      const hashes = props.ids.map((id) => checksums[id]).filter((hash): hash is string => Boolean(hash));
      if (hashes.length === 0) {
        setError(t.collectionNone);
        return;
      }
      const { db, added } = addTo(base, name.trim() || props.name, hashes);
      const url = URL.createObjectURL(new Blob([writeCollections(db)], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "collection.db";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      trackEvent("collection_export");
      setDone({ added, missing: props.ids.length - hashes.length });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.searchFailed);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal-shade" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="feedback-dialog collection-dialog" role="dialog" aria-label={t.collectionTitle} data-own-drop>
        <div className="feedback-head">
          <h2>{t.collectionTitle}</h2>
          <button type="button" className="auto-close" aria-label="×" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="help">{fill(t.collectionLead, { n: props.ids.length })}</p>
        <label className="field">
          <span className="pcard-label">{t.collectionName}</span>
          <input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
        </label>
        <ol className="steps">
          <li>{t.collectionStep1}</li>
          <li>
            {t.collectionStep2} <code>%localappdata%\osu!\collection.db</code>
          </li>
          <li>{t.collectionStep3}</li>
        </ol>
        <button
          type="button"
          className={over ? "drop-zone over" : "drop-zone"}
          disabled={busy}
          onClick={() => input.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            const file = event.dataTransfer.files[0];
            if (file) void build(file);
          }}
        >
          {busy ? <span className="spinner" aria-hidden="true" /> : t.collectionDrop}
        </button>
        <input
          ref={input}
          type="file"
          accept=".db"
          hidden
          data-testid="collection-file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void build(file);
          }}
        />
        <button type="button" className="link-button" disabled={busy} onClick={() => void build(null)}>
          {t.collectionFresh}
        </button>
        {error && <p className="feedback-error">{error}</p>}
        {done && (
          <p className="feedback-sent" role="status">
            {fill(t.collectionDone, { n: done.added })}
            {done.missing > 0 ? ` ${fill(t.collectionMissing, { n: done.missing })}` : ""}
          </p>
        )}
        <p className="help">{t.collectionNote}</p>
      </div>
    </div>,
    document.body,
  );
}
