import "./env";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply } from "fastify";
import { apiKeyConfigured, mirrorHealth, rankForPp } from "./osuApi";
import { apiMode, InputError, MONITOR_RANGES, type Mode, type MonitorResponse, type SkinsResponse } from "@osu-pp/shared";
import { parseCalculate, parseDiscover, parseLookup } from "./body";
import { host, port, repoRoot } from "./env";
import { AppError } from "./errors";
import { currentUser, isAdmin } from "./account";
import { addFeedback, deleteFeedback, listFeedback, updateFeedback } from "./feedback";
import { visitorOf, rateKey } from "./cloudflare";
import { comparePlayers } from "./compare";
import { friendsOnMap, friendsPage } from "./friends";
import { randomMaps } from "./random";
import { readWanted, worthOf } from "./worth";
import { discordInvite, registerCommands, registerDiscord } from "./discord";
import { allowed, foreignPage, tooMany, weightOf } from "./limits";
import { mapInfos } from "./mapMeta";
import { registerPages } from "./pages";
import { publicPlayer } from "./players";
import { popularMaps } from "./popular";
import { skinList } from "./skins";
import { livePp, parseLive, parseReplay, replayPp } from "./replay";
import { deleteAccount, startHistoryJob } from "./account";
import { completeLogin, loginErrorCookie, loginRedirect, logout, me, publicUrl, returnPath, SESSION_MAX_AGE, sessionCookie, sessionFromCookie, setMarks, returnCookie, returnFromCookie, stateCookie, stateFromCookie } from "./account";
import { handleShutdown } from "./shutdown";
import { bindLang, tr } from "./locale";
import { exportPacked, staleCount } from "./patternStore";
import { fetchBeatmapText } from "./beatmapCache";
import { mapAudio } from "./audio";
import { askedCombos, recommend } from "./recommend";
import { neighbourStats, startNeighbourCrawler } from "./neighbors";
import { avatarBytes, coverBytes, flagBytes, profileInsights, publicInsights } from "./profile";
import { readMonitor, recordBrowserProblem, recordProblem, recordRequest, startMonitor } from "./monitor";
import { siteState } from "./siteState";
import { countHere, onlineNow, pageOf, readStats, recordEvent, recordHit, recordLeave } from "./stats";
import { catalogHealth, startCatalogueWarmer, warmerStatus } from "./ppDb";
import { scanStatus, startFullScan } from "./scan";
import { calculate, discover, lookup, prefetch, search, warmFinderIndex, type Timing } from "./service";

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? "info" },
  disableRequestLogging: true,
  // Nothing sent to the site is big, save the two routes with BIG_BODY.
  bodyLimit: 64 * 1024,
  // A request sent one byte at a time does not hold a connection for ever.
  requestTimeout: 30_000,
});
const BIG_BODY = { bodyLimit: 1024 * 1024 };

/** The site's own host (how-much-is-it.com), when PUBLIC_URL or SITE_ADDRESS gives it. */
const siteHost = (() => {
  try {
    return new URL(publicUrl()).host;
  } catch {
    return "";
  }
})();

/**
 * What the page may load and where it may be shown. Scripts only come from the site itself,
 * so text written by someone else (a map title, a player name) can never run as code.
 */
const SECURITY_HEADERS: [string, string][] = [
  [
    "content-security-policy",
    [
      // Everything is closed, then opened one by one.
      "default-src 'none'",
      "script-src 'self'",
      "script-src-attr 'none'",
      "style-src 'self'",
      "img-src 'self' data: blob: https://dl.issou.best https://assets.ppy.sh https://a.ppy.sh https://i.ppy.sh https://osu.ppy.sh",
      "media-src 'self' blob: https://b.ppy.sh",
      "font-src 'self'",
      "connect-src 'self' blob: https://dl.issou.best",
      "manifest-src 'self'",
      "object-src 'none'",
      "frame-src 'none'",
      "worker-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      // The page may not turn text into HTML or code, even by mistake.
      "require-trusted-types-for 'script'",
      "trusted-types 'none'",
      ...(publicUrl().startsWith("https://") ? ["upgrade-insecure-requests"] : []),
    ].join("; "),
  ],
  ["x-content-type-options", "nosniff"],
  ["x-frame-options", "DENY"],
  ["referrer-policy", "strict-origin-when-cross-origin"],
  ["permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), display-capture=(), browsing-topics=()"],
  ["cross-origin-opener-policy", "same-origin"],
  ["x-permitted-cross-domain-policies", "none"],
  ...(publicUrl().startsWith("https://") ? ([["strict-transport-security", "max-age=31536000"]] as [string, string][]) : []),
];

app.addHook("onRequest", (request, reply, done) => {
  bindLang(request.headers["x-lang"]);
  for (const [name, value] of SECURITY_HEADERS) reply.header(name, value);
  // What the API answers is for this site's pages only.
  if (request.routeOptions.url?.startsWith("/api/")) reply.header("cross-origin-resource-policy", "same-origin");
  done();
});

/** Every request counts, by the route it reaches and not by how its address is written. */
app.addHook("onRequest", async (request, reply) => {
  const route = request.routeOptions.url;
  if (route === "/api/discord") return;
  const who = rateKey(visitorOf(request).ip);
  const weight = weightOf(route);
  if (allowed(who, "any") && (!weight || allowed(who, weight))) return;
  reply.header("retry-after", "60");
  return sendError(reply, tooMany());
});

app.addHook("onRequest", (request, reply, done) => {
  // One address for the site: a sign-in made on the bare domain is not seen on www.
  if (siteHost && request.method === "GET" && request.headers.host === `www.${siteHost}` && request.url.startsWith("/") && !request.routeOptions.url?.startsWith("/api/")) {
    reply.redirect(`${publicUrl()}${request.url}`, 301);
    return;
  }
  done();
});

/** Another site's page may not act for a visitor: changes only come from pages of this site. */
app.addHook("onRequest", async (request, reply) => {
  if (request.method === "GET" || request.method === "HEAD" || request.routeOptions.url === "/api/discord") return;
  if (foreignPage(request.headers)) return sendError(reply, new AppError("invalid", "Bad request.", 403));
});

/** How long each answer took, for the owner's page: by route, never by address or visitor. */
app.addHook("onResponse", (request, reply, done) => {
  recordRequest(request.routeOptions.url, reply.statusCode, reply.elapsedTime, String(reply.getHeader("content-type") ?? "").startsWith("text/html"));
  done();
});

/** JSON answers (a page of maps is ~30 KB) are compressed; files are served pre-compressed. */
app.addHook("onSend", async (request, reply, payload) => {
  if (typeof payload !== "string" || payload.length < 1024) return payload;
  if (!/application\/(json|xml)|text\/html/.test(String(reply.getHeader("content-type") ?? ""))) return payload;
  const accepts = String(request.headers["accept-encoding"] ?? "");
  const vary = reply.getHeader("vary");
  reply.header("vary", vary ? `${String(vary)}, accept-encoding` : "accept-encoding");
  if (/\bbr\b/.test(accepts)) {
    reply.header("content-encoding", "br");
    return brotliCompressSync(payload, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
  }
  if (/\bgzip\b/.test(accepts)) {
    reply.header("content-encoding", "gzip");
    return gzipSync(payload, { level: 6 });
  }
  return payload;
});

function sendError(reply: FastifyReply, error: unknown): FastifyReply {
  if (reply.sent) return reply;
  if (error instanceof AppError) {
    if (error.status >= 500) recordProblem(reply.request.routeOptions.url, error);
    reply.status(error.status).send({ error: { code: error.code, message: error.message } });
    return reply;
  }
  if (error instanceof InputError) {
    reply.status(400).send({ error: { code: "invalid", message: tr(error.message, error.vars) } });
    return reply;
  }
  if (error instanceof Error && error.name === "AbortError") return reply;
  reply.log.error(error);
  recordProblem(reply.request.routeOptions.url, error);
  reply.status(500).send({ error: { code: "unavailable", message: tr("internal") } });
  return reply;
}

/** Aborts work when the browser gives up on the request (a newer search replaced it). */
function abortOnClose(reply: FastifyReply): AbortController {
  const controller = new AbortController();
  reply.raw.on("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller;
}

app.get("/api/health", async () => ({ ok: true as const, apiKeyConfigured: apiKeyConfigured(), discordInvite: discordInvite() }));

/** Requests to the pp catalogue mirror, for troubleshooting (owner only). */
app.get("/api/health/catalog", async (request, reply) => {
  try {
    requireAdmin(request.headers.cookie);
    return { ...catalogHealth(), warmer: warmerStatus(), whoPlays: neighbourStats() };
  } catch (error) {
    return sendError(reply, error);
  }
});

/** Progress of the full catalogue scan. */
app.get("/api/scan", async () => scanStatus());

/**
 * Every map type known so far, compact and gzipped. Saved as data/patterns-seed.json.gz in
 * the repository, it lets a fresh server know the whole catalogue from the start.
 */
app.get("/api/patterns-seed.json.gz", async (_request, reply) => {
  const body = await exportPacked();
  return reply
    .header("content-type", "application/gzip")
    .header("content-disposition", 'attachment; filename="patterns-seed.json.gz"')
    .header("cache-control", "no-store")
    .send(body);
});

/** Which beatmap mirrors answer from this host, for troubleshooting (owner only). */
app.get("/api/health/mirrors", async (request, reply) => {
  try {
    requireAdmin(request.headers.cookie);
    return { mirrors: mirrorHealth() };
  } catch (error) {
    return sendError(reply, error);
  }
});

app.get("/api/search", async (request, reply) => {
  const params = request.query as { q?: unknown; ranked?: unknown };
  const query = typeof params.q === "string" ? params.q : "";
  const ranked = params.ranked === "1" || params.ranked === "true";
  const controller = abortOnClose(reply);
  try {
    return await search(query, controller.signal, ranked);
  } catch (error) {
    return sendError(reply, error);
  }
});

app.post("/api/lookup", async (request, reply) => {
  try {
    const timing: Timing = {};
    const start = performance.now();
    const result = await lookup(parseLookup(request.body), timing);
    timing.total = performance.now() - start;
    reply.header("server-timing", Object.entries(timing).map(([name, ms]) => `${name};dur=${ms.toFixed(0)}`).join(", "));
    return result;
  } catch (error) {
    return sendError(reply, error);
  }
});

app.post("/api/discover", async (request, reply) => {
  const controller = abortOnClose(reply);
  try {
    return await discover(parseDiscover(request.body), controller.signal);
  } catch (error) {
    return sendError(reply, error);
  }
});

/** The raw .osu file, for the auto player drawn in the browser. */
app.get("/api/osu/:id", async (request, reply) => {
  const id = Number((request.params as { id?: string }).id);
  if (!Number.isInteger(id) || id <= 0 || id > 1e9) {
    return sendError(reply, new AppError("invalid", tr("request.beatmap"), 400));
  }
  try {
    const text = await fetchBeatmapText(id);
    reply.header("content-type", "text/plain; charset=utf-8").header("cache-control", "public, max-age=86400");
    return text;
  } catch (error) {
    return sendError(reply, error);
  }
});

/** A map's background, from this site: osu!'s own address does not let a page copy the picture into a video. */
app.get("/api/backdrop/:set", async (request, reply) => {
  const set = String((request.params as { set: string }).set);
  if (!/^[1-9]\d{0,9}$/.test(set)) return reply.code(400).send();
  try {
    const at = (name: string) => coverBytes(`https://assets.ppy.sh/beatmaps/${set}/covers/${name}.jpg`).catch(() => null);
    const image = (await at("fullsize")) ?? (await at("cover@2x"));
    if (!image) return reply.code(404).send();
    return reply.header("cache-control", "public, max-age=604800").header("content-type", image.type).send(image.body);
  } catch {
    return reply.code(502).send();
  }
});

/** The full song of a map (pulled from its .osz), for the auto player. */
app.get("/api/audio/:id", async (request, reply) => {
  const id = Number((request.params as { id?: string }).id);
  const hint = Number((request.query as { s?: string }).s ?? 0);
  if (!Number.isInteger(id) || id <= 0 || id > 1e9) {
    return sendError(reply, new AppError("invalid", tr("request.beatmap"), 400));
  }
  try {
    const { bytes, type } = await mapAudio(id, Number.isInteger(hint) && hint > 0 ? hint : null);
    reply.header("content-type", type).header("cache-control", "public, max-age=604800");
    return reply.send(bytes);
  } catch (error) {
    return sendError(reply, error);
  }
});

app.post("/api/prefetch", async (request, reply) => {
  const body = (request.body ?? {}) as { beatmapId?: unknown; beatmapsetId?: unknown };
  const id = typeof body.beatmapId === "number" && Number.isInteger(body.beatmapId) && body.beatmapId > 0 ? body.beatmapId : null;
  const setId = typeof body.beatmapsetId === "number" && Number.isInteger(body.beatmapsetId) && body.beatmapsetId > 0 ? body.beatmapsetId : null;
  if (id != null) prefetch(id, setId);
  return reply.status(204).send();
});

/* ---------- sign in with osu!, marks, top plays ---------- */

/**
 * Sign-in pages are only hops to and from osu.ppy.sh: never cached, never indexed, and the
 * one-time code never leaks through the Referer header.
 */
app.addHook("onSend", async (request, reply, payload) => {
  const route = request.routeOptions.url ?? "";
  if (route.startsWith("/api/")) reply.header("x-robots-tag", "noindex, nofollow");
  if (route.startsWith("/api/auth/")) {
    reply.header("cache-control", "no-store");
    reply.header("referrer-policy", "no-referrer");
  }
  return payload;
});

app.get("/api/auth/login", async (request, reply) => {
  try {
    // Start on the host osu! comes back to, or the cookie below would be on another one.
    const query = request.query as { moved?: string; back?: string };
    const back = returnPath(query.back);
    if (query.moved !== "1" && siteHost && request.headers.host !== siteHost) return reply.redirect(`${publicUrl()}/api/auth/login?moved=1&back=${encodeURIComponent(back)}`);
    const { url, state } = loginRedirect();
    reply.header("set-cookie", [stateCookie(state), returnCookie(back)]);
    return reply.redirect(url);
  } catch (error) {
    return sendError(reply, error);
  }
});

app.get("/api/auth/callback", async (request, reply) => {
  const params = request.query as { code?: unknown; state?: unknown; error?: unknown };
  if (typeof params.code !== "string" || typeof params.state !== "string") {
    // osu!'s own codes (access_denied…) only: a link must not put a sentence of its choice on the site.
    const code = typeof params.error === "string" && /^[a-z_]{1,40}$/.test(params.error) ? params.error : null;
    reply.header("set-cookie", loginErrorCookie(code ? `osu!: ${code}` : "Sign-in cancelled."));
    return reply.redirect("/");
  }
  try {
    const session = await completeLogin(params.code, params.state, stateFromCookie(request.headers.cookie));
    void countHere("events", "login_done").catch(() => undefined);
    const back = returnFromCookie(request.headers.cookie);
    reply.header("set-cookie", [sessionCookie(session, SESSION_MAX_AGE), stateCookie(""), returnCookie("/")]);
    // 303: the browser lands on a page of the site with a clean address (no code in it).
    return reply.redirect(back, 303);
  } catch (error) {
    request.log.warn({ err: error }, "osu! sign-in failed");
    const message = error instanceof Error ? error.message : "Sign-in failed.";
    reply.header("set-cookie", loginErrorCookie(message));
    return reply.redirect("/");
  }
});

/** Global rank for a pp total (signed-in players get an estimate below the top 10,000). */
app.get("/api/rank", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    const pp = Number((request.query as { pp?: string }).pp);
    if (!Number.isFinite(pp) || pp <= 0 || pp > 100000) throw new InputError("pp must be a positive number.");
    const profile = currentUser(sessionFromCookie(request.headers.cookie));
    const anchor = profile?.pp && profile.rank ? { pp: profile.pp, rank: profile.rank } : undefined;
    return { result: await rankForPp(pp, anchor, profile?.mode ?? "osu") };
  } catch (error) {
    return sendError(reply, error);
  }
});

/** Farm maps suggested from the signed-in player's top plays. */
app.get("/api/recommend", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    const skip = readIds((request.query as { skip?: string }).skip);
    return await recommend(sessionFromCookie(request.headers.cookie), skip, askedMode(request.query), askedCombos((request.query as { with?: unknown }).with, (request.query as { either?: unknown }).either));
  } catch (error) {
    return sendError(reply, error);
  }
});

/** Maps drawn at random among the ones that look like the signed-in player's top plays. */
app.get("/api/random", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    return await randomMaps(sessionFromCookie(request.headers.cookie), readIds((request.query as { skip?: string }).skip), askedMode(request.query));
  } catch (error) {
    return sendError(reply, error);
  }
});

/** pp of a few maps for several accuracies and misses, to tell from which score they are worth it. */
app.get("/api/worth", async (request, reply) => {
  try {
    const query = request.query as { maps?: unknown };
    const answer = await worthOf(askedMode(request.query) ?? "osu", readWanted(query.maps), rateKey(visitorOf(request).ip));
    reply.header("cache-control", answer.missing.length ? "no-store" : "private, max-age=3600");
    return answer;
  } catch (error) {
    return sendError(reply, error);
  }
});

/* ---------- friends ---------- */

/** The signed-in player's osu! friends, their new top plays and who went past the player. */
app.get("/api/friends", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    const query = request.query as { fresh?: string; quiet?: string };
    return await friendsPage(sessionFromCookie(request.headers.cookie), { fresh: query.fresh === "1", quiet: query.quiet === "1" });
  } catch (error) {
    return sendError(reply, error);
  }
});

/** What the player's friends have on a map. */
app.get("/api/friends/map/:id", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    const id = Number((request.params as { id?: string }).id);
    if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw new AppError("invalid", tr("request.beatmap"), 400);
    return await friendsOnMap(sessionFromCookie(request.headers.cookie), id, askedMode(request.query));
  } catch (error) {
    return sendError(reply, error);
  }
});

function readIds(raw: unknown): Set<number> {
  return new Set(String(raw ?? "").split(",").slice(0, 400).map(Number).filter((id) => Number.isInteger(id) && id > 0));
}

/** ?mode= on the player pages: osu, taiko, catch (or fruits), mania; absent = the player's main mode. */
function askedMode(query: unknown): Mode | undefined {
  const raw = (query as { mode?: string }).mode;
  return raw === "catch" ? "catch" : (apiMode(raw) ?? undefined);
}

/** "My profile": player card and "if I had FC'd" for the signed-in player. */
app.get("/api/profile", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    return await profileInsights(sessionFromCookie(request.headers.cookie), askedMode(request.query));
  } catch (error) {
    return sendError(reply, error);
  }
});

/** The signed-in player's banner from this origin, for the PNG card. */
app.get("/api/profile/cover", async (request, reply) => {
  const profile = currentUser(sessionFromCookie(request.headers.cookie));
  if (!profile) return reply.code(401).send();
  try {
    const image = await coverBytes(profile.coverUrl);
    if (!image) return reply.code(404).send();
    reply.header("cache-control", "private, max-age=3600");
    reply.header("content-type", image.type);
    return reply.send(image.body);
  } catch {
    return reply.code(502).send();
  }
});

/** The banner of a public player page, for its PNG card. Read from the page's own data, never from an address given here. */
app.get("/api/cover/:id", async (request, reply) => {
  const id = String((request.params as { id: string }).id);
  if (!/^\d{1,10}$/.test(id)) return reply.code(400).send();
  try {
    const image = await coverBytes((await publicPlayer(id, askedMode(request.query))).profile.coverUrl);
    if (!image) return reply.code(404).send();
    return reply.header("cache-control", "public, max-age=3600").header("content-type", image.type).send(image.body);
  } catch {
    return reply.code(502).send();
  }
});

/* ---------- any player ---------- */

app.get("/api/user/:name", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    return await publicInsights(String((request.params as { name?: string }).name ?? ""), askedMode(request.query));
  } catch (error) {
    return sendError(reply, error);
  }
});

app.get("/api/compare", async (request, reply) => {
  try {
    reply.header("cache-control", "no-store");
    const { a, b } = request.query as { a?: string; b?: string };
    return await comparePlayers(String(a ?? ""), String(b ?? ""), askedMode(request.query));
  } catch (error) {
    return sendError(reply, error);
  }
});

/* ---------- lists ---------- */

app.get("/api/popular", async (request, reply) => {
  try {
    const pp = Number((request.query as { pp?: string }).pp);
    if (!Number.isFinite(pp) || pp <= 0 || pp > 40_000) throw new InputError("request.invalid");
    return await popularMaps(askedMode(request.query) ?? "osu", pp);
  } catch (error) {
    return sendError(reply, error);
  }
});

/** pp of a replay read in the browser: only its judgements arrive here, never the file. */
app.post("/api/replay", async (request, reply) => {
  try {
    return await replayPp(parseReplay(request.body));
  } catch (error) {
    return sendError(reply, error);
  }
});

/** pp all along a replay, from what the browser read in it. */
app.post("/api/replay/live", BIG_BODY, async (request, reply) => {
  try {
    return await livePp(parseLive(request.body));
  } catch (error) {
    return sendError(reply, error);
  }
});

app.get("/api/skins", async (_request, reply): Promise<SkinsResponse> => {
  reply.header("cache-control", "public, max-age=3600");
  return { skins: await skinList() };
});

/** Checksums of maps, to build an osu! collection in the browser. */
app.post("/api/collection", async (request, reply) => {
  try {
    const raw = (request.body as { ids?: unknown } | null)?.ids;
    const ids = (Array.isArray(raw) ? raw : []).filter((id): id is number => Number.isInteger(id) && id > 0 && id <= 2_147_483_647).slice(0, 1000);
    const infos = await mapInfos(ids);
    return { checksums: Object.fromEntries([...infos].filter(([, info]) => info.md5).map(([id, info]) => [id, info.md5])) };
  } catch (error) {
    return sendError(reply, error);
  }
});

/** Country flags served from here, so that no other company sees who visits. */
app.get("/api/flag/:code", async (request, reply) => {
  const code = String((request.params as { code: string }).code).toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) return reply.code(404).send();
  const image = await flagBytes(code).catch(() => null);
  if (!image) return reply.code(404).send();
  return reply.header("cache-control", "public, max-age=2592000").header("content-type", "image/png").send(image);
});

/** Avatars served from this origin, so the player card can be exported as a PNG. */
app.get("/api/avatar/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  if (!Number.isInteger(id) || id <= 0 || id > 1e9) return reply.code(400).send();
  try {
    const image = await avatarBytes(id);
    if (!image) return reply.code(404).send();
    reply.header("cache-control", "public, max-age=86400");
    reply.header("content-type", image.type);
    return reply.send(image.body);
  } catch {
    return reply.code(502).send();
  }
});

/* ---------- visit stats (owner only) ---------- */

function hitInput(request: { body: unknown; headers: Record<string, string | string[] | undefined>; ip: string }) {
  const { ip, country } = visitorOf(request);
  return {
    body: request.body,
    ip,
    userAgent: String(request.headers["user-agent"] ?? ""),
    country,
    lang: String(request.headers["x-lang"] ?? ""),
    host: String(request.headers.host ?? ""),
    signedIn: currentUser(sessionFromCookie(request.headers.cookie as string | undefined)) != null,
  };
}

for (const [path, record] of [
  ["/api/hit", recordHit],
  ["/api/leave", recordLeave],
  ["/api/event", recordEvent],
] as const) {
  app.post(path, async (request, reply) => {
    try {
      await record(hitInput(request));
    } catch (error) {
      request.log.warn({ err: error }, "stats failed");
    }
    return reply.code(204).send();
  });
}

/** An error of the page in a visitor's browser: the message and the kind of page only. */
app.post("/api/problem", async (request, reply) => {
  const body = (request.body ?? {}) as { path?: unknown; message?: unknown };
  recordBrowserProblem(pageOf(typeof body.path === "string" ? body.path : ""), body.message);
  return reply.code(204).send();
});

app.get("/api/monitor", async (request, reply): Promise<MonitorResponse | FastifyReply> => {
  try {
    requireAdmin(request.headers.cookie);
    reply.header("cache-control", "no-store");
    const range = MONITOR_RANGES.find((value) => value === (request.query as { range?: string }).range) ?? "1h";
    const [figures, state] = await Promise.all([readMonitor(range), siteState()]);
    return { ...figures, state };
  } catch (error) {
    return sendError(reply, error);
  }
});

app.get("/api/stats", async (request, reply) => {
  try {
    requireAdmin(request.headers.cookie);
    reply.header("cache-control", "no-store");
    return await readStats(Number((request.query as { days?: string }).days ?? 30));
  } catch (error) {
    return sendError(reply, error);
  }
});

/* ---------- feedback ---------- */

function requireAdmin(cookie: string | undefined): void {
  const user = currentUser(sessionFromCookie(cookie));
  if (!user) throw new AppError("signed_out", "Sign in with osu! first.", 401);
  if (!isAdmin(user)) throw new AppError("not_found", "Not found.", 404);
}

app.post("/api/feedback", async (request, reply) => {
  try {
    const user = currentUser(sessionFromCookie(request.headers.cookie));
    const lang = String(request.headers["x-lang"] ?? "");
    await addFeedback(request.body, rateKey(visitorOf(request).ip), user ? { id: user.id, username: user.username } : null, lang);
    return { ok: true };
  } catch (error) {
    return sendError(reply, error);
  }
});

app.get("/api/feedback", async (request, reply) => {
  try {
    requireAdmin(request.headers.cookie);
    reply.header("cache-control", "no-store");
    return { items: await listFeedback() };
  } catch (error) {
    return sendError(reply, error);
  }
});

app.patch("/api/feedback/:id", async (request, reply) => {
  try {
    requireAdmin(request.headers.cookie);
    const done = Boolean((request.body as { done?: unknown } | null)?.done);
    await updateFeedback(String((request.params as { id?: string }).id ?? ""), done);
    return { ok: true };
  } catch (error) {
    return sendError(reply, error);
  }
});

app.delete("/api/feedback/:id", async (request, reply) => {
  try {
    requireAdmin(request.headers.cookie);
    await deleteFeedback(String((request.params as { id?: string }).id ?? ""));
    return { ok: true };
  } catch (error) {
    return sendError(reply, error);
  }
});

app.post("/api/auth/logout", async (request, reply) => {
  logout(sessionFromCookie(request.headers.cookie));
  reply.header("set-cookie", sessionCookie("", 0));
  return { ok: true };
});

app.get("/api/me", async (request, reply) => {
  reply.header("cache-control", "no-store");
  try {
    return await me(sessionFromCookie(request.headers.cookie));
  } catch (error) {
    return sendError(reply, error);
  }
});

/** Everything kept about the signed-in player, deleted for good. */
app.delete("/api/me", async (request, reply) => {
  try {
    await deleteAccount(sessionFromCookie(request.headers.cookie));
    reply.header("set-cookie", sessionCookie("", 0));
    return { ok: true };
  } catch (error) {
    return sendError(reply, error);
  }
});

app.put("/api/me/marks", BIG_BODY, async (request, reply) => {
  try {
    const body = (request.body ?? {}) as { marks?: unknown; pins?: unknown };
    if (!body.marks || typeof body.marks !== "object" || Array.isArray(body.marks)) {
      throw new AppError("invalid", "Send { marks: { beatmapId: \"farm\" | \"done\" | null } }.", 400);
    }
    const pins = body.pins && typeof body.pins === "object" && !Array.isArray(body.pins) ? (body.pins as Record<string, unknown>) : {};
    return await setMarks(sessionFromCookie(request.headers.cookie), body.marks as Record<string, "farm" | "done" | null>, pins);
  } catch (error) {
    return sendError(reply, error);
  }
});

app.post("/api/calculate", async (request, reply) => {
  try {
    return await calculate(parseCalculate(request.body));
  } catch (error) {
    return sendError(reply, error);
  }
});

app.setErrorHandler((error, request, reply) => {
  if (reply.sent) return;
  // Malformed JSON, a body too large, a wrong content type: the request is at fault.
  const status = (error as { statusCode?: number }).statusCode ?? 500;
  if (status >= 400 && status < 500) {
    reply.status(status).send({ error: { code: "invalid", message: tr("request.invalid") } });
    return;
  }
  request.log.error(error);
  recordProblem(request.routeOptions.url, error);
  reply.status(500).send({ error: { code: "unavailable", message: tr("internal") } });
});

registerDiscord(app);

const webRoot = join(repoRoot, "web", "dist");
if (existsSync(webRoot)) {
  registerPages(app);
  await app.register(fastifyStatic, {
    root: webRoot,
    preCompressed: true,
    // "/" is one of the pages (pages.ts), with the others.
    index: false,
    // In @fastify/static 10 this receives the Fastify reply, not the raw Node response.
    setHeaders(reply: FastifyReply, path: string) {
      // Vite fingerprints everything under assets/, so it never changes under the same name.
      if (/[\\/]assets[\\/]/.test(path)) reply.header("cache-control", "public, max-age=31536000, immutable");
      else reply.header("cache-control", "no-cache");
    },
  });
}

startMonitor({ online: onlineNow, toRead: staleCount });
await app.listen({ port, host });
handleShutdown();

// The old index format kept whole ranges with tags and covers; bands replace it.
void rm(join(repoRoot, "cache", "pp-index"), { recursive: true, force: true }).catch(() => undefined);
// Left by the page of newly ranked maps, removed since.
void rm(join(repoRoot, "cache", "new-maps-v1.json"), { force: true }).catch(() => undefined);
warmFinderIndex();
startNeighbourCrawler();
startFullScan();
startCatalogueWarmer();
if (apiKeyConfigured()) startHistoryJob();
void registerCommands((message) => app.log.info(message));
