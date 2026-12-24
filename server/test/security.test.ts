import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowed, usedUp, weightOf } from "../src/limits";
import { publicAddress, readBytes, remoteFetch } from "../src/remote";
import { fingerprint, seal, unseal } from "../src/vault";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return root.dir;
  },
}));

afterEach(() => vi.unstubAllGlobals());

describe("limits", () => {
  it("follow the route, however its address is written", async () => {
    const app = Fastify();
    const seen: (string | null)[] = [];
    app.addHook("onRequest", async (request) => void seen.push(weightOf(request.routeOptions.url)));
    app.get("/api/popular", async () => "ok");
    app.get("/api/user/:name", async () => "ok");
    for (const url of ["/api/popular", "/api/%70opular", "/%61pi/popular", "/api/%75ser/peppy", "/%61%70%69/user/a%2Fb"]) {
      expect((await app.inject({ url })).statusCode).toBe(200);
    }
    expect(seen).toEqual(["heavy", "heavy", "heavy", "heavy", "heavy"]);
  });

  it("tell when a limit is used up without counting", () => {
    const now = 5_000_000;
    for (let i = 0; i < 29; i++) allowed("x", "unsigned", now);
    expect(usedUp("x", "unsigned", now)).toBe(false);
    allowed("x", "unsigned", now);
    expect(usedUp("x", "unsigned", now)).toBe(true);
    expect(usedUp("x", "unsigned", now + 60_001)).toBe(false);
  });
});

describe("files from other sites", () => {
  it("only come from public https addresses", () => {
    expect(publicAddress("https://osu.direct/api/osu/1")).toBe(true);
    for (const bad of ["http://osu.direct/", "https://127.0.0.1/", "https://[::1]/", "https://2130706433/", "https://localhost/", "https://app/", "https://caddy.internal/", "https://a:b@osu.direct/", "https://osu.direct:2019/", "file:///etc/passwd", "nope"]) {
      expect(publicAddress(bad), bad).toBe(false);
    }
  });

  it("do not follow a redirect into the server's own network", async () => {
    const get = vi.fn(async (_url: string) => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } }));
    vi.stubGlobal("fetch", get);
    await expect(remoteFetch("https://osu.direct/x")).rejects.toThrow(/refused/);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("follow a normal redirect, but not for ever", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/a") ? new Response(null, { status: 302, headers: { location: "/b" } }) : new Response("hi"))));
    expect(await (await remoteFetch("https://osu.direct/a")).text()).toBe("hi");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "/a" } })));
    await expect(remoteFetch("https://osu.direct/a")).rejects.toThrow(/redirects/);
  });

  it("stop being read past their limit, even when the size is not announced", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1000;
        controller.enqueue(new Uint8Array(1000));
      },
    });
    expect(await readBytes(new Response(endless), 5000)).toBeNull();
    expect(sent).toBeLessThan(10_000);
    expect((await readBytes(new Response("abc"), 3))?.toString()).toBe("abc");
  });

  it("an archive that lies about its offsets is only unreadable", async () => {
    root.dir = mkdtempSync(join(tmpdir(), "hmi-"));
    const { unzipOne } = await import("../src/audio");
    const name = Buffer.from("song.mp3");
    const data = deflateRawSync(Buffer.from("music"));
    const zip = (offset: number) => {
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(name.length, 26);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(8, 10);
      central.writeUInt32LE(data.length, 20);
      central.writeUInt16LE(name.length, 28);
      central.writeUInt32LE(offset, 42);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(1, 10);
      end.writeUInt32LE(30 + name.length + data.length, 16);
      return Buffer.concat([local, name, data, central, name, end]);
    };
    expect(unzipOne(zip(0), "Song.mp3")?.toString()).toBe("music");
    expect(unzipOne(zip(0xfffffff0), "song.mp3")).toBeNull();
  });
});

describe("sign-ins on the disk", () => {
  it("cannot be read without the site's secret", () => {
    process.env.OSU_CLIENT_SECRET = "one";
    const sealed = seal({ accessToken: "secret-token" });
    expect(sealed).not.toContain("secret-token");
    expect(unseal(sealed)).toEqual({ accessToken: "secret-token" });
    expect(unseal(`${sealed.slice(0, -2)}AA`)).toBeNull();
    process.env.OSU_CLIENT_SECRET = "two";
    expect(unseal(sealed)).toBeNull();
    expect(unseal("")).toBeNull();
    expect(unseal(undefined)).toBeNull();
  });

  it("from an older version are kept, then rewritten without the ids and tokens", async () => {
    process.env.OSU_CLIENT_SECRET = "one";
    root.dir = mkdtempSync(join(tmpdir(), "hmi-"));
    const dir = join(root.dir, "cache", "accounts");
    const file = join(dir, "sessions.json");
    mkdirSync(dir, { recursive: true });
    const id = "abcdefghijklmnopqrstuvwxyz012345";
    writeFileSync(file, JSON.stringify({ [id]: { userId: 7, accessToken: "token-a", refreshToken: "token-r", expiresAt: 1, createdAt: Date.now() } }));
    writeFileSync(join(dir, "player-7.json"), JSON.stringify({ profile: { id: 7, username: "p", pp: 1 }, marks: {}, top: [], topAt: 0 }));
    vi.resetModules();
    const account = await import("../src/account");
    expect(account.currentUser(id)?.id).toBe(7);
    await vi.waitFor(() => expect(readFileSync(file, "utf8")).toContain(fingerprint(id)), 3000);
    const saved = readFileSync(file, "utf8");
    for (const secret of [id, "token-a", "token-r"]) expect(saved).not.toContain(secret);
    // Read again after a restart. The fingerprint itself opens nothing.
    vi.resetModules();
    const again = await import("../src/account");
    expect(again.currentUser(id)?.id).toBe(7);
    expect(again.currentUser(fingerprint(id))).toBeNull();
  });
});
