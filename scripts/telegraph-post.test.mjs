import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_ITEMS, buildPage, pickItems, postedIds, watchUrl } from "./lib/telegraph-post-lib.mjs";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const item = (id, title, extra = {}) => ({ id, title: `${title} - koleksidrpinguin.com`, date: "2026-12-04", updated_at: "2026-12-04T05:00:00Z", category: "bokep", ...extra });

describe("telegraph-post-lib", () => {
  it("links to the English watch page with telegraph UTM", () => {
    assert.equal(watchUrl("abc"), "https://koleksidrpinguin.com/en/watch/abc?utm_source=telegraph&utm_medium=referral&utm_campaign=organic");
  });

  it("skips posted, non-live, old and blocked items", () => {
    const items = [
      item("a1", "Cewek cantik ngentot di hotel"),
      item("a2", "Cewek cantik ngentot di hotel lagi"),
      item("old", "Cewek cantik ngentot di hotel", { date: "2026-11-01" }),
      item("gone", "Cewek cantik ngentot di hotel"),
      item("sch", "Siswi SMA viral"),
      item("done", "Tante montok ngentot"),
    ];
    const live = new Set(["a1", "a2", "old", "sch", "done"]);
    const r = pickItems(items, live, { pages: [{ ids: ["done"] }] }, NOW);
    const ids = r.items.map((x) => x.id);
    assert.ok(!ids.includes("old"));
    assert.ok(!ids.includes("gone"));
    assert.ok(!ids.includes("sch"));
    assert.ok(!ids.includes("done"));
    assert.ok(ids.includes("a1"));
  });

  it("caps the page size and never uses thumbnails", () => {
    const items = Array.from({ length: 30 }, (_, i) => item(`v${i}`, `Tante montok ngentot nomor ${i} hotel`));
    const live = new Set(items.map((x) => x.id));
    const r = pickItems(items, live, { pages: [] }, NOW);
    assert.ok(r.items.length <= MAX_ITEMS);
    const page = buildPage(r.items, new Date(NOW));
    const json = JSON.stringify(page.content);
    assert.ok(!/img|thumb|\.jpg|\.png/i.test(json));
    assert.match(page.title, /^New Asian Amateur Videos: Indonesian – 4 December 2026$/);
  });

  it("groups by category with headings and a keyword title; never lists placeholder Videy", () => {
    const items = [
      item("j1", "SSIS 123 Ayu Sakura hotel", { category: "jav" }),
      item("j2", "SSIS 124 Ayu Sakura hotel", { category: "jav" }),
      item("m1", "Awek Mly Readhead hotel", { category: "bokep" }),
      item("v1", "Koleksi Videy #2900", { category: "videy" }),
    ];
    const live = new Set(items.map((x) => x.id));
    const r = pickItems(items, live, { pages: [] }, NOW);
    assert.ok(!r.items.some((x) => x.id === "v1"));
    const page = buildPage(r.items, new Date(NOW));
    assert.match(page.title, /^New Asian Amateur Videos: Japanese JAV & Malay amateur – 4 December 2026$/);
    const tags = page.content.map((n) => n.tag);
    assert.deepEqual(tags.filter((t) => t === "h4").length, 2);
    assert.ok(JSON.stringify(page.content).includes("/en/watch/j1"));
  });

  it("collects posted ids from earlier pages", () => {
    assert.deepEqual([...postedIds({ pages: [{ ids: ["x", "y"] }, { ids: ["z"] }] })], ["x", "y", "z"]);
  });
});
