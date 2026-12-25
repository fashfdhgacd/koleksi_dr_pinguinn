import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_ITEMS, MIN_ITEMS, buildRoundup, contentLooksSafe, emptyState, extraBlockReason, nextLane, normalizeState, pickRoundup, recordPost, watchUrl,
} from "./lib/paste-roundup-lib.mjs";

const item = (id, title, extra = {}) => ({ id, title, date: "2026-12-20", category: "bokep", slug: "judul-video", ...extra });

describe("paste-roundup-lib", () => {
  it("excludes Andini Permata, LuluStream and locked videos", () => {
    assert.equal(extraBlockReason(item("a", "ANDINI permata viral")), "andini-permata");
    assert.equal(extraBlockReason(item("lu-abc", "Video biasa")), "lulustream");
    assert.equal(extraBlockReason(item("b", "Video biasa", { locked: true })), "locked");
    assert.equal(extraBlockReason(item("c", "Tante montok di hotel")), "");
    const cat = [item("a", "Andini Permata viral"), item("lu-x", "Tante montok di hotel")];
    for (let i = 0; i < 12; i++) cat.push(item("ok" + i, "Tante montok mesum di hotel " + String.fromCharCode(97 + i)));
    const r = pickRoundup(cat, emptyState());
    assert.ok(r.items.every((x) => x.id.startsWith("ok")));
  });

  it("picks 8-12 videos, prefers unposted, repeats shuffled when all used", () => {
    const cat = Array.from({ length: 40 }, (_, i) => item("v" + i, "Tante montok mesum kamar " + i + " malam"));
    const st = emptyState();
    const r = pickRoundup(cat, st);
    assert.ok(r.items.length >= MIN_ITEMS && r.items.length <= MAX_ITEMS, String(r.items.length));
    recordPost(st, { url: "https://rentry.co/x", ids: cat.map((c) => c.id) }, cat.map((c) => c.id));
    const r2 = pickRoundup(cat, st);
    assert.ok(r2.items.length >= MIN_ITEMS);
    assert.equal(r2.repeated, r2.items.length);
  });

  it("rotates lanes and builds tagged links", () => {
    const st = normalizeState(null);
    assert.equal(nextLane(st), "en");
    st.laneCursor = 1;
    assert.equal(nextLane(st), "ms");
    assert.equal(watchUrl(item("abc", "x"), "rentry", "en"), "https://koleksidrpinguin.com/en/watch/abc/judul-video?utm_source=rentry&utm_medium=paste&utm_campaign=organic");
    assert.equal(watchUrl(item("abc", "x"), "pastelink", "id"), "https://koleksidrpinguin.com/watch/abc/judul-video?utm_source=pastelink&utm_medium=paste&utm_campaign=organic");
  });

  it("builds markdown and plain text roundups without banned names", () => {
    const items = [item("abc", "Tante montok [di] hotel")];
    const md = buildRoundup(items, { source: "rentry", lane: "en", format: "md", hubs: [{ path: "/kategori/jav", label: "Japanese JAV" }] });
    assert.match(md.body, /\[Tante montok \\\[di\\\] hotel\]\(https:\/\/koleksidrpinguin\.com\/en\/watch\/abc/);
    assert.match(md.body, /utm_source=rentry/);
    const tx = buildRoundup(items, { source: "pastelink", lane: "ms", format: "text" });
    assert.match(tx.body, /https:\/\/koleksidrpinguin\.com\/ms\/watch\/abc\/judul-video\?utm_source=pastelink/);
    assert.ok(contentLooksSafe(md.body));
    assert.ok(!contentLooksSafe("Andini Permata"));
  });
});
