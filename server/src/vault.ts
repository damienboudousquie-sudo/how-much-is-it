import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

/**
 * What a stolen copy of the disk or of a backup must not give away: the sign-ins. The file
 * holds a fingerprint of each session (the cookie cannot be found back from it) and the
 * osu! tokens encrypted with a key drawn from OSU_CLIENT_SECRET, which is kept elsewhere (.env).
 */

/** Fingerprint of a session id: 48 random characters need no salt. */
export function fingerprint(sessionId: string): string {
  return createHash("sha256").update(`hmi-session|${sessionId}`).digest("hex");
}

export const isFingerprint = (id: string) => /^[0-9a-f]{64}$/.test(id);

function key(): Buffer {
  return Buffer.from(hkdfSync("sha256", process.env.OSU_CLIENT_SECRET ?? "", "how-much-is-it", "osu-tokens-v1", 32));
}

export function seal(value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** null when it was changed, or sealed with another secret. */
export function unseal<T>(sealed: unknown): T | null {
  if (typeof sealed !== "string") return null;
  try {
    const bytes = Buffer.from(sealed, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8")) as T;
  } catch {
    return null;
  }
}
