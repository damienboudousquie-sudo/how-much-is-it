import { BlockList, isIP } from "node:net";

/**
 * Who is really asking. The site sits behind Cloudflare, which gives the visitor's address
 * and country in headers; anybody reaching the server directly could write those headers
 * themselves, so they only count when the connection comes from Cloudflare.
 * Ranges: https://www.cloudflare.com/ips/
 */

const RANGES = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18",
  "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

const list = new BlockList();
for (const range of RANGES) {
  const [address, bits] = range.split("/") as [string, string];
  list.addSubnet(address, Number(bits), address.includes(":") ? "ipv6" : "ipv4");
}

type Headers = Record<string, string | string[] | undefined>;

const plain = (address: string) => address.replace(/^::ffff:/i, "").trim();
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[value.length - 1] : value);

function fromCloudflare(address: string): boolean {
  const version = isIP(address);
  return version > 0 && list.check(address, version === 6 ? "ipv6" : "ipv4");
}

/** The address that opened the connection to Caddy: it writes it last in X-Forwarded-For. */
function peerOf(request: { headers: Headers; ip: string }): string {
  const forwarded = one(request.headers["x-forwarded-for"]);
  return plain(forwarded?.split(",").pop() ?? request.ip);
}

export function visitorOf(request: { headers: Headers; ip: string }): { ip: string; country: string | undefined } {
  const peer = peerOf(request);
  if (!fromCloudflare(peer)) return { ip: peer, country: undefined };
  const ip = one(request.headers["cf-connecting-ip"]);
  const country = one(request.headers["cf-ipcountry"]);
  return { ip: ip && isIP(plain(ip)) ? plain(ip) : peer, country: country?.toUpperCase() };
}

/** An IPv6 customer owns a whole /64: counting single addresses would limit nobody. */
export function rateKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [head = "", tail = ""] = ip.split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  const full = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return full.slice(0, 4).join(":");
}
