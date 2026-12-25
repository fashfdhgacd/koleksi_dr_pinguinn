import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  STATE_KEY,
  STATUS_KEY,
  PLURK_ADD_URL,
  MAX_CONTENT,
  pctEncode,
  oauthHeader,
  buildContent,
  buildParams,
  planPosts,
  runPlurkPost,
} from "./lib/plurk-post-lib.mjs";

function item(id, title, extra = "") {
  return `    <item>
      <title>${title} - koleksidrpinguin.com</title>
      <link>https://koleksidrpinguin.com/watch/${id}/${id}-slug</link>
      <guid isPermaLink="true">https://koleksidrpinguin.com/watch/${id}/${id}-slug</guid>
      <pubDate>Thu, 24 Dec 2026 09:44:55 GMT</pubDate>
      <description>“${title}” bisa ditonton di kategori Indo, file dari Byse.${extra}</description>
      <media:thumbnail url="https://koleksidrpinguin.com/og/${id}.jpg"/>
    </item>`;
}
const FEED = `<?xml version="1.0"?><rss><channel>
${item("aaa111", "Video Baru Satu &amp; Dua")}
${item("bbb222", "Video Baru Dua")}
${item("ccc333", "Video Baru Tiga")}
${item("ddd444", "Koleksi Videy #0123")}
${item("eee555", "Siswi SMP Mesum")}
</channel></rss>`;

function memKv(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
}
const CREDS_ENV = { PLURK_APP_KEY: "ck", PLURK_APP_SECRET: "cs", PLURK_ACCESS_TOKEN: "tk", PLURK_ACCESS_TOKEN_SECRET: "ts" };

function fakeFetch(posts, { status = 200, body } = {}) {
  let n = 1000;
  return async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/rss.xml")) return new Response(FEED, { status: 200 });
    if (u === PLURK_ADD_URL) {
      posts.push({ headers: init.headers, params: Object.fromEntries(new URLSearchParams(init.body)) });
      return new Response(body ?? JSON.stringify({ plurk_id: ++n }), { status });
    }
    return new Response("nope", { status: 404 });
  };
}

describe("plurk: OAuth 1.0a signing", () => {
  it("percent-encodes per RFC 3986", () => {
    assert.equal(pctEncode("a b!'()*~-._"), "a%20b%21%27%28%29%2A~-._");
  });
  it("matches an independent HMAC-SHA1 signature (node:crypto)", async () => {
    const creds = { appKey: "dpf43f3p2l4k3l03", appSecret: "kd94hf93k423kf44", token: "nnch734d00sl2jdk", tokenSecret: "pfkkdhi9sl3r4s00" };
    const params = { content: "Halo & selamat! (tes) *ok*", qualifier: "shares", lang: "en", porn: "1" };
    const h = await oauthHeader("POST", PLURK_ADD_URL, params, creds, { nonce: "kllo9940pd9333jh", timestamp: 1191242096 });
    const got = Object.fromEntries([...h.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], decodeURIComponent(m[2])]));
    assert.ok(h.startsWith("OAuth "));
    const oauth = { oauth_consumer_key: creds.appKey, oauth_nonce: "kllo9940pd9333jh", oauth_signature_method: "HMAC-SHA1", oauth_timestamp: "1191242096", oauth_token: creds.token, oauth_version: "1.0" };
    const all = Object.entries({ ...params, ...oauth }).map(([k, v]) => [pctEncode(k), pctEncode(v)]).sort();
    const base = ["POST", pctEncode(PLURK_ADD_URL), pctEncode(all.map(([k, v]) => `${k}=${v}`).join("&"))].join("&");
    const expect = createHmac("sha1", `${pctEncode(creds.appSecret)}&${pctEncode(creds.tokenSecret)}`).update(base).digest("base64");
    assert.equal(got.oauth_signature, expect);
  });
});

describe("plurk: content", () => {
  it("builds concise NSFW content with /ms/watch link and hashtags, porn=1", () => {
    const it0 = { id: "aaa111", title: "Video Baru Satu & Dua", category: "tante" };
    const p = buildParams(it0);
    assert.equal(p.porn, "1");
    assert.equal(p.qualifier, "shares");
    assert.match(p.content, /https:\/\/koleksidrpinguin\.com\/ms\/watch\/aaa111/);
    assert.match(p.content, /#nsfw #18plus/);
    assert.ok(p.content.length <= MAX_CONTENT);
    assert.ok(p.content.startsWith("Video Baru Satu & Dua "));
  });
  it("keeps very long titles within the limit", () => {
    const c = buildContent({ id: "zzz999", title: "Kata ".repeat(120), category: "malaysia" });
    assert.ok(c.length <= MAX_CONTENT, String(c.length));
    assert.ok(c.length <= 360);
    assert.match(c, /…/);
  });
});

describe("plurk: planning and dedup", () => {
  const items = [
    { id: "n1", title: "Baru 1" },
    { id: "n2", title: "Baru 2" },
    { id: "n3", title: "Baru 3" },
    { id: "p1", title: "Koleksi Videy #0123" },
    { id: "m1", title: "Siswi SMP Mesum" },
    { id: "o1", title: "Lama" },
  ];
  it("unseeded state only seeds and posts nothing", () => {
    const plan = planPosts(items, null);
    assert.equal(plan.firstRun, true);
    assert.deepEqual(plan.toPost, []);
    assert.equal(plan.seedIds.length, 6);
  });
  it("posts at most 2 new videos oldest first and skips placeholder/minor titles and posted ids", () => {
    const plan = planPosts(items, { seeded: true, ids: ["o1"] });
    assert.deepEqual(plan.toPost.map((x) => x.id), ["n2", "n1"]);
  });
});

describe("plurk: run", () => {
  it("first run seeds KV and posts nothing", async () => {
    const kv = memKv();
    const posts = [];
    const st = await runPlurkPost({ ...CREDS_ENV, ANALYTICS_KV: kv }, { fetchImpl: fakeFetch(posts) });
    assert.equal(st.skipped, "seeded");
    assert.equal(posts.length, 0);
    const s = JSON.parse(kv.m.get(STATE_KEY));
    assert.equal(s.seeded, true);
    assert.equal(s.ids.length, 5);
  });
  it("posts new videos with signed header and porn=1, records dedup", async () => {
    const kv = memKv({ [STATE_KEY]: JSON.stringify({ seeded: true, ids: ["ccc333", "ddd444", "eee555"] }) });
    const posts = [];
    const st = await runPlurkPost({ ...CREDS_ENV, ANALYTICS_KV: kv }, { fetchImpl: fakeFetch(posts), sleep: async () => {} });
    assert.equal(posts.length, 2);
    assert.deepEqual(st.posted.map((p) => p.id), ["bbb222", "aaa111"]);
    for (const p of posts) {
      assert.equal(p.params.porn, "1");
      assert.match(p.headers.authorization, /^OAuth /);
      assert.ok(p.params.content.length <= 360);
    }
    const ids = JSON.parse(kv.m.get(STATE_KEY)).ids;
    assert.ok(ids.includes("aaa111") && ids.includes("bbb222"));
    assert.ok(kv.m.get(STATUS_KEY));
  });
  it("does not mark a failed post as posted", async () => {
    const kv = memKv({ [STATE_KEY]: JSON.stringify({ seeded: true, ids: ["bbb222", "ccc333", "ddd444", "eee555"] }) });
    const posts = [];
    const st = await runPlurkPost({ ...CREDS_ENV, ANALYTICS_KV: kv }, { fetchImpl: fakeFetch(posts, { status: 400, body: JSON.stringify({ error_text: "bad" }) }) });
    assert.equal(st.posted.length, 0);
    assert.ok(st.errors.length);
    assert.ok(!JSON.parse(kv.m.get(STATE_KEY)).ids.includes("aaa111"));
  });
  it("skips quietly without credentials", async () => {
    const kv = memKv();
    const st = await runPlurkPost({ ANALYTICS_KV: kv }, { fetchImpl: fakeFetch([]) });
    assert.equal(st.skipped, "no-credentials");
  });
  it("never throws on network failure", async () => {
    const kv = memKv({ [STATE_KEY]: JSON.stringify({ seeded: true, ids: [] }) });
    const st = await runPlurkPost({ ...CREDS_ENV, ANALYTICS_KV: kv }, { fetchImpl: async () => { throw new TypeError("network"); } });
    assert.ok(st.errors.length);
  });
});
