import { useEffect, useRef, useState } from "react";
import { useI18n } from "./i18n";

/** Copies the full address of a page of the site. */
export function CopyLink(props: { path: string; label: string; className?: string; onCopy?: () => void }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={props.className ?? "button ghost small"}
      onClick={() => {
        window.clearTimeout(timer.current);
        navigator.clipboard
          .writeText(`${window.location.origin}${props.path}`)
          .then(() => {
            setState("done");
            props.onCopy?.();
          })
          .catch(() => setState("failed"))
          .finally(() => {
            timer.current = window.setTimeout(() => setState("idle"), 1800);
          });
      }}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
        <path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span aria-live="polite">{state === "done" ? t.linkCopied : state === "failed" ? t.copyFailed : props.label}</span>
    </button>
  );
}
