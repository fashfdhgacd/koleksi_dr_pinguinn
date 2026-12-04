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
    assert.match(page.title, /^New Asian Amateur Videos – 4 December 2026$/);
  });

  it("collects posted ids from earlier pages", () => {
    assert.deepEqual([...postedIds({ pages: [{ ids: ["x", "y"] }, { ids: ["z"] }] })], ["x", "y", "z"]);
  });
});
