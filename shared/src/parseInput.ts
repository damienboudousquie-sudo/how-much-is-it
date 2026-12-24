import type { Mode } from "./types";

export type ParsedInput =
  | { kind: "beatmap"; beatmapId: number; beatmapsetId?: number; modeHint?: Mode }
  | { kind: "beatmapset"; beatmapsetId: number }
  | { kind: "user"; user: string; modeHint?: Mode }
  | { kind: "query"; query: string };

const MODE_HINT: Record<string, Mode> = {
  osu: "osu",
  taiko: "taiko",
  fruits: "catch",
  mania: "mania",
};

export function validId(id: number): boolean {
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647;
}

/** A player id or name as it stands in an address. osu! names: letters, digits, spaces, - _ [ ]. */
export function readUser(raw: string | undefined): string | null {
  if (!raw) return null;
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  name = name.trim().replace(/^@/, "");
  return /^[A-Za-z0-9 _[\]-]{1,20}$/.test(name) ? name : null;
}

export function parseInput(raw: string): ParsedInput {
  const text = raw.trim();
  if (!text) return { kind: "query", query: "" };

  if (/^\d{1,10}$/.test(text)) {
    const id = Number(text);
    if (validId(id)) return { kind: "beatmap", beatmapId: id };
    return { kind: "query", query: text.slice(0, 100) };
  }

  let url: URL;
  try {
    // Links are often pasted without https://
    url = new URL(/^(?:[a-z]+\.)?(?:ppy\.sh|how-much-is-it\.com)\//i.test(text) || /^osu\.ppy\.sh\//i.test(text) ? `https://${text}` : text);
  } catch {
    return { kind: "query", query: text.slice(0, 100) };
  }

  const host = url.hostname.toLowerCase();
  if (host === "how-much-is-it.com" || host === "www.how-much-is-it.com") {
    // A link to a map of this site.
    const own = url.pathname.match(/^\/b\/(\d+)\/?$/) ?? url.hash.match(/^#\/?(?:osu|taiko|catch|mania)\/b\/(\d+)$/);
    const beatmapId = Number(own?.[1]);
    if (own && validId(beatmapId)) return { kind: "beatmap", beatmapId };
    const player = readUser(url.pathname.match(/^\/u\/([^/]+)\/?$/)?.[1]);
    if (player) return { kind: "user", user: player };
  }
  if (host !== "osu.ppy.sh" && !host.endsWith(".ppy.sh")) {
    return { kind: "query", query: text.slice(0, 100) };
  }

  const beatmapPath = url.pathname.match(/^\/(?:beatmaps|b)\/(\d+)(?=[/&]|$)/);
  if (beatmapPath) {
    const beatmapId = Number(beatmapPath[1]);
    if (!validId(beatmapId)) return { kind: "query", query: text.slice(0, 100) };
    return { kind: "beatmap", beatmapId };
  }

  const userPath = url.pathname.match(/^\/(?:users|u)\/([^/]+)(?:\/(osu|taiko|fruits|mania))?\/?$/);
  const user = readUser(userPath?.[1]);
  if (user) return { kind: "user", user, modeHint: userPath?.[2] ? MODE_HINT[userPath[2]] : undefined };

  const setPath = url.pathname.match(/^\/(?:beatmapsets|s)\/(\d+)/);
  if (!setPath) return { kind: "query", query: text.slice(0, 100) };

  const beatmapsetId = Number(setPath[1]);
  if (!validId(beatmapsetId)) return { kind: "query", query: text.slice(0, 100) };

  const hash = url.hash.replace(/^#/, "");
  const hashed = hash.match(/^(osu|taiko|fruits|mania)\/(\d+)$/);
  if (hashed) {
    const beatmapId = Number(hashed[2]);
    if (!validId(beatmapId)) return { kind: "beatmapset", beatmapsetId };
    return {
      kind: "beatmap",
      beatmapId,
      beatmapsetId,
      modeHint: MODE_HINT[hashed[1]],
    };
  }

  const hashId = hash.match(/^(\d+)$/);
  if (hashId) {
    const beatmapId = Number(hashId[1]);
    if (validId(beatmapId)) return { kind: "beatmap", beatmapId, beatmapsetId };
  }

  return { kind: "beatmapset", beatmapsetId };
}
