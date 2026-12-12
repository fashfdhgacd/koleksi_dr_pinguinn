import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LANGS,
  LEAK_RE,
  allPoolStrings,
  buildPostHtml,
  buildPostPlain,
  copyPoolSizes,
  countImages,
  displayTitle,
  hubCandidates,
  htmlLooksSafe,
  justpasteHomeUrl,
  justpasteWatchUrl,
  localizedWatchPath,
  pickCopy,
  plusMentions,
  themeHeading,
  wibDateLabel,
  type JustpasteItem,
  type Lang,
} from "./justpaste-post.ts";
import { themeName } from "./justpaste-lang.ts";

const ITEMS: JustpasteItem[] = [
  { id: "a1", title: "Ukhti hijab ngewe dimobil", category: "Jilbab", gloss: "Hijab sex in car", slug: "ukhti-hijab-ngewe-dimobil" },
  { id: "a2", title: "Tante Sisca staycation", category: "Tante", gloss: "MILF Sisca staycation", slug: "tante-sisca-staycation" },
  { id: "a3", title: "Bokep malaysia viral dimobil", category: "Malaysia", gloss: "Malaysian sex in car", slug: "bokep-malaysia-viral-dimobil" },
  { id: "a4", title: "Meli 3gp Kelas bintang", category: "Kelas Bintang", gloss: "Meli 3gp star sex", slug: "meli-3gp-kelas-bintang" },
  { id: "a5", title: "Koleksi Videy #0123", category: "Videy", gloss: "New hot video", slug: "" },
];
const many = (n: number): JustpasteItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: "m" + i,
    title: "Judul contoh " + i,
    category: ["Jilbab", "Tante", "Viral", "Jav", "Malaysia"][i % 5],
    gloss: "Sample title " + i,
    slug: "judul-contoh-" + i,
  }));

describe("localized watch links", () => {
  it("prefixes /en and /ms, honours the sitemap slug and keeps bare ids bare", () => {
    assert.equal(localizedWatchPath("a1", "Tante Sisca staycation"), "/watch/a1/tante-sisca-staycation");
    assert.equal(localizedWatchPath("a1", "Tante Sisca staycation", { lang: "en" }), "/en/watch/a1/tante-sisca-staycation");
    assert.equal(localizedWatchPath("a1", "Tante Sisca staycation", { lang: "ms" }), "/ms/watch/a1/tante-sisca-staycation");
    assert.equal(localizedWatchPath("a1", "Tante Sisca", { lang: "en", slug: "from-sitemap" }), "/en/watch/a1/from-sitemap");
    assert.equal(localizedWatchPath("a5", "Koleksi Videy #0123", { lang: "en", slug: "" }), "/en/watch/a5");
    assert.equal(localizedWatchPath("a5", "Koleksi Videy #0123", { lang: "ms" }), "/ms/watch/a5");
    assert.equal(
      justpasteWatchUrl("a1", "s07-t01-en", "Tante Sisca", { lang: "en" }),
      "https://koleksidrpinguin.com/en/watch/a1/tante-sisca?utm_source=justpaste&utm_medium=paste&utm_campaign=organic&utm_content=s07-t01-en",
    );
  });

  it("sends each lane to its own home, never the bare / that 301s to /ms", () => {
    assert.match(justpasteHomeUrl("x", "id"), /^https:\/\/koleksidrpinguin\.com\/id\?utm_source=justpaste/);
    assert.match(justpasteHomeUrl("x", "en"), /^https:\/\/koleksidrpinguin\.com\/en\/home\?utm_source=justpaste/);
    assert.match(justpasteHomeUrl("x", "ms"), /^https:\/\/koleksidrpinguin\.com\/ms\?utm_source=justpaste/);
  });
});

describe("overseas copy pools", () => {
  it("every lane has full, unique pools without template leaks or emoji", () => {
    const all = allPoolStrings();
    assert.equal(new Set(all).size, all.length, "no duplicate string across lanes");
    for (const lang of LANGS) {
      const s = copyPoolSizes(lang);
      assert.ok(s.titles >= 12 && s.intros >= 8 && s.closings >= 8 && s.firstHeadings >= 6 && s.promoTops >= 4 && s.promoClosings >= 4, lang + JSON.stringify(s));
      for (const raw of allPoolStrings(lang)) {
        assert.equal(LEAK_RE.test(raw), false, raw);
        assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(raw), false, raw);
        assert.equal(/pornwhitelist|thepornlist|fivestarpornsites|nichepornsites|theninjarank|adultlist|pornfreesites|biglistofporn/i.test(raw), false, raw);
      }
    }
  });

  it("English and Malay copy never fall back to Indonesian filler", () => {
    for (const raw of allPoolStrings("en")) assert.equal(/\b(bokep|nonton|terbaru|khusus|dewasa)\b/i.test(raw), false, raw);
    for (const raw of allPoolStrings("ms")) assert.equal(/\b(bokep|nonton|khusus)\b/i.test(raw), false, raw);
  });

  for (const lang of ["en", "ms"] as Lang[]) {
    it("lane " + lang + ": date, count and real titles are woven in; one 18+ note per intro/closing; one CTA", () => {
      const items = many(50);
      const date = wibDateLabel(new Date("2026-12-12T13:00:00Z"), lang);
      for (let v = 0; v < copyPoolSizes(lang).titles; v++) {
        const copy = pickCopy({ count: 50, variation: v, date, items, lang });
        assert.equal(copy.lang, lang);
        assert.equal(copy.heading, copy.title);
        assert.match(copy.title, /2026/, copy.title);
        assert.ok(plusMentions(copy.intro) <= 1, copy.intro);
        assert.ok(plusMentions(copy.closing) <= 1, copy.closing);
        assert.match(copy.closing, /koleksidrpinguin\.com/);
        assert.equal(/\{[a-z0-9]+\}/.test(copy.title + copy.intro + copy.closing + copy.firstHeading), false, "unfilled placeholder");
        const html = buildPostHtml(items, copy, { utmContent: "s07-t00-" + lang });
        const home = lang === "en" ? "en\\/home" : "ms";
        const ctas = html.match(new RegExp('<a href="https:\\/\\/koleksidrpinguin\\.com\\/' + home + '\\?[^"]*">koleksidrpinguin\\.com<\\/a>', "g")) || [];
        assert.equal(ctas.length, 1, "v" + v + " ctas " + ctas.length);
      }
      const c = pickCopy({ count: 50, variation: 1, date, items, lang });
      assert.match(c.intro + c.title + c.closing, /Judul contoh|50/);
    });
  }

  it("formats the date per lane", () => {
    const d = new Date("2026-12-12T13:00:00Z");
    assert.equal(wibDateLabel(d, "id"), "12 Desember 2026");
    assert.equal(wibDateLabel(d, "en"), "December 12, 2026");
    assert.match(wibDateLabel(d, "ms"), /^12 Dis(?:ember)? 2026$/);
  });

  it("translates theme names for headings", () => {
    assert.equal(themeName("Tante", "en"), "MILF");
    assert.equal(themeName("Malaysia", "en"), "Malaysian");
    assert.equal(themeName("Tante", "id"), "Tante");
    assert.equal(themeName("Unknown", "en"), "Unknown");
    for (let v = 0; v < 6; v++) assert.match(themeHeading("Tante", v, 0, "en"), /MILF/);
  });
});

describe("overseas note HTML", () => {
  for (const lang of ["en", "ms"] as Lang[]) {
    it("lane " + lang + ": every video link is localized with its slug, gloss shown, bare id for no slug, thumbs untouched", () => {
      const copy = pickCopy({ count: ITEMS.length, variation: 3, date: wibDateLabel(new Date("2026-12-12T13:00:00Z"), lang), items: ITEMS, lang });
      const hubs = hubCandidates(lang, ["Hijab"]);
      const html = buildPostHtml(ITEMS, copy, { imageCap: 100, utmContent: "s12-t03-" + lang, hubs });
      const prefix = lang === "en" ? "/en" : "/ms";
      assert.ok(html.includes("https://koleksidrpinguin.com" + prefix + "/watch/a1/ukhti-hijab-ngewe-dimobil?utm_source=justpaste"));
      assert.ok(html.includes("https://koleksidrpinguin.com" + prefix + "/watch/a5?utm_source=justpaste"), "bare id keeps no slug");
      assert.equal(html.includes("koleksidrpinguin.com/watch/"), false, "no unlocalized watch link");
      assert.ok(html.includes('alt="Ukhti hijab ngewe dimobil (Hijab sex in car)"'));
      assert.ok(html.includes("Ukhti hijab ngewe dimobil (Hijab sex in car)"), "real title first, gloss in brackets");
            assert.ok(html.includes("https://koleksidrpinguin.com/thumb/a1"));
      assert.equal(countImages(html), ITEMS.length);
      assert.equal(htmlLooksSafe(html), true);
      const links = html.match(/https:\/\/koleksidrpinguin\.com[^"]+/g) || [];
      for (const l of links.filter((x) => !x.includes("/thumb/"))) assert.match(l, /utm_content=s12-t03-(en|ms)/);
      assert.equal(/pemilik|<iframe|popunder|exoclick|trafficstars|pornwhitelist|biglistofporn/i.test(html), false);
      const text = buildPostPlain(ITEMS, copy, { imageCap: 100, utmContent: "s12-t03-" + lang, hubs });
      assert.ok(text.includes(prefix + "/watch/a2/tante-sisca-staycation?utm_source=justpaste"));
      assert.match(text, /\n1\. Ukhti hijab ngewe dimobil \(Hijab sex in car\)\n/);
    });
  }

  it("falls back to the cleaned catalog title when there is no gloss (Indonesian lane unchanged)", () => {
    assert.equal(displayTitle({ id: "x", title: "Meli 3gp Kelas bintang (720)" }), "Meli 3gp Kelas bintang");
    assert.equal(displayTitle({ id: "x", title: "Judul", gloss: "  English  " }), "Judul (English)");
    const items = [{ id: "i1", title: "Tante Sisca staycation", category: "Tante" }];
    const copy = pickCopy({ count: 1, variation: 0, date: "12 Desember 2026", items });
    const html = buildPostHtml(items, copy, { utmContent: "s07-t00" });
    assert.ok(html.includes("https://koleksidrpinguin.com/watch/i1/tante-sisca-staycation?utm_source=justpaste"));
    assert.equal(copy.lang, "id");
  });

  it("hub links: English prefers hand-written /en landings, others use localized categories; 4 max, unique, no directories", () => {
    const en = hubCandidates("en", ["Hijab", "Tante"]);
    assert.deepEqual(en.slice(0, 2).map((h) => h.path), ["/en/indo-hijab", "/en/indonesian-milf"]);
    assert.equal(en.length, 4);
    assert.deepEqual(hubCandidates("ms", ["Hijab", "JAV"]).slice(0, 2).map((h) => h.path), ["/ms/kategori/jilbab", "/ms/kategori/jav"]);
    assert.deepEqual(hubCandidates("id", ["Malaysia"]).map((h) => h.path)[0], "/kategori/malaysia");
    for (const lang of LANGS) {
      const hubs = hubCandidates(lang, ["Hijab", "Hijab", "Viral", "Kelas Bintang"]);
      assert.ok(hubs.length >= 3 && hubs.length <= 4);
      assert.equal(new Set(hubs.map((h) => h.path)).size, hubs.length);
      assert.ok(hubs.every((h) => h.path.startsWith("/") && !/https?:/.test(h.path) && h.label.length > 3));
    }
  });
});
