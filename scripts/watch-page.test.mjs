import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
let vite;

before(async () => {
  vite = await createServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    define: { __VIDEY_THUMB_IDS__: "null" },
    server: { middlewareMode: true },
  });
});

after(async () => {
  if (vite) await vite.close();
});

const video = {
  id: "test-video",
  title: "Judul_Contoh (Dr. Pinguin)",
  description: "",
  category: "contoh",
  duration: 60,
  durationLabel: "1m 0s",
  thumbnail: "",
  quality: "HD",
  year: null,
  creator: null,
  views: null,
  video_url: null,
  qualities: [],
  subjects: [],
  playable: true,
};

async function renderWatch(item, search = {}) {
  const { WatchPage } = await vite.ssrLoadModule("/src/lib/watch/watch-page.tsx");
  const rootRoute = createRootRoute({ component: Outlet });
  const watchRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/watch/$id",
    validateSearch: () => search,
    loader: () => ({ ok: true, type: "detail", item, related: [] }),
    component: WatchPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([watchRoute]),
    history: createMemoryHistory({ initialEntries: ["/watch/test-video" + (search.s ? "?s=" + search.s : "")] }),
    isServer: true,
  });
  await router.load();

  return renderToStaticMarkup(createElement(RouterProvider, { router }));
}

describe("watch page", () => {
  it("exports the component required by the watch route", async () => {
    const { WatchPage } = await vite.ssrLoadModule("/src/lib/watch/watch-page.tsx");
    assert.equal(typeof WatchPage, "function");
  });

  it("renders the clean heading before the duration and includes a compact fallback description", async () => {
    const { publicWatchDescription } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const desc = publicWatchDescription(video);
    const html = await renderWatch({ ...video, title: video.title + " - koleksidrpinguin.com" });
    assert.match(html, /<h1[^>]*>Judul Contoh<\/h1>/);
    const header = html.slice(html.indexOf("<h1"), html.indexOf("</header>", html.indexOf("<h1")));
    assert.ok(header.indexOf("1m 0s") > header.indexOf("</h1>"));
    assert.match(html, /href="\/cari"/);
    assert.match(desc, /1 menit/);
    assert.match(desc, /Contoh/);
    assert.ok(!html.includes(desc));
    // Visible paragraph is the human synopsis template (runtime), not the old compact fallback.
    assert.match(html, /<p class="text-sm leading-relaxed text-muted text-justify">[^<]*“Judul Contoh”[^<]*<\/p>/);
    assert.doesNotMatch(html, /Tonton “Judul Contoh” dalam koleksi contoh/);
    assert.match(html, /Bagikan/);
    assert.match(html, /1m 0s/);
    assert.doesNotMatch(html, /Pertanyaan Umum/);
    assert.doesNotMatch(html, /Video ini berjudul/);
    assert.doesNotMatch(html, /ada di kategori/);
  });

  it("describes the selected server on the localized watch URL, including the no-script player", async () => {
    const { Route } = await vite.ssrLoadModule("/src/routes/watch.$id.tsx");
    const main = { id: video.id, host: "IndoAV", url: "https://tv1.indoav.app/e/test-main" };
    const alt = { id: "dd-test-copy", host: "DoodStream", url: "https://playmogo.com/e/test-copy" };
    const item = { ...video, video_url: main.url, servers: [main, alt], uploadDate: "2026-01-01" };
    for (const prefix of ["", "/ms", "/en"]) {
      // Canonical keyword-slug URL (src/lib/watch-slug.ts) in every language.
      const path = prefix + "/watch/" + item.id + "/judul-contoh";
      for (const [s, expected] of [[alt.id, alt.url], ["unknown-copy", main.url], [undefined, main.url]]) {
        const context = Route.options.beforeLoad({ location: { publicHref: path + (s ? "?s=" + s : "") } });
        const head = Route.options.head({ loaderData: { ok: true, type: "detail", item }, match: { context, search: { s } } });
        const ld = JSON.parse(head.scripts[0].children);
        assert.equal(ld.embedUrl, expected);
        assert.equal(ld.mainEntityOfPage, "https://koleksidrpinguin.com" + path);
        assert.equal(ld.potentialAction.target, ld.mainEntityOfPage);
        assert.equal(head.meta.find(m => m.property === "og:video").content, expected);
      }
    }
    const html = await renderWatch(item, { s: alt.id });
    assert.match(html, /<noscript><iframe[^>]+src="https:\/\/playmogo\.com\/e\/test-copy"/);
  });

  it("uses the same direct Videy file in the player, VideoObject, and Open Graph", async () => {
    const { Route } = await vite.ssrLoadModule("/src/routes/watch.$id.tsx");
    const { VideyPlayer } = await vite.ssrLoadModule("/src/components/video/videy-player.tsx");
    const id = "AbCdEfGh2";
    const watchUrl = `https://videy.co/v/?id=${id}`;
    const base = { ...video, id, category: "videy", uploadDate: "2026-01-01" };
    const mirror = `https://cdn2.aceimg.com/${id}.mp4`;
    const cases = [
      { url: `https://cdn2.videy.co/${id}.mov`, variants: [], file: `https://cdn.videy.co/${id}.mov`, type: "video/quicktime" },
      { url: watchUrl, variants: [{ url: mirror }], file: mirror, type: "video/mp4" },
      { url: watchUrl, variants: [], file: `https://cdn.videy.co/${id}.mp4`, type: "video/mp4" },
    ];
    for (const { url, variants, file, type } of cases) {
      const item = { ...base, video_url: url, qualities: variants };
      const html = renderToStaticMarkup(createElement(VideyPlayer, { item }));
      const playerUrl = /<source\s[^>]*src="([^"]+)"/.exec(html)?.[1];
      const context = Route.options.beforeLoad({ location: { publicHref: `/watch/${id}` } });
      const head = Route.options.head({ loaderData: { ok: true, type: "detail", item }, match: { context, search: {} } });
      const structured = JSON.parse(head.scripts[0].children);
      assert.equal(playerUrl, file);
      assert.equal(structured.contentUrl, file);
      assert.equal(structured.embedUrl, undefined);
      assert.equal(head.meta.find(m => m.property === "og:video").content, file);
      assert.equal(head.meta.find(m => m.property === "og:video:secure_url").content, file);
      assert.equal(head.meta.find(m => m.property === "og:video:type").content, type);
    }
  });

  it("shows the owner's manual description instead of the generated one", async () => {
    const manual = "Deskripsi manual dari pemilik untuk video contoh ini, ditulis sendiri.";
    const html = await renderWatch({ ...video, description: manual });
    assert.ok(html.includes(manual));
    assert.doesNotMatch(html, /dalam koleksi contoh/);
    assert.doesNotMatch(html, /ada di kategori/);
  });

  it("places one StripCash watch link below the player, outside the iframe and popunder layer", async () => {
    const { STRIPCASH_HREF, STRIPCASH_REL } = await vite.ssrLoadModule("/src/lib/stripcash.ts");
    const html = await renderWatch(video);
    const links = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1].replaceAll("&amp;", "&"));
    assert.equal(links.filter((href) => href === STRIPCASH_HREF.nav).length, 2);
    assert.equal(links.filter((href) => href === STRIPCASH_HREF.watch).length, 1);
    assert.equal(html.split("campaignId=nav").length - 1, 2);
    assert.equal(html.split("campaignId=watch").length - 1, 1);
    assert.match(html, /tag=girls%2Fasian/);
    assert.doesNotMatch(html, /tag=girls\/asian|tag=girls%252Fasian/);

    const navAt = html.indexOf("campaignId=nav");
    const watchAt = html.indexOf("campaignId=watch");
    const popAt = html.indexOf('data-kdp-pop="test-video"');
    const mainAt = html.indexOf("<main");
    assert.ok(navAt > 0 && navAt < mainAt, "nav link stays in the header");
    assert.ok(popAt > mainAt && watchAt > popAt, "watch link sits below the popunder target");
    assert.match(html.slice(popAt, watchAt), /<\/div>/);

    const navAnchors = [];
    for (let from = 0; ; ) {
      const at = html.indexOf("campaignId=nav", from);
      if (at < 0) break;
      navAnchors.push(html.slice(html.lastIndexOf("<a", at), html.indexOf("</a>", at)));
      from = at + 1;
    }
    const watchAnchor = html.slice(html.lastIndexOf("<a", watchAt), html.indexOf("</a>", watchAt));
    for (const anchor of [...navAnchors, watchAnchor]) {
      assert.match(anchor, /target="_blank"/);
      assert.match(anchor, new RegExp(`rel="${STRIPCASH_REL}"`));
      assert.doesNotMatch(anchor, /iframe|onclick|data-kdp-pop|<script/);
    }
    assert.equal(navAnchors.length, 2);
    for (const anchor of navAnchors) {
      assert.match(anchor, /Live Cam/);
      assert.doesNotMatch(anchor, /Asia|Asian/);
    }
    assert.match(watchAnchor, /Live Cam Asia/);
    assert.match(watchAnchor, /Siaran langsung/);
    assert.ok(watchAt < html.indexOf("<h1"), "watch link is directly under the player, before the title");

    const videy = await renderWatch({ ...video, category: "videy", creator: "Videy" });
    const videyLinks = [...videy.matchAll(/href="([^"]*)"/g)].map((match) => match[1].replaceAll("&amp;", "&"));
    assert.equal(videyLinks.filter((href) => href === STRIPCASH_HREF.watch).length, 1);
    const videyWatch = videy.indexOf("campaignId=watch");
    assert.ok(videyWatch < videy.indexOf("<h1"));
    assert.doesNotMatch(
      videy.slice(videy.lastIndexOf("<a", videyWatch), videy.indexOf("</a>", videyWatch)),
      /<video|iframe|data-kdp-pop/,
    );
  });

  it("does not render StripCash on the owner dashboard", async () => {
    const { OwnerDashboard } = await vite.ssrLoadModule("/src/components/owner-panel.tsx");
    const rootRoute = createRootRoute({ component: () => createElement(OwnerDashboard) });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/pemilik"] }),
      isServer: true,
    });
    await router.load();
    const html = renderToStaticMarkup(createElement(RouterProvider, { router }));
    assert.match(html, /Panel Pemilik/);
    assert.doesNotMatch(html, /whitetrafsa|goToTheTag|campaignId=nav|campaignId=watch|Live Cam/);
  });
});

describe("category sitemap", () => {
  it("uses the count and indexability threshold of the rendered category", async () => {
    const { listCategory, listListedCategories } = await vite.ssrLoadModule("/src/lib/catalog/local.ts");
    const { minIndexedCount } = await vite.ssrLoadModule("/src/lib/catalog/categories.ts");
    for (const { slug, count } of await listListedCategories({ sitemap: true })) {
      const { total } = await listCategory(slug, 1, 1);
      assert.equal(count, total, `Sitemap count for ${slug}`);
      assert.ok(total >= minIndexedCount(slug), `Sitemap includes noindex category ${slug}`);
    }
  });
});

describe("manual description (seo.ts)", () => {
  const base = { id: "test-video", title: "Judul Contoh", category: "jilbab", duration: 120 };

  it("uses localized descriptions for both numbered Videy title formats", async () => {
    const { publicWatchDescription } = await vite.ssrLoadModule("/src/lib/seo.ts");
    for (const title of ["Bokep Videy Indo 1251", "Koleksi Videy #1251"]) {
      const item = { ...base, title: `${title} - koleksidrpinguin.com`, category: "videy", quality: "720p" };
      assert.match(publicWatchDescription(item, 160, "id"), /nomor 1251.*Durasi 2:00 · 720p/);
      assert.match(publicWatchDescription(item, 160, "ms"), /nombor 1251.*Tempoh 2:00 · 720p/);
      assert.match(publicWatchDescription(item, 160, "en"), /clip 1251.*Runtime 2:00 · 720p/);
    }
  });

  it("writes Malay and English generated descriptions instead of the Indonesian sentence", async () => {
    const { publicWatchDescription } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const facts = { title: "Awek rempit viral", category: "malaysia", duration: 420, creator: "IndoAV" };
    const seenMs = new Set();
    const seenEn = new Set();
    for (let i = 0; i < 24; i++) {
      const item = { ...facts, id: "my-" + i };
      const ms = publicWatchDescription(item, 160, "ms");
      const en = publicWatchDescription(item, 160, "en");
      assert.ok(ms.length <= 160 && en.length <= 160);
      assert.equal(ms.toLowerCase().split("awek rempit viral").length - 1, 1);
      assert.equal(en.toLowerCase().split("awek rempit viral").length - 1, 1);
      assert.match(ms, /7 minit/);
      assert.match(en, /7 min\b/);
      assert.match(ms, /Malaysia/);
      assert.match(en, /Malaysia/);
      assert.doesNotMatch(ms, /\b(menit|durasi|Penonton|Khusus|lewat)\b/);
      assert.doesNotMatch(en, /\b(menit|durasi|kategori|dari|sumber|Khusus|Tonton)\b/);
      assert.match(en, /18\+/);
      assert.equal(ms, publicWatchDescription(item, 160, "ms"));
      seenMs.add(ms);
      seenEn.add(en);
    }
    assert.ok(seenMs.size >= 10 && seenEn.size >= 10);
    // The default and Indonesian output is unchanged.
    assert.equal(publicWatchDescription({ ...facts, id: "my-1" }), publicWatchDescription({ ...facts, id: "my-1" }, 0, "id"));
    assert.match(publicWatchDescription({ ...facts, id: "my-1" }), /menit/);
  });

  it("keeps owner text on Malay pages but never shows Indonesian owner text on English pages", async () => {
    const { publicWatchDescription } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const item = { ...base, description: "Cewek hijab viral, rekaman asli yang lagi rame dibicarakan." };
    assert.equal(publicWatchDescription(item, 0, "ms"), item.description);
    const en = publicWatchDescription(item, 160, "en");
    assert.notEqual(en, item.description);
    assert.match(en, /Judul Contoh/);
  });

  it("uses a non-empty manual description for the page text and meta", async () => {
    const { publicWatchDescription, resolveVideoSeoDescription } =
      await vite.ssrLoadModule("/src/lib/seo.ts");
    const manual = "Cewek hijab viral, rekaman asli yang lagi rame dibicarakan.";
    assert.equal(publicWatchDescription({ ...base, description: manual }), manual);
    assert.equal(publicWatchDescription({ ...base, description: manual }, 160), manual);
    assert.equal(resolveVideoSeoDescription({ ...base, description: manual }), manual);
    const long = "kata ".repeat(80).trim();
    const meta = publicWatchDescription({ ...base, description: long }, 160);
    assert.ok(meta.length <= 160);
    assert.ok(meta.endsWith("…"));
  });

  it("keeps the generated description when the manual one is empty", async () => {
    const { publicWatchDescription, resolveVideoSeoDescription } =
      await vite.ssrLoadModule("/src/lib/seo.ts");
    const auto = publicWatchDescription(base, 160);
    assert.match(auto, /Jilbab/);
    assert.match(auto, /2 menit/);
    assert.equal(auto.split("Judul Contoh").length - 1, 1);
    for (const description of ["", "   ", null, undefined, "Tidak ada sinopsis."]) {
      assert.equal(publicWatchDescription({ ...base, description }, 160), auto);
      assert.equal(
        resolveVideoSeoDescription({ ...base, description }),
        resolveVideoSeoDescription(base),
      );
    }
  });

  it("never shows a manual description with forbidden words", async () => {
    const { publicWatchDescription, isSafeManualDescription } =
      await vite.ssrLoadModule("/src/lib/seo.ts");
    const auto = publicWatchDescription(base);
    for (const bad of ["Video anak SMP viral", "abg bocil colmek", "cewek masih sekolah"]) {
      assert.equal(isSafeManualDescription(bad), false);
      assert.equal(publicWatchDescription({ ...base, description: bad }), auto);
    }
    assert.equal(isSafeManualDescription("Tante hijab viral"), true);
  });

  it("writes a different sentence per video and lets a manual description replace curated text", async () => {
    const { publicWatchDescription } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const facts = {
      title: "Judul Sama Persis",
      category: "hotel",
      duration: 300,
      creator: "UserBokep",
    };
    const tails = new Set();
    for (let i = 0; i < 32; i++) {
      const text = publicWatchDescription({ ...facts, id: `vid-${i}` });
      assert.ok(text.length <= 158, text);
      assert.equal(text.split("Judul Sama Persis").length - 1, 1);
      assert.match(text, /Hotel/);
      assert.match(text, /5 menit/);
      assert.match(text, /UserBokep/);
      assert.doesNotMatch(text, /Text Import/);
      tails.add(text.replaceAll("Judul Sama Persis", "T"));
    }
    assert.ok(tails.size >= 12, `only ${tails.size} distinct sentences`);
    const again = publicWatchDescription({ ...facts, id: "vid-3" });
    assert.equal(again, publicWatchDescription({ ...facts, id: "vid-3" }));

    const curatedId = "XyqeEIe5pG6q";
    const curated = publicWatchDescription({
      id: curatedId,
      title: "Judul Apa Saja",
      category: "amatir",
      duration: 180,
      creator: "IndoAV",
    });
    assert.match(curated, /seorang wanita berjilbab/);
    assert.doesNotMatch(curated, /Judul Apa Saja/);
    const manual = "Teks pemilik yang harus menang atas teks kurasi.";
    assert.equal(
      publicWatchDescription({
        id: curatedId,
        title: "Judul Apa Saja",
        category: "amatir",
        description: manual,
      }),
      manual,
    );
    const withNote = "Seorang wanita berjilbab, rekaman amatir. seo: catatan internal.";
    assert.equal(
      publicWatchDescription({
        id: "lain",
        title: "Judul",
        category: "jilbab",
        description: withNote,
      }),
      "Seorang wanita berjilbab, rekaman amatir.",
    );
    const long =
      "Cerita panjang sekali yang harus dipotong supaya nomor bagian tetap kebaca di akhir judul video ini (Koleksi Dr. Pinguin Bokep, M.S.B.)";
    const part6 = publicWatchDescription({
      id: "part-6",
      title: `${long} Part 6`,
      category: "amatir",
      duration: 60,
      creator: "IndoAV",
    });
    const part7 = publicWatchDescription({
      id: "part-7",
      title: `${long} Part 7`,
      category: "amatir",
      duration: 74,
      creator: "IndoAV",
    });
    assert.match(part6, /Part 6/);
    assert.match(part7, /Part 7/);
    assert.notEqual(part6, part7);
  });

  it("builds mobile-first Title Case watch <title> with duration and short Dr. Pinguin suffix", async () => {
    const { toSeoTitleCase, videoSeoTitle, localizedWatchTitle } = await vite.ssrLoadModule("/src/lib/seo.ts");
    assert.equal(toSeoTitleCase("jilbab selingkuh di hotel"), "Jilbab Selingkuh di Hotel");
    assert.equal(toSeoTitleCase("bokep ai drama jav hd 720p"), "Bokep AI Drama JAV HD 720p");
    assert.equal(toSeoTitleCase("MGOLD-022 wanita cantik S01E10"), "MGOLD-022 Wanita Cantik S01E10");
    const idTitle = videoSeoTitle("jilbab selingkuh", "jilbab", 252);
    assert.equal(idTitle, "Jilbab Selingkuh (4:12) – Bokep | Dr. Pinguin");
    assert.ok(idTitle.length <= 58, idTitle);
    const enTitle = localizedWatchTitle(idTitle, "en", "jilbab");
    assert.equal(enTitle, "Jilbab Selingkuh (4:12) – Indonesian Videos | Dr. Pinguin");
    assert.ok(enTitle.length <= 58, enTitle);
    const longTitle = videoSeoTitle("judul video yang sangat panjang sekali di kamar hotel mewah malam ini", "amatir", 1234);
    assert.match(longTitle, /\(20:34\) \| Dr\. Pinguin$/);
    assert.ok(longTitle.length <= 58, longTitle);
  });

  it("cleans boilerplate synopsis openings out of watch meta description and stays <= 145 chars", async () => {
    const { watchMetaDescription } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const idSyn = "Di antara pilihan video dalam kategori Jilbab, ada satu judul dari IndoAV yang bernama “jilbab selingkuh”. Dua kata merangkum pokok cerita ini. Cerita fokus pada pasangan di kamar hotel.";
    const enSyn = "Koleksi Dr. Pinguin files “jilbab selingkuh” under the heading Jilbab. The story centres on a secret hotel meeting between two adults.";
    const sample = { id: "x1", title: "jilbab selingkuh", category: "jilbab", duration: 252 };
    const idMeta = watchMetaDescription(sample, idSyn, "id");
    const msMeta = watchMetaDescription(sample, idSyn, "ms");
    const enMeta = watchMetaDescription(sample, enSyn, "en");
    assert.ok(idMeta.length <= 145, idMeta);
    assert.ok(msMeta.length <= 145, msMeta);
    assert.ok(enMeta.length <= 145, enMeta);
    assert.doesNotMatch(idMeta, /Di antara pilihan video/i);
    assert.doesNotMatch(enMeta, /Koleksi Dr\. Pinguin files/i);
    assert.doesNotMatch(enMeta, /Pinguin files/i);
    assert.match(idMeta, /^Tonton Jilbab Selingkuh \(4:12, Jilbab\) gratis di HP\./);
    assert.match(msMeta, /^Tonton Jilbab Selingkuh \(4:12, Jilbab\) percuma di telefon\./);
    assert.match(enMeta, /^Watch Jilbab Selingkuh \(4:12, Hijab\) free on mobile\./);
    // Minor keywords in synopsis are never amplified into meta description
    const unsafeMeta = watchMetaDescription(sample, "Video schoolgirl underage viral.", "en");
    assert.doesNotMatch(unsafeMeta, /schoolgirl|underage/i);
  });

  it("renders a static HTML breadcrumb on watch pages", async () => {
    const html = await renderWatch({ ...video, category: "jilbab" });
    assert.match(html, /aria-label="Breadcrumb"/);
    assert.match(html, /href="\/"/);
    assert.match(html, /href="\/kategori\/jilbab"/);
  });
});


describe("structured data builders", () => {
  it("emits VideoObject fields Google can read, and omits unknown duration", async () => {
    const { videoJsonLd, collectionPageJsonLd } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const base = {
      id: "abc12345",
      title: "Contoh Video",
      description: "Sinopsis manusiawi untuk contoh video ini.",
      uploadDate: "2026-12-11",
      durationSec: 125,
      language: "ms",
      pageUrl: "https://koleksidrpinguin.com/ms/watch/abc12345/contoh-video",
    };
    const ld = videoJsonLd(base);
    assert.ok(ld);
    assert.equal(ld["@type"], "VideoObject");
    assert.equal(ld.name, "Contoh Video");
    assert.equal(ld.description, base.description);
    assert.match(ld.thumbnailUrl, /^https:\/\/koleksidrpinguin\.com\//);
    assert.match(ld.uploadDate, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/);
    assert.equal(ld.inLanguage, "ms");
    assert.equal(ld.duration, "PT125S");
    assert.equal(ld.url, base.pageUrl);

    const noDuration = videoJsonLd({ ...base, durationSec: null });
    assert.equal("duration" in noDuration, false);
    const zero = videoJsonLd({ ...base, durationSec: 0 });
    assert.equal("duration" in zero, false);

    const emptyDesc = videoJsonLd({ ...base, description: "   " });
    assert.equal(emptyDesc.description, "Contoh Video");

    assert.equal(videoJsonLd({ ...base, uploadDate: "not-a-date" }), null);
    assert.equal(videoJsonLd({ ...base, uploadDate: null }), null);

    const list = collectionPageJsonLd({
      name: "Latest Videy Indo Videos",
      url: "https://koleksidrpinguin.com/en/kategori/videy",
      description: "Indonesian Videy clips.",
      language: "en",
      items: [{ id: "abc12345", title: "Contoh Video" }],
    });
    assert.equal(list.inLanguage, "en");
    assert.equal(list.url, "https://koleksidrpinguin.com/en/kategori/videy");
    assert.equal(list.mainEntity["@type"], "ItemList");
    assert.match(list.mainEntity.itemListElement[0].url, /^https:\/\/koleksidrpinguin\.com\/en\/watch\/abc12345/);
  });
});

describe("audit fixes 25 Dec: synopsis fallback, meta fallback, watch titles", () => {
  it("uses a human synopsis and never the internal teen-18 slug when the title trips the description filter", async () => {
    const { watchSummary } = await vite.ssrLoadModule("/src/lib/watch/summary.ts");
    const teen = {
      ...video,
      id: "PKrnYgTsEiX3",
      title: "Cewek Ketahuan Ngewe Di belakang",
      category: "teen-18",
      duration: 125,
      description: "",
    };
    for (const lang of ["id", "ms", "en"]) {
      const text = watchSummary(teen, lang, (s) => s);
      assert.doesNotMatch(text, /teen-18|dalam koleksi|college-18/i, lang + " " + text);
      assert.match(text, /“Cewek Ketahuan Ngewe Di belakang”/, lang + " " + text);
    }
    const adik = {
      ...video,
      id: "by-sfqrcv4m20ga",
      title: "Bokep Crot Mulut Adik Kecewa Pengin Keluar Banyak - koleksidrpinguin.com",
      category: "bokep",
      duration: null,
      description: "",
    };
    for (const lang of ["id", "ms", "en"]) {
      const text = watchSummary(adik, lang, (s) => s);
      assert.doesNotMatch(text, /dalam koleksi|in the .{0,40}collection/i, lang + " " + text);
      assert.match(text, /Adik/, lang + " " + text);
    }
  });

  it("keeps watch meta descriptions clean when the synopsis is missing or rejected", async () => {
    const { watchMetaDescription } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const sample = {
      id: "by-sfqrcv4m20ga",
      title: "Bokep Crot Mulut Adik Kecewa Pengin Keluar Banyak",
      category: "bokep",
      creator: "Byse",
      duration: null,
    };
    for (const lang of ["id", "ms", "en"]) {
      for (const syn of ["", "Video schoolgirl underage viral."]) {
        const meta = watchMetaDescription(sample, syn, lang);
        assert.ok(meta.length <= 145, meta);
        assert.doesNotMatch(meta, /file dari|dari IndoAV|bisa ditonton di kategori|boleh ditonton dalam kategori|schoolgirl|underage/i, lang + " " + meta);
      }
    }
  });

  it("ends every watch title with | Dr. Pinguin and keeps English titles within 58 characters", async () => {
    const { finalizeWatchTitle, localizedWatchTitle, videoSeoTitle } = await vite.ssrLoadModule("/src/lib/seo.ts");
    const curated = finalizeWatchTitle("Bokep Indo WOT Yang Luar Biasa – Goyang Woman on Top | koleksidrpinguin.com", "ms");
    assert.match(curated, /\| Dr\. Pinguin$/);
    assert.doesNotMatch(curated, /koleksidrpinguin\.com/);
    assert.ok(curated.length <= 58, curated);
    const generated = finalizeWatchTitle("Bokep Indo Viral Terbaru #4862 | Koleksi Dr. Pinguin", "en");
    assert.equal(generated, "Bokep Indo Viral Terbaru #4862 | Dr. Pinguin");
    const enLong = finalizeWatchTitle(
      localizedWatchTitle(videoSeoTitle("bokep crot mulut adik kecewa pengin keluar banyak", "bokep", 79), "en", "bokep"),
      "en",
    );
    assert.ok(enLong.length <= 58, enLong);
    assert.match(enLong, /\| Dr\. Pinguin$/);
    assert.doesNotMatch(enLong, /Indonesian Videos/);
    const enShort = finalizeWatchTitle(
      localizedWatchTitle(videoSeoTitle("jilbab selingkuh", "jilbab", 252), "en", "jilbab"),
      "en",
    );
    assert.equal(enShort, "Jilbab Selingkuh (4:12) – Indonesian Videos | Dr. Pinguin");
    assert.ok(enShort.length <= 58, enShort);
  });
});

describe("mobile UX 25 Dec: neutral teen-18 / college-18 labels on the watch page", () => {
  const visibleText = (html) =>
    html
      .replace(/<script[\s\S]*?<\/script>/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/\s+/g, " ");

  async function renderWatchAt(path, item, related = []) {
    const { WatchPage } = await vite.ssrLoadModule("/src/lib/watch/watch-page.tsx");
    const { localeRewrites } = await vite.ssrLoadModule("/src/lib/public-locale.ts");
    const rootRoute = createRootRoute({ component: Outlet });
    const watchRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/watch/$id",
      validateSearch: () => ({}),
      loader: () => ({ ok: true, type: "detail", item, related }),
      component: WatchPage,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([watchRoute]),
      history: createMemoryHistory({ initialEntries: [path] }),
      rewrite: localeRewrites(),
      isServer: true,
    });
    await router.load();
    return renderToStaticMarkup(createElement(RouterProvider, { router }));
  }

  it("maps teen-18 / college-18 to Dewasa (ID/MS) and Adult (EN) in breadcrumb labels", async () => {
    const { watchCategoryCrumbLabel, watchCategoryDisplayLabel } = await vite.ssrLoadModule("/src/lib/catalog/breadcrumb-labels.ts");
    for (const slug of ["teen-18", "college-18"]) {
      assert.equal(watchCategoryCrumbLabel(slug, slug, "id"), "Dewasa");
      assert.equal(watchCategoryCrumbLabel(slug, slug, "ms"), "Dewasa");
      assert.equal(watchCategoryCrumbLabel(slug, slug, "en"), "Adult");
      assert.equal(watchCategoryDisplayLabel(slug, "id"), "Dewasa");
      assert.equal(watchCategoryDisplayLabel(slug, "ms"), "Dewasa");
      assert.equal(watchCategoryDisplayLabel(slug, "en"), "Adult");
    }
    assert.equal(watchCategoryDisplayLabel("Teen (18+)", "id"), "Dewasa");
    assert.equal(watchCategoryDisplayLabel("College (18+)", "en"), "Adult");
    // Other categories keep their existing labels.
    assert.equal(watchCategoryCrumbLabel("jilbab", "jilbab", "id"), "Jilbab");
    assert.equal(watchCategoryDisplayLabel("jilbab", "id"), "Jilbab");
    assert.equal(watchCategoryDisplayLabel("bokep", "id"), "Bokep");
    assert.equal(watchCategoryCrumbLabel("videy", "videy", "en"), "Videy Indo");
  });

  for (const [lang, path, neutral] of [
    ["id", "/watch/PKrnYgTsEiX3", "Dewasa"],
    ["ms", "/ms/watch/PKrnYgTsEiX3", "Dewasa"],
    ["en", "/en/watch/PKrnYgTsEiX3", "Adult"],
  ]) {
    for (const category of ["teen-18", "college-18"]) {
      it(`never shows ${category} as visible text on the ${lang} watch page`, async () => {
        const item = {
          ...video,
          id: "PKrnYgTsEiX3",
          title: "Cewek Ketahuan Ngewe Di belakang",
          category,
          duration: 125,
          durationLabel: "2m 5s",
          creator: "IndoAV",
          categories: [{ slug: category, label: category === "teen-18" ? "Teen (18+)" : "College (18+)" }],
          sameCategory: [{ id: "otherVideo1", title: "Video lain" }],
        };
        const html = await renderWatchAt(path, item);
        const text = visibleText(html);
        assert.doesNotMatch(text, /teen-18|college-18|teen \(18\+\)|college \(18\+\)/i, lang + " " + text.slice(0, 400));
        assert.doesNotMatch(text, /belia dewasa|young adults|pelajar dewasa|adult college/i, lang);
        assert.match(text, new RegExp(neutral), lang);
        // Category URLs stay on the bare slug.
        assert.match(html, new RegExp(`/kategori/${category}`), lang);
      });
    }
  }
});
