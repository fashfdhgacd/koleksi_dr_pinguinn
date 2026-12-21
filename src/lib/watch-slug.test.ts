import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWatchPath, slugifyTitle, watchLink, watchPath, watchSlug } from "./watch-slug.ts";
import { localizedPath } from "./public-locale.ts";
import { languageFamily } from "./language-family.ts";
import { decideWatchPlaceholder } from "../../server/lib/watch-placeholder-decide.ts";
import { ACCESS_NOTE, announceable, channelBatchPosts } from "./bot/channel-batch.ts";
import { isThinVideyPage } from "./catalog/thin-videy.ts";

test("slug: lowercase ASCII, hyphenated, brand and stopwords stripped", () => {
  assert.equal(slugifyTitle("Jilbab Cantik Viral di Kos - koleksidrpinguin.com"), "jilbab-cantik-viral-kos");
  assert.equal(slugifyTitle("Tante Montok (Koleksi Dr. Pinguin Viral)"), "tante-montok");
  assert.equal(slugifyTitle("Ngentot_Istri_Tetangga - MSB"), "ngentot-istri-tetangga");
  assert.equal(slugifyTitle("Café Ñoño!!  -- Hot"), "cafe-nono-hot");
  assert.equal(slugifyTitle("The Best of 2024"), "best-2024");
});

test("slug: truncated on a word boundary, max 64 chars, no stray dashes", () => {
  const s = slugifyTitle("ABG SMA Mahasiswi Bandung & Pacar Ngewe di Hotel Murah Banget Part 2 Full Durasi Lengkap HD");
  assert.ok(s.length <= 64, s);
  assert.match(s, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(!s.endsWith("-"));
});

test("slug: none for placeholder Videy titles, non-Latin or digit-only titles", () => {
  assert.equal(watchSlug("Koleksi Videy #0123"), "");
  assert.equal(watchSlug("Bokep Videy Indo 0786 - koleksidrpinguin.com"), "");
  assert.equal(watchSlug("Link Videy Viral Hari Ini 12"), "");
  assert.equal(watchSlug("日本語のタイトル"), "");
  assert.equal(watchSlug("12345"), "");
  assert.equal(watchSlug(""), "");
  assert.equal(watchPath("AbC123", "Koleksi Videy #7"), "/watch/AbC123");
  assert.equal(watchPath("AbC123", "Jilbab Cantik"), "/watch/AbC123/jilbab-cantik");
});

test("watchLink: slugged route only when the title gives a slug", () => {
  assert.deepEqual(watchLink("x1y2z3", "Jilbab Cantik"), { to: "/watch/$id/$slug", params: { id: "x1y2z3", slug: "jilbab-cantik" } });
  assert.deepEqual(watchLink("x1y2z3", "Koleksi Videy #1"), { to: "/watch/$id", params: { id: "x1y2z3" } });
});

test("parseWatchPath: id stays the first segment in every language", () => {
  assert.deepEqual(parseWatchPath("/watch/abc123/foo-bar"), { id: "abc123", slug: "foo-bar" });
  assert.deepEqual(parseWatchPath("/ms/watch/abc123/foo-bar?utm_source=x"), { id: "abc123", slug: "foo-bar" });
  assert.deepEqual(parseWatchPath("/en/watch/abc123"), { id: "abc123", slug: null });
  assert.equal(parseWatchPath("/kategori/jav"), null);
});

test("canonical slug URL localizes to /ms and /en; hreflang family keeps the slug", () => {
  const p = "/watch/abc123/jilbab-cantik";
  assert.equal(localizedPath(p, "id"), p);
  assert.equal(localizedPath(p, "ms"), "/ms" + p);
  assert.equal(localizedPath(p, "en"), "/en" + p);
  assert.deepEqual(languageFamily("/en" + p), { ms: "/ms" + p, id: p, en: "/en" + p });
});

const live = (slug: string) => ({ targetHidden: false, main: null, slug });

test("301: bare /watch/<id> → canonical slug URL, query kept", () => {
  assert.deepEqual(decideWatchPlaceholder("/watch/abc123", "GET", "?utm_source=tg", live("jilbab-cantik")), {
    type: "redirect",
    status: 301,
    location: "https://koleksidrpinguin.com/watch/abc123/jilbab-cantik?utm_source=tg",
  });
});

test("301: stale slug → current slug; canonical slug → no redirect", () => {
  const d = decideWatchPlaceholder("/watch/abc123/old-title", "GET", "", live("new-title"));
  assert.equal(d.type, "redirect");
  assert.equal(d.type === "redirect" && d.location, "https://koleksidrpinguin.com/watch/abc123/new-title");
  assert.deepEqual(decideWatchPlaceholder("/watch/abc123/new-title", "GET", "", live("new-title")), { type: "next" });
});

test("placeholder (noindex) Videy keeps /watch/<id>; any slug on it 301s back", () => {
  assert.deepEqual(decideWatchPlaceholder("/watch/abc123", "GET", "", live("")), { type: "next" });
  const d = decideWatchPlaceholder("/watch/abc123/anything", "GET", "", live(""));
  assert.equal(d.type === "redirect" && d.location, "https://koleksidrpinguin.com/watch/abc123");
  // PR #374 rule unchanged: placeholder-titled Videy without description stays thin (noindex).
  assert.equal(isThinVideyPage({ id: "zzzzzz", title: "Koleksi Videy #0123", videy: true }), true);
});

test("unknown or hidden id: no redirect (the page renders its 404)", () => {
  assert.deepEqual(decideWatchPlaceholder("/watch/nope12/some-slug", "GET", "", { targetHidden: false, main: null }), { type: "next" });
  assert.deepEqual(decideWatchPlaceholder("/watch/nope12", "GET", "", null), { type: "next" });
  assert.deepEqual(decideWatchPlaceholder("/watch/abc123/x", "GET", "", { targetHidden: true, main: null, slug: "x" }), { type: "next" });
});

test("merged copy → main page at its canonical slug", () => {
  const d = decideWatchPlaceholder("/watch/copy12", "GET", "", { targetHidden: false, main: "main12", slug: "judul-utama" });
  assert.equal(d.type === "redirect" && d.location, "https://koleksidrpinguin.com/watch/main12/judul-utama");
});

test("/v/<id> 301s straight to the canonical slugged watch URL", () => {
  assert.deepEqual(decideWatchPlaceholder("/v/abc123", "GET", "", live("jilbab-cantik")), {
    type: "redirect",
    status: 301,
    location: "https://koleksidrpinguin.com/watch/abc123/jilbab-cantik",
  });
  // Placeholder titles keep the bare /watch/<id> URL, still one hop.
  assert.deepEqual(decideWatchPlaceholder("/v/abc123", "GET", "", live("")), {
    type: "redirect",
    status: 301,
    location: "https://koleksidrpinguin.com/watch/abc123",
  });
});

test("Telegram batch: titled videos only, slug links, access note, split by 10", () => {
  const vids = [
    ...Array.from({ length: 12 }, (_, i) => ({ id: "id" + i + "abc", title: "Jilbab Cantik " + (i + 1) })),
    { id: "vy0001", title: "Koleksi Videy #0001" },
    { id: "hidden1", title: "Hidden One", hidden: true },
  ];
  const list = announceable(vids);
  assert.equal(list.length, 12);
  const posts = channelBatchPosts(list);
  assert.deepEqual(posts.map((p) => p.count), [10, 2]);
  assert.match(posts[0].text, /^Update koleksidrpinguin\.com · 10 video baru\n\n1\. Jilbab Cantik 1\nhttps:\/\/koleksidrpinguin\.com\/watch\/id0abc\/jilbab-cantik-1\?utm_source=telegram/);
  assert.ok(posts.every((p) => p.text.endsWith(ACCESS_NOTE)));
  assert.ok(posts.every((p) => p.text.length < 4096));
  assert.ok(!posts.some((p) => p.text.includes("vy0001")));
});
