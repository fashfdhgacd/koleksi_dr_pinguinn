import { enqueuePanelGroup, readFlushGroups } from "../bot/videy-queue.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCaption, fallbackTitle, linksWithCaptions, parseTelegramPage, utcDayStart, videyIdFromUrl, videqWrapperIds, videyIdFromVideqPlayer } from "./core.js";
import { VIDEY_ANTREAN, clampDailyCap, runAllowance, rotateSources, sourceBudgets, sourceGroup } from "./config.js";
import { parseBskySearch, parseLemmySearch, parseMastoStatuses, parseNostrEvents, parseNostrWineSearch } from "./sources.js";
import { dropReason, gayHit, hasAdultSignal, handleLooksGay, isGayItem, isBotGayRejectReason } from "./content-filter.js";
import { dispatchVideyCollector } from "./dispatch.ts";
import {
  APPROVE_CHUNK,
  approveDecision,
  approveReasonId,
  chunkItems,
  displayTitle,
  isFallbackTitle,
  gayAllowance,
  isRealCaption,
  pickForQuota,
  preferCaptionedPost,
  telegramCursors,
  shouldMarkMati,
  workerHint,
} from "./decide.js";

const WRAP = VIDEY_ANTREAN.idWrapperHosts;

test("the owner dispatch uses Worker-compatible redirects and accepts only HTTP 204", async (t) => {
  const previousEnv = globalThis.__env__;
  globalThis.__env__ = { GH_TOKEN: "test-token" };
  t.after(() => {
    if (previousEnv === undefined) delete globalThis.__env__;
    else globalThis.__env__ = previousEnv;
  });
  const manualRun = "00000000-0000-4000-8000-000000000001";
  let status = 204;
  const fetchMock = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn/dispatches");
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, "Bearer test-token");
    assert.equal(init.redirect, "manual");
    assert.deepEqual(JSON.parse(init.body), {
      event_type: "videy-collector-owner",
      client_payload: { manual_run: manualRun },
    });
    return new Response(null, { status });
  });
  assert.deepEqual(await dispatchVideyCollector(manualRun), { ok: true });

  status = 302;
  assert.deepEqual(await dispatchVideyCollector(manualRun), { ok: false, error: "github_dispatch_failed", status });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("videy ids from every supported link shape, casing kept", () => {
  assert.equal(videyIdFromUrl("https://videy.co/v/?id=AbCdEfGh1"), "AbCdEfGh1");
  assert.equal(videyIdFromUrl("http://videy.co/v?id=AbCdEfGh2"), "AbCdEfGh2");
  assert.equal(videyIdFromUrl("https://cdn2.videy.co/AbCdEfGh1.mp4"), "AbCdEfGh1");
  assert.equal(videyIdFromUrl("https://providey.pages.dev/CkfYJxfZ1", WRAP), "CkfYJxfZ1");
  assert.equal(videyIdFromUrl("https://providey.pages.dev/CkfYJxfZ1"), "");
  assert.equal(videyIdFromUrl("https://cdn.videy.it/v/ODRcstwr"), "");
  assert.equal(videyIdFromUrl("https://videy.co/v/?id=short1"), "");
  assert.equal(videyIdFromUrl("https://evil.example/?id=AbCdEfGh1"), "");
});

test("caption per link: text before each link, whole caption for a single link", () => {
  const multi = "Cewek hijab di kos https://videy.co/v/?id=AAAAAAAA1\nPasangan mesum hotel https://videy.co/v/?id=BBBBBBBB1 https://s.shopee.co.id/x";
  assert.deepEqual(linksWithCaptions(multi), [
    { id: "AAAAAAAA1", caption: "Cewek hijab di kos" },
    { id: "BBBBBBBB1", caption: "Pasangan mesum hotel" },
  ]);
  const one = "https://videy.co/v/?id=CCCCCCCC1\nViral tante cantik banget";
  assert.deepEqual(linksWithCaptions(one), [{ id: "CCCCCCCC1", caption: "Viral tante cantik banget" }]);
  const dupes = "https://videy.co/v/?id=DDDDDDDD1 https://cdn.videy.co/DDDDDDDD1.mp4";
  assert.equal(linksWithCaptions(dupes).length, 1);
});

test("caption cleanup drops links, handles, emojis and promo lines", () => {
  assert.equal(cleanCaption("🔥🔥 Ukhti jilbab viral @admin_vip 💦"), "Ukhti jilbab viral");
  assert.equal(cleanCaption("JOIN VIP sekarang t.me/abc\nTante hot di mobil"), "Tante hot di mobil");
  assert.equal(cleanCaption("𝐓𝐚𝐧𝐭𝐞 𝐒𝐞𝐱𝐲 𝐌𝐮𝐥𝐮𝐬"), "Tante Sexy Mulus");
  assert.equal(cleanCaption("🔥"), "");
  assert.equal(cleanCaption("ok"), "");
  assert.equal(cleanCaption("videy.co/v/?id=AAAAAAAA1"), "");
  assert.equal(cleanCaption("Tante di kos videy.co/v/?id=AAAAAAAA1"), "Tante di kos");
});

test("telegram preview parsing", () => {
  const html = `
  <div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan_a/12">
  <div class="tgme_widget_message_text js-message_text" dir="auto">Mbak kos <a href="https://videy.co/v/?id=EEEEEEEE1">videy.co/v/?id=EEEE…</a></div>
  <a class="tgme_widget_message_date"><time datetime="2026-12-06T05:03:00+00:00" class="time">05:03</time></a></div></div>
  <div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan_a/11">
  <div class="tgme_widget_message_text js-message_text" dir="auto">no link here</div>
  <time datetime="2026-12-05T05:03:00+00:00"></time></div></div>`;
  const posts = parseTelegramPage(html);
  assert.deepEqual(posts.map((p) => p.post), [11, 12]);
  assert.equal(posts[1].channel, "chan_a");
  assert.equal(posts[1].at, Date.parse("2026-12-06T05:03:00Z"));
  assert.deepEqual(linksWithCaptions(posts[1].text), [{ id: "EEEEEEEE1", caption: "Mbak kos" }]);
});

test("no daily quantity cap and no waiting-queue pause; 0 still pauses the schedule", () => {
  const M = VIDEY_ANTREAN.maxPerRun;
  assert.deepEqual(runAllowance({ dailyCap: 500, todayCount: 0, pending: 0 }), { allowed: M, reason: "" });
  assert.equal(runAllowance({ dailyCap: 500, todayCount: 5000, pending: 0 }).allowed, M);
  assert.equal(runAllowance({ dailyCap: 0, todayCount: 0, pending: 0 }).reason, "paused");
  assert.equal(runAllowance({ dailyCap: 500, todayCount: 0, pending: 1000 }).allowed, M);
  assert.equal(runAllowance({ dailyCap: 500, todayCount: 0, pending: 50000 }).allowed, M);
  assert.equal(clampDailyCap(9999), 500);
  assert.equal(clampDailyCap(-3), 0);
  assert.equal(clampDailyCap("abc"), 500);
});

test("manual collector runs are not limited by the waiting queue", () => {
  const args = { dailyCap: 500, todayCount: 700, pending: 0, manual: true };
  assert.equal(runAllowance(args).allowed, VIDEY_ANTREAN.maxPerRun);
  assert.equal(runAllowance({ ...args, dailyCap: 0 }).allowed, VIDEY_ANTREAN.maxPerRun);
  assert.equal(runAllowance({ ...args, pending: 5000 }).allowed, VIDEY_ANTREAN.maxPerRun);
});

test("Telegram cursors keep posts with deferred links in both scan directions", () => {
  const read = {
    fresh: [
      { post: 101, ids: ["known"] },
      { post: 102, ids: ["queued", "deferred"] },
      { post: 103, ids: ["confirmed-dead"] },
    ],
    back: [
      { post: 79, ids: ["confirmed-dead"] },
      { post: 78, ids: ["deferred-archive"] },
      { post: 77, ids: ["known"] },
    ],
    oldestStart: 80,
  };
  const handled = new Set(["known", "queued", "confirmed-dead"]);
  assert.deepEqual(telegramCursors(read, post => post.ids.some(id => !handled.has(id)), 100), { newest: 101, oldest: 79 });
  handled.add("deferred");
  handled.add("deferred-archive");
  assert.deepEqual(telegramCursors(read, post => post.ids.some(id => !handled.has(id)), 101), { newest: 103, oldest: 77 });
});

test("an initial Telegram read keeps its first unsubmitted post reachable", () => {
  const read = { fresh: [{ post: 101 }], back: [], oldestStart: 101 };
  assert.deepEqual(telegramCursors(read, () => true, 0), { newest: 100, oldest: 101 });
});

test("fallback title and 07.00 WIB day start", () => {
  assert.equal(fallbackTitle(123), "Koleksi Videy #0123");
  // 06:59 WIB on 7 Dec still belongs to the 6 Dec (UTC) day; 07:00 WIB starts 7 Dec.
  assert.equal(utcDayStart(Date.parse("2026-12-06T23:59:00Z")), Date.parse("2026-12-06T00:00:00Z"));
  assert.equal(utcDayStart(Date.parse("2026-12-07T00:00:00Z")), Date.parse("2026-12-07T00:00:00Z"));
});

test("source group, rotation, and fair per-source budgets", () => {
  assert.equal(sourceGroup("bsky/alice.bsky.social"), "bsky");
  assert.equal(sourceGroup("reddit/nsfw"), "reddit");
  assert.equal(sourceGroup("onvidey"), "onvidey");
  const a = rotateSources(VIDEY_ANTREAN.sources, 0).map((s) => s.id);
  const b = rotateSources(VIDEY_ANTREAN.sources, 24 * 3600 * 1000).map((s) => s.id);
  assert.equal(a.length, VIDEY_ANTREAN.sources.length);
  assert.equal(a.includes("reddit"), false);
  assert.ok(VIDEY_ANTREAN.sources.some((s) => s.id === "lemmy") && VIDEY_ANTREAN.sources.some((s) => s.id === "nostr"));
  assert.equal(b[0], a[1]);
  assert.deepEqual(new Set(a), new Set(b));
  const { budget, fair, ceiling } = sourceBudgets({
    dailyCap: 500,
    todayBySource: { vidiyviral: 167, onvidey: 24, adg9233: 29, cdn_video: 17, videy_co_video: 13 },
    runAllowed: 125,
    now: 24 * 3600 * 1000,
  });
  assert.equal(fair, Math.ceil(125 / VIDEY_ANTREAN.sources.length));
  assert.equal(ceiling, 50);
  assert.equal(budget.vidiyviral, fair);
  assert.ok(budget.bsky >= 8);
  assert.ok(budget.lemmy >= 8 && budget.nostr >= 8 && budget.masto >= 0);
  assert.ok(budget.onvidey <= 40);
  assert.equal(Object.values(budget).reduce((s, n) => s + n, 0), 125);
});

test("parses Bluesky public JSON into videy ids and captions", () => {
  const bsky = parseBskySearch({
    posts: [
      {
        author: { handle: "alice.test" },
        record: { text: "Tante di kos https://videy.co/v/?id=AAAAAAAA1", createdAt: "2026-12-06T10:00:00.000Z" },
      },
      {
        author: { handle: "bob.test" },
        record: { text: "https://cdn.videy.co/BBBBBBBB1.mp4", createdAt: "2026-12-06T11:00:00.000Z" },
      },
    ],
    cursor: "abc",
  });
  assert.equal(bsky.cursor, "abc");
  assert.equal(bsky.items.length, 2);
  assert.equal(bsky.items[0].id, "AAAAAAAA1");
  assert.equal(bsky.items[0].channel, "bsky/alice.test");
  assert.equal(bsky.items[0].caption, "Tante di kos");
  assert.equal(bsky.items[1].caption, "");
});

test("Bluesky link facets: shortened or scheme-less mirror links still give the Videy id", () => {
  const bsky = parseBskySearch({
    posts: [
      {
        author: { handle: "leana.test" },
        record: {
          text: "Fun couple videil.com/K9Gn9ZP01.mp4 #nsfw",
          createdAt: "2026-12-12T01:29:38.000Z",
          facets: [{ features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://videil.com/K9Gn9ZP01.mp4" }] }],
        },
      },
      {
        author: { handle: "short.test" },
        record: {
          text: "videy.co/v/?id=ADKRCM...",
          createdAt: "2026-11-13T01:00:00.000Z",
          facets: [{ features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://videy.co/v/?id=ADKRCMyY1" }] }],
        },
      },
      {
        author: { handle: "mirror.test" },
        record: {
          text: "links",
          createdAt: "2026-01-08T01:00:00.000Z",
          facets: [
            { features: [{ uri: "https://videyaku.pages.dev/?id=F6SHWvFc1" }] },
            { features: [{ uri: "https://doodestream.com/d/EbohkQd01" }] },
            { features: [{ uri: "https://videy.doodestream.com/Z68c3kJw1" }] },
          ],
        },
      },
    ],
  });
  assert.deepEqual(bsky.items.map((i) => i.id), ["K9Gn9ZP01", "ADKRCMyY1", "F6SHWvFc1", "EbohkQd01", "Z68c3kJw1"]);
  assert.equal(bsky.items[0].channel, "bsky/leana.test");
});


test("fallback title is used instead of the raw videy id", () => {
  assert.equal(isFallbackTitle("Bokep Videy Indo 0216"), true);
  assert.equal(isFallbackTitle("Koleksi Videy #0216"), true);
  assert.equal(isFallbackTitle("Tante di kos"), false);
  assert.equal(isRealCaption("Tante di kos", "e3L51aGL1"), true);
  assert.equal(isRealCaption("e3L51aGL1", "e3L51aGL1"), false);
  assert.equal(isRealCaption("Bokep Videy Indo 0216", "e3L51aGL1"), false);
  assert.equal(isRealCaption("Koleksi Videy 0216", "e3L51aGL1"), false);
  assert.equal(isRealCaption("", "e3L51aGL1"), false);
  assert.equal(displayTitle("e3L51aGL1", "e3L51aGL1", 216), "Koleksi Videy #0216");
  assert.equal(displayTitle("", "e3L51aGL1", 7), "Koleksi Videy #0007");
  assert.equal(displayTitle("Tante di kos", "e3L51aGL1", 7), "Tante di kos");
});

test("a duplicate can provide a usable caption for the same exact Videy ID", () => {
  const bare = { id: "AbCdEfGh1", caption: "" };
  const titled = { id: bare.id, caption: "Sesi karaoke di Bandung" };
  assert.equal(preferCaptionedPost(bare, titled), true);
  assert.equal(preferCaptionedPost({ ...titled, useCaption: false }, titled), true);
  assert.equal(preferCaptionedPost(titled, { ...titled, caption: "Sesi karaoke" }), false);
  assert.equal(preferCaptionedPost(bare, { ...titled, useCaption: false }), false);
  assert.equal(preferCaptionedPost(bare, { ...titled, id: bare.id.toLowerCase() }), false);
  assert.equal(preferCaptionedPost(bare, { ...titled, caption: "Koleksi Videy #0216" }), false);
});

test("Worker-only 404 or timeout is never enough to mark Mati (false-dead)", () => {
  assert.equal(workerHint("dead"), "unverified");
  assert.equal(workerHint("unknown"), "unverified");
  assert.equal(workerHint("alive"), "alive");
  assert.equal(shouldMarkMati({ worker: "dead" }), false);
  assert.equal(shouldMarkMati({ worker: "dead", collectorHttp: "dead" }), false);
  assert.equal(shouldMarkMati({ worker: "dead", collectorHttp: "unknown", ffmpeg: "fail" }), false);
  // Two independent collector checks (HTTP + ffmpeg) may mark dead.
  assert.equal(shouldMarkMati({ collectorHttp: "dead", ffmpeg: "fail" }), true);
  // A frame that actually decoded in the owner's browser is proof of life.
  assert.equal(shouldMarkMati({ browser: "ok", collectorHttp: "dead", ffmpeg: "fail", worker: "dead" }), false);
  // A panel frame that errors can mark Mati.
  assert.equal(shouldMarkMati({ browser: "fail" }), true);
});

test("bulk approval keeps selections in order across bounded requests", () => {
  assert.equal(APPROVE_CHUNK, 25);
  for (const count of [50, 53, 100, 250, 350, 500]) {
    const ids = Array.from({ length: count }, (_, i) => `id${i}`);
    const chunks = chunkItems(ids);
    assert.equal(chunks.length, Math.ceil(count / 25));
    assert.deepEqual(chunks.flat(), ids);
    assert.ok(chunks.every(chunk => chunk.length <= 25));
  }
  // A timed-out or unverified chunk is a retry, not a hard fail / not Mati.
  assert.equal(approveReasonId("retry"), "Belum bisa dipastikan, coba lagi");
  assert.equal(approveReasonId("mati"), "Mati");
  assert.equal(approveReasonId("exists"), "Sudah ada di katalog");
  assert.equal(approveReasonId("ok"), "Masuk katalog");
  const failed = chunkItems(Array.from({length: 53}, (_, i) => i)).slice(1).flat();
  assert.equal(failed.length, 28);
  assert.equal(chunkItems(failed).length, 2);
});

test("350 panel approvals take 14 queue writes and flush alongside older keys", async () => {
  const store = new Map();
  /** @type {import("../bot/videy-queue.js").Writer & {get:(k:string) => Promise<string|null>}} */
  const kv = {
    optionalKvPut: async (k, v) => store.set(k, v),
    optionalKvGet: async k => store.get(k),
    get: async k => store.get(k),
  };
  const items = Array.from({length: 350}, (_, i) => ({ record: { id: String(i), hidden: i === 0 }, title: String(i) }));
  for (const chunk of chunkItems(items)) assert.ok(await enqueuePanelGroup(kv, "feed", chunk, 0));
  assert.equal(store.size, 14);
  store.set("legacy", JSON.stringify({fileName: "feed", record: {id: "old"}, chatId: 12}));
  store.set("bad", JSON.stringify({items: [items[0], {}]}));
  const { count, byFile } = await readFlushGroups(kv, store.keys(), 500);
  assert.equal(count, 351);
  assert.deepEqual(byFile.get("feed").slice(0, 350).map(/** @param {{record:unknown}} x */ x => x.record), items.map(x => x.record));
  assert.equal(byFile.get("feed").at(-1).chatId, 12);
  assert.equal((await readFlushGroups(kv, store.keys(), 49)).count, 25);
  assert.equal(await enqueuePanelGroup({...kv, optionalKvGet: async () => null}, "feed", items.slice(0, 2), 0), false);
});

test("approve is idempotent: already in the catalog or a second click does not duplicate", () => {
  assert.equal(approveDecision({ inQueue: true, inCatalog: false }), "upload");
  assert.equal(approveDecision({ inQueue: true, inCatalog: true, seenStatus: "queued" }), "exists");
  assert.equal(approveDecision({ inQueue: false, inCatalog: true, seenStatus: "approved" }), "exists");
  assert.equal(approveDecision({ inQueue: false, inCatalog: false, seenStatus: "approved" }), "republish");
  assert.equal(approveDecision({ inQueue: false, inCatalog: false, seenStatus: "rejected" }), "rejected");
  assert.equal(approveDecision({ inQueue: false, inCatalog: false }), "missing");
  // Double-click: first call uploaded, second sees it in the catalog.
  assert.equal(approveDecision({ inQueue: false, inCatalog: true, seenStatus: "approved" }), "exists");
});

test("captioned posts fill the daily quota first, across every source", () => {
  const items = [
    { id: "AAAAAAAA1", caption: "", source: "onvidey" },
    { id: "BBBBBBBB1", caption: "Tante di kos", source: "onvidey" },
    { id: "CCCCCCCC1", caption: "", source: "bsky" },
    { id: "DDDDDDDD1", caption: "Pasangan mesum hotel", source: "reddit" },
    { id: "EEEEEEEE1", caption: "", source: "vidiyviral" },
    { id: "FFFFFFFF1", caption: "Cewek hijab viral", source: "vidiyviral" },
  ];
  const picked = pickForQuota(items, {
    allowance: 3,
    budget: { onvidey: 2, bsky: 2, reddit: 2, vidiyviral: 2 },
    order: ["onvidey", "vidiyviral", "bsky", "reddit"],
  });
  assert.deepEqual(picked.map((i) => i.id), ["BBBBBBBB1", "FFFFFFFF1", "DDDDDDDD1"]);
  // Only after captioned ones are taken do caption-less links get a seat.
  const rest = pickForQuota(items, {
    allowance: 5,
    budget: { onvidey: 2, bsky: 2, reddit: 2, vidiyviral: 2 },
    order: ["onvidey", "vidiyviral", "bsky", "reddit"],
  });
  assert.deepEqual(rest.map((i) => i.id), ["BBBBBBBB1", "FFFFFFFF1", "DDDDDDDD1", "AAAAAAAA1", "EEEEEEEE1"]);
});

test("leftover honors the daily ceiling, then fills leftover cap if no other source has items", () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ id: `AAAAAAA${i}1`.slice(0, 9), caption: "Judul yang bagus sekali", source: "a" }));
  const picked = pickForQuota(items, { allowance: 10, budget: { a: 2, b: 0 }, order: ["a", "b"], ceilingLeft: { a: 4 } });
  // Ceiling would have stopped at 4; the final pass finishes the run so the daily cap is not wasted.
  assert.equal(picked.length, 10);
});

test("when only over-ceiling sources still have links, the rest of the run is split between them", () => {
  let n = 0;
  const many = (source, count) =>
    Array.from({ length: count }, () => {
      n += 1;
      return { id: `${n.toString(36).padStart(8, "a")}1`, caption: "", source };
    });
  // Same shape as 7 Dec 2026 after 375/500: onvidey and vidiyviral already at/near the 200 ceiling,
  // other sources dry, 125 run allowance still left. Must fill all 125, not stop at 26.
  const items = [...many("onvidey", 80), ...many("vidiyviral", 80)];
  const picked = pickForQuota(items, {
    allowance: 125,
    budget: { onvidey: 0, vidiyviral: 0 },
    order: ["onvidey", "vidiyviral"],
    ceilingLeft: { onvidey: 25, vidiyviral: 1 },
  });
  assert.equal(picked.length, 125);
  const count = {};
  for (const i of picked) count[i.source] = (count[i.source] || 0) + 1;
  assert.equal(count.onvidey, 75); // 25 under the ceiling + 50 of the remaining 99
  assert.equal(count.vidiyviral, 50); // 1 under the ceiling + 49 of the remaining 99
});

test("one run can select every unique link up to the waiting queue room", () => {
  const { allowed } = runAllowance({ dailyCap: 500, todayCount: 0, pending: 0 });
  const { budget, order, ceiling } = sourceBudgets({ dailyCap: 500, todayBySource: {}, runAllowed: allowed, now: 0 });
  const items = Array.from({ length: 520 }, (_, i) => ({
    id: `${i.toString(36).padStart(8, "x")}1`,
    caption: "",
    source: i < 490 ? "vidiyviral" : "onvidey",
  }));
  const picked = pickForQuota(items, {
    allowance: allowed,
    budget,
    order,
    ceilingLeft: { vidiyviral: ceiling, onvidey: ceiling },
  });
  assert.equal(allowed, VIDEY_ANTREAN.maxPerRun);
  assert.equal(picked.length, 520);
  assert.equal(new Set(picked.map((item) => item.id)).size, 520);
  assert.equal(picked.filter((item) => item.source === "onvidey").length, 30);
});

test("parses Lemmy search JSON and Nostr notes, titled posts keep their title", () => {
  const lemmy = {
    posts: [
      { post: { name: "Cewek hijab lagi mandi di kos", url: "https://cdn.videy.co/AbCdEfGh1.mp4", body: "", published: "2026-12-01T00:00:00Z" }, community: { name: "indo" } },
      { post: { name: "x", url: "https://example.com", body: "" }, community: { name: "indo" } },
    ],
    comments: [{ comment: { content: "cek ini https://videy.co/watch?id=ZyXwVuTs1", published: "2026-12-02T00:00:00Z" }, community: { name: "indo" } }],
  };
  const l = parseLemmySearch(lemmy, []);
  assert.deepEqual(l.items.map((i) => i.id), ["AbCdEfGh1", "ZyXwVuTs1"]);
  assert.equal(l.items[0].caption, "Cewek hijab lagi mandi di kos");
  assert.equal(l.items[0].channel, "lemmy/indo");
  assert.equal(sourceGroup(l.items[0].channel), "lemmy");
  const n = parseNostrEvents([{ content: "Pasangan nakal di hotel https://cdn.videy.co/QwErTyUi1.mp4", created_at: 1796000000, pubkey: "abcdef0123456789" }, { content: "no link" }], []);
  assert.equal(n.items.length, 1);
  assert.equal(n.items[0].id, "QwErTyUi1");
  assert.equal(sourceGroup(n.items[0].channel), "nostr");
  // Garbage in, nothing out (a failing source must not throw).
  assert.deepEqual(parseLemmySearch(null, []).items, []);
  assert.deepEqual(parseNostrEvents(/** @type {any} */ (null), []).items, []);
});

test("leftover fill is spread evenly and would have failed on the 108/125 Bluesky dump", () => {
  let n = 0;
  /** @param {string} source @param {number} count @param {string} caption */
  const many = (source, count, caption) =>
    Array.from({ length: count }, () => {
      n += 1;
      return { id: `${n.toString(36).padStart(8, "a")}1`, caption, source };
    });
  const items = [
    ...many("bsky", 4, "Judul nyata yang bagus"),
    ...many("bsky", 113, ""),
    ...many("lemmy", 1, "Cewek hijab viral nih"),
    ...many("lemmy", 2, ""),
    ...many("onvidey", 56, ""),
    ...many("vidiyviral", 198, ""),
  ];
  const budget = { bsky: 14, reddit: 14, lemmy: 14, nostr: 14, onvidey: 14, vidiyviral: 0, adg9233: 22, videy_co_video: 19, cdn_video: 14 };
  const picked = pickForQuota(items, {
    allowance: 125,
    budget,
    order: ["bsky", "reddit", "lemmy", "nostr", "onvidey", "vidiyviral", "adg9233", "videy_co_video", "cdn_video"],
    ceilingLeft: { bsky: 200, reddit: 200, lemmy: 200, nostr: 200, onvidey: 200, vidiyviral: 144, adg9233: 200, videy_co_video: 200, cdn_video: 200 },
  });
  assert.equal(picked.length, 125);
  assert.ok(picked.slice(0, 5).every((i) => isRealCaption(i.caption, i.id)));
  /** @type {Record<string, number>} */
  const count = {};
  for (const i of picked) count[i.source] = (count[i.source] || 0) + 1;
  assert.ok((count.bsky || 0) < 108, `bsky took ${count.bsky}, old leftover dumped 108 of 125`);
  assert.ok((count.vidiyviral || 0) > 0, "vidiyviral had 198 unused live items and must get leftover");
  assert.equal(count.lemmy, 3);
  // After the fair share (bsky 14, lemmy 3, onvidey 14), 94 leftover slots are split
  // one-by-one across bsky, onvidey, vidiyviral. Counts of those leftover takes differ by at most 1.
  const leftover = [count.bsky - 14, count.onvidey - 14, count.vidiyviral];
  assert.ok(leftover.every((v) => v >= 0));
  assert.ok(Math.max(...leftover) - Math.min(...leftover) <= 1);
});

test("parses Mastodon public tag JSON and Nostr HTTP search JSON", () => {
  const masto = parseMastoStatuses(
    [
      { content: '<p>Pasangan mesum hotel <a href="https://cdn.videy.co/AaBbCcDd1.mp4">x</a></p>', created_at: "2026-12-01T00:00:00Z", account: { acct: "ani@mastodon.social" } },
      { content: "<p>no link here</p>", created_at: "2026-12-01T00:00:00Z", account: { acct: "bob" } },
    ],
    [],
  );
  assert.equal(masto.items.length, 1);
  assert.equal(masto.items[0].id, "AaBbCcDd1");
  assert.equal(sourceGroup(masto.items[0].channel), "masto");
  const wine = parseNostrWineSearch({ data: [{ content: "Tante di kos https://videy.co/v/?id=ZzYyXxWw1", created_at: 1796000000, pubkey: "abcd" }], pagination: { next_url: null } }, []);
  assert.equal(wine.items.length, 1);
  assert.equal(wine.items[0].id, "ZzYyXxWw1");
  assert.deepEqual(parseMastoStatuses(null, []).items, []);
  assert.deepEqual(parseNostrWineSearch(null, []).items, []);
});

test("gay matches are tagged, not dropped, and known authors are only a hint", () => {
  assert.ok(gayHit("bokep gay indo videy"));
  assert.ok(gayHit("twink cute https://videy.co/v/?id=AAAAAAAA1"));
  assert.ok(gayHit("sesama jenis di kos"));
  assert.ok(handleLooksGay("domtopatl.bsky.social", "Dom BB Top"));
  assert.equal(isGayItem({ source: "bsky", channel: "bsky/mrincognito85.bsky.social", caption: "", title: "Bokep Videy Indo 0123" }), true);
  assert.equal(dropReason({ source: "bsky", channel: "bsky/mrincognito85.bsky.social", caption: "", title: "Bokep Videy Indo 0123" }), "");
  assert.equal(isGayItem({ source: "bsky", channel: "bsky/domtopatl.bsky.social", handle: "domtopatl.bsky.social", displayName: "Dom BB Top", caption: "" }), true);
  assert.equal(dropReason({ source: "bsky", channel: "bsky/domtopatl.bsky.social", handle: "domtopatl.bsky.social", displayName: "Dom BB Top", caption: "" }), "");
  assert.equal(isGayItem({ source: "bsky", channel: "bsky/pixoviallc.bsky.social", handle: "pixoviallc.bsky.social", displayName: "Pixovia LLC - Adult Mallu", caption: "Mallu girl hijab", title: "Mallu girl hijab" }), false);
  assert.equal(dropReason({ source: "bsky", channel: "bsky/pixoviallc.bsky.social", handle: "pixoviallc.bsky.social", displayName: "Pixovia LLC - Adult Mallu", caption: "Mallu girl hijab", title: "Mallu girl hijab" }), "");
  assert.equal(dropReason({ source: "telegram", channel: "vidiyviral", caption: "Tante di kos mesum" }), "");
  assert.equal(isGayItem({ source: "telegram", channel: "vidiyviral", caption: "Bokep gay Indo viral" }), true);
  assert.equal(dropReason({ source: "telegram", channel: "vidiyviral", caption: "Bokep gay Indo viral" }), "");
  assert.equal(gayHit("top of the morning bear market daddy issues"), "");
  assert.equal(isBotGayRejectReason("gay-author"), true);
  assert.equal(isBotGayRejectReason("sweep:gay:twink"), true);
  assert.equal(isBotGayRejectReason(""), false);
  assert.equal(isBotGayRejectReason("not-adult"), false);
});

test("Lemmy keeps only NSFW videy posts and drops news/general", () => {
  const nsfw = parseLemmySearch({
    posts: [
      {
        post: { name: "Tante di kos", url: "https://videy.co/v/?id=NnSsFfWw1", body: "", nsfw: true, published: "2026-12-01T00:00:00Z" },
        community: { name: "nsfw", nsfw: true },
      },
      {
        post: { name: "Europol predicts 2035 privacy", url: "https://videy.co/v/?id=NnEeWwSs1", body: "news article", nsfw: false, published: "2026-12-01T00:00:00Z" },
        community: { name: "worldnews", nsfw: false },
      },
    ],
  }).items;
  assert.equal(nsfw.length, 2);
  assert.equal(nsfw[0].nsfw, true);
  assert.equal(dropReason(nsfw[0]), "");
  assert.equal(dropReason(nsfw[1]), "not-nsfw");
  assert.equal(dropReason({ source: "lemmy", channel: "lemmy/news", nsfw: true, caption: "Conversing on Censorship livestream", text: "Conversing on Censorship" }), "news");
});

test("Nostr requires an adult signal besides a videy link and drops news or bare URLs", () => {
  const bare = parseNostrEvents([{ content: "https://cdn.videy.co/AaBbCcDd1.mp4", created_at: 1796000000, pubkey: "c2b42231aaaa", tags: [["content-warning", ""]] }]).items[0];
  assert.equal(dropReason(bare), "not-adult");
  const news = parseNostrEvents([{ content: "Conversing on Censorship VOD https://videy.co/v/?id=BbCcDdEe1", created_at: 1796000000, pubkey: "4ae515ecaaaa" }]).items[0];
  assert.equal(dropReason(news), "news");
  const adult = parseNostrEvents([{ content: "Bokep tante hijab https://videy.co/v/?id=CcDdEeFf1", created_at: 1796000000, pubkey: "abcdabcd", tags: [["t", "nsfw"]] }]).items[0];
  assert.equal(adult.nsfw, true);
  assert.equal(dropReason(adult), "");
  const tagged = parseNostrEvents([{ content: "https://cdn.videy.co/DdEeFfGg1.mp4", created_at: 1796000000, pubkey: "11111111", tags: [["t", "nsfw"]] }]).items[0];
  assert.equal(dropReason(tagged), "");
  assert.equal(hasAdultSignal("Bokep Videy Indo 0123"), false);
  assert.equal(dropReason({ source: "nostr", channel: "nostr/c2b42231", title: "Bokep Videy Indo 0042", caption: "" }), "not-adult");
  assert.equal(dropReason({ source: "nostr", channel: "nostr/abcdabcd", caption: "bokep gay indo", text: "bokep gay indo" }), "");
  assert.equal(isGayItem({ source: "nostr", channel: "nostr/abcdabcd", caption: "bokep gay indo", text: "bokep gay indo" }), true);
});

test("Bluesky parser keeps display name for the gay handle filter", () => {
  const bsky = parseBskySearch({
    posts: [
      {
        author: { handle: "domtopatl.bsky.social", displayName: "Dom BB Top" },
        record: { text: "https://cdn.videy.co/EeFfGgHh1.mp4", createdAt: "2026-12-06T10:00:00.000Z" },
      },
    ],
  });
  assert.equal(bsky.items[0].displayName, "Dom BB Top");
  assert.equal(isGayItem(bsky.items[0]), true);
  assert.equal(dropReason(bsky.items[0]), "");
});

test("source list drops the general-news Lemmy instance and keeps Indo Bluesky queries first", () => {
  const lemmy = VIDEY_ANTREAN.sources.find((s) => s.id === "lemmy");
  assert.ok(lemmy);
  assert.ok(!lemmy.instances.includes("discuss.tchncs.de"));
  const bsky = VIDEY_ANTREAN.sources.find((s) => s.id === "bsky");
  assert.ok(bsky.queries.some((q) => /tante|hijab|cewek|indo/i.test(q)));
  const firstIndo = bsky.queries.findIndex((q) => /tante|hijab|cewek|indo/i.test(q));
  const generic = bsky.queries.indexOf("videy.co");
  assert.ok(firstIndo >= 0 && (generic < 0 || firstIndo < generic));
});

test("gay-tagged items take at most 10% of a run and are picked last", () => {
  assert.equal(gayAllowance(500), 50);
  assert.equal(gayAllowance(125), 12);
  const normal = [];
  const gay = [];
  for (let i = 0; i < 200; i++) {
    const n = String(i).padStart(8, "0") + "1";
    normal.push({ id: "N" + n, caption: "", source: i % 2 ? "onvidey" : "vidiyviral", gay: false });
  }
  for (let i = 0; i < 80; i++) {
    const n = String(i).padStart(8, "0") + "1";
    gay.push({ id: "G" + n, caption: "bokep gay indo", source: "bsky", gay: true });
  }
  const picked = pickForQuota([...gay, ...normal], {
    allowance: 125,
    budget: { onvidey: 14, vidiyviral: 14, bsky: 14 },
    order: ["bsky", "onvidey", "vidiyviral"],
    ceilingLeft: { onvidey: 200, vidiyviral: 200, bsky: 200 },
    gayRun: 12,
    gayLeft: 50,
  });
  assert.equal(picked.length, 125);
  const gayPicked = picked.filter((i) => i.gay);
  const normalPicked = picked.filter((i) => !i.gay);
  assert.equal(gayPicked.length, 12);
  assert.equal(normalPicked.length, 113);
  assert.ok(picked.slice(0, 113).every((i) => !i.gay));
  assert.ok(picked.slice(113).every((i) => i.gay));
  const over = pickForQuota([...gay, ...normal], {
    allowance: 125,
    budget: { onvidey: 14, vidiyviral: 14, bsky: 14 },
    order: ["bsky", "onvidey", "vidiyviral"],
    ceilingLeft: { onvidey: 200, vidiyviral: 200, bsky: 200 },
    gayRun: 12,
    gayLeft: 0,
  });
  assert.equal(over.filter((i) => i.gay).length, 0);
  assert.equal(over.length, 125);
});

test("public Videy mirrors yield the same file id", async () => {
  const { videyIdFromUrl } = await import("./core.js");
  assert.equal(videyIdFromUrl("https://videil.com/K9Gn9ZP01.mp4"), "K9Gn9ZP01");
  assert.equal(videyIdFromUrl("https://videycomp.blogspot.com/?id=ZAQ5wre01"), "ZAQ5wre01");
  assert.equal(videyIdFromUrl("https://v-dey.pages.dev/?id=VzuNNDtg1"), "VzuNNDtg1");
  assert.equal(videyIdFromUrl("https://v-dey.pages.dev/?id-9Svp9Bag1"), "9Svp9Bag1");
  assert.equal(videyIdFromUrl("https://cdn2.videy.co/hOnhD6EU1.mp4?fbclid=x"), "hOnhD6EU1");
  assert.equal(videyIdFromUrl("https://videil.com/short.mp4"), "");
  assert.equal(videyIdFromUrl("https://example.com/K9Gn9ZP01.mp4"), "");
});

test("videq-l.ink wrappers expose the 7-char page id, and the player page yields the Videy file id", () => {
  const text = "Update https://videq-l.ink/v/?id=vODGwD0 https://videq-l.ink/v/?id=yO1wq3o https://videq-l.ink/v/?id=vODGwD0";
  assert.deepEqual(videqWrapperIds(text), ["vODGwD0", "yO1wq3o"]);
  assert.equal(linksWithCaptions(text, ["providey.pages.dev"]).length, 0);
  const html = 'const VIDEO_URL = "https:\\/\\/cdn2.videy.co\\/PEDmgsI71.mp4";';
  assert.equal(videyIdFromVideqPlayer(html), "PEDmgsI71");
  assert.equal(videyIdFromVideqPlayer("https://cdn.videy.co/298rDnHk1.mp4"), "298rDnHk1");
  assert.equal(videyIdFromVideqPlayer("no video"), "");
});

test("Antrean Videy UX: filter tabs (Belum Diedit / Sudah Diedit / Semua) and undo-reject contract", async () => {
  const fs = await import("node:fs");
  const storeSrc = fs.readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const routeSrc = fs.readFileSync(new URL("../../routes/api/antrean-videy.ts", import.meta.url), "utf8");
  const uiSrc = fs.readFileSync(new URL("../../components/owner-antrean-videy.tsx", import.meta.url), "utf8");

  // Store exposes QueueFilter, edited/unedited counts, queueEditedRows, and title_edited in queueInsert
  assert.ok(storeSrc.includes('QUEUE_FILTERS = ["all", "unedited", "edited"]'));
  assert.ok(storeSrc.includes("sum(coalesce(title_edited,0)) as e"));
  assert.ok(storeSrc.includes("export async function queueEditedRows"));
  assert.ok(storeSrc.includes("title_edited?: boolean"));

  // API route handles list filter, list-edited, and owner-only undo-reject preserving title_edited
  assert.ok(routeSrc.includes('if (action === "list-edited") return await ownerListEdited();'));
  assert.ok(routeSrc.includes('if (action === "undo-reject") return await ownerUndoReject(body);'));
  assert.ok(routeSrc.includes("seen.status !== \"rejected\""));
  assert.ok(routeSrc.includes("title_edited: titleEdited"));

  // UI includes Mode Fokus, filter tabs, quick-jump, speed, and 5s Urungkan toast
  assert.ok(uiSrc.includes("Mode Fokus"));
  assert.ok(uiSrc.includes("Belum Diedit"));
  assert.ok(uiSrc.includes("Sudah Diedit"));
  assert.ok(uiSrc.includes("Terbitkan Semua Sudah Diedit"));
  assert.ok(uiSrc.includes("Setujui Langsung"));
  assert.ok(uiSrc.includes("undo-reject"));
  assert.ok(uiSrc.includes("Urungkan"));
});

test("Antrean load failure: retry + stale-response guard + no false empty state; approve hint has a time budget", async () => {
  const fs = await import("node:fs");
  const routeSrc = fs.readFileSync(new URL("../../routes/api/antrean-videy.ts", import.meta.url), "utf8");
  const uiSrc = fs.readFileSync(new URL("../../components/owner-antrean-videy.tsx", import.meta.url), "utf8");

  // Client: request timeout, one retry on transient failure, sequence guard, error card instead of empty state.
  assert.ok(uiSrc.includes("AbortController"));
  assert.ok(uiSrc.includes("const CALL_TIMEOUT_MS = 25_000"));
  assert.ok(uiSrc.includes("const loadSeq = useRef(0)"));
  assert.ok(uiSrc.includes("if (seq !== loadSeq.current) return;"));
  assert.ok(uiSrc.includes("Coba Muat Ulang"));
  assert.ok(uiSrc.includes("error && !items.length && busy !== \"list\""));
  assert.ok(uiSrc.includes("const batchShown"));
  assert.ok(uiSrc.includes('await load(1, pageSize.current, "unedited")'));

  // Server: approve's CDN hint cannot hold the request for ~26 s.
  assert.ok(routeSrc.includes("const APPROVE_HINT_BUDGET_MS = 4000"));
  assert.ok(routeSrc.includes("hintWithDeadline(videyFileState(u.id), APPROVE_HINT_BUDGET_MS)"));
});

test("Antrean filter SQL: unedited/edited/all partition the queue, NULL title_edited counts as unedited", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec("create table videy_queue (id text primary key, title text not null, title_edited integer)");
  db.exec("insert into videy_queue values ('a','A',0),('b','B',1),('c','C',null),('d','D',1)");
  const n = (/** @type {string} */ where) => Number(db.prepare(`select count(*) as n from videy_queue ${where}`).get()?.n);
  const all = n("");
  const edited = n("where coalesce(title_edited,0) = 1");
  const unedited = n("where coalesce(title_edited,0) = 0");
  assert.equal(all, 4);
  assert.equal(edited, 2);
  assert.equal(unedited, 2);
  assert.equal(edited + unedited, all);
  db.close();
});

test("Antrean title save: instant optimistic save, deduped requests, synced counts, steady labels, default Belum Diedit", async () => {
  const fs = await import("node:fs");
  const uiSrc = fs.readFileSync(new URL("../../components/owner-antrean-videy.tsx", import.meta.url), "utf8");

  // Default tab on first load is "Belum Diedit".
  assert.ok(uiSrc.includes('const [filter, setFilter] = useState<QueueFilter>("unedited")'));
  assert.ok(uiSrc.includes('const filterRef = useRef<QueueFilter>("unedited")'));

  // Enter / Simpan Judul cancels the pending 600 ms autosave and advances without awaiting D1.
  const saveNext = uiSrc.slice(uiSrc.indexOf("const handleFocusSaveAndNext = useCallback("), uiSrc.indexOf("const handleFocusApprove = useCallback("));
  assert.ok(saveNext.includes("clearTimeout(timer)"));
  assert.ok(saveNext.includes("void saveTitleBackground(id)"));
  assert.ok(!saveNext.includes("await saveTitle("));
  assert.ok(saveNext.includes("markEditedNow(id, title)"));
  assert.ok(saveNext.includes("writeTitleDraft(id, typed, false)"));

  // One in-flight save-title request per video id; same text shares it.
  assert.ok(uiSrc.includes("const inflightSave = useRef"));
  assert.ok(uiSrc.includes("if (running.title === title) return running.promise;"));

  // First edit moves the tab counts immediately.
  const mark = uiSrc.slice(uiSrc.indexOf("const markEditedNow = useCallback("), uiSrc.indexOf("const saveTitle = useCallback("));
  assert.ok(mark.includes("edited: (prev.edited ?? 0) + 1"));
  assert.ok(mark.includes("unedited: Math.max(0, (prev.unedited ?? prev.pending) - 1)"));
  assert.ok(mark.includes("titleEdited: true"));

  // Background failure retries once and only then warns.
  assert.ok(uiSrc.includes("const saveTitleBackground = useCallback"));

  // Mode Fokus labels no longer morph while typing.
  assert.ok(!uiSrc.includes("Simpan Judul &amp; Lanjut"));
  assert.ok(!uiSrc.includes("Simpan & Terbitkan"));
  assert.ok(!uiSrc.includes("hasEditedCurrent"));
  assert.ok(uiSrc.includes("Simpan Judul"));
  assert.ok(uiSrc.includes("Setujui Langsung"));
});
