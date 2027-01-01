import { useEffect, useRef, useState } from "react";

export interface Polled<T> {
  data: T | null;
  /** The last answer could not be had: what is shown is the one before. */
  failed: boolean;
  /** The figures shown are still those of the period chosen before. */
  waiting: boolean;
  at: number;
}

/**
 * Asks the same address again and again. What was read stays on screen in the meantime, and
 * nothing is asked while the page is hidden: it catches up when it is looked at again.
 */
export function usePolled<T>(url: string | null, every: number, paused: boolean): Polled<T> {
  const [state, setState] = useState<{ url: string | null; data: T | null; failed: boolean; at: number }>({ url: null, data: null, failed: false, at: 0 });
  const readAt = useRef(0);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    let asking = false;
    const ask = async () => {
      if (asking) return;
      asking = true;
      try {
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as T;
        if (!alive) return;
        readAt.current = Date.now();
        setState({ url, data, failed: false, at: Date.now() });
      } catch {
        if (alive) setState((before) => ({ ...before, failed: true }));
      } finally {
        asking = false;
      }
    };
    readAt.current = 0;
    void ask();
    if (paused) return () => void (alive = false);
    const timer = window.setInterval(() => document.visibilityState === "visible" && void ask(), every);
    const back = () => document.visibilityState === "visible" && Date.now() - readAt.current > every && void ask();
    document.addEventListener("visibilitychange", back);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [url, every, paused]);

  return { data: state.data, failed: state.failed, waiting: state.data != null && state.url !== url, at: state.at };
}
