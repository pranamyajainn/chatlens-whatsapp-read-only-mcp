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
