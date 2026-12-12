import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { b64uToBytes, bytesToB64u, encryptPayload, pickPushVideo, summarizeStatuses, validSubscription } from "./web-push-core.ts";

const enc = new TextEncoder();
const concat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) { out.set(x, o); o += x.length; }
  return out;
};
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

describe("web push core", () => {
  it("encryptPayload is a valid RFC 8291 aes128gcm message the browser side can decrypt (so ok=0 was not a crypto bug)", async () => {
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const uaPub = new Uint8Array((await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encryptPayload(bytesToB64u(uaPub), bytesToB64u(auth), JSON.stringify({ title: "Halo", url: "/watch/x" }));
    const salt = body.slice(0, 16);
    assert.deepEqual([...body.slice(16, 20)], [0, 0, 0x10, 0]);
    const idlen = body[20];
    assert.equal(idlen, 65);
    const asPub = body.slice(21, 21 + idlen);
    const ct = body.slice(21 + idlen);
    const asKey = await crypto.subtle.importKey("raw", asPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey } as EcdhKeyDeriveParams, ua.privateKey, 256));
    const ikm = await hkdf(auth, shared, concat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
    const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
    const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ct));
    assert.equal(plain[plain.length - 1], 2);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(plain.slice(0, -1))), { title: "Halo", url: "/watch/x" });
  });

  it("base64url round trip", () => {
    const b = crypto.getRandomValues(new Uint8Array(33));
    assert.deepEqual([...b64uToBytes(bytesToB64u(b))], [...b]);
  });

  it("validSubscription accepts only https push-service endpoints with well-formed keys", () => {
    const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
    assert.ok(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys }));
    assert.equal(validSubscription({ endpoint: "https://evil.example/x", keys }), null);
    assert.equal(validSubscription({ endpoint: "http://fcm.googleapis.com/x", keys }), null);
    assert.equal(validSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "short", auth: "a".repeat(22) } }), null);
  });

  it("pickPushVideo skips hidden videos and bot placeholder Videy titles", () => {
    const r = pickPushVideo([
      { id: "a", title: "Koleksi Videy #2900" },
      { id: "b", title: "Real title here", hidden: true },
      { id: "c", title: "Bokep Videy Indo 0786 - koleksidrpinguin.com" },
      { id: "d", title: "Awek Mly Readhead" },
    ]);
    assert.equal(r.first?.id, "d");
    assert.equal(r.count, 1);
    const none = pickPushVideo([{ id: "a", title: "Koleksi Videy #2900" }]);
    assert.equal(none.first, null);
    assert.equal(none.count, 0);
  });

  it("summarizeStatuses lists the most common status first", () => {
    assert.equal(summarizeStatuses({ "403": 1, "201": 3, err: 1 }), "201×3, 403×1, err×1");
    assert.equal(summarizeStatuses({}), "");
  });
});
