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

describe("bundled catalog upload date", () => {
  it("gives dateless videos.json titles the date the file entered the repo", async () => {
    const m = await vite.ssrLoadModule("/src/lib/catalog/sitemap-entries.ts");
    const bundled = (await import("../src/lib/catalog/videos.json", { with: { type: "json" } })).default;
    const id = bundled.find((it) => it.id)?.id;
    assert.equal(await m.uploadDateOf(id), "2026-09-14T22:31:17Z");
    const entry = (await m.listSitemapWatchEntries()).find((e) => e.id === id);
    if (entry) assert.equal(entry.published, "2026-09-14T22:31:17Z");
  });

  it("strips the brand from structured-data video names", async () => {
    const { structuredVideoName } = await vite.ssrLoadModule("/src/lib/seo.ts");
    assert.equal(structuredVideoName("hijab dientot marah karena crot dalam  (Koleksi Dr. Pinguin Bokep, M.S.B.) secret AI"), "hijab dientot marah karena crot dalam secret AI");
    assert.equal(structuredVideoName("jilbab selingkuh - koleksidrpinguin.com"), "jilbab selingkuh");
  });
});
