/**
 * Pure Nostr helpers for scripts/nostr-post.mjs (tested in scripts/nostr-post.test.mjs).
 * No network, no secrets. BIP-340 Schnorr signing over secp256k1 in plain BigInt (node:crypto
 * only), checked against the official BIP-340 test vectors, so the Action needs no npm install.
 */
import { createHash, randomBytes } from "node:crypto";
import { baseTitle, pickNext as pickBluesky, postTitle } from "./bluesky-post-lib.mjs";
import { enWatchUrl, hashtagsFor } from "./poster-common.mjs";

export const ORIGIN = "https://koleksidrpinguin.com";
export const RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.primal.net",
  "wss://relay.snort.social",
  "wss://nostr.mom",
  "wss://offchain.pub",
];
export const PROFILE = {
  name: "Koleksi Dr. Pinguin",
  display_name: "Koleksi Dr. Pinguin (18+)",
  about:
    "18+ only. New free adult videos every day: Indonesian, Malay and Asian amateur clips, streaming in the browser, no sign-up. All content is NSFW.",
  picture: `${ORIGIN}/icon-512.png`,
  website: ORIGIN,
  bot: true,
};
/** Always-on hashtags; buildNote adds the category words (jav, malay, ...) right after #nsfw. */
export const HASHTAGS = ["nsfw", "porn", "18plus"];
export const MAX_HASHTAGS = 5;

// ---- secp256k1 / BIP-340 ----
const P = 2n ** 256n - 2n ** 32n - 977n;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [
  0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
];
const mod = (a, m = P) => ((a % m) + m) % m;
function inv(a, m = P) {
  let [r0, r1] = [mod(a, m), m];
  let [s0, s1] = [1n, 0n];
  while (r1) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  return mod(s0, m);
}
function add(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a[0] === b[0] && mod(a[1] + b[1]) === 0n) return null;
  const l = a[0] === b[0] ? mod(3n * a[0] * a[0] * inv(2n * a[1])) : mod((b[1] - a[1]) * inv(b[0] - a[0]));
  const x = mod(l * l - a[0] - b[0]);
  return [x, mod(l * (a[0] - x) - a[1])];
}
function mul(pt, k) {
  let r = null;
  let a = pt;
  for (let n = k; n > 0n; n >>= 1n) {
    if (n & 1n) r = add(r, a);
    a = add(a, a);
  }
  return r;
}
const sha = (...bufs) => createHash("sha256").update(Buffer.concat(bufs)).digest();
const tagged = (tag, ...bufs) => {
  const t = sha(Buffer.from(tag));
  return sha(t, t, ...bufs);
};
const toBig = (buf) => BigInt(`0x${Buffer.from(buf).toString("hex") || "0"}`);
const to32 = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex");

/** New random 32-byte secret key (hex). */
export function generateSecretKey() {
  for (;;) {
    const k = toBig(randomBytes(32));
    if (k > 0n && k < N) return to32(k).toString("hex");
  }
}

/** x-only public key (hex) of a secret key (hex). */
export function publicKey(skHex) {
  const d = toBig(Buffer.from(skHex, "hex"));
  if (d <= 0n || d >= N) throw new Error("secret key out of range");
  return to32(mul(G, d)[0]).toString("hex");
}

/** BIP-340 signature (hex) of a 32-byte message (Buffer). `aux` is 32 random bytes. */
export function schnorrSign(msg, skHex, aux = randomBytes(32)) {
  let d = toBig(Buffer.from(skHex, "hex"));
  const pt = mul(G, d);
  if (pt[1] % 2n === 1n) d = N - d;
  const t = to32(d ^ toBig(tagged("BIP0340/aux", aux)));
  const k0 = mod(toBig(tagged("BIP0340/nonce", t, to32(pt[0]), msg)), N);
  if (k0 === 0n) throw new Error("bad nonce");
  const R = mul(G, k0);
  const k = R[1] % 2n === 0n ? k0 : N - k0;
  const e = mod(toBig(tagged("BIP0340/challenge", to32(R[0]), to32(pt[0]), msg)), N);
  return Buffer.concat([to32(R[0]), to32(mod(k + e * d, N))]).toString("hex");
}

/** BIP-340 verification. */
export function schnorrVerify(sigHex, msg, pkHex) {
  const sig = Buffer.from(sigHex, "hex");
  const x = toBig(Buffer.from(pkHex, "hex"));
  const r = toBig(sig.subarray(0, 32));
  const s = toBig(sig.subarray(32));
  if (x >= P || r >= P || s >= N) return false;
  const y2 = mod(x ** 3n + 7n);
  let y = 1n;
  let base = y2;
  for (let e = (P + 1n) / 4n; e > 0n; e >>= 1n) {
    if (e & 1n) y = mod(y * base);
    base = mod(base * base);
  }
  if (mod(y * y) !== y2) return false;
  const pt = [x, y % 2n === 0n ? y : P - y];
  const e = mod(toBig(tagged("BIP0340/challenge", to32(r), to32(x), msg)), N);
  const R = add(mul(G, s), mul(pt, N - e));
  return Boolean(R) && R[1] % 2n === 0n && R[0] === r;
}

// ---- Nostr events ----
export function eventId(ev) {
  const json = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
  return createHash("sha256").update(json).digest("hex");
}

export function signEvent({ kind, tags = [], content = "", created_at }, skHex) {
  const ev = { pubkey: publicKey(skHex), created_at: created_at ?? Math.floor(Date.now() / 1000), kind, tags, content };
  const id = eventId(ev);
  return { ...ev, id, sig: schnorrSign(Buffer.from(id, "hex"), skHex) };
}

export function verifyEvent(ev) {
  return eventId(ev) === ev.id && schnorrVerify(ev.sig, Buffer.from(ev.id, "hex"), ev.pubkey);
}

const B32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values) {
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= gen[i];
  }
  return chk >>> 0;
}
/** bech32 "npub1..." of an x-only public key (hex). */
export function npub(pkHex, hrp = "npub") {
  const bytes = Buffer.from(pkHex, "hex");
  const data = [];
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      data.push((acc >> bits) & 31);
    }
  }
  if (bits) data.push((acc << (5 - bits)) & 31);
  const hrpExp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat(0, [...hrp].map((c) => c.charCodeAt(0) & 31));
  const mm = polymod([...hrpExp, ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mm >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data, ...checksum].map((v) => B32[v]).join("")}`;
}

// ---- Post content ----
export function watchUrl(id) {
  return enWatchUrl(id, { utm_source: "nostr", utm_medium: "social", utm_campaign: "organic" });
}

/** Same pick rules as the Bluesky poster (blocklists, live in sitemap, new, not posted). */
export function pickNext(items, liveIds, state, now = Date.now()) {
  return pickBluesky(items, liveIds, state, now);
}

/** Kind-1 note template (NSFW content warning per NIP-36, hashtags per NIP-24). Text and link only. */
export function buildNote(item) {
  const title = postTitle(item).slice(0, 160);
  const tags = hashtagsFor(item, { base: HASHTAGS, max: MAX_HASHTAGS });
  const content = `${title}\n\n18+ free video, plays instantly, no sign-up:\n${watchUrl(item.id)}\n\n${tags.map((t) => `#${t}`).join(" ")}`;
  return {
    kind: 1,
    content,
    tags: [["content-warning", "NSFW"], ["L", "content-warning"], ["l", "NSFW", "content-warning"], ...tags.map((t) => ["t", t]), ["r", watchUrl(item.id)]],
  };
}

export const profileKey = () => createHash("sha256").update(JSON.stringify(PROFILE)).digest("hex").slice(0, 16);
export { baseTitle };
