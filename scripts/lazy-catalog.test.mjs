import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// Bundled catalog JSON is loaded lazily and shared (src/lib/catalog/bundled-data.ts, Jan 2027).
// Hide / unhide / edit must still apply on the next read, and `.raw` stays readable for owner tools.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let vite, lc, data;

before(async () => {
  vite = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": path.join(root, "src") } },
  });
  data = await vite.ssrLoadModule("/src/lib/catalog/bundled-data.ts");
  lc = await vite.ssrLoadModule("/src/lib/catalog/local-cache.ts");
});

after(async () => {
  await vite?.close();
});

test("importing local-cache parses no bundled catalog JSON", () => {
  assert.equal(data.bundledItems(), undefined);
  assert.equal(data.bundledPosters(), undefined);
  assert.throws(() => lc.assembleLocal(), /not loaded/);
});

test("concurrent first reads share one data load and one build", async () => {
  const caches = await Promise.all(Array.from({ length: 8 }, () => lc.loadItems()));
  assert.ok(caches.every((c) => c === caches[0]));
  assert.ok(caches[0].items.length > 1000);
  assert.ok(data.bundledPosters() && data.bundledItems());
  assert.strictEqual(await data.ensureItems(), data.bundledItems());
});

test("hide, edit and unhide apply on the next read", async () => {
  const base = await lc.loadItems();
  const id = base.mainSorted.find((it) => !/^vd-/.test(it.id))?.id;
  assert.ok(id);
  assert.equal(await lc.isPublicHidden(id), false);

  lc.applyUnhidden([], [id]);
  const hidden = await lc.loadItems();
  assert.equal(hidden.byId.has(id), false);
  assert.equal(await lc.isPublicHidden(id), true);
  const withRaw = await lc.loadItemsWithRaw();
  assert.ok(withRaw.raw.some((it) => it.id === id), "raw keeps hidden items for owner tools");

  lc.applyUnhidden([], [], { [id]: { title: "Judul Uji Lazy Catalog" } });
  const edited = await lc.loadItems();
  assert.equal(await lc.isPublicHidden(id), false);
  assert.match(String(edited.byId.get(id)?.title || ""), /Judul Uji Lazy Catalog/);

  lc.applyUnhidden([], [], {});
  const back = await lc.loadItems();
  assert.ok(back.byId.has(id));
  assert.doesNotMatch(String(back.byId.get(id)?.title || ""), /Judul Uji Lazy Catalog/);
});
