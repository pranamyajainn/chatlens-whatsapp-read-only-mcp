const enc = new TextEncoder();

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function key(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
const b64url = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function sign(secret: string, value: string): Promise<string> {
  return `${value}.${b64url(await crypto.subtle.sign("HMAC", await key(secret), enc.encode(value)))}`;
}

/** Returns the signed value, or null if the signature is wrong. Constant-time via crypto.subtle.verify. */
export async function unsign(secret: string, signed: string): Promise<string | null> {
  const i = signed.lastIndexOf(".");
  if (i < 0) return null;
  const value = signed.slice(0, i);
  const sig = signed.slice(i + 1).replace(/-/g, "+").replace(/_/g, "/");
  try {
    const raw = Uint8Array.from(atob(sig + "=".repeat((4 - (sig.length % 4)) % 4)), (c) => c.charCodeAt(0));
    return (await crypto.subtle.verify("HMAC", await key(secret), raw, enc.encode(value))) ? value : null;
  } catch {
    return null;
  }
}

export function cookies(req: Request): Record<string, string> {
  return Object.fromEntries(
    (req.headers.get("cookie") ?? "")
      .split(/;\s*/)
      .filter(Boolean)
      .map((c) => {
        const i = c.indexOf("=");
        return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))];
      }),
  );
}

/** 8 characters from an alphabet without look-alikes (no 0/O, 1/I/L). */
export function pairingCode(): string {
  const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(8));
  return [...r].map((b) => A[b % A.length]).join("");
}

export const isLocalhost = (url: URL) => url.hostname === "localhost" || url.hostname === "127.0.0.1";

// ---------- passwords: PBKDF2-SHA256 with a per-user salt (100,000 iterations is the Workers maximum)
const ITERATIONS = 100_000;
const toB64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const k = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, k, 256);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${toB64(salt)}$${toB64(await derive(password, salt, ITERATIONS))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, iter, salt, hash] = stored.split("$");
  if (alg !== "pbkdf2" || !iter || !salt || !hash) return false;
  const got = new Uint8Array(await derive(password, fromB64(salt), Number(iter)));
  const want = fromB64(hash);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}

/** Counts attempts for `key` in KV; true once `max` is passed within the window (KV TTL minimum is 60 s). */
export async function overLimit(kv: KVNamespace, key: string, max: number, windowS = 900): Promise<boolean> {
  const n = Number((await kv.get(`rl:${key}`)) ?? 0) + 1;
  await kv.put(`rl:${key}`, String(n), { expirationTtl: Math.max(60, windowS) });
  return n > max;
}
