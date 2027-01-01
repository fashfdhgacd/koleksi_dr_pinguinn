import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// sitemap-entries.ts reads videos-ids.json (ids only) instead of the 1.4 MB videos.json.
test("videos-ids.json lists exactly the ids of videos.json, in order", () => {
  const read = (f) => JSON.parse(fs.readFileSync(new URL(`../src/lib/catalog/${f}`, import.meta.url), "utf8"));
  const ids = read("videos.json").filter((it) => it && typeof it === "object" && it.id).map((it) => it.id);
  assert.deepEqual(read("videos-ids.json"), ids);
});
