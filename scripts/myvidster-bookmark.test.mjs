import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONTENT_META_HETERO, DEFAULT_CHANNEL_ID, DEFAULT_USER_ID, MAX_PER_RUN, PRIVATE_ADULT,
  isTerminalBookmarkConflict, bookmarkedIdsFromState, bookmarkedIdsFromVideos, buildBookmark, catalogWatchId, categoryOf,
  compareWithinCategory, isIndoAv, pickNext, resolveChannelId, resolveUserId, skipReason,
  startIndexFor, tagsOf, thumbnailOf, watchUrl, cleanTitle, discoveryTags,
} from "./lib/myvidster-bookmark-lib.mjs";

const ok = (over = {}) => ({
  id: "abc123",
  title: "Cici Cantik Jago Nyepong - koleksidrpinguin.com",
  category: "lainnya",
  tags: ["indo", "lainnya"],
  date: "2026-12-01",
  updated_at: "2026-12-01T08:00:00.000Z",
  poster: "https://cdn.example.com/abc123.jpg",
  ...over,
});

test("watchUrl is the English /en/watch page with no UTM", () => {
  assert.equal(watchUrl("Ab_1"), "https://koleksidrpinguin.com/en/watch/Ab_1");
  assert.equal(watchUrl("lu-abc/def"), "https://koleksidrpinguin.com/en/watch/lu-abc%2Fdef");
  assert.ok(!watchUrl("Ab_1").includes("utm_"));
});

test("cleanTitle shows a repeated leading code once; discoveryTags adds English words", () => {
  assert.equal(cleanTitle("DVAJ 746 DVAJ 746 Obsesi Budak Birahi - koleksidrpinguin.com"), "DVAJ 746 Obsesi Budak Birahi - koleksidrpinguin.com");
  assert.equal(cleanTitle("Cici  Cantik   Nyepong"), "Cici Cantik Nyepong");
  assert.equal(cleanTitle("Ahh Ahh seru"), "Ahh Ahh seru");
  assert.equal(discoveryTags({ category: "jav", tags: ["jav", "ssis"] }), "jav ssis asian japanese");
  assert.equal(discoveryTags({ category: "lainnya" }), "lainnya asian amateur");
});

test("catalogWatchId reads koleksidrpinguin.com watch URLs, including ?v=13", () => {
  assert.equal(catalogWatchId("https://koleksidrpinguin.com/watch/mpK0Bsi3wbjK?v=13"), "mpK0Bsi3wbjK");
  assert.equal(catalogWatchId("https://www.koleksidrpinguin.com/watch/mpK0Bsi3wbjK"), "mpK0Bsi3wbjK");
  assert.equal(catalogWatchId("http://koleksidrpinguin.com/en/watch/mpK0Bsi3wbjK#x"), "mpK0Bsi3wbjK");
  assert.equal(catalogWatchId("https://videyy.icu/watch/0pdGGJi5bj9s?v=13"), "");
  assert.equal(catalogWatchId("https://www.myvidster.com/video/777290532"), "");
  assert.equal(catalogWatchId(""), "");
});

test("skipReason blocks hidden, locked, and title_hold like the sitemap/Bluesky poster", () => {
  assert.equal(skipReason(ok()), "");
  assert.equal(skipReason(ok({ hidden: true })), "hidden");
  assert.equal(skipReason(ok({ hidden_reason: "bot-flag" })), "hidden");
  assert.equal(skipReason(ok({ title_hold: "x" })), "title_hold");
  assert.equal(skipReason(ok({ locked: true })), "locked");
  assert.equal(skipReason({ title: "no id" }), "no id");
});

test("thumbnailOf prefers a real https poster and falls back to latest-posters.json", () => {
  assert.equal(thumbnailOf(ok()), "https://cdn.example.com/abc123.jpg");
  assert.equal(thumbnailOf(ok({ poster: "", thumbnail: "https://img.example/t.jpg" })), "https://img.example/t.jpg");
  assert.equal(thumbnailOf(ok({ poster: "", thumbnail: "", thumb: "" }), { abc123: "https://posters.example/abc123.jpg" }), "https://posters.example/abc123.jpg");
  assert.equal(thumbnailOf(ok({ poster: "//cdn.example.com/x.jpg" })), "https://cdn.example.com/x.jpg");
  assert.equal(thumbnailOf(ok({ poster: "", thumbnail: "" }), {}), "");
  assert.equal(thumbnailOf(ok({ poster: "/relative.jpg" })), "");
});

test("tagsOf uses category plus unique catalog tags", () => {
  assert.equal(tagsOf(ok()), "lainnya indo");
  assert.equal(tagsOf(ok({ category: "videy", tags: ["videy", "telegram"] })), "videy telegram");
  assert.equal(tagsOf(ok({ category: "", tags: "" })), "");
});

test("pickNext: newest first, live in sitemap, not hidden/locked, not already bookmarked, max 10", () => {
  const items = [
    ok({ id: "hidden1", title: "baru tapi hidden", hidden: true, updated_at: "2026-12-01T09:00:00.000Z" }),
    ok({ id: "new1", title: "paling baru", updated_at: "2026-12-01T08:05:00.000Z" }),
    ok({ id: "notlive", title: "tidak di sitemap", updated_at: "2026-12-01T08:04:00.000Z" }),
    ok({ id: "done", title: "sudah ada", updated_at: "2026-12-01T08:03:00.000Z" }),
    ok({ id: "locked1", title: "terkunci", locked: true, updated_at: "2026-12-01T08:02:00.000Z" }),
    ok({ id: "good", title: "lolos", updated_at: "2026-12-01T08:01:00.000Z" }),
    ok({ id: "old", title: "lebih lama", updated_at: "2026-11-01T00:00:00.000Z" }),
  ];
  const live = new Set(["hidden1", "new1", "done", "locked1", "good", "old"]);
  const booked = new Set(["done"]);
  const { items: picked, skipped } = pickNext(items, live, booked, { limit: 10 });
  assert.deepEqual(picked.map((x) => x.id), ["new1", "good", "old"]);
  assert.ok(skipped.some(([id, why]) => id === "notlive" && why.includes("sitemap")));
  assert.ok(skipped.some(([id, why]) => id === "hidden1" && why === "hidden"));
  assert.ok(skipped.some(([id, why]) => id === "locked1" && why === "locked"));
  assert.equal(MAX_PER_RUN, 10);
});

test("pickNext caps at the per-run limit and dedupes state + remote ids", () => {
  const items = Array.from({ length: 15 }, (_, i) => ok({
    id: `v${String(i).padStart(2, "0")}`,
    updated_at: `2026-12-01T08:${String(59 - i).padStart(2, "0")}:00.000Z`,
  }));
  const live = new Set(items.map((x) => x.id));
  const remote = bookmarkedIdsFromVideos([
    { type_url: "https://koleksidrpinguin.com/watch/v00?v=13" },
    { type_url: "https://videyy.icu/watch/ignore" },
  ]);
  const state = bookmarkedIdsFromState({ bookmarked: [{ id: "v01" }, "v02"] });
  const booked = new Set([...remote, ...state]);
  const { items: picked } = pickNext(items, live, booked, { limit: MAX_PER_RUN });
  assert.equal(picked.length, 10);
  assert.deepEqual(picked.map((x) => x.id), ["v03", "v04", "v05", "v06", "v07", "v08", "v09", "v10", "v11", "v12"]);
});

test("resolveChannelId prefers env, else the most common koleksi channel, else the default", () => {
  const videos = [
    { channel_id: 4929640, type_url: "https://koleksidrpinguin.com/watch/a" },
    { channel_id: 4928921, type_url: "https://koleksidrpinguin.com/watch/b" },
    { channel_id: 4928921, type_url: "https://koleksidrpinguin.com/watch/c" },
    { channel_id: 111, type_url: "https://videyy.icu/watch/x" },
  ];
  assert.equal(resolveChannelId(videos, "555"), 555);
  assert.equal(resolveChannelId(videos, ""), 4928921);
  assert.equal(resolveChannelId([], ""), DEFAULT_CHANNEL_ID);
  assert.equal(resolveUserId("", 5341430), DEFAULT_USER_ID);
  assert.equal(resolveUserId("99", 5341430), 99);
});

test("buildBookmark: adult public, hetero flag, canonical url, real thumb, no token leak in url", () => {
  const body = buildBookmark(ok(), { userId: DEFAULT_USER_ID, token: "SECRET", channelId: DEFAULT_CHANNEL_ID });
  assert.equal(body.user_id, 5341430);
  assert.equal(body.token, "SECRET");
  assert.equal(body.channel_id, 4928921);
  assert.equal(body.private, PRIVATE_ADULT);
  assert.equal(body.content_meta, CONTENT_META_HETERO);
  assert.equal(body.url, "https://koleksidrpinguin.com/en/watch/abc123");
  assert.equal(body.title, "Cici Cantik Jago Nyepong - koleksidrpinguin.com");
  assert.equal(body.thumbnail, "https://cdn.example.com/abc123.jpg");
  assert.equal(body.tags, "lainnya indo asian amateur");
  assert.ok(!body.url.includes("SECRET"));
  assert.ok(!body.url.includes("utm_"));
});

test("isIndoAv and categoryOf use source/embed and stored category", () => {
  assert.equal(isIndoAv(ok({ source: "IndoAV" })), true);
  assert.equal(isIndoAv(ok({ embed: "https://tv1.indoav.app/e/abc" })), true);
  assert.equal(isIndoAv(ok({ source: "Videy" })), false);
  assert.equal(categoryOf(ok({ category: "ai-plus" })), "ai-plus");
  assert.equal(categoryOf(ok({ category: "" })), "lainnya");
  assert.equal(categoryOf(ok({ ownerCategory: "jav", category: "bokep" })), "jav");
});

test("compareWithinCategory prefers IndoAV, then newest", () => {
  const a = ok({ id: "old-indo", source: "IndoAV", updated_at: "2026-11-01T00:00:00.000Z" });
  const b = ok({ id: "new-videy", source: "Videy", updated_at: "2026-12-01T00:00:00.000Z" });
  const c = ok({ id: "new-indo", source: "IndoAV", updated_at: "2026-12-01T00:00:00.000Z" });
  assert.ok(compareWithinCategory(a, b) < 0);
  assert.ok(compareWithinCategory(c, a) < 0);
  assert.ok(compareWithinCategory(c, b) < 0);
});

test("pickNext interleaves categories, IndoAV first within a category, newest first", () => {
  const items = [
    ok({ id: "v-new", category: "videy", source: "Videy", updated_at: "2026-12-01T12:00:00.000Z" }),
    ok({ id: "bokep-user", category: "bokep", source: "Userbokep", updated_at: "2026-12-01T11:00:00.000Z" }),
    ok({ id: "bokep-indo-old", category: "bokep", source: "IndoAV", updated_at: "2026-11-01T00:00:00.000Z" }),
    ok({ id: "bokep-indo-new", category: "bokep", source: "IndoAV", updated_at: "2026-12-01T10:00:00.000Z" }),
    ok({ id: "ai-new", category: "ai-plus", source: "Streamtape", updated_at: "2026-12-01T09:00:00.000Z" }),
    ok({ id: "jav-new", category: "jav", source: "Putarin", updated_at: "2026-12-01T08:00:00.000Z" }),
    ok({ id: "hidden-bokep", category: "bokep", source: "IndoAV", hidden: true, updated_at: "2026-12-01T13:00:00.000Z" }),
  ];
  const live = new Set(items.map((x) => x.id));
  const { items: picked, categories } = pickNext(items, live, new Set(), { limit: 10, startCategory: "jav" });
  // site order from jav: jav, ai-plus, videy, bokep
  assert.deepEqual(categories, ["jav", "ai-plus", "videy", "bokep"]);
  // first pass: jav-new, ai-new, v-new, bokep-indo-new (IndoAV before UserBokep)
  // second: bokep-indo-old, bokep-user
  assert.deepEqual(picked.map((x) => x.id), [
    "jav-new", "ai-new", "v-new", "bokep-indo-new", "bokep-indo-old", "bokep-user",
  ]);
});

test("pickNext rotates the starting category and fills shortfall from categories with stock", () => {
  const items = [
    ok({ id: "j1", category: "jav", source: "Putarin", updated_at: "2026-12-01T08:00:00.000Z" }),
    ok({ id: "a1", category: "ai-plus", source: "Streamtape", updated_at: "2026-12-01T08:00:00.000Z" }),
    ok({ id: "a2", category: "ai-plus", source: "Streamtape", updated_at: "2026-12-01T07:00:00.000Z" }),
    ok({ id: "a3", category: "ai-plus", source: "Streamtape", updated_at: "2026-12-01T06:00:00.000Z" }),
  ];
  const live = new Set(items.map((x) => x.id));
  const first = pickNext(items, live, new Set(), { limit: 3, startCategory: "jav" });
  // jav, ai-plus, then shortfall from ai-plus
  assert.deepEqual(first.items.map((x) => x.id), ["j1", "a1", "a2"]);
  assert.equal(first.nextStartCategory, "ai-plus");
  const second = pickNext(items, live, new Set(first.items.map((x) => x.id)), { limit: 3, startCategory: first.nextStartCategory });
  assert.deepEqual(second.items.map((x) => x.id), ["a3"]);
  assert.equal(startIndexFor(["jav", "ai-plus"], "viral"), 0);
  assert.equal(startIndexFor(["jav", "ai-plus", "bokep"], "lainnya"), 2);
});


test("only permanent bookmark conflicts are excluded on later runs", () => {
  for (const code of ["BOOKMARK_ALREADY_EXISTS", "BOOKMARK_RESTORE_UNAVAILABLE"]) {
    assert.equal(isTerminalBookmarkConflict(409, code), true);
    for (const status of [401, 403, 429, 503]) assert.equal(isTerminalBookmarkConflict(status, code), false);
  }
  assert.equal(isTerminalBookmarkConflict(409, "TEMPORARY"), false);
  const saved = JSON.stringify({ bookmarked: [], conflictIds: ["abc123"] });
  const ids = bookmarkedIdsFromState(JSON.parse(saved));
  assert.deepEqual(pickNext([ok()], new Set(["abc123"]), ids, { limit: 10 }).items, []);
  assert.equal(pickNext([ok()], new Set(["abc123"]), new Set(), { limit: 10 }).items.length, 1);
});
