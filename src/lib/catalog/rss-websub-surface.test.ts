import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const rss = readFileSync(new URL("../../../server/middleware/rss.ts", import.meta.url), "utf8");
const sync = readFileSync(new URL("../../../scripts/indexnow-sync.mjs", import.meta.url), "utf8");
const indexnow = readFileSync(new URL("../bot/indexnow.ts", import.meta.url), "utf8");
const sitemap = readFileSync(new URL("../../../server/middleware/sitemap.ts", import.meta.url), "utf8");

describe("Media RSS + WebSub surface", () => {
  it("declares the Media RSS namespace, hub link, and accurate feed language", () => {
    assert.match(rss, /xmlns:media="http:\/\/search\.yahoo\.com\/mrss\/"/);
    assert.match(rss, /<atom:link rel="hub" href="https:\/\/pubsubhubbub\.appspot\.com\/"\/>/);
    assert.match(rss, /<language>id<\/language>/);
    assert.match(rss, /<media:thumbnail url=/);
    assert.match(rss, /<media:content url=.*type="text\/html" medium="video"/);
    // Cache stays at 1 hour — no extra Worker load per visit.
    assert.match(rss, /s-maxage=3600/);
  });

  it("pings the WebSub hub next to IndexNow, without new env vars", () => {
    assert.match(indexnow, /pingWebSub/);
    assert.doesNotMatch(indexnow, /process\.env\.|WEBSUB_/);
    assert.match(sync, /hub\.mode/);
    assert.match(sync, /https:\/\/pubsubhubbub\.appspot\.com\//);
    assert.match(sync, /https:\/\/koleksidrpinguin\.com\/rss\.xml/);
    assert.match(sync, /WebSub gagal/);
  });

  it("builds video sitemap entries through the shared formatter", () => {
    assert.match(sitemap, /formatVideoSitemapXml/);
    assert.match(sitemap, /videoSitemapTags/);
  });
});
