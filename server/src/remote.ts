import { isIP } from "node:net";

/**
 * Files read from other sites (mirrors, pictures). A mirror that is hacked or broken must
 * not be able to fill the memory with an endless answer, nor to send the server, by a
 * redirect, to an address of its own network.
 */

const MAX_HOPS = 4;

/** An https address on the public internet, by name: never an IP, a bare name or an internal one. */
export function publicAddress(address: string | URL): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return (
    url.protocol === "https:" &&
    (url.port === "" || url.port === "443") &&
    url.username === "" &&
    url.password === "" &&
    host.includes(".") &&
    !host.startsWith("[") &&
    isIP(host) === 0 &&
    !/\.(local|localhost|internal|lan|home|arpa|test)$/.test(host)
  );
}

/** fetch, with every address checked, redirects included. */
export async function remoteFetch(address: string, init: RequestInit = {}): Promise<Response> {
  let url = address;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!publicAddress(url)) throw new Error("address refused");
    const response = await fetch(url, { ...init, redirect: "manual" });
    const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (!next) return response;
    await response.body?.cancel().catch(() => undefined);
    url = new URL(next, url).href;
  }
  throw new Error("too many redirects");
}

/** The whole answer, or null as soon as it goes past `max` bytes. */
export async function readBytes(response: Response, max: number): Promise<Buffer | null> {
  const giveUp = async () => {
    await response.body?.cancel().catch(() => undefined);
    return null;
  };
  if (Number(response.headers.get("content-length") ?? 0) > max) return giveUp();
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts, size);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
}

/** The JSON of an answer of `max` bytes at most. */
export async function readJson(response: Response, max = 25 * 1024 * 1024): Promise<unknown> {
  const bytes = await readBytes(response, max);
  if (!bytes) throw new Error("answer too large");
  return JSON.parse(bytes.toString("utf8"));
}
