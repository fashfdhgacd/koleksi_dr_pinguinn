import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { thumbnailAlt } from "./thumb-alt.ts";
import { relatedCollections, watchHubHref, SELF_CANONICAL_COLLECTIONS } from "./catalog/related-collections.ts";
import { findEnLanding } from "./catalog/en-landing.ts";
import { collectionIntro, collectionHeading } from "./page-copy.ts";
import { languageFamily } from "./language-family.ts";

describe("localized thumbnail alt", () => {
  it("adds a language cue and keeps the title", () => {
    const t = "Awek Tudung Malay Cantik - koleksidrpinguin.com";
    assert.match(thumbnailAlt(t, "ms", { durationLabel: "9m 16s" }), /^Gambar kecil video tudung: Awek Tudung Malay Cantik, 9m 16s$/);
    assert.match(thumbnailAlt(t, "en"), /^Malay hijab Video thumbnail: Awek Tudung Malay Cantik$/);
    assert.match(thumbnailAlt("Couple Melayu", "id"), /^Thumbnail video: Couple Melayu$/);
    assert.doesNotMatch(thumbnailAlt(t, "id"), /koleksidrpinguin/);
  });
});

describe("foreign SEO collections", () => {
  it("publishes the awek rempit collection with a narrow, adult-safe match", () => {
    const def = findEnLanding("awek-rempit-melayu");
    assert.ok(def);
    assert.equal(def!.match.test("Florieqt Awek Rempit Malay malaysia"), true);
    assert.equal(def!.match.test("Couple Melayu Main Dalam Kereta malaysia"), true);
    assert.equal(def!.match.test("Awek adik bersama suami abang ipar teen-18"), false);
    assert.equal(def!.match.test("Bokep Indo Amatir amatir"), false);
  });

  it("uses hand-written Malay and Indonesian intros for Malay search collections", () => {
    for (const slug of ["awek-rempit-melayu", "malaysian-hijab", "indonesian-dirty-talk"]) {
      for (const lang of ["ms", "id"] as const) {
        const intro = collectionIntro(collectionHeading(slug, lang, slug), lang, slug);
        assert.doesNotMatch(intro, /Pilih tajuk untuk melihat|Pilih judul untuk melihat/);
        assert.ok(intro.length > 120, slug + " " + lang);
      }
    }
    assert.match(collectionIntro("x", "ms", "malaysian-hijab"), /tudung/i);
    assert.match(collectionIntro("x", "ms", "indonesian-dirty-talk"), /percakapan/i);
  });

  it("links category chips and watch hubs to self-canonical collections in the same language", () => {
    const chips = relatedCollections("malaysia");
    assert.ok(chips.length >= 4 && chips.length <= 6);
    for (const c of chips) assert.ok((SELF_CANONICAL_COLLECTIONS as readonly string[]).includes(c.slug));
    assert.equal(watchHubHref("jilbab"), "/en/malaysian-hijab");
    assert.equal(watchHubHref("tante"), null);
    assert.deepEqual(languageFamily("/en/awek-rempit-melayu"), {
      ms: "/ms/collections/awek-rempit-melayu",
      id: "/id/collections/awek-rempit-melayu",
      en: "/en/awek-rempit-melayu",
    });
  });
});
