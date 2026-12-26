import assert from "node:assert/strict";
import test from "node:test";
import { JustpasteClient, JustpasteError } from "./lib/justpaste-client.mjs";
import {
  LANE_CYCLE, LANE_TAGS, MIN_GAP_MINUTES, englishLabel, minutesSinceLastPost, nextLane,
  FIXED_TAGS, MAX_TAGS, POPULAR_COOLDOWN_DAYS, POSTS_PER_DAY, SLOTS_WIB, TAG_POOL, VIDEOS_PER_POST,
  activeBlock, blockReason, buildTags, emptyState, interleave, normalizeState, parseWatchSitemap, pickBatch,
  postsLast24h, recordPost, slotDoneToday, slotFor, utmContent, validTag, wibParts,
} from "./lib/justpaste-post-lib.mjs";

const NOW = Date.parse("2026-12-05T10:05:00Z"); // 17:05 WIB

function seeded(seed = 1) {
  let a = seed;
  return () => {
    a = (a * 1664525 + 1013904223) % 4294967296;
    return a / 4294967296;
  };
}

function catalog(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `v${String(i).padStart(3, "0")}`,
    title: `Judul aman nomor ${i} Bokep Indo`,
    date: `2026-12-${String(Math.max(1, 5 - Math.floor(i / 20))).padStart(2, "0")}`,
    category: i % 2 ? "bokep" : "Jilbab",
  }));
}
function stats(cat, topN = 80) {
  const s = {};
  cat.forEach((it, i) => {
    if (i >= cat.length - topN) s[it.id] = [1000 + i * 10, 300, 5];
  });
  return s;
}

test("config: 5 posts/day at 07/12/17/20/23 WIB, 50 videos per post", () => {
  assert.equal(POSTS_PER_DAY, 5);
  assert.deepEqual(SLOTS_WIB, [7, 12, 17, 20, 23]);
  assert.equal(VIDEOS_PER_POST, 50);
  assert.equal(MAX_TAGS, 6);
  assert.ok(TAG_POOL.length >= 60);
  assert.equal(new Set(TAG_POOL).size, TAG_POOL.length);
  assert.ok(TAG_POOL.every(validTag));
});

test("slotFor picks the nearest slot, also with jitter and across midnight", () => {
  assert.equal(slotFor(Date.parse("2026-12-05T00:12:00Z")).label, "s07");
  assert.equal(slotFor(Date.parse("2026-12-05T05:19:00Z")).label, "s12");
  assert.equal(slotFor(NOW).label, "s17");
  assert.equal(slotFor(Date.parse("2026-12-05T13:03:00Z")).label, "s20");
  assert.equal(slotFor(Date.parse("2026-12-05T16:20:00Z")).label, "s23");
  assert.equal(slotFor(Date.parse("2026-12-05T17:30:00Z")).label, "s23");
  assert.equal(utmContent("s20", 7), "s20-t07");
  assert.deepEqual(wibParts(NOW), { date: "2026-12-05", hour: 17, minute: 5 });
});

test("parseWatchSitemap keeps /watch/<id> only, decodes entities, reads tag and date", () => {
  const xml = `<urlset>
  <url><loc>https://koleksidrpinguin.com/ms/watch/A1</loc><video:video><video:title>x</video:title></video:video></url>
  <url><loc>https://koleksidrpinguin.com/watch/A1</loc><lastmod>2026-12-01</lastmod><video:video>
    <video:title>Tom &amp; Jerry &quot;hot&quot;</video:title><video:publication_date>2026-12-04T00:00:00Z</video:publication_date>
    <video:tag>Jilbab</video:tag><video:tag>x</video:tag></video:video></url>
  <url><loc>https://koleksidrpinguin.com/en/watch/A1</loc></url></urlset>`;
  assert.deepEqual(parseWatchSitemap(xml), [{ id: "A1", title: 'Tom & Jerry "hot"', date: "2026-12-04", category: "Jilbab", slug: "" }]);
});

test("blockReason: minors, family, non-consent and ages are never posted; hijab/tante/viral are fine", () => {
  for (const title of [
    "Bokep Bocil jangan", "Anak SMP di kamar", "Adik tiri sange", "Ibu tiri nakal", "Diperkosa rame rame", "Korban bocor viral",
    "Cewek 17 tahun colmek", "Ngintip tetangga mandi", "Guru dan murid", "T1KTOK anak sekolah", "Live sama ponakan di dapur", "Sepupu di kamar",
  ]) {
    assert.notEqual(blockReason({ id: "x", title, category: "bokep" }), "", title);
  }
  for (const title of ["Tante Sisca staycation", "Ukhti hijab ngewe dimobil", "Bokep malaysia viral dimobil", "Meli 3gp Kelas bintang"]) {
    assert.equal(blockReason({ id: "x", title, category: "bokep" }), "", title);
  }
});


test("pickBatch: 25 newest never-posted + 25 random from the other never-posted, no duplicates, no repeats", () => {
  const cat = catalog(300);
  const st = stats(cat);
  const state = emptyState();
  const pick = pickBatch(cat, st, state, { now: NOW, random: seeded(3) });
  assert.equal(pick.items.length, 50);
  assert.equal(pick.newCount, 25);
  assert.equal(pick.randomCount, 25);
  assert.equal(new Set(pick.items.map((x) => x.id)).size, 50);
  const newest = cat.slice().sort((x, y) => String(y.date).localeCompare(String(x.date))).slice(0, 25).map((x) => x.id);
  assert.deepEqual(pick.items.slice(0, 25).map((x) => x.id), newest, "first half is the 25 newest");
  const other = pickBatch(cat, st, state, { now: NOW, random: seeded(4) });
  assert.notDeepEqual(other.items.slice(25).map((x) => x.id), pick.items.slice(25).map((x) => x.id), "random half differs between runs");
});

test("pickBatch: posted videos are skipped while never-posted ones remain; repeats only when all were posted, then shuffled", () => {
  const cat = catalog(300);
  const st = stats(cat);
  const state = emptyState();
  const seen = new Set();
  let t = NOW;
  for (let i = 0; i < 6; i++) {
    const pick = pickBatch(cat, st, state, { now: t, random: seeded(10 + i) });
    for (const it of pick.items) {
      assert.equal(seen.has(it.id), false, it.id + " repeated while unposted videos remain");
      seen.add(it.id);
    }
    recordPost(state, { at: new Date(t).toISOString(), date: wibParts(t).date, slot: "s07" }, pick.items.map((x) => x.id), t);
    t += 3 * 3600_000;
  }
  assert.equal(seen.size, 300);
  const r1 = pickBatch(cat, st, state, { now: t, random: seeded(21) });
  const r2 = pickBatch(cat, st, state, { now: t, random: seeded(22) });
  assert.equal(r1.repeated, true);
  assert.equal(r1.items.length, 50);
  assert.notDeepEqual(r1.items.map((x) => x.id), r2.items.map((x) => x.id), "repeat batches are shuffled differently");
});

test("pickBatch: placeholder titles only when real titles run out", () => {
  const cat = catalog(120).map((it, i) => (i % 2 ? { ...it, title: "Koleksi Videy #" + (1000 + i) } : it));
  const pick = pickBatch(cat, {}, emptyState(), { now: NOW, random: seeded(5) });
  assert.equal(pick.items.length, 50);
  assert.equal(pick.items.filter((x) => /^Koleksi Videy #/.test(x.title)).length, 0);
  const tiny = pickBatch(catalog(10), {}, emptyState(), { now: NOW, random: seeded(5) });
  assert.equal(tiny.items.length, 10);
});

test("interleave keeps first and spreads popular evenly", () => {
  const f = Array.from({ length: 8 }, (_, i) => ({ id: `n${i}` }));
  const p = [{ id: "p0" }, { id: "p1" }];
  const out = interleave({ id: "top" }, f, p).map((x) => x.id);
  assert.equal(out[0], "top");
  assert.equal(out.length, 11);
  assert.ok(out.indexOf("p0") < out.indexOf("p1"));
  assert.ok(out.indexOf("p0") >= 2 && out.indexOf("p1") <= 10);
});

test("buildTags: always Doni's 6 fixed tags, exact order and capitalization", () => {
  const items = [
    { id: "1", title: "Meli 3gp Kelas bintang", category: "Kelas Bintang" },
    { id: "2", title: "Tante Sisca staycation", category: "Tante" },
    { id: "3", title: "Ukhti hijab di mobil", category: "Jilbab" },
  ];
  const expected = ["Doodstream", "bokep", "bokepindo", "Video", "porn", "viral"];
  assert.deepEqual([...FIXED_TAGS], expected);
  assert.equal(MAX_TAGS, 6);
  for (let i = 1; i <= 10; i++) {
    const tags = buildTags(items, { now: NOW, random: seeded(i) });
    assert.deepEqual(tags, expected);
  }
  assert.deepEqual(buildTags([], { now: NOW, random: seeded(99) }), expected);
  // If the cap is ever raised, fixed tags stay first and extras fill the rest.
  const extra = buildTags(items, { now: NOW, random: seeded(3), max: 8 });
  assert.deepEqual(extra.slice(0, 6), expected);
  assert.equal(extra.length, 8);
  assert.equal(new Set(extra.map((t) => t.toLowerCase())).size, 8);
  assert.ok(extra.slice(6).every((t) => validTag(t) && t === t.toLowerCase()));
  assert.equal(validTag("Doodstream"), true);
  assert.equal(validTag("Video"), true);
  assert.equal(validTag("bokep indo"), false);
  assert.equal(validTag("123"), false);
});

test("state: caps, slot guard, blocks", () => {
  const state = emptyState();
  assert.equal(state.enabled, false);
  recordPost(state, { at: new Date(NOW).toISOString(), date: "2026-12-05", slot: "s17" }, ["a", "b"], NOW);
  assert.equal(postsLast24h(state, NOW + 3600_000), 1);
  assert.equal(postsLast24h(state, NOW + 25 * 3600_000), 0);
  assert.equal(slotDoneToday(state, "s17", NOW + 1000), true);
  assert.equal(slotDoneToday(state, "s20", NOW + 1000), false);
  assert.deepEqual(state.lastPosted, { a: "2026-12-05", b: "2026-12-05" });
  const s = normalizeState({ enabled: true, block: { kind: "captcha", until: new Date(NOW + 3600_000).toISOString() } });
  assert.equal(activeBlock(s, NOW).kind, "captcha");
  assert.equal(activeBlock(s, NOW + 7200_000), null);
  assert.equal(activeBlock({ block: { kind: "login", reason: "x" } }, NOW).kind, "login");
  assert.equal(normalizeState(null).enabled, false);
});

function fakeFetch(routes, calls = []) {
  return async (url, init = {}) => {
    const path = new URL(url).pathname;
    calls.push({ path, body: init.body ? JSON.parse(init.body) : null, cookie: init.headers?.cookie || "" });
    const r = routes[path];
    const out = typeof r === "function" ? r(init) : r;
    return new Response(JSON.stringify(out.body ?? {}), {
      status: out.status ?? 200,
      headers: { "content-type": "application/json", ...(out.cookie ? { "set-cookie": out.cookie } : {}) },
    });
  };
}

test("client: login ok keeps the cookie, draft, save redirects to the public URL", async () => {
  const calls = [];
  const c = new JustpasteClient({
    fetchImpl: fakeFetch({
      "/api/v1/login": { body: { success: true }, cookie: "sid=abc123; Path=/; HttpOnly" },
      "/api/v1/new-article": { body: { article: { id: 5, secureCode: "sc", premiumLevel: "registered" }, premiumUser: { id: 1, active: true } } },
      "/api/v1/save-article": { body: { action: "redirect", url: "/abcde" } },
    }, calls),
  });
  await c.login("me@example.test", "pw-secret");
  const d = await c.newArticle();
  assert.deepEqual([d.id, d.secureCode, d.premiumLevel], [5, "sc", "registered"]);
  const url = await c.saveArticle(d, { title: "T", html: "<p>x</p>", tags: ["a_b"], privacy: "public" });
  assert.equal(url, "https://justpaste.it/abcde");
  const save = calls.find((x) => x.path === "/api/v1/save-article");
  assert.equal(save.cookie, "sid=abc123");
  assert.equal(save.body.visibilityLevel, "public");
  assert.deepEqual(save.body.tags, ["a_b"]);
  assert.equal(save.body.isLoggedUser, true);
  assert.equal(save.body.captcha, null);
});

test("client: rejected login, captcha and validation errors are typed, and never echo the password", async () => {
  const bad = new JustpasteClient({ fetchImpl: fakeFetch({ "/api/v1/login": { status: 403, body: { email: null, password: "invalidPassword" } } }) });
  await assert.rejects(bad.login("me@example.test", "pw-secret-123"), (e) => {
    assert.ok(e instanceof JustpasteError);
    assert.equal(e.kind, "login");
    assert.equal(/pw-secret-123|me@example\.test/.test(e.message), false);
    return true;
  });
  const draft = { id: 1, secureCode: "s" };
  const cap = new JustpasteClient({ fetchImpl: fakeFetch({ "/api/v1/save-article": { body: { action: "captcha" } } }) });
  await assert.rejects(cap.saveArticle(draft, { title: "t", html: "h" }), (e) => e.kind === "captcha");
  const val = new JustpasteClient({ fetchImpl: fakeFetch({ "/api/v1/save-article": { body: { success: false, tags: "article.tags.tooMany" } } }) });
  await assert.rejects(val.saveArticle(draft, { title: "t", html: "h" }), (e) => e.kind === "validation" && /tags:article\.tags\.tooMany/.test(e.message));
});

// ---- Overseas lanes (English / Malay), slugs, safety, gap guard ----------------------------------

test("parseWatchSitemap keeps the canonical slug; placeholder pages have none", () => {
  const xml = `<urlset>
  <url><loc>https://koleksidrpinguin.com/watch/A1/tante-sisca-staycation</loc><video:video><video:title>Tante Sisca staycation</video:title></video:video></url>
  <url><loc>https://koleksidrpinguin.com/en/watch/A1/tante-sisca-staycation</loc></url>
  <url><loc>https://koleksidrpinguin.com/watch/B2</loc><video:video><video:title>Hijab hot di mobil</video:title></video:video></url></urlset>`;
  const out = parseWatchSitemap(xml);
  assert.deepEqual(out.map((x) => [x.id, x.slug]), [["A1", "tante-sisca-staycation"], ["B2", ""]]);
});

test("blockReason also drops auto-generated 'Video <hash>' titles", () => {
  assert.equal(blockReason({ id: "h1", title: "Video g1ivmkwd", category: "Videy" }), "judul-otomatis");
  assert.equal(blockReason({ id: "h3", title: "Video gfszbfc", category: "Videy" }), "judul-otomatis");
  assert.equal(blockReason({ id: "h2", title: "Video Sex Baru Indo Cantik Mesum", category: "Videy" }), "");
  assert.equal(blockReason({ id: "h4", title: "Video Cantik", category: "Videy" }), "");
});

test("blockReason also drops placeholder Videy titles and minor-locked ids", () => {
  assert.equal(blockReason({ id: "p1", title: "Koleksi Videy #0123", category: "Videy" }), "placeholder-videy");
  assert.equal(blockReason({ id: "p2", title: "Bokep Videy Indo 0786", category: "Videy" }), "placeholder-videy");
  assert.notEqual(blockReason({ id: "4RBCLH2sf4Xe", title: "Cewek hijab cantik di mobil", category: "Jilbab" }), "");
  assert.equal(blockReason({ id: "ok1", title: "Ukhti hijab ngewe dimobil", category: "Jilbab" }), "");
});

test("englishLabel: readable adult English only, never a generic fallback or a risky word", () => {
  const ok = englishLabel({ id: "e1", title: "Tante cantik ngentot di hotel" });
  assert.ok(ok && /MILF/i.test(ok) && /hotel/i.test(ok), String(ok));
  assert.equal(englishLabel({ id: "e2", title: "Zzz qqq xxx wwww" }), null);
  assert.equal(englishLabel({ id: "e3", title: "Bokep Indo Cewek" }), null, "needs two real content words");
  // Titles whose English rendering hits the risk list (school, family, leak, viral scandal, AI...) are dropped.
  for (const title of ["Tante viral ngentot di hotel", "Istri cantik ngentot di kamar tidur family", "Cewek seksi ngentot di kantor AI"]) {
    const l = englishLabel({ id: "e4", title });
    assert.ok(l === null || !/viral|family|\bai\b/i.test(l), String(l));
  }
});

function enCatalog(n) {
  const words = ["Tante", "Istri", "Cewek", "Pasutri", "Janda", "Model"];
  const acts = ["ngentot di hotel", "sepong di mobil", "ngewe di kamar", "goyang di sofa", "genjot di dapur", "ciuman di pantai"];
  return Array.from({ length: n }, (_, i) => ({
    id: `e${String(i).padStart(3, "0")}`,
    title: `${words[i % 6]} cantik ${acts[Math.floor(i / 6) % 6]} ${["merah", "hitam", "putih", "biru", "pink"][i % 5]} ${i}`,
    date: "2026-12-05",
    category: "bokep",
    slug: `slug-${i}`,
  }));
}

test("pickBatch lane en: real titles kept, English gloss only when readable, sitemap slugs kept", () => {
  const cat = [...enCatalog(120), { id: "z1", title: "Zzz qqq xxx wwww yyyy", date: "2026-12-05", category: "bokep", slug: "z" }];
  const picked = pickBatch(cat, stats(cat, 40), emptyState(), { now: NOW, random: seeded(4), lane: "en" });
  assert.ok(picked.items.length >= 50);
  assert.ok(picked.items.every((x) => x.title && x.label === undefined));
  const glossed = picked.items.filter((x) => x.gloss);
  assert.ok(glossed.length >= 40, "most titles get a gloss: " + glossed.length);
  assert.ok(glossed.every((x) => /^[A-Z][A-Za-z0-9 ]+$/.test(x.gloss) && x.gloss.split(" ").length >= 3));
  assert.ok(picked.items.filter((x) => x.id === "z1").every((x) => !x.gloss), "unreadable title: no gloss, still a real title");
  assert.ok(picked.items.every((x) => x.slug === `slug-${Number(x.id.slice(1))}` || x.id === "z1"));
  // the id lane never glosses
  const idLane = pickBatch(cat, stats(cat, 40), emptyState(), { now: NOW, random: seeded(4) });
  assert.ok(idLane.items.every((x) => x.gloss === undefined));
});

test("lane rotation: 2 English, 2 Malay, 1 Indonesian per 5 notes (80% foreign); cursor survives state trimming", () => {
  assert.deepEqual(LANE_CYCLE, ["en", "ms", "en", "ms", "id"]);
  const state = emptyState();
  const seen = [];
  for (let i = 0; i < 10; i++) {
    seen.push(nextLane(state));
    recordPost(state, { at: new Date(NOW + i * 3 * 3600_000).toISOString(), date: "2026-12-05", slot: "s07" }, [`id${i}`], NOW + i * 3 * 3600_000);
  }
  assert.deepEqual(seen, [...LANE_CYCLE, ...LANE_CYCLE]);
  assert.equal(nextLane(normalizeState({})), "en");
  assert.equal(nextLane(normalizeState({ laneCursor: 6 })), "ms");
  assert.equal(nextLane(normalizeState({ laneCursor: 9 })), "id");
  assert.equal(normalizeState({ laneCursor: -3 }).laneCursor, 0);
  // 300 stored posts (trim limit) must not freeze the rotation
  const full = emptyState();
  for (let i = 0; i < 305; i++) recordPost(full, { at: new Date(NOW + i * 1000).toISOString(), date: "2026-12-05", slot: "s07" }, [], NOW);
  assert.equal(full.posts.length, 300);
  assert.equal(nextLane(full), LANE_CYCLE[305 % 5]);
});

test("min gap between notes", () => {
  assert.equal(MIN_GAP_MINUTES, 120);
  const state = emptyState();
  assert.equal(minutesSinceLastPost(state, NOW), Infinity);
  recordPost(state, { at: new Date(NOW).toISOString(), date: "2026-12-05", slot: "s17" }, ["a"], NOW);
  assert.equal(minutesSinceLastPost(state, NOW + 90 * 60_000), 90);
  assert.ok(minutesSinceLastPost(state, NOW + 150 * 60_000) >= MIN_GAP_MINUTES);
});

test("utmContent adds a lane suffix only for overseas lanes", () => {
  assert.equal(utmContent("s20", 7), "s20-t07");
  assert.equal(utmContent("s20", 7, "id"), "s20-t07");
  assert.equal(utmContent("s20", 7, "en"), "s20-t07-en");
  assert.equal(utmContent("s07", 12, "ms"), "s07-t12-ms");
});

test("buildTags overseas lanes: 6 valid unique tags in their own language, Indonesian lane unchanged", () => {
  const items = [
    { id: "1", title: "Ukhti hijab di mobil", category: "Jilbab" },
    { id: "2", title: "Ukhti hijab lagi", category: "Jilbab" },
    { id: "3", title: "Tante Sisca", category: "Tante" },
  ];
  for (const lane of ["en", "ms"]) {
    for (let i = 1; i <= 6; i++) {
      const tags = buildTags(items, { now: NOW, random: seeded(i), lane });
      assert.equal(tags.length, MAX_TAGS, lane);
      assert.equal(new Set(tags.map((t) => t.toLowerCase())).size, tags.length);
      assert.ok(tags.every(validTag));
      assert.deepEqual(tags.slice(0, 5), LANE_TAGS[lane].fixed);
      assert.equal(tags.includes("Doodstream"), false);
    }
  }
  assert.equal(buildTags(items, { now: NOW, random: seeded(1), lane: "en" })[5], "hijab");
  assert.equal(buildTags(items, { now: NOW, random: seeded(1), lane: "ms" })[5], "tudung");
  assert.deepEqual(buildTags(items, { now: NOW, random: seeded(1), lane: "id" }), ["Doodstream", "bokep", "bokepindo", "Video", "porn", "viral"]);
});
