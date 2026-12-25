import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { pushOptInView } from "./push-opt-in.ts";

describe("push opt-in visibility", () => {
  it("offers the button again when permission is granted but no subscription exists", () => {
    assert.equal(pushOptInView({ supported: true, permission: "granted", flag: null, hasSubscription: false }), "idle");
    // Pernah tercatat aktif, tetapi langganannya hilang → boleh daftar ulang.
    assert.equal(pushOptInView({ supported: true, permission: "granted", flag: "on", hasSubscription: false }), "idle");
  });

  it("offers the button on first visit while permission is still default", () => {
    assert.equal(pushOptInView({ supported: true, permission: "default", flag: null, hasSubscription: false }), "idle");
  });

  it("stays hidden after dismiss, when denied, or when unsupported", () => {
    assert.equal(pushOptInView({ supported: true, permission: "granted", flag: "dismissed", hasSubscription: false }), "hidden");
    assert.equal(pushOptInView({ supported: true, permission: "default", flag: "dismissed", hasSubscription: false }), "hidden");
    assert.equal(pushOptInView({ supported: true, permission: "denied", flag: null, hasSubscription: false }), "hidden");
    assert.equal(pushOptInView({ supported: false, permission: "default", flag: null, hasSubscription: false }), "hidden");
  });

  it("resends a browser subscription the server may not have stored, and hides saved ones", () => {
    assert.equal(pushOptInView({ supported: true, permission: "granted", flag: null, hasSubscription: true }), "resync");
    assert.equal(pushOptInView({ supported: true, permission: "granted", flag: "on", hasSubscription: true }), "hidden");
  });
});

describe("service worker cleanup keeps the push worker", () => {
  it("does not unregister a registration that has no worker yet", () => {
    const src = readFileSync(new URL("../components/sw-cleanup.tsx", import.meta.url), "utf8");
    assert.match(src, /if \(!w\) return true;/);
    assert.doesNotMatch(src, /if \(!w\) return false;/);
  });

  it("push service worker re-saves the subscription after pushsubscriptionchange", () => {
    const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
    assert.match(sw, /pushsubscriptionchange/);
    assert.match(sw, /\/api\/push/);
  });
});
