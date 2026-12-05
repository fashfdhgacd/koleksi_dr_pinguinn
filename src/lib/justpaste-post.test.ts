import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COUNTS,
  DEFAULT_COUNT,
  IMAGE_CAP,
  JUSTPASTE_IMAGE_LIMIT,
  USED_STORAGE_KEY,
  buildPostHtml,
  buildPostPlain,
  cleanTitle,
  copyPoolSizes,
  countImages,
  escapeHtml,
  hookTitles,
  htmlLooksSafe,
  justpasteHomeUrl,
  justpasteThumbUrl,
  justpasteWatchUrl,
  mergeUsedIds,
  parseUsedIds,
  pickCopy,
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

describe("justpaste URLs", () => {
  it("builds absolute watch links with the existing justpaste UTM names", () => {
    const url = justpasteWatchUrl("Abc_1");
    assert.equal(
      url,
      "https://koleksidrpinguin.com/watch/Abc_1?utm_source=justpaste&utm_medium=paste&utm_campaign=organic",
    );
    assert.equal(justpasteThumbUrl("Abc_1"), "https://koleksidrpinguin.com/thumb/Abc_1");
    assert.match(justpasteHomeUrl(), /^https:\/\/koleksidrpinguin\.com\/\?utm_source=justpaste/);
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
    assert.match(html, new RegExp(`${IMAGE_CAP + 1}\\. <a href="https://koleksidrpinguin.com/watch/id${IMAGE_CAP + 1}\\?`));
    assert.match(html, /100\. <a href="https:\/\/koleksidrpinguin\.com\/watch\/id100\?/);
    assert.match(html, /<h3>/);
  });

  it("puts an image on every item when the batch is smaller than the cap", () => {
    const items = batch(10);
    const html = buildPostHtml(items, pickCopy({ count: 10, variation: 1, date: "5 Desember 2026", items }));
    assert.equal(countImages(html), 10);
  });
});

describe("copy variations", () => {
  it("has large unique pools", () => {
    const sizes = copyPoolSizes();
    assert.ok(sizes.titles >= 20, `titles ${sizes.titles}`);
    assert.ok(sizes.intros >= 20, `intros ${sizes.intros}`);
    assert.ok(sizes.closings >= 10, `closings ${sizes.closings}`);
    assert.ok(sizes.headings >= 10);
  });

  it("gives a clearly different title and intro on each Buat ulang", () => {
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
    assert.match(a.title, /100|Judul video|Bokep|Koleksi Dr\. Pinguin|Desember/);
    assert.match(a.intro, /Judul video ke 1|100|18\+/);
  });

  it("weaves real titles, count and date into the copy", () => {
    const items: JustpasteItem[] = [
      { id: "a", title: "Selingkuh With MILF Hijabers Cantik - koleksidrpinguin.com", category: "Bokep Indo" },
      { id: "b", title: "Main Mahjong Jadi Sex Party", category: "Bokep Indo" },
      { id: "c", title: "Sekertaris Paling Bahenol", category: "JAV" },
    ];
    const copy = pickCopy({ count: 3, variation: 0, date: "5 Desember 2026", items });
    const blob = `${copy.title}\n${copy.heading}\n${copy.intro}\n${copy.closing}`;
    assert.equal(blob.includes(" - koleksidrpinguin.com"), false);
    assert.match(blob, /Selingkuh With MILF/);
    assert.match(blob, /3/);
    assert.match(blob, /5 Desember 2026/);
  });

  it("formats the WIB date and skips minor-like titles in hooks", () => {
    assert.equal(wibDateLabel(new Date("2026-12-04T17:30:00Z")), "5 Desember 2026");
    const hooks = hookTitles([
      { id: "x", title: "Bokep Bocil jangan dipakai" },
      { id: "y", title: "Selingkuh With MILF Hijabers Cantik" },
    ], 1);
    assert.equal(hooks[0], "Selingkuh With MILF Hijabers Cantik");
  });
});

describe("title cleanup and HTML safety", () => {
  it("strips site suffixes and escapes HTML", () => {
    assert.equal(cleanTitle("Foo - koleksidrpinguin.com"), "Foo");
    assert.equal(cleanTitle("Bar (Koleksi Dr. Pinguin Bokep, M.S.B.)"), "Bar");
    assert.equal(escapeHtml(`<a href="x">o&k</a>`), "&lt;a href=&quot;x&quot;&gt;o&amp;k&lt;/a&gt;");
    const items = [{ id: "Abc_1", title: "Judul <satu> & dua - koleksidrpinguin.com" }];
    const html = buildPostHtml(items, pickCopy({ count: 1, variation: 0, date: "5 Desember 2026", items }));
    assert.equal(html.includes("Judul <satu>"), false);
    assert.match(html, /Judul &lt;satu&gt; &amp; dua/);
    assert.equal(htmlLooksSafe(html), true);
    const text = buildPostPlain(items, pickCopy({ count: 1, variation: 1, date: "5 Desember 2026", items }));
    assert.match(text, /Judul <satu> & dua/);
    assert.equal(text.includes("<img"), false);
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

  it("round-trips used ids and keeps default counts", () => {
    assert.deepEqual(parseUsedIds(serializeUsedIds(["a", "b", "a", ""])), ["a", "b"]);
    assert.deepEqual(mergeUsedIds(["a"], ["b", "a"]), ["a", "b"]);
    assert.equal(USED_STORAGE_KEY.startsWith("drp-justpaste"), true);
    assert.deepEqual(COUNTS, [50, 100, 150]);
    assert.equal(DEFAULT_COUNT, 100);
  });
});
