/**
 * Pure part of web push (no D1, no env, no "@/" imports, so node:test can load it):
 * base64url, aes128gcm payload encryption (RFC 8291), subscription validation, and the picks the
 * sender makes from an upload batch. Used by src/lib/web-push.ts.
 */
import { isPlaceholderVideyTitle } from "./catalog/thin-videy.ts";

const enc = new TextEncoder();

// ---------- base64url ----------
export function b64uToBytes(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
export function bytesToB64u(bytes: Uint8Array | ArrayBuffer): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------- aes128gcm (RFC 8291) ----------
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8);
  return new Uint8Array(bits);
}

export async function encryptPayload(p256dh: string, authSecret: string, plaintext: string): Promise<Uint8Array> {
  const uaPub = b64uToBytes(p256dh);
  const auth = b64uToBytes(authSecret);
  const eph = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPub = new Uint8Array((await crypto.subtle.exportKey("raw", eph.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as EcdhKeyDeriveParams, eph.privateKey, 256),
  );
  const ikm = await hkdf(auth, shared, concat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const padded = concat(enc.encode(plaintext), new Uint8Array([2]));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

export type PushSub = { endpoint: string; p256dh: string; auth: string };

const ALLOWED_PUSH_HOSTS =
  /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com)$/i;

export function validSubscription(raw: unknown): PushSub | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = String(o.endpoint || "").trim();
  const p256dh = String(o.keys?.p256dh || "").trim();
  const auth = String(o.keys?.auth || "").trim();
  if (endpoint.length > 1000 || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) return null;
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || !ALLOWED_PUSH_HOSTS.test(u.hostname)) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}


/**
 * The video a push notification is about: the first public one with a real title. Bot placeholder
 * Videy titles ("Koleksi Videy #2900") are noindex pages with nothing to say, so a batch made only
 * of those sends nothing (and does not use up the daily push quota).
 */
export function pickPushVideo<T extends { id: string; title: string; hidden?: boolean }>(videos: T[]): { first: T | null; count: number } {
  const real = videos.filter((v) => v && v.id && !v.hidden && !isPlaceholderVideyTitle(v.title));
  return { first: real[0] || null, count: real.length };
}

/** "201×3, 403×1, err×2": HTTP status of every push attempt, so a silent failure (bad VAPID key, dead endpoint) shows up in the upload report. */
export function summarizeStatuses(statuses: Record<string, number>): string {
  return Object.entries(statuses)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `${k}×${n}`)
    .join(", ");
}
