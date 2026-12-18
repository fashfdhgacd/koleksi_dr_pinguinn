import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
let vite;
before(async () => {
  vite = await createServer({
    root, configFile: false, appType: "custom", logLevel: "error",
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    define: { __VIDEY_THUMB_IDS__: "null" },
    server: { middlewareMode: true },
  });
});
after(async () => { if (vite) await vite.close(); });

describe("thin Videy pages stay out of the watch sitemaps (all locales share these entries)", () => {
  it("lists no thin Videy clip, keeps SEO_KEEP_VIDEY and described / real-captioned Videy", async () => {
    const sm = await vite.ssrLoadModule("/src/lib/catalog/sitemap-entries.ts");
    const thin = await vite.ssrLoadModule("/src/lib/catalog/thin-videy.ts");
    const { SEO_KEEP_VIDEY } = await vite.ssrLoadModule("/src/lib/catalog/seo-keep-videy.ts");
    const cache = await vite.ssrLoadModule("/src/lib/catalog/local-cache.ts");
    const shared = await vite.ssrLoadModule("/src/lib/catalog/local-shared.ts");
    const { items } = await cache.loadItems();
    const entries = await sm.listSitemapWatchEntries();
    const inMap = new Set(entries.map((e) => e.id));
    const keep = new Set(SEO_KEEP_VIDEY);

    let videy = 0;
    let thinCount = 0;
    for (const it of items) {
      if (!it?.id || !shared.isVidey(it)) continue;
      videy++;
      const isThin = thin.isThinVideyItem(it, true);
      if (isThin) {
        thinCount++;
        assert.equal(inMap.has(it.id), false, `thin Videy ${it.id} (${it.title}) must not be in the sitemap`);
      }
      if (keep.has(it.id) || String(it.ownerDescription || "").trim()) assert.equal(isThin, false, `${it.id} must stay indexable`);
    }
    assert.ok(videy > 1000, "catalog has Videy clips");
    assert.ok(thinCount > 0, "some Videy clips are thin");
    // SEO_KEEP_VIDEY ids that exist in the catalog (and are not blocked / gone) are still listed.
    const keptListed = [...keep].filter((id) => inMap.has(id)).length;
    assert.ok(keptListed >= 150, `kept Videy ids still in the sitemap: ${keptListed}`);
    // Auto-collected clips without a real descriptive title stay out; descriptive ones may be listed (19 Dec 2026).
    for (const it of items) {
      if (shared.isVidey(it) && !keep.has(it.id) && thin.isAutoCollectedVideyDate(it.createdAt ?? it.date) && !it.ownerDescription && !it.ownerTitle && !thin.isDescriptiveVideyTitle(it.title)) {
        assert.equal(inMap.has(it.id), false, `auto-collected Videy ${it.id} must not be in the sitemap`);
      }
    }
  });
});
