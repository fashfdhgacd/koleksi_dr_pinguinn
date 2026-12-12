import { test } from "node:test";
import assert from "node:assert/strict";
import { BODY_LINE } from "./lib/fedinsfw-post-lib.mjs";
import {
  COMMUNITIES, MAX_TITLE, buildPostBody, cleanTitle, fediBlockReason, isHardStop, javCode, nextCommunity,
  pickNext, watchUrl,
} from "./lib/fedinsfw-post-lib.mjs";

const jav = (over = {}) => ({
  id: "abc123",
  title: "MIDA 649 MIDA 649 Pijat Minyak Licin Pasrah Digenjot – Mio Ishikawa - koleksidrpinguin.com",
  category: "jav",
  source: "Putarin",
  tags: ["jav", "putarin", "telegram"],
  date: "2026-11-23",
  updated_at: "2026-11-23T09:14:00.000Z",
  ...over,
});

test("javCode reads the studio product code at the start of the title", () => {
  assert.equal(javCode("MIDA 649 Foo - koleksidrpinguin.com"), "MIDA 649");
  assert.equal(javCode("fsdss-657 Foo"), "");
  assert.equal(javCode("FSDSS-657 Foo"), "FSDSS 657");
  assert.equal(javCode("Ajeng Dipake Saat Lagi Rebahan"), "");
  assert.equal(javCode("Kuro Gal ni Natta kara Shin`yuu to Shite Mita Eps 06"), "");
});

test("only the jav category with a studio code passes", () => {
  assert.equal(fediBlockReason(jav()), "");
  assert.match(fediBlockReason(jav({ category: "bokep" })), /jav/);
  assert.match(fediBlockReason(jav({ title: "Elin Mulus Banget - koleksidrpinguin.com" })), /kode studio/);
  assert.match(fediBlockReason(jav({ category: "videy", tags: ["videy"] })), /jav/);
});

test("denylist blocks leaked / school / family / hijab / AI / non-consent / hidden titles", () => {
  for (const t of [
    "SAN 178 Video Viral Bocor Kosan",
    "MIDA 649 Guru Wanita Yang Mesum",
    "START 306 We had fun like students",
    "ABC 123 Ibu Tiri Menggoda",
    "ABC 123 Adik Kakak Sedarah",
    "ABC 123 Hijab Cantik",
    "ABC 123 Jilbab Ngentot",
    "ABC 123 Schoolgirl classroom",
    "ABC 123 Kyoushitsu",
    "ABC 123 Dipaksa Perkosa",
    "ABC 123 Rape scene",
    "ABC 123 Hidden cam ngintip",
    "ABC 123 CCTV kamar",
    "ABC 123 AI deepfake",
    "ABC 123 Teen JK",
    "ABC 123 Korban dibius",
    "ABC 123 Istri Pamanku",
    "ABC 123 Tubuh mungil",
    "ABC 123 SMP SMA",
    "ABC 123 Yang Dihamili Menantu",
  ]) {
    assert.notEqual(fediBlockReason(jav({ title: `${t} - koleksidrpinguin.com` })), "", t);
  }
  assert.match(fediBlockReason(jav({ tags: ["jav", "ai-generated"] })), /tag ai-generated/);
  assert.match(fediBlockReason(jav({ tags: ["jav", "viral"] })), /tag viral/);
  assert.notEqual(fediBlockReason(jav({ hidden: true })), "");
  assert.notEqual(fediBlockReason(jav({ locked: true })), "");
});

test("cleanTitle: [JAV] prefix, via suffix, brand and duplicate code removed, max 180 chars", () => {
  const t = cleanTitle(jav());
  assert.equal(t, "[JAV] MIDA 649 Pijat Minyak Licin Pasrah Digenjot – Mio Ishikawa (via koleksidrpinguin.com)");
  assert.ok(!/ - koleksidrpinguin\.com/.test(t));
  const long = cleanTitle(jav({ title: `MIDA 649 ${"kata ".repeat(80)}- koleksidrpinguin.com` }));
  assert.ok([...long].length <= MAX_TITLE, `${[...long].length}`);
  assert.ok(long.startsWith("[JAV] MIDA 649") && long.endsWith("(via koleksidrpinguin.com)"));
  assert.equal(cleanTitle(jav({ title: "FSDSS 657 艺人 Kusunoki Elisa [HD] - koleksidrpinguin.com" })), "[JAV] FSDSS 657 Kusunoki Elisa (via koleksidrpinguin.com)");
});

test("watchUrl is the /en/watch page with FediNSFW UTM only, never an embed host", () => {
  const u = watchUrl("gngghY8P5b");
  assert.equal(u, "https://koleksidrpinguin.com/en/watch/gngghY8P5b?utm_source=fedinsfw&utm_medium=social");
  assert.ok(!/puterin|motherless|embed/.test(u));
});

test("buildPostBody is nsfw, has title, url, one body line with the link", () => {
  const b = buildPostBody(jav(), 243);
  assert.equal(b.nsfw, true);
  assert.equal(b.community_id, 243);
  assert.equal(b.url, watchUrl("abc123"));
  assert.ok(b.body.startsWith(`${BODY_LINE} ${b.url}`));
  assert.match(b.body, /\n\n#nsfw #jav #japanese #asian$/);
  assert.deepEqual(Object.keys(b).sort(), ["body", "community_id", "nsfw", "title", "url"]);
});

test("nextCommunity alternates porn / nsfwhardcore", () => {
  assert.equal(nextCommunity({ posted: [] }), COMMUNITIES[0]);
  assert.equal(nextCommunity({ posted: [{ id: "a", community: "porn" }] }), "nsfwhardcore");
  assert.equal(nextCommunity({ posted: [{ id: "a", community: "porn" }, { id: "b", community: "nsfwhardcore" }] }), "porn");
});

test("pickNext: newest live non-posted safe jav item; skips posted id/title, not-live, blocked, non-jav", () => {
  const items = [
    jav({ id: "new-blocked", title: "ABC 123 Guru Mesum - koleksidrpinguin.com", updated_at: "2026-11-30T00:00:00Z" }),
    jav({ id: "new-notlive", title: "ABC 124 Pijat Cantik Aoi - koleksidrpinguin.com", updated_at: "2026-11-29T00:00:00Z" }),
    jav({ id: "posted", title: "ABC 125 Pijat Cantik Rei - koleksidrpinguin.com", updated_at: "2026-11-28T00:00:00Z" }),
    jav({ id: "same-title", title: "ABC 125 Pijat Cantik Rei - koleksidrpinguin.com", updated_at: "2026-11-27T00:00:00Z" }),
    { ...jav({ id: "bokep1", title: "ABC 126 Pijat Cantik Mei - koleksidrpinguin.com", updated_at: "2026-11-26T00:00:00Z" }), category: "bokep" },
    jav({ id: "good", title: "ABC 127 Pijat Cantik Nao - koleksidrpinguin.com", updated_at: "2026-11-25T00:00:00Z" }),
    jav({ id: "older", title: "ABC 128 Pijat Cantik Ema - koleksidrpinguin.com", updated_at: "2026-11-24T00:00:00Z" }),
  ];
  const live = new Set(["new-blocked", "posted", "same-title", "bokep1", "good", "older"]);
  const r = pickNext(items, live, { posted: [{ id: "posted", title: "[JAV] x", source_title: "ABC 125 Pijat Cantik Rei - koleksidrpinguin.com" }] });
  assert.equal(r.item.id, "good");
  assert.ok(r.skipped.some(([id]) => id === "new-blocked"));
  assert.ok(r.skipped.some(([id, why]) => id === "new-notlive" && /sitemap/.test(why)));
  assert.equal(pickNext([], live, {}).item, null);
});

test("isHardStop flags 401/403/429 and ban wording only", () => {
  assert.ok(isHardStop(401));
  assert.ok(isHardStop(403));
  assert.ok(isHardStop(429));
  assert.ok(isHardStop(400, "You have been banned"));
  assert.ok(isHardStop(400, "incorrect_login"));
  assert.ok(!isHardStop(500, "oops"));
});
