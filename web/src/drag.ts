/**
 * Follows the pointer from a press until it is let go, or until the browser takes it away (a scroll
 * that starts on a phone, a call): without that second case the page went on following the finger.
 */
export function follow(move: (event: PointerEvent) => void, end?: () => void): void {
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    end?.();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}
