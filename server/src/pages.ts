import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isLang, type Mode, type ProfileInsights } from "@osu-pp/shared";
import { rateKey, visitorOf } from "./cloudflare";
import { repoRoot } from "./env";
import { AppError } from "./errors";
import { allowed, tooMany } from "./limits";
import { Lru } from "./lru";
import { mapInfos } from "./mapMeta";
import { popularIds } from "./neighbors";
import { esc, mapImage, playerImage } from "./og";
import { publicInsights } from "./profile";
import { publicPlayer } from "./players";
import { clock, mapSummary, type MapSummary } from "./summary";

/**
 * The site's real addresses. Each one answers with the same app, but with its own title,
 * description and picture, which is what Discord, X or Reddit show under a link. Search
 * engines also get the figures as plain HTML, since they are not allowed in the API.
 */

const SITE = "https://how-much-is-it.com";
const PREVIEW_BOTS = /discordbot|twitterbot|facebookexternalhit|slackbot|telegrambot|whatsapp|linkedinbot|redditbot|embedly|skypeuripreview|mastodon|bluesky|cardyb|iframely/i;
const SEARCH_BOTS = /googlebot|bingbot|duckduckbot|yandex(?:bot)?|baiduspider|applebot|qwantify|seznambot|petalbot/i;

const HOME_TITLE = "how much is it ? · osu! pp calculator & farm map finder";
const HOME_TEXT =
  "The pp of any osu! map for every mod and accuracy, and the easiest maps to farm at your level. Free, up to date with the latest pp rework.";

export interface PageInfo {
  title: string;
  description: string;
  path: string;
  image?: string;
  /** Kept out of search results. */
  hidden?: boolean;
  /** Plain HTML for search engines: replaces the app. */
  body?: string;
}

/** Puts a page's own title, description, address and picture in the built index.html. */
export function fillTemplate(template: string, page: PageInfo): string {
  const title = esc(page.title);
  const description = esc(page.description);
  const url = `${SITE}${page.path}`;
  const image = page.image ? `${SITE}${page.image}` : `${SITE}/og.png`;
  const meta = (html: string, name: string, value: string) => html.replace(new RegExp(`(<meta\\s+(?:name|property)="${name}"\\s+content=")[^"]*(")`), (_, before: string, after: string) => `${before}${value}${after}`);
  let html = template.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`);
  html = html.replace(/(<link rel="canonical" href=")[^"]*(")/, (_, before: string, after: string) => `${before}${esc(url)}${after}`);
  for (const [name, value] of [
    ["description", description],
    ["og:title", title],
    ["og:description", description],
    ["og:url", esc(url)],
    ["og:image", esc(image)],
    ["og:image:alt", title],
    ["twitter:title", title],
    ["twitter:description", description],
    ["twitter:image", esc(image)],
  ] as const) {
    html = meta(html, name, value);
  }
  if (page.hidden) html = html.replace("</head>", () => '  <meta name="robots" content="noindex" />\n  </head>');
  if (page.body) {
    // The app would replace this text with a page that needs the API, closed to them.
    html = html.replace(/<script type="module"[^>]*><\/script>/g, "").replace(/<div id="root"><\/div>/, () => `<div id="root"><main class="plain-page">${page.body}</main></div>`);
  }
  return html;
}

/** The first language of the browser that the site speaks, as the page itself picks it (web/src/i18n.tsx). */
export function browserLang(header: unknown): string {
  if (typeof header !== "string") return "en";
  for (const tag of header.slice(0, 300).split(",")) {
    const base = tag.trim().toLowerCase().split(/[-_;]/)[0];
    if (isLang(base)) return base;
  }
  return "en";
}

/** The texts of each language are a file of their own: asked for with the page, they do not make it wait. */
function langFiles(assets: string): Map<string, string> {
  const names = existsSync(assets) ? readdirSync(assets) : [];
  return new Map(names.map((name) => /^([a-z]{2})-[\w-]{8}\.js$/.exec(name)).filter((match) => match != null && isLang(match[1])).map((match) => [match![1]!, `/assets/${match![0]}`]));
}

const n = (value: number) => Math.round(value).toLocaleString("en-US");
const MODE_NAME: Record<Mode, string> = { osu: "osu!", taiko: "osu!taiko", catch: "osu!catch", mania: "osu!mania" };

export function mapPage(map: MapSummary, forSearch: boolean): PageInfo {
  const name = `${map.artist} - ${map.title} [${map.version}]`;
  const values = map.pp.map((cell) => `${cell.combo === "NM" ? "" : `${cell.combo} `}${n(cell.pp)}pp`).join(" · ");
  const figures = `${map.stars.toFixed(2)}★ · ${clock(map.lengthSeconds)} · ${Math.round(map.bpm)} BPM`;
  return {
    title: `${name} · ${n(map.pp[0]?.pp ?? 0)}pp`,
    description: `SS: ${values}. ${figures}. ${MODE_NAME[map.mode]} ${map.status} map by ${map.creator}.`,
    path: `/b/${map.id}`,
    image: `/og/b/${map.id}.png`,
    body: forSearch
      ? [
          `<h1>${esc(name)}</h1>`,
          `<p>${esc(`${MODE_NAME[map.mode]} ${map.status} map by ${map.creator}. ${figures}, max combo ${map.maxCombo}x.`)}</p>`,
          `<h2>How much pp is it?</h2>`,
          `<table><tr><th>Mods</th><th>Stars</th><th>pp (SS)</th></tr>${map.pp.map((cell) => `<tr><td>${cell.combo === "NM" ? "No mod" : cell.combo}</td><td>${cell.stars.toFixed(2)}</td><td>${n(cell.pp)}</td></tr>`).join("")}</table>`,
          `<h2>pp by accuracy (no mod, full combo)</h2>`,
          `<table><tr><th>Accuracy</th><th>pp</th></tr>${map.curve.map((point) => `<tr><td>${point.accuracy}%</td><td>${n(point.pp)}</td></tr>`).join("")}</table>`,
          map.difficulties.length > 1
            ? `<h2>Other difficulties</h2><ul>${map.difficulties.map((diff) => `<li><a href="/b/${diff.id}">${esc(diff.version)}${diff.stars != null ? ` (${diff.stars.toFixed(2)}★)` : ""}</a></li>`).join("")}</ul>`
            : "",
          `<p><a href="/">Find more maps to farm</a></p>`,
        ].join("\n")
      : undefined,
  };
}

export type PlayerFigures = Pick<ProfileInsights, "id" | "username" | "mode" | "pp" | "rank" | "country"> & Partial<Pick<ProfileInsights, "topPlay" | "ifFc">>;

export function playerPage(player: PlayerFigures): PageInfo {
  const rank = player.rank ? `#${n(player.rank)} global` : "unranked";
  const top = player.topPlay ? ` Top play: ${n(player.topPlay.pp)}pp on ${player.topPlay.title}.` : "";
  const fc = player.ifFc && player.ifFc.gain >= 1 ? ` ${n(player.ifFc.pp)}pp if every top 20 choke was an FC.` : "";
  return {
    title: `${player.username} · ${n(player.pp)}pp · ${MODE_NAME[player.mode]}`,
    description: `${rank}${player.country ? `, ${player.country}` : ""}.${top}${fc}`,
    path: `/u/${player.id}`,
    image: `/og/u/${player.id}.png?mode=${player.mode}`,
    hidden: true,
  };
}

async function plainFigures(name: string, mode?: Mode): Promise<PlayerFigures> {
  const { profile, mode: played, top } = await publicPlayer(name, mode);
  const best = top[0];
  return {
    id: profile.id,
    username: profile.username,
    mode: played,
    pp: profile.pp ?? 0,
    rank: profile.rank,
    country: profile.country,
    topPlay: best ? { title: best.title ?? `#${best.beatmapId}`, version: best.version ?? "", pp: best.pp, mods: best.mods } : null,
  };
}

/** Pages that exist whatever the data. */
const FIXED: Record<string, Omit<PageInfo, "path">> = {
  "/maps/taiko": { title: "osu!taiko maps to farm · how much is it ?", description: "The easiest osu!taiko maps to farm in your pp range, with their pp for every mod." },
  "/maps/catch": { title: "osu!catch maps to farm · how much is it ?", description: "The easiest osu!catch maps to farm in your pp range, with their pp for every mod." },
  "/maps/mania": { title: "osu!mania maps to farm · how much is it ?", description: "The easiest osu!mania maps to farm in your pp range, with their pp for every mod." },
  "/maps/osu": { title: HOME_TITLE, description: HOME_TEXT },
  "/popular": { title: "Most played osu! maps at your level · how much is it ?", description: "The maps players around your pp have most in their top 100, with the mods they use." },
  "/players": { title: "osu! player cards and comparison · how much is it ?", description: "Look up any osu! player: map types, favourite mods, chokes, and what their top would be worth with full combos. Or compare two players." },
  "/replay": { title: "Watch your osu! replays in the browser · how much is it ?", description: "Drop a .osr replay and watch it with the skin you want: live pp, hit errors, keys, combo and more. Nothing to install." },
  "/foryou": { title: "osu! maps picked for you · how much is it ?", description: "Maps to farm picked from your top plays: same pp range, same mods, same kind of maps." },
  "/random": { title: "A random osu! map at your level · how much is it ?", description: "One click, one ranked map you can play: same mods, type, stars and speed as the maps in your top plays." },
  "/friends": { title: "Your osu! friends · how much is it ?", description: "Your osu! friends' new top plays, who just beat your scores, and their rankings on every map. Mutuals first." },
  "/changelog": { title: "What's new · how much is it ?", description: "Every update of the site." },
  "/legal": { title: "Legal notice & privacy · how much is it ?", description: "Who runs the site, what it keeps and your rights.", hidden: true },
  "/privacy": { title: "Privacy policy · how much is it ?", description: "What the site and its Discord bot keep, why, and how to erase it.", hidden: true },
  "/terms": { title: "Terms of use · how much is it ?", description: "The rules for using the site and its Discord bot.", hidden: true },
  "/profile": { title: HOME_TITLE, description: HOME_TEXT, hidden: true },
  "/pinned": { title: HOME_TITLE, description: HOME_TEXT, hidden: true },
  "/feedback": { title: HOME_TITLE, description: HOME_TEXT, hidden: true },
  "/stats": { title: HOME_TITLE, description: HOME_TEXT, hidden: true },
};

/** Waits for a value at most `ms`; null when it is not there in time or fails. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work.catch(() => null), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

const listKept = new Lru<{ at: number; html: string }>(4);

/** Links to the maps players have most in their tops, so that search engines find map pages. */
async function popularLinks(): Promise<string> {
  const kept = listKept.get("home");
  if (kept && Date.now() - kept.at < 24 * 60 * 60 * 1000) return kept.html;
  const ids = popularIds(300).map((item) => item.id);
  const infos = await mapInfos(ids);
  const rows = ids.map((id) => infos.get(id)).filter((info) => info != null);
  const html = rows.length ? `<h2>Most played maps</h2><ul>${rows.map((info) => `<li><a href="/b/${info.id}">${esc(`${info.artist} - ${info.title} [${info.version}]`)}</a></li>`).join("")}</ul>` : "";
  if (html) listKept.set("home", { at: Date.now(), html });
  return html;
}

const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
const SITEMAP_MAPS = 20_000;

export function registerPages(app: FastifyInstance): void {
  const template = readFileSync(join(repoRoot, "web", "dist", "index.html"), "utf8");
  const langs = langFiles(join(repoRoot, "web", "dist", "assets"));
  const send = (reply: FastifyReply, page: PageInfo, status = 200) => {
    const lang = page.body ? undefined : langs.get(browserLang(reply.request.headers["accept-language"]));
    let html = fillTemplate(template, page);
    if (lang) html = html.replace("</head>", () => `  <link rel="modulepreload" crossorigin href="${lang}" />\n  </head>`);
    return reply.status(status).header("content-type", "text/html; charset=utf-8").header("cache-control", "no-cache").header("vary", "user-agent, accept-language").send(html);
  };
  const agent = (request: FastifyRequest) => String(request.headers["user-agent"] ?? "");
  const who = (request: FastifyRequest) => rateKey(visitorOf(request).ip);

  app.get("/", async (request, reply) => {
    const body = SEARCH_BOTS.test(agent(request)) ? `<h1>${esc(HOME_TITLE)}</h1><p>${esc(HOME_TEXT)}</p>${(await within(popularLinks(), 8000)) ?? ""}` : undefined;
    return send(reply, { title: HOME_TITLE, description: HOME_TEXT, path: "/", body });
  });

  for (const [path, info] of Object.entries(FIXED)) app.get(path, async (_request, reply) => send(reply, { ...info, path }));

  app.get("/b/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) return send(reply, { title: HOME_TITLE, description: HOME_TEXT, path: "/", hidden: true }, 404);
    const search = SEARCH_BOTS.test(agent(request));
    // A person sees the app at once and must not wait for this; a preview is built from it.
    const patient = search || PREVIEW_BOTS.test(agent(request));
    // Past the limit the page still opens, without its preview: only the work behind it stops.
    const free = allowed(who(request), "page");
    // Except for a search engine, told to come back: it would take the bare page for the real one.
    if (!free && search) return reply.status(429).header("retry-after", "60").send(tooMany().message);
    const map = free ? await within(mapSummary(id), patient ? 9000 : 60) : null;
    if (map) return send(reply, mapPage(map, search));
    return send(reply, { title: HOME_TITLE, description: HOME_TEXT, path: `/b/${id}`, hidden: search }, 200);
  });

  app.get("/u/:name", async (request, reply) => {
    const { name } = request.params as { name: string };
    const mode = modeOf(request.query);
    // The whole card takes a second or two the first time; the plain figures are enough if it takes longer.
    const player = PREVIEW_BOTS.test(agent(request)) && allowed(who(request), "heavy") ? ((await within<PlayerFigures>(publicInsights(name, mode), 5000)) ?? (await within(plainFigures(name, mode), 3000))) : null;
    if (player) return send(reply, playerPage(player));
    return send(reply, { title: "osu! player card · how much is it ?", description: FIXED["/players"]!.description, path: `/u/${encodeURIComponent(name)}`, hidden: true });
  });

  app.get("/compare/:a/:b", async (request, reply) => {
    const { a, b } = request.params as { a: string; b: string };
    return send(reply, { title: `${a} vs ${b} · how much is it ?`, description: "Two osu! players side by side: pp, map types, mods, the maps they share and the ones only one of them has.", path: `/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`, hidden: true });
  });

  /* ---------- pictures ---------- */

  const png = (reply: FastifyReply, body: Buffer) => reply.header("content-type", "image/png").header("cache-control", "public, max-age=86400").send(body);
  const fallback = (reply: FastifyReply) => reply.header("cache-control", "no-store").redirect("/og.png");
  // Its former name: links shared before keep a picture.
  app.get("/og.jpg", async (_request, reply) => reply.redirect("/og.png", 301));

  app.get("/og/b/:file", async (request, reply) => {
    const id = Number(/^(\d{1,10})\.png$/.exec((request.params as { file: string }).file)?.[1]);
    if (!id) return reply.code(404).send();
    try {
      return png(reply, await mapImage(await mapSummary(id)));
    } catch (error) {
      request.log.warn({ err: error }, "map picture failed");
      return fallback(reply);
    }
  });

  app.get("/og/u/:file", async (request, reply) => {
    const id = /^(\d{1,10})\.png$/.exec((request.params as { file: string }).file)?.[1];
    if (!id) return reply.code(404).send();
    try {
      return png(reply, await playerImage(await publicInsights(id, modeOf(request.query))));
    } catch (error) {
      if (!(error instanceof AppError)) request.log.warn({ err: error }, "player picture failed");
      return fallback(reply);
    }
  });

  /* ---------- sitemap ---------- */

  app.get("/sitemap.xml", async (_request, reply) =>
    reply.header("content-type", "application/xml").send(xml(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${SITE}/sitemap-pages.xml</loc></sitemap><sitemap><loc>${SITE}/sitemap-maps.xml</loc></sitemap></sitemapindex>`)),
  );
  const urls = (paths: string[]) => xml(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>${SITE}${path}</loc></url>`).join("")}</urlset>`);
  app.get("/sitemap-pages.xml", async (_request, reply) =>
    reply.header("content-type", "application/xml").send(urls(["/", ...Object.entries(FIXED).filter(([path, info]) => !info.hidden && path !== "/maps/osu").map(([path]) => path)])),
  );
  let maps: { at: number; body: string } | null = null;
  app.get("/sitemap-maps.xml", async (_request, reply) => {
    if (maps && Date.now() - maps.at < 24 * 60 * 60 * 1000) return reply.header("content-type", "application/xml").send(maps.body);
    const ids = popularIds(SITEMAP_MAPS);
    const body = urls(ids.map((item) => `/b/${item.id}`));
    // Nothing collected yet: an empty list is not kept for the day.
    if (ids.length > 0) maps = { at: Date.now(), body };
    return reply.header("content-type", "application/xml").send(body);
  });

  // Addresses cut short: the app would show these pages, but the site would call them missing.
  app.get("/compare", async (_request, reply) => reply.redirect("/players", 301));
  app.get("/maps", async (_request, reply) => reply.redirect("/", 301));

  /** Any other address: the app, which shows its home page, but said to be missing. */
  app.setNotFoundHandler((request, reply) => {
    if (request.method !== "GET" || /^\/(api|og)\//.test(request.url) || /\.[a-z0-9]{2,5}(\?|$)/i.test(request.url)) {
      return reply.status(404).send({ error: { code: "not_found", message: "Not found." } });
    }
    return send(reply, { title: HOME_TITLE, description: HOME_TEXT, path: "/", hidden: true }, 404);
  });
}

function modeOf(query: unknown): Mode | undefined {
  const mode = (query as { mode?: string }).mode;
  return mode === "osu" || mode === "taiko" || mode === "catch" || mode === "mania" ? mode : undefined;
}
