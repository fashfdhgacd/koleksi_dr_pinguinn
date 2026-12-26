import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GRAPH_LANES,
  buildGraphPage,
  contentLooksSafe,
  emptyState,
  graphSiteUrl,
  graphWatchUrl,
  nextGraphLane,
  normalizeState,
  pickRoundup,
} from "./lib/graph-post-lib.mjs";

const item = (id, title, extra = {}) => ({ id, title, date: "2026-12-26", category: "malaysia", slug: "video-melayu", ...extra });

describe("graph-post-lib", () => {
  it("alternates 100% foreign lanes ms -> en", () => {
    assert.deepEqual(GRAPH_LANES, ["ms", "en"]);
    const st = normalizeState(null);
    assert.equal(nextGraphLane(st), "ms");
    st.laneCursor = 1;
    assert.equal(nextGraphLane(st), "en");
    st.laneCursor = 2;
    assert.equal(nextGraphLane(st), "ms");
  });

  it("builds tagged Malay and English URLs", () => {
    assert.equal(
      graphWatchUrl(item("abc123", "x"), "ms"),
      "https://koleksidrpinguin.com/ms/watch/abc123/video-melayu?utm_source=graph&utm_medium=article&utm_campaign=organic",
    );
    assert.equal(
      graphSiteUrl("/durasi/panjang", "ms"),
      "https://koleksidrpinguin.com/ms/durasi/panjang?utm_source=graph&utm_medium=article&utm_campaign=organic",
    );
    assert.equal(
      graphSiteUrl("/duration/long-videos", "en"),
      "https://koleksidrpinguin.com/en/duration/long-videos?utm_source=graph&utm_medium=article&utm_campaign=organic",
    );
  });

  it("builds safe Telegraph-format Graph.org pages without thumbnails", () => {
    const items = Array.from({ length: 10 }, (_, i) => item("v" + i, "Tante montok mesum di bilik " + i));
    const hubs = [
      { path: "/durasi/panjang", label: "Video durasi panjang (10+ minit)" },
      { path: "/terbaik/2026-12", label: "Pilihan terbaik Disember 2026" },
    ];
    const page = buildGraphPage(items, { lane: "ms", now: new Date("2026-12-27T00:00:00Z"), hubs, index: 0 });
    assert.equal(page.lane, "ms");
    assert.ok(contentLooksSafe(page.plainText));
    const json = JSON.stringify(page.content);
    assert.ok(json.includes("utm_source=graph"));
    assert.ok(json.includes("/ms/durasi/panjang"));
    assert.ok(!json.includes('"tag":"img"'));
  });

  it("filters out placeholder Videy titles via pickRoundup", () => {
    const cat = [
      item("bad1", "Koleksi Videy #6072"),
      ...Array.from({ length: 10 }, (_, i) => item("ok" + i, "Tante montok mesum di hotel " + String.fromCharCode(97 + i))),
    ];
    const r = pickRoundup(cat, emptyState());
    assert.ok(r.items.every((x) => x.id !== "bad1"));
  });
});
