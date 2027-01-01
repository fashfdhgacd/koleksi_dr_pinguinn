import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";

// Runs after the Worker bundle has been built. Only the digest goes into the Worker.
// Load the very same catalog modules and site selector as the deployed application.
export async function buildCatalogHints(root) {
  let thumbs = null;
  try {
    thumbs = readdirSync(join(root, "public/videy-thumbs")).filter((f) => f.endsWith(".jpg")).map((f) => f.slice(0, -4));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const server = await createServer({
    root, configFile: false, mode: "production", logLevel: "error",
    define: { __VIDEY_THUMB_IDS__: JSON.stringify(thumbs) },
    resolve: { alias: { "@": join(root, "src") } },
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    json: { stringify: true },
  });
  try {
    const load = (name) => server.ssrLoadModule("/src/lib/catalog/" + name + ".ts");
    const lib = await load("local-cache");
    const { hintDigest, decodeHints, mergeBuckets } = await load("catalog-hints");
    const { CATEGORIES } = await load("categories");
    const { popularIds } = await load("title-tags");
    const { serializeBuild } = await load("build-snapshot");
    await lib.ensureBundled();
    const { items, posters } = lib.assembleLocal();
    if (new Set(items.map((it) => it.id)).size !== items.length) throw new Error("Duplicate catalog positions");
    const base = lib.buildIndexes(items, posters, lib.buildVideyNo(items), Date.now());
    const popular = popularIds(base.items);
    const numbers = new Map(CATEGORIES.map((c, i) => [c.slug, i]));
    const rows = items.map((raw) => {
      if ((!base.byId.has(raw.id) && !base.multi.away.has(raw.id)) || base.videyNoThumbIds.has(raw.id)) return null;
      // Use the original title, before any main page borrows a title from a copy.
      const it = lib.withStats(raw);
      const codes = lib.catalogSlugs(it, popular).map((s) => numbers.get(s));
      if (!codes.length || codes.includes(undefined)) return null;
      return [...mergeBuckets(it), Number(popular.has(it.id)), ...codes];
    });
    const text = JSON.stringify(rows);
    const digest = await hintDigest(items, text);
    const hints = await decodeHints(items, text, digest);
    if (!hints) throw new Error("Invalid catalog hints");
    const check = lib.buildIndexes(items, posters, base.videyNo, base.at, hints);
    // A frameless video may age out in the seconds between the two builds.
    const reference = base.videyNoThumbNextAt && base.videyNoThumbNextAt <= Date.now()
      ? lib.buildIndexes(items, posters, base.videyNo, base.at)
      : base;
    const expected = serializeBuild(reference);
    if (!expected || expected !== serializeBuild(check)) throw new Error("Catalog hints changed the snapshot");
    writeFileSync(join(root, ".output/public", "catalog-hints-" + digest + ".json"), text);
    console.log("[catalog-hints]", hints.size, "rows,", text.length, "bytes, snapshot verified");
    return digest;
  } finally {
    await server.close();
  }
}
