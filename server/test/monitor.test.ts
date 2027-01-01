import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const root = vi.hoisted(() => ({ dir: "", atStop: [] as (() => Promise<unknown> | unknown)[] }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return root.dir;
  },
}));
vi.mock("../src/shutdown", () => ({ onShutdown: (job: () => Promise<unknown> | unknown) => root.atStop.push(job) }));

const MINUTE = 60_000;
const load = () => import("../src/monitor");
type Monitor = Awaited<ReturnType<typeof load>>;

/** The next whole minute, then the one after: minutes close on the clock. */
const inMinutes = (count: number) => (Math.floor(Date.now() / MINUTE) + count) * MINUTE;

beforeEach(() => {
  root.dir = mkdtempSync(join(tmpdir(), "hmi-monitor-"));
  root.atStop = [];
  vi.resetModules();
});

describe("answer times", () => {
  it("gives the median and the 95th centile within a third, without keeping each time", async () => {
    const { binOf, centile } = await load();
    const times: Record<string, number> = {};
    for (let ms = 1; ms <= 1000; ms++) times[binOf(ms)] = (times[binOf(ms)] ?? 0) + 1;
    expect(centile(times, 0.5)! / 500).toBeGreaterThan(0.8);
    expect(centile(times, 0.5)! / 500).toBeLessThan(1.25);
    expect(centile(times, 0.95)! / 950).toBeGreaterThan(0.8);
    expect(centile(times, 0.95)! / 950).toBeLessThan(1.25);
    expect(centile({}, 0.5)).toBeNull();
    // A time without end still falls somewhere.
    expect(binOf(1e9)).toBe(42);
  });
});

describe("a minute of the server", () => {
  const fill = (monitor: Monitor) => {
    for (let i = 0; i < 20; i++) monitor.recordRequest("/api/discover", 200, 100, false);
    monitor.recordRequest("/api/user/:name", 502, 900, false);
    monitor.recordRequest("/api/user/:name", 429, 1, false);
    monitor.recordRequest("/api/lookup", 404, 5, false);
    monitor.recordRequest("/", 200, 3, true);
    monitor.recordRequest("/*", 200, 2, false);
    monitor.recordRequest(undefined, 404, 1, false);
    // The page that shows the figures does not count itself.
    monitor.recordRequest("/api/monitor", 200, 50, false);
    monitor.recordRequest("/api/stats", 200, 50, false);
    monitor.mark("views");
    monitor.mark("events");
    monitor.mark("events");
  };

  it("adds up by state and by route, never by address", async () => {
    const monitor = await load();
    fill(monitor);
    expect((await monitor.readMonitor("1h")).points.every((point) => point.requests == null)).toBe(true);
    monitor.endMinute(inMinutes(1));
    const answer = await monitor.readMonitor("1h");
    expect(answer.points).toHaveLength(60);
    const last = answer.points[answer.points.length - 1]!;
    expect(last).toMatchObject({ requests: 26, errors: 1, limited: 1, refused: 2, views: 1, events: 2, minutes: 1 });
    expect(last.p50).toBeGreaterThan(70);
    expect(last.p50).toBeLessThan(130);
    expect(last.memory).toBeGreaterThan(0);
    const routes = Object.fromEntries(answer.routes.map((route) => [route.key, route]));
    expect(Object.keys(routes).sort()).toEqual(["/api/discover", "/api/lookup", "/api/user/:name", "404", "file", "page"]);
    expect(routes["/api/user/:name"]).toMatchObject({ count: 2, failed: 1, max: 900 });
    expect(answer.uptime).toBe(1);
  });

  it("finds its figures again after a restart, and the day keeps them by five minutes", async () => {
    let monitor = await load();
    monitor.startMonitor({ online: () => 4, toRead: () => 1234 });
    fill(monitor);
    monitor.recordProblem("/api/user/:name", new Error("no answer"));
    monitor.recordProblem("/api/user/:name", new Error("no answer"));
    for (const job of root.atStop) await job();
    const day = new Date().toISOString().slice(0, 10);
    expect(Object.keys(JSON.parse(readFileSync(join(root.dir, "cache", "monitor", `${day}.json`), "utf8")).slots)).toHaveLength(1);

    vi.resetModules();
    monitor = await load();
    monitor.startMonitor({ online: () => 0, toRead: () => 0 });
    monitor.recordRequest("/api/discover", 200, 100, false);
    monitor.endMinute(inMinutes(1));
    for (const range of ["24h", "7d", "30d", "90d"] as const) {
      const answer = await monitor.readMonitor(range);
      expect(answer.points.reduce((sum, point) => sum + (point.requests ?? 0), 0), range).toBe(27);
      expect(Math.max(...answer.points.map((point) => point.online ?? 0)), range).toBe(4);
      expect(answer.problems, range).toMatchObject([{ where: "/api/user/:name", message: "Error: no answer", count: 2 }]);
    }
  });

  it("tells time off from time before the first figure", async () => {
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const start = Date.parse(day);
    const slot = { m: 5, n: 50, e5: 0, e4: 0, e429: 0, t: { 10: 50 }, views: 0, events: 0, osu: 10, out: 0, outBad: 0, cpu: 0.5, machine: 1, online: 1, mem: 1, used: 1, lag: 1, left: 0 };
    const yesterday = new Date(start - 86_400_000).toISOString().slice(0, 10);
    mkdirSync(join(root.dir, "cache", "monitor"), { recursive: true });
    // On for two hours yesterday evening, then off: nothing since.
    const slots = Object.fromEntries(Array.from({ length: 24 }, (_, index) => [String(264 + index), slot]));
    writeFileSync(join(root.dir, "cache", "monitor", `${yesterday}.json`), JSON.stringify({ slots, routes: {}, hosts: {}, problems: [], browser: [] }));
    const monitor = await load();
    const answer = await monitor.readMonitor("7d");
    const known = answer.points.filter((point) => point.minutes > 0);
    expect(known).toHaveLength(2);
    expect(known[0]).toMatchObject({ requests: 600, minutes: 60, osu: 2, cpu: 0.1 });
    const since = (Math.floor(now / MINUTE) * MINUTE - (start - 7_200_000)) / MINUTE;
    expect(answer.uptime).toBeCloseTo(Math.min(1, 120 / since), 2);
  });

  it("keeps a broken file from hiding the rest", async () => {
    mkdirSync(join(root.dir, "cache", "monitor"), { recursive: true });
    writeFileSync(join(root.dir, "cache", "monitor", `${new Date().toISOString().slice(0, 10)}.json`), "{broken");
    writeFileSync(join(root.dir, "cache", "monitor", "minutes.json"), "[{");
    const monitor = await load();
    monitor.startMonitor({ online: () => 0, toRead: () => 0 });
    monitor.recordRequest("/api/discover", 200, 10, false);
    monitor.endMinute(inMinutes(1));
    expect((await monitor.readMonitor("24h")).points.some((point) => point.requests === 1)).toBe(true);
  });
});

describe("calls to other sites", () => {
  it("counts every call made with fetch, those that fail, and not those given up", async () => {
    const monitor = await load();
    monitor.startMonitor({ online: () => 0, toRead: () => 0 });
    const server = createServer((request, response) => {
      if (request.url === "/slow") return;
      response.statusCode = request.url === "/bad" ? 503 : request.url === "/gone" ? 404 : 200;
      response.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    try {
      for (const path of ["/", "/gone", "/bad"]) await (await fetch(base + path)).text();
      const stop = new AbortController();
      const given = fetch(`${base}/slow`, { signal: stop.signal }).catch(() => "given up");
      await new Promise((resolve) => setTimeout(resolve, 50));
      stop.abort();
      expect(await given).toBe("given up");
    } finally {
      server.closeAllConnections();
      server.close();
    }
    monitor.endMinute(inMinutes(1));
    const answer = await monitor.readMonitor("1h");
    // A missing map is an answer, not a failure.
    expect(answer.hosts).toMatchObject([{ key: `127.0.0.1:${port}`, count: 3, failed: 1 }]);
    expect(answer.points[answer.points.length - 1]).toMatchObject({ calls: 3, callsFailed: 1, osu: 0 });
  });
});

describe("what deserves a look", () => {
  const quiet = { used: 1, total: 4, disk: { free: 30, total: 40 } };
  const minute = (over: object, hosts = {}) => ({ sum: { m: 1, n: 100, e5: 0, e4: 0, e429: 0, t: { 15: 50 }, views: 0, events: 0, osu: 20, out: 0, outBad: 0, cpu: 0, machine: 0, online: 0, mem: 0, used: 0, lag: 10, left: 0, ...over }, hosts });

  it("says nothing when all is well, nor after one slip", async () => {
    const { alertsOf } = await load();
    expect(alertsOf([minute({}), minute({})], quiet)).toEqual([]);
    expect(alertsOf([minute({ e5: 1 })], quiet)).toEqual([]);
    expect(alertsOf([], quiet)).toEqual([]);
    expect(alertsOf([minute({ lag: 900 })], quiet)).toEqual([]);
  });

  it("puts the worst first", async () => {
    const { alertsOf } = await load();
    const host = { "catboy.best": { n: 20, bad: 15, ms: 0, max: 0, t: {} }, "osu.ppy.sh": { n: 20, bad: 1, ms: 0, max: 0, t: {} } };
    const alerts = alertsOf([minute({ e5: 30, osu: 80 }, host)], { used: 3.7, total: 4, disk: { free: 1, total: 40 } });
    expect(alerts.map((alert) => [alert.key, alert.level])).toEqual([
      ["errors", "bad"],
      ["disk", "bad"],
      ["memory", "warn"],
      ["osu", "warn"],
      ["host", "warn"],
    ]);
    expect(alerts.find((alert) => alert.key === "host")).toMatchObject({ name: "catboy.best", value: 0.75 });
  });
});

describe("errors met by visitors", () => {
  it("keeps the message without the addresses in it, and a limited number", async () => {
    const monitor = await load();
    monitor.recordBrowserProblem("player", "TypeError: x is undefined https://how-much-is-it.com/assets/a.js?who=someone:1:2");
    monitor.recordBrowserProblem("player", { not: "text" });
    for (let i = 0; i < 200; i++) monitor.recordBrowserProblem("beatmap", `Error: ${i}`);
    monitor.endMinute(inMinutes(1));
    const { browserProblems } = await monitor.readMonitor("24h");
    expect(browserProblems.length).toBeLessThanOrEqual(60);
    expect(JSON.stringify(browserProblems)).not.toContain("someone");
    expect(JSON.stringify(browserProblems)).not.toContain("how-much-is-it.com");
  });
});
