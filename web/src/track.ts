import { currentLang } from "./i18n";

let sentFirst = false;

function post(url: string, payload: unknown): void {
  try {
    void fetch(url, {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", "x-lang": currentLang() },
      body: JSON.stringify(payload),
    }).catch(() => undefined);
  } catch {
    // Stats never get in the way.
  }
}

function campaign(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get("utm_source") ?? params.get("ref") ?? "";
}

/** Counts a page view (no cookie, nothing stored in the browser, no personal data; see server/src/stats.ts). */
export function trackView(path: string): void {
  // Drop the "seen before" flag older versions left behind.
  try {
    localStorage.removeItem("osu-pp-lookup:seen");
  } catch {
    // ignore
  }
  const first = !sentFirst;
  sentFirst = true;
  const send = () => {
    // Which player is looked at is nobody's business: only that a player page was.
    const shown = path.startsWith("/u/") ? "/u/" : path.startsWith("/compare/") ? "/compare/" : path;
    const payload: Record<string, unknown> = { path: shown, w: window.screen?.width ?? window.innerWidth, bl: navigator.language };
    // The map's name, once its page has set the title, and only while the visitor is still on it.
    if (/\/b\/\d+/.test(path) && window.location.pathname === path) payload.title = document.title.replace(/\s*·\s*how much is it \?\s*$/, "");
    if (first) {
      payload.ref = document.referrer;
      payload.utm = campaign();
      const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (nav && nav.loadEventEnd > 0) payload.load = Math.round(nav.loadEventEnd);
      else if (nav && nav.domContentLoadedEventEnd > 0) payload.load = Math.round(nav.domContentLoadedEventEnd);
    }
    post("/api/hit", payload);
  };
  if (/\/b\/\d+/.test(path)) window.setTimeout(send, 2500);
  else send();
}

/** Counts a feature being used (preview played, map pinned…): a name only. */
export function trackEvent(name: string): void {
  post("/api/event", { name });
}

/** What went wrong in the page, so that it can be fixed: the message and the kind of page, nothing else. */
const told = new Set<string>();
export function trackProblem(error: unknown): void {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : typeof error === "string" ? error : "";
  // A few per visit are enough, and the same one only once.
  // Nor is something given up on purpose (a sound cut short, a page left) a breakdown.
  if (!message || message.startsWith("AbortError") || told.has(message) || told.size >= 5) return;
  told.add(message);
  const path = window.location.pathname;
  post("/api/problem", { path: path.startsWith("/u/") ? "/u/" : path.startsWith("/compare/") ? "/compare/" : path.startsWith("/b/") ? "/b/" : path, message: message.slice(0, 300) });
}

/** Errors of the site's own files only: browser extensions break too, in every page. */
export function watchProblems(): void {
  const ours = (text: string | undefined) => text != null && text.includes(`${window.location.origin}/assets/`);
  window.addEventListener("error", (event) => {
    if (ours(event.filename)) trackProblem(event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (event.reason instanceof Error && ours(event.reason.stack)) trackProblem(event.reason);
  });
}

// Time on the site: visible time, sent when the page is hidden or left.
let visibleSince = typeof document !== "undefined" && document.visibilityState === "visible" ? Date.now() : 0;
if (typeof document !== "undefined") {
  const report = () => {
    if (!visibleSince) return;
    const seconds = Math.round((Date.now() - visibleSince) / 1000);
    visibleSince = 0;
    if (seconds < 1 || !sentFirst) return;
    try {
      navigator.sendBeacon?.("/api/leave", JSON.stringify({ seconds }));
    } catch {
      // Not counted.
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") report();
    else visibleSince = Date.now();
  });
  window.addEventListener("pagehide", report);
}
