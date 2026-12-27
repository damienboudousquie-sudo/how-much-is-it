/** Which friends' plays the player has already been shown. A play's key ends with its date in ms. */

export const dateOf = (key: string) => Number(key.slice(key.lastIndexOf(":") + 1));

/** The plays to announce: not seen yet, and not older than the start of the count. */
export function notSeen(keys: Iterable<string>, seen: ReadonlySet<string>, since: number): string[] {
  return [...keys].filter((key) => !seen.has(key) && !(dateOf(key) < since));
}

/** The list to save, the plays still on the page last: when it is cut, they are the ones to stay. */
export function withSeen(seen: ReadonlySet<string>, shown: ReadonlySet<string>, max: number): string[] {
  return [...[...seen].filter((key) => !shown.has(key)), ...shown].slice(-max);
}
