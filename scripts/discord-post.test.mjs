import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STATE_KEY,
  buildPayload,
  categoryFromDescription,
  formatDuration,
  isWebhookUrl,
  parseRssItems,
  planPosts,
  runDiscordPost,
} from "./lib/discord-post-lib.mjs";

// Fake webhook (not a real one): only checks the URL shape.
const FAKE_HOOK = "https://discord.com/api/webhooks/123456789/abcDEF_-xyz";

function item(id, title, extra = "") {
  return `    <item>
      <title>${title} - koleksidrpinguin.com</title>
      <link>https://koleksidrpinguin.com/watch/${id}/${id}-slug</link>
      <guid isPermaLink="true">https://koleksidrpinguin.com/watch/${id}/${id}-slug</guid>
      <pubDate>Thu, 24 Dec 2026 09:44:55 GMT</pubDate>
      <description>“${title}” bisa ditonton di kategori Indo, file dari Byse.${extra}</description>
      <enclosure url="https://koleksidrpinguin.com/og/${id}.jpg" type="image/jpeg" length="0"/>
      <media:thumbnail url="https://koleksidrpinguin.com/og/${id}.jpg"/>
    </item>`;
}
const FEED = `<?xml version="1.0"?><rss><channel>
${item("aaa111", "Video Baru Satu &amp; Dua")}
${item("bbb222", "Video Baru Dua")}
${item("ccc333", "Video Baru Tiga")}
${item("ddd444", "Video Baru Empat")}
${item("eee555", "Koleksi Videy #0123")}
</channel></rss>`;

function memKv(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
}

function fakeFetch(posts, { status = 204 } = {}) {
  return async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/rss.xml")) return new Response(FEED, { status: 200 });
    if (u.endsWith("/durations.json")) return new Response(JSON.stringify({ aaa111: 754 }), { status: 200 });
    if (u.startsWith("https://discord.com/api/webhooks/")) {
      posts.push(JSON.parse(init.body));
      return new Response(null, { status });
    }
    return new Response("nope", { status: 404 });
  };
}

describe("discord poster: parsing and payload", () => {
  it("parses RSS items with id, clean title, thumbnail and category", () => {
    const items = parseRssItems(FEED);
    assert.equal(items.length, 5);
    assert.deepEqual(items[0], {
      id: "aaa111",
      title: "Video Baru Satu & Dua",
      link: "https://koleksidrpinguin.com/watch/aaa111/aaa111-slug",
      thumb: "https://koleksidrpinguin.com/og/aaa111.jpg",
      category: "Indo",
      pubDate: "Thu, 24 Dec 2026 09:44:55 GMT",
    });
  });

  it("reads category from several synopsis templates", () => {
    assert.equal(categoryFromDescription("Halaman tonton “X”: JAV, Streamtape. Tidak perlu login."), "JAV");
    assert.equal(categoryFromDescription("Dari Byse, “X” masuk kategori Tante. Langsung play."), "Tante");
    assert.equal(categoryFromDescription("“X” ada di rak Amatir (Byse). Tonton."), "Amatir");
  });

  it("builds a clean embed with watch URL, category, duration and thumbnail", () => {
    const [first] = parseRssItems(FEED);
    const p = buildPayload(first, 754);
    const e = p.embeds[0];
    assert.equal(e.title, "Video Baru Satu & Dua");
    assert.equal(e.url, "https://koleksidrpinguin.com/watch/aaa111");
    assert.deepEqual(e.fields, [
      { name: "Kategori", value: "Indo", inline: true },
      { name: "Durasi", value: "12:34", inline: true },
    ]);
    assert.equal(e.image.url, "https://koleksidrpinguin.com/og/aaa111.jpg");
    assert.deepEqual(p.allowed_mentions, { parse: [] });
    const noDur = buildPayload({ ...first, thumb: "" }, undefined);
    assert.equal(noDur.embeds[0].fields.length, 1);
    assert.equal(noDur.embeds[0].image, undefined);
  });

  it("formats durations and validates webhook URL shape", () => {
    assert.equal(formatDuration(59), "0:59");
    assert.equal(formatDuration(3723), "1:02:03");
    assert.equal(formatDuration(0), "");
    assert.equal(isWebhookUrl(FAKE_HOOK), true);
    assert.equal(isWebhookUrl("https://example.com/api/webhooks/1/x"), false);
  });
});

describe("discord poster: planning and dedup", () => {
  it("first run posts only the newest postable video and seeds the rest", () => {
    const items = parseRssItems(FEED);
    const plan = planPosts(items, null);
    assert.equal(plan.firstRun, true);
    assert.deepEqual(plan.toPost.map((x) => x.id), ["aaa111"]);
  });

  it("later runs post at most 3 new videos, oldest first, skipping posted and placeholder titles", () => {
    const items = parseRssItems(FEED);
    const plan = planPosts(items, { seeded: true, ids: [] });
    assert.deepEqual(plan.toPost.map((x) => x.id), ["ccc333", "bbb222", "aaa111"]);
    const plan2 = planPosts(items, { seeded: true, ids: ["aaa111", "bbb222", "ccc333", "ddd444"] });
    assert.deepEqual(plan2.toPost, []);
  });

  it("never posts minor/school-themed titles", () => {
    const items = parseRssItems(`<rss><channel>${item("mmm111", "Siswi SMP bocil")}</channel></rss>`);
    assert.deepEqual(planPosts(items, { seeded: true, ids: [] }).toPost, []);
  });
});

describe("discord poster: run", () => {
  it("skips quietly when DISCORD_WEBHOOK_URL is missing", async () => {
    const posts = [];
    const kv = memKv();
    const s = await runDiscordPost({ ANALYTICS_KV: kv }, { fetchImpl: fakeFetch(posts) });
    assert.equal(s.skipped, "no-webhook");
    assert.equal(posts.length, 0);
    assert.equal(kv.m.has(STATE_KEY), false);
  });

  it("first run posts one video, seeds the feed, and the next run posts nothing new", async () => {
    const posts = [];
    const kv = memKv();
    const env = { ANALYTICS_KV: kv, DISCORD_WEBHOOK_URL: FAKE_HOOK };
    const s1 = await runDiscordPost(env, { fetchImpl: fakeFetch(posts), sleep: async () => {} });
    assert.deepEqual(s1.posted, [{ id: "aaa111", status: 204 }]);
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].embeds[0].fields[1], { name: "Durasi", value: "12:34", inline: true });
    const state = JSON.parse(kv.m.get(STATE_KEY));
    assert.equal(state.seeded, true);
    assert.ok(["aaa111", "bbb222", "eee555"].every((id) => state.ids.includes(id)));
    const s2 = await runDiscordPost(env, { fetchImpl: fakeFetch(posts), sleep: async () => {} });
    assert.deepEqual(s2.posted, []);
    assert.equal(posts.length, 1);
  });

  it("posts new videos on later runs, max 3, and records them", async () => {
    const posts = [];
    const kv = memKv({ [STATE_KEY]: JSON.stringify({ seeded: true, ids: ["zzz999"] }) });
    const s = await runDiscordPost({ ANALYTICS_KV: kv, DISCORD_WEBHOOK_URL: FAKE_HOOK }, { fetchImpl: fakeFetch(posts), sleep: async () => {} });
    assert.deepEqual(s.posted.map((x) => x.id), ["ccc333", "bbb222", "aaa111"]);
    const ids = JSON.parse(kv.m.get(STATE_KEY)).ids;
    assert.ok(["aaa111", "bbb222", "ccc333"].every((id) => ids.includes(id)));
    assert.equal(ids.includes("ddd444"), false);
  });

  it("failed first post is retried next run (not seeded away)", async () => {
    const posts = [];
    const kv = memKv();
    const env = { ANALYTICS_KV: kv, DISCORD_WEBHOOK_URL: FAKE_HOOK };
    const s1 = await runDiscordPost(env, { fetchImpl: fakeFetch(posts, { status: 500 }), sleep: async () => {} });
    assert.deepEqual(s1.posted, []);
    assert.ok(s1.errors[0].includes("HTTP 500"));
    const s2 = await runDiscordPost(env, { fetchImpl: fakeFetch(posts), sleep: async () => {} });
    assert.deepEqual(s2.posted.map((x) => x.id), ["aaa111"]);
  });

  it("rate limit (429) stops the run without marking the video posted", async () => {
    const posts = [];
    const kv = memKv({ [STATE_KEY]: JSON.stringify({ seeded: true, ids: [] }) });
    const s = await runDiscordPost({ ANALYTICS_KV: kv, DISCORD_WEBHOOK_URL: FAKE_HOOK }, { fetchImpl: fakeFetch(posts, { status: 429 }), sleep: async () => {} });
    assert.equal(posts.length, 1);
    assert.deepEqual(s.posted, []);
    assert.deepEqual(JSON.parse(kv.m.get(STATE_KEY)).ids, []);
  });

  it("network errors and feed errors never throw", async () => {
    const kv = memKv();
    const boom = async () => {
      throw new Error("feed down");
    };
    const s = await runDiscordPost({ ANALYTICS_KV: kv, DISCORD_WEBHOOK_URL: FAKE_HOOK }, { fetchImpl: boom });
    assert.ok(s.errors[0].includes("feed down"));
    const posts = [];
    const kv2 = memKv({ [STATE_KEY]: JSON.stringify({ seeded: true, ids: [] }) });
    const netFail = async (url, init) => {
      if (String(url).startsWith("https://discord.com/")) throw new TypeError("network");
      return fakeFetch(posts)(url, init);
    };
    const s2 = await runDiscordPost({ ANALYTICS_KV: kv2, DISCORD_WEBHOOK_URL: FAKE_HOOK }, { fetchImpl: netFail });
    assert.deepEqual(s2.posted, []);
    assert.ok(s2.errors[0].includes("TypeError"));
  });

  it("dry run posts nothing and changes no state", async () => {
    const posts = [];
    const kv = memKv();
    const s = await runDiscordPost({ ANALYTICS_KV: kv }, { dryRun: true, fetchImpl: fakeFetch(posts) });
    assert.equal(s.skipped, "dry-run");
    assert.equal(posts.length, 0);
    assert.equal(kv.m.size, 0);
  });
});
