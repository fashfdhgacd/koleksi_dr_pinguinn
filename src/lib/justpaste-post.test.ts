import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COUNTS,
  DEFAULT_COUNT,
  USED_STORAGE_KEY,
  buildPostHtml,
  buildPostPlain,
  copyVariations,
  escapeHtml,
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

const items: JustpasteItem[] = [
  { id: "Abc_1", title: "Judul <satu> & dua" },
  { id: "id-2", title: "Video kedua" },
  { id: "id-3", title: 'Tiga "tiga"' },
];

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

  it("encodes unusual ids in the path", () => {
    assert.equal(justpasteWatchUrl("ab c").includes("/watch/ab%20c?"), true);
    assert.equal(justpasteThumbUrl("ab c"), "https://koleksidrpinguin.com/thumb/ab%20c");
  });
});

describe("justpaste HTML", () => {
  it("is a clean self-contained fragment with absolute img and links", () => {
    const copy = pickCopy(3, 0, "5 Desember 2026");
    const html = buildPostHtml(items, copy);
    assert.equal(htmlLooksSafe(html), true);
    assert.equal(/<script/i.test(html), false);
    assert.match(html, /^<h2>/);
    assert.match(html, /<img src="https:\/\/koleksidrpinguin\.com\/thumb\/Abc_1"/);
    assert.match(html, /width="320"/);
    assert.match(html, /style="max-width:100%;height:auto;/);
    assert.match(html, /href="https:\/\/koleksidrpinguin\.com\/watch\/Abc_1\?utm_source=justpaste/);
    assert.match(html, /href="https:\/\/koleksidrpinguin\.com\/watch\/id-2\?utm_source=justpaste/);
    assert.match(html, /href="https:\/\/koleksidrpinguin\.com\/watch\/id-3\?utm_source=justpaste/);
    assert.equal(html.includes("<script"), false);
    assert.equal(html.includes("Judul <satu>"), false);
    assert.match(html, /Judul &lt;satu&gt; &amp; dua/);
    assert.match(html, /Tiga &quot;tiga&quot;/);
  });

  it("plain text includes titles and watch URLs", () => {
    const copy = pickCopy(3, 1, "5 Desember 2026");
    const text = buildPostPlain(items, copy);
    assert.match(text, /Video kedua/);
    assert.match(text, /https:\/\/koleksidrpinguin\.com\/watch\/id-2\?utm_source=justpaste/);
    assert.equal(text.includes("<img"), false);
  });

  it("escapes HTML special characters", () => {
    assert.equal(escapeHtml(`<a href="x">o&k</a>`), "&lt;a href=&quot;x&quot;&gt;o&amp;k&lt;/a&gt;");
  });
});

describe("variations", () => {
  it("offers several distinct titles, headings and intros", () => {
    const list = copyVariations(100, "5 Desember 2026");
    assert.ok(list.length >= 6);
    const titles = new Set(list.map((c) => c.title));
    const headings = new Set(list.map((c) => c.heading));
    const intros = new Set(list.map((c) => c.intro));
    assert.equal(titles.size, list.length);
    assert.equal(headings.size, list.length);
    assert.equal(intros.size, list.length);
    assert.equal(list[0].title.includes("100"), true);
    assert.equal(pickCopy(100, 0, "5 Desember 2026").title, list[0].title);
    assert.equal(pickCopy(100, list.length, "5 Desember 2026").title, list[0].title);
    assert.notEqual(pickCopy(100, 1, "5 Desember 2026").title, list[0].title);
  });

  it("formats the WIB date", () => {
    assert.equal(wibDateLabel(new Date("2026-12-04T17:30:00Z")), "5 Desember 2026");
  });
});

describe("selectVideos and used-id memory", () => {
  const catalog = Array.from({ length: 10 }, (_, i) => ({ id: `v${i + 1}`, title: `Video ${i + 1}` }));

  it("takes the newest unused batch first, then older ones", () => {
    const first = selectVideos(catalog, 3, [], true);
    assert.deepEqual(first.items.map((x) => x.id), ["v1", "v2", "v3"]);
    assert.equal(first.usedSkipped, 0);
    assert.equal(first.leftover, 7);

    const second = selectVideos(catalog, 3, first.items.map((x) => x.id), true);
    assert.deepEqual(second.items.map((x) => x.id), ["v4", "v5", "v6"]);
    assert.equal(second.usedSkipped, 3);
    assert.equal(second.leftover, 4);

    const last = selectVideos(catalog, 5, ["v1", "v2", "v3", "v4", "v5", "v6"], true);
    assert.deepEqual(last.items.map((x) => x.id), ["v7", "v8", "v9", "v10"]);
    assert.equal(last.leftover, 0);
  });

  it("includes already used videos when skip is off", () => {
    const picked = selectVideos(catalog, 2, ["v1"], false);
    assert.deepEqual(picked.items.map((x) => x.id), ["v1", "v2"]);
    assert.equal(picked.usedSkipped, 0);
  });

  it("round-trips used ids through localStorage JSON", () => {
    const raw = serializeUsedIds(["a", "b", "a", ""]);
    assert.deepEqual(parseUsedIds(raw), ["a", "b"]);
    assert.deepEqual(parseUsedIds(null), []);
    assert.deepEqual(parseUsedIds("not-json"), []);
    assert.deepEqual(mergeUsedIds(["a"], ["b", "a"]), ["a", "b"]);
    assert.equal(USED_STORAGE_KEY.startsWith("drp-justpaste"), true);
    assert.deepEqual(COUNTS, [50, 100, 150]);
    assert.equal(DEFAULT_COUNT, 100);
  });
});
