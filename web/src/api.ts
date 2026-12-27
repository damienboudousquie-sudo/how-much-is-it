import type { ApiErrorBody, CalculateRequest, CalculateResponse, DiscoverRequest, DiscoverResponse, HealthResponse, LookupRequest, LookupResponse, SearchResponse } from "@osu-pp/shared";
import { copyFor, currentLang } from "./i18n";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: ApiErrorBody["error"]["code"] | "network",
  ) {
    super(message);
    this.name = "ApiError";
  }
}


async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", "x-lang": currentLang(), ...init?.headers },
    });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(copyFor(currentLang()).network, "network");
  }
  if (!response.ok) {
    let message = copyFor(currentLang()).searchFailed;
    let code: ApiError["code"] = "unavailable";
    try {
      const body = (await response.json()) as ApiErrorBody;
      message = body.error.message;
      code = body.error.code;
    } catch {
      message = response.statusText || message;
    }
    throw new ApiError(message, code);
  }
  return response.json() as Promise<T>;
}

export function fetchHealth(): Promise<HealthResponse> {
  return request("/api/health");
}

export function fetchSearch(query: string, signal: AbortSignal, ranked = false): Promise<SearchResponse> {
  return request(`/api/search?q=${encodeURIComponent(query)}${ranked ? "&ranked=1" : ""}`, { signal });
}

export function fetchLookup(body: LookupRequest): Promise<LookupResponse> {
  return request("/api/lookup", { method: "POST", body: JSON.stringify(body) });
}

export function fetchDiscover(body: DiscoverRequest, signal: AbortSignal): Promise<DiscoverResponse> {
  return request("/api/discover", { method: "POST", body: JSON.stringify(body), signal });
}

export function fetchCalculate(body: CalculateRequest): Promise<CalculateResponse> {
  return request("/api/calculate", { method: "POST", body: JSON.stringify(body) });
}

const prefetched = new Set<number>();

/** Fire and forget: the server starts loading the map before the click lands. */
export function prefetchMap(beatmapId: number, beatmapsetId: number | null): void {
  if (prefetched.has(beatmapId)) return;
  prefetched.add(beatmapId);
  void fetch("/api/prefetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ beatmapId, beatmapsetId }),
    keepalive: true,
  }).catch(() => prefetched.delete(beatmapId));
}

const enc = encodeURIComponent;

export function fetchUser(name: string, mode: string | null, signal?: AbortSignal): Promise<import("@osu-pp/shared").ProfileInsights> {
  return request(`/api/user/${enc(name)}${mode ? `?mode=${mode}` : ""}`, { signal });
}

export function fetchCompare(a: string, b: string, mode: string | null, signal?: AbortSignal): Promise<import("@osu-pp/shared").CompareResponse> {
  return request(`/api/compare?a=${enc(a)}&b=${enc(b)}${mode ? `&mode=${mode}` : ""}`, { signal });
}

export function fetchPopular(mode: string, pp: number, signal?: AbortSignal): Promise<import("@osu-pp/shared").PopularResponse> {
  return request(`/api/popular?mode=${mode}&pp=${pp}`, { signal });
}

export function fetchWorth(mode: string, maps: string[]): Promise<import("@osu-pp/shared").WorthResponse> {
  return request(`/api/worth?mode=${enc(mode)}&maps=${maps.join(",")}`);
}

export function fetchFriends(how: "page" | "fresh" | "quiet"): Promise<import("@osu-pp/shared").FriendsResponse> {
  return request(`/api/friends${how === "page" ? "" : `?${how}=1`}`, { cache: "no-store" });
}

export function fetchFriendsOnMap(id: number, mode: string, signal?: AbortSignal): Promise<import("@osu-pp/shared").FriendsOnMapResponse> {
  return request(`/api/friends/map/${id}?mode=${enc(mode)}`, { signal, cache: "no-store" });
}

export function fetchRandom(skip: number[]): Promise<import("@osu-pp/shared").RandomResponse> {
  return request(`/api/random${skip.length ? `?skip=${skip.join(",")}` : ""}`, { cache: "no-store" });
}

export function sendReplay(replay: import("@osu-pp/shared").ReplayRequest): Promise<import("@osu-pp/shared").ReplayResponse> {
  return request("/api/replay", { method: "POST", body: JSON.stringify(replay) });
}

export function fetchLivePp(play: import("@osu-pp/shared").ReplayLiveRequest): Promise<import("@osu-pp/shared").ReplayLiveResponse> {
  return request("/api/replay/live", { method: "POST", body: JSON.stringify(play) });
}

export function fetchSkins(): Promise<import("@osu-pp/shared").SkinsResponse> {
  return request("/api/skins");
}

export function fetchChecksums(ids: number[]): Promise<import("@osu-pp/shared").CollectionResponse> {
  return request("/api/collection", { method: "POST", body: JSON.stringify({ ids }) });
}

export function fetchProfile(mode: string, signal?: AbortSignal): Promise<import("@osu-pp/shared").ProfileInsights> {
  return request(`/api/profile?mode=${encodeURIComponent(mode)}`, { signal });
}
