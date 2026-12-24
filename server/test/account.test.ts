import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const root = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/env", () => ({
  get repoRoot() {
    return root.dir;
  },
}));

const osuUser = { id: 7, username: "p", playmode: "mania", statistics: { pp: 5000, global_rank: 1000 }, cover_url: "https://assets.ppy.sh/c.jpg" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A server whose only session has an expired access token. */
async function start(tokenAnswer: () => Response) {
  root.dir = mkdtempSync(join(tmpdir(), "hmi-"));
  mkdirSync(join(root.dir, "cache", "accounts"), { recursive: true });
  const session = { userId: 7, accessToken: "old", refreshToken: "r1", expiresAt: 0, createdAt: Date.now() };
  writeFileSync(join(root.dir, "cache/accounts/sessions.json"), JSON.stringify({ sid: session }));
  writeFileSync(join(root.dir, "cache/accounts/player-7.json"), JSON.stringify({ profile: { id: 7, username: "p", pp: 1 }, marks: {}, top: [], topAt: 0 }));
  let tokens = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).includes("/oauth/token")) {
        tokens += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return tokenAnswer();
      }
      return String(url).endsWith("/me") ? json(osuUser) : json([]);
    }),
  );
  vi.resetModules();
  const account = await import("../src/account");
  return { account, tokens: () => tokens };
}

describe("sign-in", () => {
  beforeEach(() => {
    process.env.OSU_CLIENT_ID = "1";
    process.env.OSU_CLIENT_SECRET = "x";
    process.env.PUBLIC_URL = "https://site.test";
  });

  it("refreshes the token once when requests arrive together", async () => {
    const { account, tokens } = await start(() => json({ access_token: "a", refresh_token: "b", expires_in: 86400 }));
    const [me] = await Promise.all([account.me("sid"), account.playerData("sid"), account.playerData("sid", "taiko")]);
    expect(tokens()).toBe(1);
    expect(me.signedIn).toBe(true);
    expect(me.profile?.mode).toBe("mania");
  });

  it("keeps the player signed in while osu! is down", async () => {
    const { account } = await start(() => new Response("", { status: 503 }));
    expect((await account.me("sid")).signedIn).toBe(true);
    expect(account.currentUser("sid")?.id).toBe(7);
  });

  it("signs out when osu! refuses the refresh token", async () => {
    const { account } = await start(() => json({ error: "invalid_grant" }, 400));
    expect((await account.me("sid")).signedIn).toBe(false);
  });

  it("refuses a sign-in started in another browser", async () => {
    const { account } = await start(() => json({ access_token: "a", refresh_token: "b", expires_in: 86400 }));
    const { state } = account.loginRedirect();
    await expect(account.completeLogin("code", state, undefined)).rejects.toThrow(/expired/);
    const second = account.loginRedirect();
    const cookie = account.stateCookie(second.state).split(";")[0];
    await expect(account.completeLogin("code", second.state, account.stateFromCookie(cookie))).resolves.toBeTypeOf("string");
  });

  it("ignores a malformed cookie", async () => {
    const { account } = await start(() => json({}));
    expect(account.sessionFromCookie("hmi_session=%E0%A4%A")).toBeUndefined();
    expect(account.sessionFromCookie("a=1; hmi_session=abc")).toBe("abc");
  });
});
