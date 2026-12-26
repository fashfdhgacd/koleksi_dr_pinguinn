import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { humanSynopsis } from "../src/lib/synopses/human-synopsis.ts";
import {
  formatImageSitemapXml,
  formatWatchUrlEntries,
  primaryVideoLocale,
  sitemapTitleCase,
} from "../src/lib/catalog/sitemap-format.ts";
import {
  DURATION_HUBS,
  findDurationHubByEnSlug,
  findDurationHubByMsSlug,
  isValidHubMonth,
  monthlyHubCopy,
  rollingHubMonths,
} from "../src/lib/catalog/seo-hubs-meta.ts";
import { languageFamily } from "../src/lib/language-family.ts";
import { parseWatchSitemap } from "./lib/justpaste-post-lib.mjs";
import { buildRoundup } from "./lib/paste-roundup-lib.mjs";

const ORIGIN = "https://koleksidrpinguin.com";

describe("1. Automatic unique 1-paragraph human SEO descriptions", () => {
  it("generates >=40-word natural prose in id/ms/en, unique across videos, and filters Andini Permata", () => {
    const ids = ["a1", "b2", "c3", "d4", "e5", "f6", "g7", "h8", "i9", "j10"];
    for (const lang of ["id", "ms", "en"]) {
      const seen = new Set();
      for (const id of ids) {
        const text = humanSynopsis(
          { id, title: "Awek Melayu Tudung Santai di Bilik", category: "Malaysia", duration: 320, date: "2026-12-20" },
          lang,
        );
        const words = text.split(/\s+/).filter(Boolean).length;
        assert.ok(words >= 45, `${lang}/${id} too short (${words}w): ${text}`);
        assert.doesNotMatch(text, /Video ini berjudul .* dengan durasi .* masuk kategori/i);
        seen.add(text);
      }
      assert.ok(seen.size >= 6, `expected distinct prose per video for ${lang}, got ${seen.size}`);
      const filtered = humanSynopsis(
        { id: "ban1", title: "Klip Andini Permata Terbaru", category: "Amatir", duration: 240 },
        lang,
      );
      assert.doesNotMatch(filtered, /andini[\W_]*permata/i);
    }
  });
});

describe("2 & 3. Deduplicated localized video sitemap + image sitemap", () => {
  it("emits <video:video> ONCE on primary locale, links hreflang, uses Title Case & family_friendly=no, and includes <image:image>", () => {
    const malayItem = {
      id: "vid123",
      title: "awek melayu tudung santai di rumah",
      category: "malaysia",
      duration: 245,
      direct: "https://cdn.videy.co/vid123.mp4",
      published: "2026-12-20T00:00:00Z",
      lastmod: "2026-12-20",
      views: 1200,
    };
    const entries = formatWatchUrlEntries(malayItem, ORIGIN, `${ORIGIN}/og/vid123.jpg`);
    assert.equal(entries.length, 3);
    const xml = entries.join("\n");
    // Exactly ONE <video:video> block across the 3 localized URLs (cuts 3x duplication by 66%)!
    assert.equal((xml.match(/<video:video>/g) || []).length, 1);
    assert.equal(primaryVideoLocale("malaysia"), "ms");
    assert.equal(primaryVideoLocale("jav"), "en");
    assert.equal(primaryVideoLocale("ai-plus"), "en");
    // <video:video> is on /ms/watch/..., NOT on /watch/... or /en/watch/...
    assert.match(entries[0], /<loc>https:\/\/koleksidrpinguin\.com\/ms\/watch\/vid123/);
    assert.match(entries[0], /<video:video>/);
    assert.doesNotMatch(entries[1], /<video:video>/);
    assert.doesNotMatch(entries[2], /<video:video>/);
    // Clean Title Case, family_friendly=no, hreflang alternates, localized <image:image>
    assert.match(entries[0], /<video:title>Awek Melayu Tudung Santai di Rumah<\/video:title>/);
    assert.match(entries[0], /<video:family_friendly>no<\/video:family_friendly>/);
    assert.match(entries[0], /hreflang="ms"/);
    assert.match(entries[0], /hreflang="id"/);
    assert.match(entries[0], /hreflang="en"/);
    assert.match(entries[0], /hreflang="x-default"/);
    assert.equal((xml.match(/<image:image>/g) || []).length, 3);
    assert.match(entries[0], /Gambar Video Malaysia/);
    assert.match(entries[2], /Video Thumbnail/);

    // Poster parser still extracts the video cleanly from the deduplicated sitemap!
    const parsed = parseWatchSitemap(`<urlset>${xml}</urlset>`);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].id, "vid123");
    assert.equal(parsed[0].title, "Awek Melayu Tudung Santai di Rumah");
  });

  it("formats dedicated /sitemap-images.xml cleanly and filters banned names", () => {
    const imgXml = formatImageSitemapXml(
      [{ id: "x1", title: "SSIS-842 drama andini permata", category: "jav", duration: 1800, lastmod: "2026-12-21" }],
      ORIGIN,
      (it) => `${ORIGIN}/og/${it.id}.jpg`,
    );
    assert.match(imgXml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
    assert.match(imgXml, /<loc>https:\/\/koleksidrpinguin\.com\/en\/watch\/x1/);
    assert.match(imgXml, /<image:loc>https:\/\/koleksidrpinguin\.com\/og\/x1\.jpg<\/image:loc>/);
    assert.doesNotMatch(imgXml, /andini[\W_]*permata/i);
    assert.equal(sitemapTitleCase("SSIS-842 drama di malam"), "SSIS-842 Drama di Malam");
  });
});

describe("4. Yandex Clean-param & language-split RSS routes", () => {
  it("robots.txt strips periode, sort, and q for Yandex", () => {
    const robots = readFileSync(new URL("../public/robots.txt", import.meta.url), "utf8");
    assert.match(robots, /^Clean-param: utm_source&utm_medium&utm_campaign&utm_term&utm_content&periode&sort&q$/m);
  });

  it("server/middleware/rss.ts supports /rss.xml, /ms/rss.xml, /en/rss.xml, and category RSS feeds", () => {
    const rssSrc = readFileSync(new URL("../server/middleware/rss.ts", import.meta.url), "utf8");
    assert.match(rssSrc, /\/ms\/rss\.xml/);
    assert.match(rssSrc, /\/en\/rss\.xml/);
    assert.match(rssSrc, /kategori/); assert.match(rssSrc, /parseRssRoute/);
  });
});

describe("5. Programmatic Duration & Auto-Rolling Monthly Hubs", () => {
  it("resolves /ms and /en duration hubs and pairs them via languageFamily", () => {
    assert.equal(findDurationHubByMsSlug("panjang")?.key, "long");
    assert.equal(findDurationHubByMsSlug("ringkas")?.key, "short");
    assert.equal(findDurationHubByEnSlug("long-videos")?.key, "long");
    assert.equal(findDurationHubByEnSlug("short-clips")?.key, "short");
    assert.equal(DURATION_HUBS.long.msPath, "/ms/durasi/panjang");
    assert.equal(DURATION_HUBS.long.enPath, "/en/duration/long-videos");
    assert.deepEqual(languageFamily("/ms/durasi/panjang"), {
      ms: "/ms/durasi/panjang",
      id: "/ms/durasi/panjang",
      en: "/en/duration/long-videos",
    });
    assert.deepEqual(languageFamily("/en/best/2026-12"), {
      ms: "/ms/terbaik/2026-12",
      id: "/ms/terbaik/2026-12",
      en: "/en/best/2026-12",
    });
  });

  it("rolls monthly hubs automatically and validates YYYY-MM bounds", () => {
    const jan = rollingHubMonths(new Date("2027-01-01T02:00:00Z"));
    assert.deepEqual(jan, ["2027-01", "2026-12"]);
    assert.equal(isValidHubMonth("2026-12", new Date("2026-12-27T00:00:00Z")), true);
    assert.equal(isValidHubMonth("2027-05", new Date("2026-12-27T00:00:00Z")), false);
    assert.equal(isValidHubMonth("2020-01", new Date("2026-12-27T00:00:00Z")), false);
    assert.match(monthlyHubCopy("2026-12", "en").h1, /December 2026/);
    assert.match(monthlyHubCopy("2026-12", "ms").h1, /Disember 2026/);
  });
});

describe("6. Anti-duplicate paste bot copy diversification", () => {
  it("generates distinct titles and intros for rentry vs pastelink even with identical seed and items", () => {
    const items = [
      { id: "v1", title: "Klip Melayu Santai", category: "Malaysia", slug: "klip-melayu-santai" },
      { id: "v2", title: "Drama Jepang Malam", category: "JAV", slug: "drama-jepang-malam" },
      { id: "v3", title: "Amatir Bandung Baru", category: "Amatir", slug: "amatir-bandung-baru" },
      { id: "v4", title: "AI Drama Episode 2", category: "AI Drama", slug: "ai-drama-episode-2" },
    ];
    const now = new Date("2026-12-27T00:00:00Z");
    const fixed = () => 0;
    for (const lane of ["en", "ms", "id"]) {
      const r = buildRoundup(items, { source: "rentry", lane, format: "md", now, random: fixed });
      const p = buildRoundup(items, { source: "pastelink", lane, format: "text", now, random: fixed });
      assert.notEqual(r.title, p.title, lane);
      assert.notEqual(r.body.split("\n")[2], p.body.split("\n")[2], lane);
      // Markdown digest groups into topic headings when >=2 categories present
      assert.match(r.body, /### Malaysia/);
      assert.match(r.body, /### JAV/);
    }
  });
});

describe("7. Human admin synopsis copy (no AI-essay phrasing, honest numbered titles)", () => {
  const banned =
    /arah ceritanya|menggambarkan arah|nuansa apa yang bakal|sudut pandang|tempo gambar|koleksi dewasa harian|susunan katalog|susunan raknya|sets expectations|what to expect from the title|bayangan jelas|arah klip ini|nama judul|camera angle|framing|cinematograph/i;
  const storyClaim =
    /cerita|story|plot|scene|adegan|babak|mood|nuansa|ekspektasi|expectation/i;

  it("detects numbered and placeholder titles but keeps descriptive ones", async () => {
    const { isGenericCatalogTitle } = await import("../src/lib/synopses/human-synopsis.ts");
    for (const t of [
      "Koleksi Videy #6072",
      "Koleksi Videy #6072 - koleksidrpinguin.com",
      "Bokep Videy Indo 99",
      "Video 1234",
      "Clip #1234",
      "#6072",
      "vid123",
      "new update",
      "Link Videy Viral Hari Ini #44",
    ])
      assert.equal(isGenericCatalogTitle(t), true, t);
    for (const t of ["Jilbab Selingkuh Full Percakapan", "Chindo Mulus", "Bai Jie Episode 3", "Tudung Mly #5", "SSIS-123"])
      assert.equal(isGenericCatalogTitle(t), false, t);
  });

  it("never claims a numbered title describes the story, in id/ms/en, and stays a natural ~45-75 word paragraph", () => {
    for (const title of ["Koleksi Videy #6072", "Bokep Videy Indo 99"]) {
      for (const lang of ["id", "ms", "en"]) {
        const seen = new Set();
        for (let n = 0; n < 40; n++) {
          const text = humanSynopsis({ id: "num" + n, title, category: "Videy" }, lang);
          assert.ok(text, `${lang} ${title}`);
          assert.doesNotMatch(text, banned, text);
          assert.doesNotMatch(text, storyClaim, text);
          assert.doesNotMatch(text, /\n/);
          const words = text.split(/\s+/).filter(Boolean).length;
          assert.ok(words >= 40 && words <= 85, `${lang}/${title} ${words}w: ${text}`);
          seen.add(text);
        }
        assert.ok(seen.size >= 8, `expected varied numbered-title prose for ${lang}, got ${seen.size}`);
      }
    }
  });

  it("keeps descriptive titles casual and free of AI-essay phrasing in id/ms/en", () => {
    for (const title of ["Jilbab Selingkuh Full Percakapan", "Chindo Mulus"]) {
      for (const lang of ["id", "ms", "en"]) {
        for (let n = 0; n < 30; n++) {
          const text = humanSynopsis(
            { id: "desc" + n, title, category: "Jilbab", duration: n % 2 ? 150 : 900, date: "2026-12-01" },
            lang,
          );
          assert.ok(text.includes(title), text);
          assert.doesNotMatch(text, banned, text);
          const words = text.split(/\s+/).filter(Boolean).length;
          assert.ok(words >= 40 && words <= 90, `${lang}/${title} ${words}w: ${text}`);
        }
      }
    }
  });
});
