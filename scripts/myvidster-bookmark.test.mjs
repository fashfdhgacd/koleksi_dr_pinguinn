import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONTENT_META_HETERO, DEFAULT_CHANNEL_ID, DEFAULT_USER_ID, MAX_PER_RUN, PRIVATE_ADULT,
  bookmarkedIdsFromState, bookmarkedIdsFromVideos, buildBookmark, catalogWatchId, pickNext,
  resolveChannelId, resolveUserId, skipReason, tagsOf, thumbnailOf, watchUrl,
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

test("watchUrl is the canonical /watch page with no UTM and no /en", () => {
  assert.equal(watchUrl("Ab_1"), "https://koleksidrpinguin.com/watch/Ab_1");
  assert.equal(watchUrl("lu-abc/def"), "https://koleksidrpinguin.com/watch/lu-abc%2Fdef");
  assert.ok(!watchUrl("Ab_1").includes("utm_"));
  assert.ok(!watchUrl("Ab_1").includes("/en/"));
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
  assert.equal(body.url, "https://koleksidrpinguin.com/watch/abc123");
  assert.equal(body.title, "Cici Cantik Jago Nyepong - koleksidrpinguin.com");
  assert.equal(body.thumbnail, "https://cdn.example.com/abc123.jpg");
  assert.equal(body.tags, "lainnya indo");
  assert.ok(!body.url.includes("SECRET"));
  assert.ok(!body.url.includes("utm_"));
});
