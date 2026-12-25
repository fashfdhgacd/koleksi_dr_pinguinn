import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rfc822, rssPubMs, toEpochMs } from "../src/lib/catalog/rss-pubdate.js";

const NOW = Date.parse("2026-12-25T04:00:00Z");
const RFC822 = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d\d (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d\d:\d\d:\d\d GMT$/;

test("pubDate is RFC 2822 in GMT and keeps the real clock time", () => {
  const out = rfc822(Date.parse("2026-12-24T09:44:55.536Z"));
  assert.equal(out, "Thu, 24 Dec 2026 09:44:55 GMT");
  assert.match(out, RFC822);
  assert.match(rfc822(Date.parse("2026-01-05T00:00:00Z")), RFC822);
  assert.equal(rfc822(undefined), undefined);
});

test("publication time prefers the catalog updated_at timestamp over the day-only date", () => {
  const ms = rssPubMs({ publishedAt: "2026-12-24T09:44:55.536Z", published: "2026-12-24T00:00:00Z", lastmod: "2026-12-24" }, NOW);
  assert.equal(rfc822(ms), "Thu, 24 Dec 2026 09:44:55 GMT");
});

test("falls back to the real catalog day, never to an invented time", () => {
  assert.equal(rfc822(rssPubMs({ published: "2026-09-15T05:31:17Z" }, NOW)), "Tue, 15 Sep 2026 05:31:17 GMT");
  assert.equal(rfc822(rssPubMs({ lastmod: "2026-12-22" }, NOW)), "Tue, 22 Dec 2026 00:00:00 GMT");
  assert.equal(rssPubMs({}, NOW), undefined);
  assert.equal(rssPubMs({ publishedAt: "nonsense", published: "" }, NOW), undefined);
});

test("a future timestamp is skipped in favour of the next real date", () => {
  assert.equal(rfc822(rssPubMs({ publishedAt: "2027-01-01T00:00:00Z", lastmod: "2026-12-22" }, NOW)), "Tue, 22 Dec 2026 00:00:00 GMT");
  assert.equal(toEpochMs("2026-12-24T09:44:55.536Z"), Date.parse("2026-12-24T09:44:55.536Z"));
});

test("videos uploaded in different batches on the same day get different pubDates", () => {
  const a = rfc822(rssPubMs({ publishedAt: "2026-12-24T08:37:27.959Z", lastmod: "2026-12-24" }, NOW));
  const b = rfc822(rssPubMs({ publishedAt: "2026-12-24T09:44:55.536Z", lastmod: "2026-12-24" }, NOW));
  assert.notEqual(a, b);
});

test("the RSS route uses the real timestamp resolver, not the day-only lastmod", () => {
  const rss = readFileSync(new URL("../server/middleware/rss.ts", import.meta.url), "utf8");
  assert.match(rss, /rssPubMs\(e, now\)/);
  assert.doesNotMatch(rss, /rfc822\(e\.lastmod\)/);
  const entries = readFileSync(new URL("../src/lib/catalog/sitemap-entries.ts", import.meta.url), "utf8");
  assert.match(entries, /updated_at/);
  assert.match(entries, /publishedAt/);
});
