import { test } from "node:test";
import assert from "node:assert/strict";
import { isPlaceholderVideyTitle } from "../src/lib/catalog/thin-videy.ts";
import { enWatchUrl, hashtagsFor, categoryLabel, isPlaceholderTitle } from "./lib/poster-common.mjs";
import { clearSlugs, watchIdsFromSitemap } from "./lib/watch-slugs.mjs";
import { blockReason } from "./lib/bluesky-post-lib.mjs";
import { skipReason } from "./lib/myvidster-bookmark-lib.mjs";

const PLACEHOLDERS = [
  "Koleksi Videy #2900", "Koleksi Videy 12", "Bokep Videy Indo 0786 - koleksidrpinguin.com", "Link Videy Viral Hari Ini 12",
  "Video Viral Videy Indo Terbaru 5", "Videy Viral Terbaru 33", "Video Videy Indo Lagi Rame 8", "Link Videy Bokep Indo 77",
  "Bokep Videy Indo Viral 9",
];
const REAL = ["Koleksi Videy dj tiktok sambil cosplay awww", "Awek Mly Readhead", "Videy Indo cantik 12 menit", "Bokep Videy Indo"];

test("placeholder detection matches the site's thin-videy rule exactly (kept in sync by this test)", () => {
  for (const t of [...PLACEHOLDERS, ...REAL, "", "  ", "Koleksi Videy #12 extra"]) {
    assert.equal(isPlaceholderTitle(t), isPlaceholderVideyTitle(t), t);
  }
  for (const t of PLACEHOLDERS) assert.equal(isPlaceholderTitle(t), true, t);
  for (const t of REAL) assert.equal(isPlaceholderTitle(t), false, t);
});

test("every poster rejects placeholder Videy titles", () => {
  const item = { id: "TFKTC5F21", title: "Koleksi Videy #2900 - koleksidrpinguin.com", category: "videy", date: "2026-12-11" };
  assert.equal(blockReason(item), "placeholder-videy");
  assert.equal(skipReason(item), "placeholder-videy");
  assert.equal(blockReason({ ...item, title: "Koleksi Videy dj tiktok sambil cosplay awww - koleksidrpinguin.com" }) === "placeholder-videy", false);
});

test("MyVidster leaves out voyeur, school, family-role and under-age titles but keeps normal adult ones", () => {
  const base = { id: "x1", category: "bokep" };
  for (const t of ["Ngintip orang mandi sambil coli", "Ibu Lesbian Jilatin Memek", "Cosplay Pure kei Joshidaisei Seiheki", "Siswi SMA pulang sekolah", "Video bocor pacar", "Kakak adik main", "Gadis 17 tahun", "Stepmom caught", "Daisuki na Haha Eps 02"]) {
    assert.notEqual(skipReason({ ...base, title: t }), "", t);
  }
  assert.notEqual(skipReason({ ...base, title: "Pasangan hotel crot", category: "teen-18" }), "");
  for (const t of ["Cewek hotel crot dalam", "DVAJ 746 Obsesi Budak Birahi", "Tobrut montok genjot 19 tahun"]) {
    assert.equal(skipReason({ ...base, title: t }), "", t);
  }
});

test("enWatchUrl: /en/watch/<id>/<slug> once the sitemap slug is known, bare /en/watch/<id> before, UTM optional", () => {
  clearSlugs();
  assert.equal(enWatchUrl("ab12"), "https://koleksidrpinguin.com/en/watch/ab12");
  watchIdsFromSitemap("<loc>https://koleksidrpinguin.com/watch/ab12/hot-wife-hotel</loc>");
  assert.equal(enWatchUrl("ab12"), "https://koleksidrpinguin.com/en/watch/ab12/hot-wife-hotel");
  assert.equal(enWatchUrl("ab12", { utm_source: "x" }), "https://koleksidrpinguin.com/en/watch/ab12/hot-wife-hotel?utm_source=x");
  clearSlugs();
});

test("hashtagsFor: category words first, unique, capped, lowercase alphanumerics only", () => {
  assert.deepEqual(hashtagsFor({ category: "jav" }, { base: ["nsfw"], max: 3 }), ["nsfw", "jav", "japanese"]);
  assert.deepEqual(hashtagsFor({ category: "jav", title: "SSIS 123" }, { base: ["nsfw", "porn", "18plus"], max: 5 }), ["nsfw", "jav", "japanese", "porn", "18plus"]);
  assert.deepEqual(hashtagsFor({ category: "weird-new" }, { base: ["nsfw"], max: 3 }), ["nsfw", "asian", "amateur"]);
  assert.equal(hashtagsFor({ category: "jav" }, { base: ["nsfw", "jav"], max: 9 }).filter((t) => t === "jav").length, 1);
  assert.equal(categoryLabel({ category: "bokep", title: "Awek Mly Readhead" }), "Malay amateur");
  assert.equal(categoryLabel({ category: "bokep", title: "Cewek hotel" }), "Indonesian");
  assert.equal(categoryLabel({ category: "jav", title: "Awek SSIS 1" }), "Japanese JAV");
});
