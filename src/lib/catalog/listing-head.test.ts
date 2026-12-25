import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { overviewCopy } from "./overview-copy.ts";
import { publicHrefFor } from "../public-ui.ts";
import { pageCopy } from "../page-copy.ts";
import { canonicalHref, hreflangAlternates, listingDocument, pageSuffix } from "./listing-head.ts";

const ORIGIN = "https://koleksidrpinguin.com";

function codes(path: string) {
  return hreflangAlternates(path).map((link) => link.hreflang).sort();
}

function hrefs(path: string) {
  return Object.fromEntries(hreflangAlternates(path).map((link) => [link.hreflang, link.href]));
}

describe("paginated listing head", () => {
  it("keeps page 1 overview copy and adds a localized page suffix", () => {
    for (const language of ["id", "ms", "en"] as const) {
      const first = listingDocument("/kategori/malaysia", language, 241);
      const later = listingDocument("/kategori/malaysia/halaman/5", language, 241);
      const overview = overviewCopy("/kategori/malaysia", language, 241);
      assert.ok(first && later && overview);
      assert.equal(first.title, overview.title);
      assert.equal(first.heading, overview.heading);
      assert.equal(first.description, overview.description);
      assert.equal(later.description, first.description);
      assert.equal(later.heading, first.heading + pageSuffix(language, 5));
      assert.equal(later.title, `${later.heading} | Koleksi Dr. Pinguin`);
      assert.equal(later.title.includes("koleksidrpinguin.com"), false);
      assert.doesNotMatch(later.description, /koleksi Koleksi/);
      assert.doesNotMatch(later.title, / · Halaman| · Page/);
    }
    assert.match(listingDocument("/kategori/malaysia/halaman/5", "id", 241)!.title, / – Halaman 5 \| Koleksi Dr\. Pinguin$/);
    assert.match(listingDocument("/kategori/malaysia/halaman/2", "ms", 241)!.title, /^Video Melayu, Tudung & Rempit Terkini – Halaman 2 \| Koleksi Dr\. Pinguin$/);
    const videyId = listingDocument("/kategori/videy", "id", 630)!;
    const videyMs = listingDocument("/kategori/videy", "ms", 630)!;
    const videyEn = listingDocument("/kategori/videy", "en", 630)!;
    assert.equal(videyId.title, "Bokep Videyindo & Videy Indo Terbaru | Koleksi Dr. Pinguin");
    assert.equal(videyId.heading, "Bokep Videyindo & Videy Indo Terbaru");
    assert.equal(videyId.title.length <= 60, true);
    assert.equal(videyId.description, "Bokep Videyindo dan Videy Indo terbaru di Koleksi Dr. Pinguin: 630 video Videy amatir dan viral Indonesia, diurut dari yang baru masuk. 18+.");
    assert.equal(videyId.description.length <= 155, true);
    assert.equal(videyMs.title, "Bokep Videy Indo & Videyindo Terkini | Koleksi Dr. Pinguin");
    assert.equal(videyMs.heading, "Bokep Videy Indo & Videyindo Terkini");
    assert.equal(videyMs.title.length <= 60, true);
    assert.equal(videyMs.description.length <= 155, true);
    assert.equal(videyEn.title, "Videy Indo & Videyindo Porn Videos | Koleksi Dr. Pinguin");
    assert.equal(videyEn.heading, "Latest Videy Indo Videos");
    assert.equal(videyEn.title.length <= 60, true);
    assert.equal(videyEn.description.length <= 155, true);
    assert.equal(listingDocument("/kategori/videy/halaman/2", "id", 630)!.title, "Bokep Videyindo & Videy Indo Terbaru – Halaman 2 | Koleksi Dr. Pinguin");
    assert.equal(listingDocument("/kategori/videy/halaman/2", "id", 630)!.heading, "Bokep Videyindo & Videy Indo Terbaru – Halaman 2");
    assert.equal(listingDocument("/", "ms", 6416)?.title, overviewCopy("/", "ms", 6416)?.title);
    assert.equal(listingDocument("/", "id", 6416)?.title, overviewCopy("/", "id", 6416)?.title);
    assert.equal(listingDocument("/", "en", 6416)?.title, overviewCopy("/", "en", 6416)?.title);
    assert.match(listingDocument("/halaman/2", "id", 6416)!.title, /^Koleksi Dr\. Pinguin: Bokep Indo, Videy, JAV & AI Terbaru – Halaman 2$/);
    assert.match(listingDocument("/halaman/2", "ms", 6416)!.title, /^Koleksi Dr\. Pinguin: Video Indo, Melayu, JAV & AI – Halaman 2$/);
    assert.match(listingDocument("/halaman/3", "en", 6416)!.title, /^Koleksi Dr\. Pinguin: Indo, Malay, JAV & AI Videos – Page 3$/);
  });

  it("uses the page-1 heading for categories without curated overview", () => {
    const id = listingDocument("/kategori/jilbab/halaman/2", "id");
    const ms = listingDocument("/kategori/jilbab/halaman/2", "ms");
    const en = listingDocument("/kategori/jilbab/halaman/2", "en");
    assert.equal(id?.title, "Bokep Jilbab Indo Viral 2026 - Video Hijab Terbaru – Halaman 2 | Koleksi Dr. Pinguin");
    assert.equal(id?.description.startsWith("Halaman 2:"), false);
    assert.equal(ms?.title, "Wanita bertudung – Halaman 2 | Koleksi Dr. Pinguin");
    assert.equal(ms?.description, "Terokai koleksi Wanita bertudung dan pilih video untuk ditonton. Untuk penonton 18 tahun ke atas.");
    assert.equal(en?.title, "Hijab videos – Page 2 | Koleksi Dr. Pinguin");
    assert.equal(listingDocument("/kategori/jilbab", "id"), null);
  });

  it("uses curated Malay and Indonesian jilbab copy when the catalog total is known", () => {
    const id = listingDocument("/kategori/jilbab", "id", 400)!;
    const ms = listingDocument("/kategori/jilbab", "ms", 400)!;
    const later = listingDocument("/kategori/jilbab/halaman/2", "ms", 400)!;
    assert.equal(id.heading, "Bokep Jilbab Indo Viral");
    assert.equal(id.title, "Bokep Jilbab Indo Viral 2026 - Video Hijab Terbaru | Koleksi Dr. Pinguin");
    assert.match(id.description, /400/);
    assert.doesNotMatch(id.intro, /pilih video|kartu|download/i);
    assert.equal(ms.heading, "Video Jilbab dan Hijab Terkini");
    assert.equal(ms.title, "Video Jilbab dan Hijab Terkini | Koleksi Dr. Pinguin");
    assert.equal(ms.title.length <= 60, true);
    assert.match(ms.description, /400/);
    assert.doesNotMatch(ms.intro, /Semak tajuk|selak halaman|pilih video/i);
    assert.equal(later.heading, "Video Jilbab dan Hijab Terkini – Halaman 2");
    const malaysiaMs = listingDocument("/kategori/malaysia", "ms", 241)!;
    assert.equal(malaysiaMs.title, "Video Melayu, Tudung & Rempit Terkini | Koleksi Dr. Pinguin");
    assert.equal(malaysiaMs.title.length <= 60, true);
    assert.match(malaysiaMs.intro, /tudung|rempit/i);
    assert.doesNotMatch(malaysiaMs.intro, /Semak tajuk|selak halaman/i);
  });

  it("paginates English and Indonesian keyword listings from their page-1 title", () => {
    const english = listingDocument("/en/malay-indo/halaman/3", "en");
    const indo = listingDocument("/cari/bokep-cewek-malaysia/halaman/3", "id");
    assert.equal(english?.title, "Malay & Indonesian Videos – Page 3 | Koleksi Dr. Pinguin");
    assert.equal(english?.heading, "Malay and Indonesian Videos – Page 3");
    assert.match(english?.description ?? "", /^Malay and Indonesian amateur videos/);
    assert.doesNotMatch(english?.description ?? "", /^Page 3:/);
    assert.equal(indo?.title, "Bokep Cewek Malaysia & Awek Rempit – Halaman 3 | Koleksi Dr. Pinguin");
    assert.equal(listingDocument("/en/malay-indo", "en"), null);
  });

  it("canonicalizes each page to itself on the same locale as page 1", () => {
    assert.equal(canonicalHref("/kategori/malaysia"), `${ORIGIN}/kategori/malaysia`);
    assert.equal(canonicalHref("/kategori/malaysia/halaman/5"), `${ORIGIN}/kategori/malaysia/halaman/5`);
    assert.equal(canonicalHref("/ms/kategori/malaysia/halaman/2"), `${ORIGIN}/ms/kategori/malaysia/halaman/2`);
    assert.equal(canonicalHref("/kategori/jilbab/halaman/2"), `${ORIGIN}/kategori/jilbab/halaman/2`);
    assert.equal(canonicalHref("/en/malay-indo/halaman/3"), `${ORIGIN}/en/malay-indo/halaman/3`);
    assert.equal(canonicalHref("/ms"), `${ORIGIN}/ms`);
    assert.equal(canonicalHref("/kategori/videy"), `${ORIGIN}/kategori/videy`);
    assert.equal(canonicalHref("/kategori/videy/halaman/3"), `${ORIGIN}/kategori/videy/halaman/3`);
    assert.equal(canonicalHref("/ms/kategori/videy"), `${ORIGIN}/ms/kategori/videy`);
    assert.equal(canonicalHref("/"), `${ORIGIN}/ms`);
  });

  it("emits ms, id, en and x-default on home, category, watch and keyword pages", () => {
    for (const path of ["/", "/ms", "/kategori/malaysia", "/kategori/malaysia/halaman/5", "/ms/kategori/malaysia/halaman/2", "/kategori/videy", "/kategori/jilbab/halaman/2", "/en/malay-indo/halaman/3", "/watch/AbC02"]) {
      assert.deepEqual(codes(path), ["en", "id", "ms-MY", "x-default"]);
    }
    const malaysia = hrefs("/kategori/malaysia/halaman/5");
    assert.equal(malaysia.id, `${ORIGIN}/kategori/malaysia/halaman/5`);
    assert.equal(malaysia["ms-MY"], `${ORIGIN}/ms/kategori/malaysia/halaman/5`);
    assert.equal(malaysia.en, `${ORIGIN}/en/kategori/malaysia/halaman/5`);
    assert.equal(malaysia["x-default"], malaysia["ms-MY"]);

    const videy = hrefs("/kategori/videy/halaman/2");
    assert.equal(videy.id, `${ORIGIN}/kategori/videy/halaman/2`);
    assert.equal(videy["ms-MY"], `${ORIGIN}/ms/kategori/videy/halaman/2`);

    const home = hrefs("/ms");
    assert.equal(home["ms-MY"], `${ORIGIN}/ms`);
    assert.equal(home.id, `${ORIGIN}/id`);
    assert.equal(home.en, `${ORIGIN}/en/home`);
    assert.equal(home["x-default"], `${ORIGIN}/ms`);

    const landing = hrefs("/en/malay-indo/halaman/3");
    assert.equal(landing.en, `${ORIGIN}/en/malay-indo/halaman/3`);
    assert.equal(landing.id, `${ORIGIN}/cari/bokep-cewek-malaysia/halaman/3`);
    assert.equal(landing["ms-MY"], `${ORIGIN}/ms/cari/bokep-cewek-malaysia/halaman/3`);
    assert.equal(landing["x-default"], landing["ms-MY"]);

    const watch = hrefs("/watch/AbC02");
    assert.equal(watch.id, `${ORIGIN}/watch/AbC02`);
    assert.equal(watch["ms-MY"], `${ORIGIN}/ms/watch/AbC02`);
    assert.equal(watch.en, `${ORIGIN}/en/watch/AbC02`);
    assert.equal(watch["x-default"], watch["ms-MY"]);
  });

  it("renders the hreflang attribute in lowercase", () => {
    const html = renderToStaticMarkup(createElement("link", { rel: "alternate", href: `${ORIGIN}/ms`, hreflang: "ms-MY" }));
    assert.match(html, /hreflang="ms-MY"/);
    assert.equal(html.includes("hrefLang"), false);
  });
});

describe("hreflang reciprocity", () => {
  it("drops an English alternate that does not link back", () => {
    for (const path of ["/cari/videy-indo-colmek", "/cari/bokep-indoav-terbaru/halaman/2", "/cari/bokep-videy-indo", "/ms/cari/bokep-videy-indo"]) {
      assert.deepEqual(codes(path), ["id", "ms-MY", "x-default"], path);
    }
  });

  it("every alternate lists the same set back", () => {
    for (const path of ["/ms", "/watch/AbC02", "/kategori/videy", "/en/malay-indo/halaman/3", "/cari/bokep-cewek-malaysia", "/en", "/cari"]) {
      const mine = hrefs(path);
      for (const href of Object.values(mine)) {
        assert.deepEqual(hrefs(new URL(href).pathname), mine, `${path} -> ${href}`);
      }
    }
  });
});

describe("English links to /cari", () => {
  it("skip the /en/cari redirect", () => {
    assert.equal(publicHrefFor("/cari/bokep-videy-indo", "en"), "/en/kategori/videy");
    assert.equal(publicHrefFor("/cari/bokep-malaysia-rempit", "en"), "/en/malay-indo");
    assert.equal(publicHrefFor("/cari/bokep-indoav-terbaru", "en"), "/cari/bokep-indoav-terbaru");
    assert.equal(publicHrefFor("/cari/bokep-indoav-terbaru", "ms"), "/ms/cari/bokep-indoav-terbaru");
    assert.equal(publicHrefFor("/kategori/videy", "en"), "/en/kategori/videy");
  });
});

describe("watch page copy keeps the per-video description", () => {
  const route = "“Awek rempit viral”, tempoh 7 minit, kategori Malaysia, daripada IndoAV. Tonton terus di telefon, tanpa akaun. Khas 18+.";
  it("uses the route description on Malay and English watch pages", () => {
    for (const language of ["ms", "en"] as const) {
      const copy = pageCopy("/watch/abc123", language, "Awek rempit viral – Bokep Malaysia | koleksidrpinguin.com", null, route);
      assert.equal(copy?.description, route);
      assert.equal(copy?.title, "Awek rempit viral – Bokep Malaysia | koleksidrpinguin.com");
    }
  });
  it("falls back to the generic sentence without a route description or on the not-found text", () => {
    const generic = pageCopy("/watch/abc123", "ms", "Awek | koleksidrpinguin.com");
    assert.match(String(generic?.description), /^Tonton “Awek”/);
    const missing = pageCopy("/watch/abc123", "en", "Awek | koleksidrpinguin.com", null, "Koleksi bokep Indo Dr. Pinguin. Konten 18+.");
    assert.match(String(missing?.description), /^Watch “Awek”/);
  });
  it("leaves non-watch pages alone", () => {
    const copy = pageCopy("/tentang", "ms", "Tentang | koleksidrpinguin.com", null, "something else");
    assert.doesNotMatch(String(copy?.description), /something else/);
  });
});

describe("hub page copy", () => {
  it("gives /kategori and /cari keyword titles in Malay and English", () => {
    for (const [path, ms, en] of [["/kategori", /Melayu.*Videy/, /Malay.*Videy/], ["/cari", /Carian Popular/, /Popular Searches/]] as const) {
      const brand = "x | koleksidrpinguin.com";
      const m = pageCopy(path, "ms", brand);
      const e = pageCopy(path, "en", brand);
      assert.match(String(m?.title), ms);
      assert.match(String(e?.title), en);
      assert.ok(String(m?.title).endsWith(" | koleksidrpinguin.com") && String(e?.title).endsWith(" | koleksidrpinguin.com"));
      assert.ok(String(m?.description).length > 80 && String(m?.description).length <= 200);
      assert.ok(String(e?.description).length > 80 && String(e?.description).length <= 200);
    }
  });
  it("keeps other sections and category pages unchanged", () => {
    assert.match(String(pageCopy("/tentang", "ms", "Tentang | b")?.description), /maklumat dan pautan/);
    assert.match(String(pageCopy("/kategori/malaysia", "ms", "Malaysia | b")?.description), /^Terokai/);
  });
});

describe("mobile CTR & international category SEO", () => {
  it("covers ai-plus, amatir, colmek, viral with natural EN labels and <= 60c titles", async () => {
    const { collectionLabel } = await import("../page-copy.ts");
    const { categoryRelated } = await import("./category-seo.ts");
    for (const slug of ["ai-plus", "amatir", "colmek", "viral"]) {
      for (const lang of ["id", "ms", "en"] as const) {
        const doc = listingDocument("/kategori/" + slug, lang, 320);
        assert.ok(doc, slug + " " + lang);
        assert.ok(doc!.title.length <= 60, slug + " " + lang + ": " + doc!.title);
        assert.ok(doc!.description.length <= 155, slug + " " + lang + ": " + doc!.description);
      }
    }
    assert.equal(collectionLabel("colmek", "en"), "Solo Masturbation");
    assert.equal(collectionLabel("jilbab", "en"), "Hijab videos");
    assert.equal(collectionLabel("paling-ditonton", "en"), "Most Viewed");
    const videyRel = categoryRelated("videy").map((c) => c.slug);
    assert.ok(videyRel.includes("malaysia") && videyRel.includes("ai-plus") && videyRel.includes("jilbab"));
  });
});