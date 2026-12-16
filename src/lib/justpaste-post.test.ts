import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COUNTS,
  DEFAULT_COUNT,
  FIXED_TAGS,
  formatFixedTags,
  IMAGE_CAP,
  JUSTPASTE_IMAGE_LIMIT,
  LEAK_RE,
  USED_STORAGE_KEY,
  allPoolStrings,
  buildPostHtml,
  buildPostPlain,
  cleanTitle,
  copyPoolSizes,
  countImages,
  escapeHtml,
  hookTitles,
  htmlLooksSafe,
  itemTheme,
  justpasteHomeUrl,
  justpasteThumbUrl,
  justpasteWatchUrl,
  mergeUsedIds,
  parseUsedIds,
  pickCopy,
  plusMentions,
  selectVideos,
  serializeUsedIds,
  wibDateLabel,
  type JustpasteItem,
} from "./justpaste-post.ts";

function batch(n: number): JustpasteItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `id${i + 1}`,
    title: `Judul video ke ${i + 1} yang cukup panjang`,
    category: i % 3 === 0 ? "Bokep Indo" : i % 3 === 1 ? "JAV" : "Videy",
  }));
}

/** Titles from Doni's #329 paste, used as cleanup fixtures. */
const MESSY: JustpasteItem[] = [
  { id: "Mn8zryiBB7on", title: "Kelas bintang TANTE SISCA STAYCATION", category: "Kelas Bintang" },
  { id: "Zn29rfR5agQ2", title: "Bokep malaysia ngewe dimobil", category: "Malaysia" },
  { id: "fppX66ORE4du", title: "Meli 3gp Kelas bintang (720)", category: "Kelas Bintang" },
  { id: "a1", title: "Bokep IndoTante sekar vs 5 berondong 2", category: "Tante" },
  { id: "a2", title: "Cici RealGod Ini Sange Pengen di Entod MEMEK PINK - koleksidrpinguin.com", category: "Viral" },
  { id: "a3", title: "Brother musang challenge (480)", category: "Viral" },
  { id: "a4", title: "Sophie Rain Genjot Habis Habisan Crot di Muka Samapai Luber (Dibuat Oleh AI)", category: "AI Drama" },
  { id: "a5", title: "Bokepindo Felicia Chindo Sextape", category: "Chindo" },
  { id: "a6", title: "Candu banget percakapannya (Koleksi Pencolikiawan)", category: "Percakapan" },
  { id: "a7", title: "Bokep Indo Adik Tocil di Entod Abang Bejat (Koleksi Dr. Pinguin Bokep, M.S.B.) Part 4", category: "Bokep" },
];

function messyBatch(n: number): JustpasteItem[] {
  const extra: JustpasteItem[] = Array.from({ length: Math.max(0, n - MESSY.length) }, (_, i) => {
    const cats = ["Jilbab", "Tante", "Viral", "Jav", "AI Drama", "Malaysia", "TikTok", "Videy"];
    return {
      id: `x${i + 1}`,
      title: `Judul cadangan ke ${i + 1}`,
      category: cats[i % cats.length],
    };
  });
  return [...MESSY, ...extra].slice(0, n);
}

describe("justpaste URLs", () => {
  it("builds absolute watch links with the existing justpaste UTM names", () => {
    const url = justpasteWatchUrl("Abc_1");
    assert.equal(
      url,
      "https://koleksidrpinguin.com/watch/Abc_1?utm_source=justpaste&utm_medium=paste&utm_campaign=organic",
    );
    assert.equal(justpasteThumbUrl("Abc_1"), "https://koleksidrpinguin.com/thumb/Abc_1");
    assert.match(justpasteHomeUrl(), /^https:\/\/koleksidrpinguin\.com\/id\?utm_source=justpaste/);
  });
});

describe("image cap", () => {
  it("stays safely under justpaste's free 40-image limit", () => {
    assert.equal(JUSTPASTE_IMAGE_LIMIT, 40);
    assert.ok(IMAGE_CAP < JUSTPASTE_IMAGE_LIMIT);
    assert.ok(IMAGE_CAP >= 30);
  });

  it("emits images only for the first IMAGE_CAP videos, then title links", () => {
    const items = batch(100);
    const copy = pickCopy({ count: 100, variation: 0, date: "5 Desember 2026", items });
    const html = buildPostHtml(items, copy);
    assert.equal(countImages(html), IMAGE_CAP);
    assert.equal(htmlLooksSafe(html), true);
    assert.match(html, /<img src="https:\/\/koleksidrpinguin\.com\/thumb\/id1"/);
    assert.match(html, new RegExp(`<img src="https://koleksidrpinguin.com/thumb/id${IMAGE_CAP}"`));
    assert.equal(html.includes(`/thumb/id${IMAGE_CAP + 1}"`), false);
    assert.match(html, new RegExp(`/watch/id${IMAGE_CAP + 1}/[a-z0-9-]+\\?`));
    assert.match(html, /\/watch\/id100\/[a-z0-9-]+\?/);
    assert.equal((html.match(/<strong><a href="https:\/\/koleksidrpinguin\.com\/watch\/id\d+/g) || []).length, 100);
    assert.match(html, /<h3>/);
  });

  it("puts an image on every item when the batch is smaller than the cap", () => {
    const items = batch(10);
    const html = buildPostHtml(items, pickCopy({ count: 10, variation: 1, date: "5 Desember 2026", items }));
    assert.equal(countImages(html), 10);
  });
});

describe("item layout", () => {
  it("keeps the number and title on one line, with the image under the title", () => {
    const items = batch(2);
    const html = buildPostHtml(items, pickCopy({ count: 2, variation: 0, date: "5 Desember 2026", items }));
    assert.match(
      html,
      /<p><strong><a href="https:\/\/koleksidrpinguin\.com\/watch\/id1\/judul-video-1-cukup-panjang\?[^"]*">1\. Judul video ke 1 yang cukup panjang<\/a><\/strong><br><a href="https:\/\/koleksidrpinguin\.com\/watch\/id1\/judul-video-1-cukup-panjang\?[^"]*"><img /,
    );
    const text = buildPostPlain(items, pickCopy({ count: 2, variation: 0, date: "5 Desember 2026", items }));
    assert.match(text, /^1\. Judul video ke 1 yang cukup panjang$/m);
    assert.equal(/^\d+\.\s*$/m.test(text), false);
  });
});

describe("copy variations", () => {
  it("has large unique pools", () => {
    const sizes = copyPoolSizes();
    assert.ok(sizes.titles >= 20, `titles ${sizes.titles}`);
    assert.ok(sizes.intros >= 20, `intros ${sizes.intros}`);
    assert.ok(sizes.closings >= 10, `closings ${sizes.closings}`);
    assert.ok(sizes.firstHeadings >= 6, `firstHeadings ${sizes.firstHeadings}`);
    const pools = allPoolStrings();
    assert.equal(new Set(pools).size, pools.length);
  });

  it("gives a clearly different title and intro on each Buat ulang, and heading matches title", () => {
    const items = batch(100);
    const date = "5 Desember 2026";
    const a = pickCopy({ count: 100, variation: 0, date, items });
    const b = pickCopy({ count: 100, variation: 1, date, items });
    const c = pickCopy({ count: 100, variation: 2, date, items });
    assert.notEqual(a.title, b.title);
    assert.notEqual(b.title, c.title);
    assert.notEqual(a.title, c.title);
    assert.notEqual(a.intro, b.intro);
    assert.notEqual(b.intro, c.intro);
    assert.notEqual(a.intro, c.intro);
    assert.equal(a.heading, a.title);
    assert.equal(b.heading, b.title);
    assert.match(a.title, /Bokep/i);
    assert.match(a.title, /100|2026|5 Desember 2026/);
    assert.match(a.intro, /Judul video ke 1|100|18\+/);
  });

  it("weaves real titles, count and date into the copy", () => {
    const items: JustpasteItem[] = [
      { id: "a", title: "Selingkuh With MILF Hijabers Cantik - koleksidrpinguin.com", category: "Jilbab" },
      { id: "b", title: "Main Mahjong Jadi Sex Party", category: "Bokep Indo" },
      { id: "c", title: "Sekertaris Paling Bahenol", category: "Jav" },
    ];
    const copy = pickCopy({ count: 3, variation: 0, date: "5 Desember 2026", items });
    const blob = `${copy.title}\n${copy.heading}\n${copy.intro}\n${copy.closing}`;
    assert.equal(blob.includes(" - koleksidrpinguin.com"), false);
    assert.match(blob, /Selingkuh With MILF/);
    assert.match(blob, /3/);
    assert.match(blob, /5 Desember 2026|2026/);
  });

  it("keeps every title keyword-rich with a year or date", () => {
    const items = messyBatch(50);
    for (let v = 0; v < copyPoolSizes().titles; v++) {
      const copy = pickCopy({ count: 50, variation: v, date: "5 Desember 2026", items });
      assert.match(copy.title, /Bokep/i, copy.title);
      assert.match(copy.title, /2026|5 Desember 2026/, copy.title);
      assert.equal(copy.heading, copy.title);
    }
  });

  it("does not leak template labels or layout notes", () => {
    for (const raw of allPoolStrings()) {
      assert.equal(LEAK_RE.test(raw), false, raw);
    }
    const items = messyBatch(50);
    for (let v = 0; v < 24; v++) {
      const copy = pickCopy({ count: 50, variation: v, date: "5 Desember 2026", items });
      const html = buildPostHtml(items, copy);
      const text = buildPostPlain(items, copy);
      const blob = `${copy.title}\n${copy.heading}\n${copy.intro}\n${copy.closing}\n${copy.firstHeading}\n${html}\n${text}`;
      assert.equal(LEAK_RE.test(blob), false, `variation ${v}: ${blob.match(LEAK_RE)}`);
    }
  });

  it("formats the WIB date and skips minor-like titles in hooks", () => {
    assert.equal(wibDateLabel(new Date("2026-12-04T17:30:00Z")), "5 Desember 2026");
    const hooks = hookTitles(
      [
        { id: "x", title: "Bokep Bocil jangan dipakai" },
        { id: "y", title: "Selingkuh With MILF Hijabers Cantik" },
      ],
      1,
    );
    assert.equal(hooks[0], "Selingkuh With MILF Hijabers Cantik");
  });
});

describe("title cleanup", () => {
  it("strips site suffixes, resolution tags, collector credits, and glued words", () => {
    assert.equal(cleanTitle("Foo - koleksidrpinguin.com"), "Foo");
    assert.equal(cleanTitle("Bar (Koleksi Dr. Pinguin Bokep, M.S.B.)"), "Bar");
    assert.equal(cleanTitle("Meli 3gp Kelas bintang (720)"), "Meli 3gp Kelas bintang");
    assert.equal(cleanTitle("Brother musang challenge (480)"), "Brother musang challenge");
    assert.equal(cleanTitle("Bokep IndoTante sekar vs 5 berondong 2"), "Bokep Indo Tante sekar vs 5 berondong 2");
    assert.equal(cleanTitle("Bokepindo Felicia Chindo Sextape"), "Bokep Indo Felicia Chindo Sextape");
    assert.equal(cleanTitle("Candu banget percakapannya (Koleksi Pencolikiawan)"), "Candu banget percakapannya");
    assert.equal(
      cleanTitle("Cici RealGod Ini Sange Pengen di Entod MEMEK PINK - koleksidrpinguin.com"),
      "Cici RealGod Ini Sange Pengen di Entod MEMEK PINK",
    );
    assert.equal(
      cleanTitle("Sophie Rain Genjot Habis Habisan Crot di Muka Samapai Luber (Dibuat Oleh AI)"),
      "Sophie Rain Genjot Habis Habisan Crot di Muka Samapai Luber AI",
    );
    assert.equal(
      cleanTitle("Bokep Indo Adik Tocil di Entod Abang Bejat (Koleksi Dr. Pinguin Bokep, M.S.B.) Part 4"),
      "Bokep Indo Adik Tocil di Entod Abang Bejat Part 4",
    );
  });

  it("escapes HTML and never writes messy suffixes into the post", () => {
    assert.equal(escapeHtml(`<a href="x">o&k</a>`), "&lt;a href=&quot;x&quot;&gt;o&amp;k&lt;/a&gt;");
    const items = messyBatch(12);
    items[0] = { id: "Abc_1", title: "Judul <satu> & dua - koleksidrpinguin.com (720)" };
    const html = buildPostHtml(items, pickCopy({ count: items.length, variation: 0, date: "5 Desember 2026", items }));
    assert.equal(html.includes("Judul <satu>"), false);
    assert.match(html, /Judul &lt;satu&gt; &amp; dua/);
    assert.equal(html.includes("(720)"), false);
    assert.equal(html.includes(" - koleksidrpinguin.com"), false);
    assert.equal(htmlLooksSafe(html), true);
    const text = buildPostPlain(items, pickCopy({ count: items.length, variation: 1, date: "5 Desember 2026", items }));
    assert.match(text, /Judul <satu> & dua/);
    assert.equal(text.includes("(720)"), false);
    assert.equal(text.includes(" - koleksidrpinguin.com"), false);
    assert.equal(text.includes("<img"), false);
  });
});

describe("theme subheadings and closing", () => {
  it("groups remainder videos by category-like themes, not a generic tanpa-gambar heading", () => {
    const items = messyBatch(50);
    assert.equal(itemTheme({ id: "1", title: "x", category: "Jilbab" }), "Hijab");
    assert.equal(itemTheme({ id: "1", title: "Ukhti di mobil", category: "Lainnya" }), "Hijab");
    const html = buildPostHtml(items, pickCopy({ count: 50, variation: 3, date: "5 Desember 2026", items }));
    const text = buildPostPlain(items, pickCopy({ count: 50, variation: 3, date: "5 Desember 2026", items }));
    assert.equal(/tanpa gambar|dengan gambar|dengan thumbnail/i.test(html + text), false);
    assert.match(html, /<h3>(Lanjutan |Kumpulan |Judul |Masih ada |Bokep ).{0,40}(Hijab|Tante|Viral|JAV|AI|Malaysia|TikTok|Videy|Indo)/);
  });

  it("uses a single closing with one site CTA and at most one 18+ note in the intro and one in the closing", () => {
    const items = messyBatch(10);
    for (let v = 0; v < 12; v++) {
      const copy = pickCopy({ count: 10, variation: v, date: "5 Desember 2026", items });
      assert.ok(plusMentions(copy.intro) <= 1, copy.intro);
      assert.ok(plusMentions(copy.closing) <= 1, copy.closing);
      assert.match(copy.closing, /koleksidrpinguin\.com/);
      const html = buildPostHtml(items, copy);
      const ctas = html.match(/<a href="https:\/\/koleksidrpinguin\.com\/id\?[^"]*">koleksidrpinguin\.com<\/a>/g) || [];
      assert.equal(ctas.length, 1, `variation ${v} ctas ${ctas.length}`);
      assert.equal((html.match(/lihat koleksi lengkap/gi) || []).length, 0);
    }
  });
});

describe("selectVideos and used-id memory", () => {
  const catalog = Array.from({ length: 10 }, (_, i) => ({ id: `v${i + 1}`, title: `Video ${i + 1}` }));

  it("takes the newest unused batch first, then older ones", () => {
    const first = selectVideos(catalog, 3, [], true);
    assert.deepEqual(first.items.map((x) => x.id), ["v1", "v2", "v3"]);
    const second = selectVideos(catalog, 3, first.items.map((x) => x.id), true);
    assert.deepEqual(second.items.map((x) => x.id), ["v4", "v5", "v6"]);
  });

  it("keeps older and newly copied IDs across a full catalog reload", () => {
    const videos = batch(15343);
    const ids = videos.map((video) => video.id);
    const previous = parseUsedIds(JSON.stringify({ ids: ids.slice(0, 5000) }));
    const next = mergeUsedIds(previous, ids.slice(5000, 15243));
    const restored = parseUsedIds(serializeUsedIds(next));
    assert.deepEqual(restored, ids.slice(0, 15243));
    const picked = selectVideos(videos, 50, restored);
    assert.deepEqual(picked.items.map((video) => video.id), ids.slice(15243, 15293));
    assert.equal(picked.leftover, 50);
  });

  it("round-trips used ids and keeps default counts", () => {
    assert.deepEqual(parseUsedIds(serializeUsedIds(["a", "b", "a", ""])), ["a", "b"]);
    assert.deepEqual(mergeUsedIds(["a"], ["b", "a"]), ["a", "b"]);
    assert.equal(USED_STORAGE_KEY.startsWith("drp-justpaste"), true);
    assert.deepEqual(COUNTS, [50, 100, 150]);
    assert.equal(DEFAULT_COUNT, 100);
  });
});

describe("auto-poster options", () => {
  it("adds utm_content to every link and honours imageCap 100 for a 50-video post", () => {
    const items = batch(50);
    const copy = pickCopy({ count: 50, variation: 7, date: "5 Desember 2026", items });
    const html = buildPostHtml(items, copy, { imageCap: 100, utmContent: "s20-t07" });
    assert.equal(countImages(html), 50);
    assert.equal(htmlLooksSafe(html), true);
    const links = html.match(/https:\/\/koleksidrpinguin\.com\/(?:watch\/[^"]+|id\?[^"]+)/g) || [];
    assert.ok(links.length >= 101);
    for (const l of links) assert.match(l, /utm_content=s20-t07/);
    const text = buildPostPlain(items, copy, { imageCap: 100, utmContent: "s20-t07" });
    assert.match(text, /watch\/id1\/judul-video-1-cukup-panjang\?utm_source=justpaste&utm_medium=paste&utm_campaign=organic&utm_content=s20-t07/);
    assert.equal(copy.titleIndex >= 0 && copy.titleIndex < copyPoolSizes().titles, true);
    assert.equal(justpasteWatchUrl("a"), "https://koleksidrpinguin.com/watch/a?utm_source=justpaste&utm_medium=paste&utm_campaign=organic");
  });

  it("htmlLooksSafe does not trip on utm_content but still catches real handlers", () => {
    assert.equal(htmlLooksSafe('<a href="https://x.test/?utm_content=s17-t01">x</a>'), true);
    assert.equal(htmlLooksSafe('<img src="x" onerror="alert(1)">'), false);
    assert.equal(htmlLooksSafe("<script>1</script>"), false);
  });
});

describe("hook phrases", () => {
  it("never cut a title off on a dangling connector", async () => {
    const { hookPhrase } = await import("./justpaste-post.ts");
    const out = hookPhrase("Live Sama Cewek Cantik Di Dapur Sambil Masak Nasi Goreng Enak", 40);
    assert.equal(/\b(sambil|di|dan|yang|sama)$/i.test(out), false, out);
    assert.ok(out.length <= 40);
  });
});

describe("promo channels", () => {
  it("lists only verified official channels, with promo UTM on our own sites only", async () => {
    const { PROMO_LINKS, promoHref } = await import("./justpaste-post.ts");
    const ids = PROMO_LINKS.map((l) => l.id);
    assert.deepEqual(ids, ["videyy", "videqsss", "telegram", "bluesky", "myvidster"]);
    const by = Object.fromEntries(PROMO_LINKS.map((l) => [l.id, l]));
    assert.equal(by.videyy.href, "https://videyy.icu/");
    assert.equal(by.videqsss.href, "https://videqsss.icu/");
    assert.equal(by.telegram.href, "https://t.me/kododks");
    assert.equal(by.bluesky.href, "https://bsky.app/profile/koleksidrpinguin1.bsky.social");
    assert.equal(by.myvidster.href, "https://www.myvidster.com/profile/readmi559");
    assert.match(promoHref(by.videyy), /utm_source=justpaste&utm_medium=paste&utm_campaign=promo/);
    assert.match(promoHref(by.videqsss), /utm_source=justpaste&utm_medium=paste&utm_campaign=promo/);
    assert.equal(promoHref(by.telegram), "https://t.me/kododks");
    assert.equal(promoHref(by.telegram).includes("utm_"), false);
    assert.equal(promoHref(by.bluesky).includes("utm_"), false);
    assert.equal(promoHref(by.myvidster).includes("utm_"), false);
  });

  it("puts a short promo line after the intro and a promo block in the closing, rotating the wording", () => {
    const items = batch(8);
    const seenTop = new Set();
    const seenClose = new Set();
    for (let v = 0; v < 12; v++) {
      const copy = pickCopy({ count: 8, variation: v, date: "5 Desember 2026", items });
      const html = buildPostHtml(items, copy);
      const text = buildPostPlain(items, copy);
      const blob = `${copy.promoTop}\n${copy.promoClosing}\n${html}\n${text}`;
      assert.match(html, /<p>.*<a href="https:\/\/videyy\.icu\/\?utm_source=justpaste&amp;utm_medium=paste&amp;utm_campaign=promo">videyy\.icu<\/a>/);
      assert.match(html, /<a href="https:\/\/videqsss\.icu\/\?utm_source=justpaste&amp;utm_medium=paste&amp;utm_campaign=promo">videqsss\.icu<\/a>/);
      assert.match(html, /<a href="https:\/\/t\.me\/kododks">t\.me\/kododks<\/a>/);
      assert.match(html, /<a href="https:\/\/bsky\.app\/profile\/koleksidrpinguin1\.bsky\.social">@koleksidrpinguin1<\/a>/);
      assert.match(html, /<a href="https:\/\/www\.myvidster\.com\/profile\/readmi559">readmi559<\/a>/);
      assert.equal(html.includes("utm_campaign=promo") && /t\.me\/kododks\?/.test(html), false);
      assert.match(text, /videyy\.icu \(https:\/\/videyy\.icu\/\?utm_source=justpaste&utm_medium=paste&utm_campaign=promo\)/);
      assert.match(text, /https:\/\/t\.me\/kododks/);
      assert.equal(/t\.me\/kododks\?/.test(text), false);
      assert.equal(/pornwhitelist|thepornlist|fivestarpornsites|nichepornsites|theninjarank|adultlist|pornfreesites|biglistofporn/i.test(blob), false);
      assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(blob), false);
      seenTop.add(copy.promoTop);
      seenClose.add(copy.promoClosing);
    }
    assert.ok(seenTop.size >= 5, `top variants ${seenTop.size}`);
    assert.ok(seenClose.size >= 5, `closing variants ${seenClose.size}`);
    assert.ok((copyPoolSizes().promoTops || 0) >= 6);
    assert.ok((copyPoolSizes().promoClosings || 0) >= 6);
  });
});

describe("fixed Justpaste tags", () => {
  it("keeps Doni's six tags in the required order and capitalization", () => {
    assert.deepEqual([...FIXED_TAGS], ["Doodstream", "bokep", "bokepindo", "Video", "porn", "viral"]);
    assert.equal(formatFixedTags(), "Doodstream, bokep, bokepindo, Video, porn, viral");
  });
});
