/** The Random tab was clicked: its page draws a new map, instead of showing the last one again. */
let wanted = false;

export function askDraw(): void {
  wanted = true;
}

/** True once per click. */
export function takeDraw(): boolean {
  const value = wanted;
  wanted = false;
  return value;
}
