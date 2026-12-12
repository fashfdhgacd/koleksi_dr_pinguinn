import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildNote, eventId, generateSecretKey, npub, publicKey, schnorrSign, schnorrVerify, signEvent, verifyEvent, watchUrl } from "./lib/nostr-lib.mjs";

describe("nostr-lib", () => {
  it("matches BIP-340 test vectors 0 and 1", () => {
    const zero = Buffer.alloc(32);
    assert.equal(publicKey("0000000000000000000000000000000000000000000000000000000000000003"), "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9");
    assert.equal(
      schnorrSign(zero, "0000000000000000000000000000000000000000000000000000000000000003", zero),
      "e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0",
    );
    const sk1 = "b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef";
    assert.equal(publicKey(sk1), "dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659");
    const msg = Buffer.from("243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89", "hex");
    const aux = Buffer.from("0000000000000000000000000000000000000000000000000000000000000001", "hex");
    assert.equal(
      schnorrSign(msg, sk1, aux),
      "6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a",
    );
    assert.equal(schnorrVerify("6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a", msg, publicKey(sk1)), true);
    assert.equal(schnorrVerify("6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0b", msg, publicKey(sk1)), false);
  });

  it("signs and verifies events with a random key", () => {
    const sk = generateSecretKey();
    const ev = signEvent({ kind: 1, content: "hi", tags: [["t", "x"]], created_at: 1700000000 }, sk);
    assert.equal(ev.id, eventId(ev));
    assert.equal(verifyEvent(ev), true);
    assert.equal(verifyEvent({ ...ev, content: "tampered" }), false);
  });

  it("encodes npub (NIP-19 vector)", () => {
    assert.equal(npub("7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e"), "npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg");
  });

  it("builds an NSFW-tagged text-and-link note", () => {
    const n = buildNote({ id: "abc", title: "Cewek cantik ngentot di hotel - koleksidrpinguin.com" });
    assert.ok(n.tags.some((t) => t[0] === "content-warning"));
    assert.ok(n.content.includes(watchUrl("abc")));
    assert.ok(!/img|\.jpg|\.png/i.test(n.content));
  });

  it("links the English watch page and tags by category", () => {
    assert.equal(watchUrl("abc"), "https://koleksidrpinguin.com/en/watch/abc?utm_source=nostr&utm_medium=social&utm_campaign=organic");
    const n = buildNote({ id: "abc", category: "jav", title: "SSIS 123 Ayu Sakura - koleksidrpinguin.com" });
    assert.deepEqual(n.tags.filter((t) => t[0] === "t").map((t) => t[1]), ["nsfw", "jav", "japanese", "porn", "18plus"]);
    assert.ok(n.content.endsWith("#nsfw #jav #japanese #porn #18plus"));
    assert.ok(n.content.startsWith("Japanese JAV clip: SSIS 123 Ayu Sakura"));
  });
});
