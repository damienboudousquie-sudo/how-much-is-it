import { Component, type ReactNode } from "react";
import { useI18n } from "./i18n";
import { trackProblem } from "./track";

const KEY = "osu-pp-lookup:reloaded";

/**
 * After an update of the site, a tab left open asks for page files that no longer exist.
 * Reloading brings the new version. Done at most once a minute, so a real failure never loops.
 */
export function reloadOnce(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

export function watchUpdates(): void {
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadOnce()) event.preventDefault();
  });
}

function Crashed() {
  const { t } = useI18n();
  return (
    <p className="notice error" role="alert">
      {t.pageCrashed}{" "}
      <button type="button" className="link-button" onClick={() => window.location.reload()}>
        {t.pageReload}
      </button>
    </p>
  );
}

/** One broken page never blanks the whole site: the header and the search stay. `quiet`: an extra block just goes. */
export class PageBoundary extends Component<{ children: ReactNode; at: string; quiet?: boolean }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    trackProblem(error);
  }

  override componentDidUpdate(before: { at: string }): void {
    if (this.state.failed && before.at !== this.props.at) this.setState({ failed: false });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return this.props.quiet ? null : <Crashed />;
  }
}
