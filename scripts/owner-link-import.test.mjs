import assert from "node:assert/strict";
import test from "node:test";
import {
  extractImportedLinks, extractUploadLinks, isLinkImportSource, isLinkUploadTarget,
  LINK_UPLOAD_TARGETS, normalizeImportedLink, uploadSearchDomains,
} from "../src/lib/owner-link-import.ts";
import { importLinkPage, importPublicUploadPage } from "../src/lib/owner-link-import.server.ts";

const fixture = {
  eporner: "https://www.eporner.com/video-Fixture0001/sample-title/",
  avtub: "https://avtub.wiki/test-post-123/",
  pornhub: "https://www.pornhub.com/view_video.php?viewkey=phSample123",
  xvideos: "https://www.xvideos.com/video.sample123/sample-title",
};
const request = (check) => async (input, init) => {
  const url = new URL(input);
  assert.equal(init.redirect, "manual");
  assert.equal(init.headers.authorization, undefined);
  return check(url);
};

test("normalizes only video page links on the selected source", () => {
  for (const [source, url] of Object.entries(fixture)) {
    assert.ok(isLinkImportSource(source));
    assert.equal(normalizeImportedLink(source, url + "#player")?.url, url);
  }
  assert.equal(isLinkImportSource("https://example.test/"), false);
  assert.equal(isLinkImportSource("__proto__"), false);
  assert.equal(normalizeImportedLink("avtub", "https://avtub.wiki/category/example/"), null);
  assert.equal(normalizeImportedLink("eporner", "https://other.example/hd-porn/Fixture0001/title"), null);
  assert.equal(normalizeImportedLink("xvideos", "https://www.xvideos.com/media.mp4"), null);
  assert.equal(normalizeImportedLink("pornhub", "https://user:pass@www.pornhub.com/view_video.php?viewkey=phSample123"), null);
});

test("pasted HTML and plain text yield unique link URLs up to the requested count", () => {
  const pasted = [
    '<a href="/view_video.php?viewkey=phSample123&amp;ref=example">See more</a>',
    fixture.pornhub + "&from=example",
    "https://www.pornhub.com/view_video.php?viewkey=phSample456",
    fixture.eporner,
    '<a href="https://www.pornhub.com.evil.test/view_video.php?viewkey=phSample789">Other domain</a>',
  ].join("\n");
  assert.deepEqual(extractImportedLinks("pornhub", pasted).map((item) => item.url), [
    fixture.pornhub, "https://www.pornhub.com/view_video.php?viewkey=phSample456",
  ]);
  assert.equal(extractImportedLinks("pornhub", pasted, 1).length, 1);
  const many = Array.from({ length: 200 }, (_, index) =>
    "https://www.xvideos.com/video.sample" + index + "/sample-title").join("\n");
  assert.equal(extractImportedLinks("xvideos", many, 150).length, 150);
  assert.equal(extractImportedLinks("xvideos", many, 200).length, 200);
});

test("Eporner uses the documented page count and accepts pages shorter than requested", async () => {
  const fetchPage = request((url) => {
    assert.equal(url.pathname, "/api/v2/video/search/");
    assert.equal(url.searchParams.get("per_page"), "100");
    assert.equal(url.searchParams.get("thumbs"), "none");
    assert.equal(url.searchParams.get("page"), "2");
    return Response.json({
      total_pages: 3,
      videos: [
        { url: fixture.eporner, title: "Sample video" },
        { url: "https://www.eporner.com/video-Discard0001/hidden-cam/", title: "Hidden cam" },
      ],
    });
  });
  const result = await importLinkPage("eporner", 2, fetchPage);
  assert.deepEqual(result.items.map((item) => item.url), [fixture.eporner]);
  assert.equal(result.hasMore, true);

  const emptyPage = await importLinkPage("eporner", 1, request(() =>
    Response.json({ total_pages: 3, videos: [] })));
  assert.deepEqual(emptyPage, { items: [], hasMore: true });

  const byId = await importLinkPage("eporner", 3, request(() =>
    Response.json({ total_pages: 3, videos: [{ id: "FixtureId03", title: "Contoh" }] })));
  assert.deepEqual(byId.items.map((item) => item.url), ["https://www.eporner.com/video-FixtureId03/"]);
  assert.equal(byId.hasMore, false);
});

test("collects only links from the public site listing or feed", async () => {
  const ph = await importLinkPage("pornhub", 3, request((url) => {
    assert.equal(url.pathname, "/webmasters/search");
    assert.equal(url.searchParams.get("page"), "3");
    return Response.json({ videos: [{ video_id: "phSample123" }] });
  }));
  assert.deepEqual(ph.items.map((item) => item.url), [fixture.pornhub]);

  const xv = await importLinkPage("xvideos", 2, request((url) => {
    assert.equal(url.pathname, "/new/1");
    return new Response('<a href="/video.sample123/sample-title">Video</a><a href="/new/2">Next</a>');
  }));
  assert.deepEqual(xv.items.map((item) => item.url), [fixture.xvideos]);

  const calls = [];
  const avtub = await importLinkPage("avtub", 1, request((url) => {
    calls.push(url.pathname);
    assert.equal(url.pathname, "/sitemap.xml");
    return new Response('<?xml version="1.0"?><urlset><url><loc>https://avtub.wiki/</loc></url>' +
      '<url><loc>https://avtub.wiki/category/bokep-indo/</loc></url>' +
      '<url><loc>https://avtub.wiki/video/test-post-123/</loc><lastmod>2026-12-18</lastmod></url></urlset>');
  }));
  assert.deepEqual(calls, ["/sitemap.xml"]);
  assert.deepEqual(avtub.items.map((item) => item.url), ["https://avtub.wiki/video/test-post-123/"]);
  assert.equal(avtub.hasMore, false);

  // Without a readable sitemap, the Astro home page cards still give the video links.
  const avtubHome = await importLinkPage("avtub", 1, request((url) => url.pathname === "/sitemap.xml"
    ? new Response(null, { status: 404 })
    : new Response('<a href="/video/test-post-123/" class="group block"><h3 class="text-sm">Post</h3></a>')));
  assert.deepEqual(avtubHome.items.map((item) => item.url), ["https://avtub.wiki/video/test-post-123/"]);
});

test("reads a public first listing when the feed is empty, while honoring next-page links", async () => {
  const calls = [];
  const result = await importLinkPage("pornhub", 1, request((url) => {
    calls.push(url.pathname);
    if (url.pathname === "/webmasters/search") return Response.json({ videos: [] });
    if (url.pathname === "/sitemaps.xml") return new Response(null, { status: 404 });
    assert.equal(url.pathname, "/");
    return new Response('<a href="/view_video.php?viewkey=phSample123">Video</a>');
  }));
  assert.deepEqual(calls, ["/sitemaps.xml", "/sitemaps.xml", "/webmasters/search", "/"]);
  assert.deepEqual(result.items.map((item) => item.url), [fixture.pornhub]);
  assert.equal(result.hasMore, false);

  const next = await importLinkPage("xvideos", 1, request(() =>
    new Response('<link rel="next" href="/new/1"><a href="/video.sample123/sample-title">Hidden cam</a>')));
  assert.deepEqual(next, { items: [], hasMore: true });
});

test("pasted page links use anchor labels and skip non-list scripts", () => {
  const html = [
    '<script>let fakeUrl = "' + fixture.eporner + '";</script>',
    '<a title="&#72;idden cam" href="https://www.eporner.com/video-Fixture0002/">Video</a>',
    '<a href="https://www.eporner.com/video-Fixture0003/">Contoh</a>',
  ].join("\n");
  assert.deepEqual(extractImportedLinks("eporner", html).map((item) => item.url), [
    "https://www.eporner.com/video-Fixture0003/",
  ]);
});

test("prepares separate URL upload batches using the three destination host lists", () => {
  const dood = "https://dood.to/d/Fixture01";
  const vidara = "https://vidara.so/v/Fixture02";
  const lulu = "https://lulustream.com/e/Fixture03";
  const tape = "https://streamtape.com/v/Fixture04";
  const tapeAlias = "https://streamta.pe/v/Fixture04";
  const wishAlias = "https://embedwish.com/e/Fixture09";
  const direct = "https://media.example.test/Fixture05.mp4?download=1";
  const drive = "https://drive.google.com/file/d/Fixture06/view";
  const input = [
    fixture.pornhub, fixture.avtub, fixture.eporner, fixture.xvideos,
    dood, vidara, lulu, tape, tapeAlias, wishAlias, direct, drive, tape + "#player",
    "https://gupload.xyz/v/Fixture10",
    "https://luluvdo.com/e/Fixture11",
    "https://filelions.to/f/Fixture12",
    "https://lplaygo.com/e/Fixture13",
    "https://drive.google.com/drive/folders/Fixture07",
    "https://www.xvideos.com/",
    "https://streamtape.com.example.test/v/Fixture08",
    "https://example.test/file.html?target=video.mp4",
  ].join("\n");
  assert.deepEqual(extractUploadLinks("byse", input).map((item) => item.url), [dood, vidara, tape, tapeAlias, wishAlias]);
  assert.deepEqual(extractUploadLinks("vidara", input).map((item) => item.url), [lulu, tape, direct, drive]);
  assert.deepEqual(extractUploadLinks("lulu", input).map((item) => item.url), [fixture.xvideos, tape]);
  assert.deepEqual(LINK_UPLOAD_TARGETS.lulu.autoSources, ["xvideos", "bluesky", "lemmy"]);
  assert.deepEqual(LINK_UPLOAD_TARGETS.byse.autoSources, ["bluesky", "lemmy"]);
  assert.deepEqual(LINK_UPLOAD_TARGETS.vidara.autoSources, ["bluesky", "lemmy"]);
  assert.equal(isLinkUploadTarget("__proto__"), false);
  assert.deepEqual(
    LINK_UPLOAD_TARGETS.byse.hosts.filter((host) => host.status !== "Berfungsi").map(({ label, status }) => [label, status]),
    [["Gupload", "Tidak diketahui"], ["LuluVdo", "Mati"], ["VidHide", "Mati"]],
  );
  assert.deepEqual(uploadSearchDomains("lulu"), [
    "youtube.com", "xvideos.com", "xhamster.com", "streamwish.com", "streamtape.com", "vidhidepro.com",
  ]);
});

test("reads compatible URLs embedded in another website's copied markup", () => {
  const markup = [
    '<a href="https://example.test/post">Source page</a>',
    '<iframe src="about:blank" data-src="//streamtape.com/e/FixtureClip"></iframe>',
    '<iframe src="//mixdrop.co/e/FixtureOther" title="Hidden cam"></iframe>',
    '<video controls><source src=//media.example.test/Fixture.mp4></video>',
    '<a href="https://youtu.be/FixtureYt01">Watch</a>',
    '<a href="https://www.youtube.com/watch?v=FixtureYt01">Duplicate</a>',
    '<a href="https://www.youtube.com/@fixture">Channel</a>',
    '<a href="https://xhamster.com/categories">Categories</a>',
  ].join("\n");
  const tape = "https://streamtape.com/e/FixtureClip";
  assert.deepEqual(extractUploadLinks("byse", markup).map((item) => item.url), [tape]);
  assert.deepEqual(extractUploadLinks("vidara", markup).map((item) => item.url), [tape, "https://media.example.test/Fixture.mp4"]);
  assert.deepEqual(extractUploadLinks("lulu", markup).map((item) => item.url), [tape, "https://www.youtube.com/watch?v=FixtureYt01"]);
});

test("searches public posts in batches for each destination and keeps only its allowed URLs", async () => {
  const calls = [];
  const mockFetch = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.hostname, "public.api.bsky.app");
    assert.equal(url.pathname, "/xrpc/app.bsky.feed.searchPosts");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.authorization, undefined);
    calls.push(url.searchParams.get("q"));
    return Response.json({ posts: [
      { record: { text: "Contoh https://dood.to/d/Fixture01", facets: [
        { features: [{ uri: "https://dood.la/e/Fixture01" }, { uri: "https://vidara.so/v/Fixture02" }] },
      ] } },
      { record: { text: "Contoh", embed: { external: { uri: "https://streamtape.com/v/Fixture03" } } } },
      { record: { text: "Contoh", embed: { external: { uri: "https://gupload.xyz/v/Fixture04" } } } },
      { record: { text: "Hidden cam https://mixdrop.co/e/Fixture05" } },
      { record: { text: fixture.pornhub } },
    ] });
  };
  const byse = await importPublicUploadPage("bluesky", "byse", 1, mockFetch);
  assert.deepEqual(calls, ["dood.la", "mixdrop.co", "pixeldrain.com"]);
  assert.deepEqual(byse.items.map((item) => item.url), [
    "https://dood.to/d/Fixture01", "https://vidara.so/v/Fixture02", "https://streamtape.com/v/Fixture03",
  ]);
  assert.equal(byse.hasMore, true);

  calls.length = 0;
  const vidara = await importPublicUploadPage("bluesky", "vidara", 1, mockFetch);
  assert.deepEqual(calls, ["drive.google.com", "streamtape.com", "lulustream.com"]);
  assert.deepEqual(vidara.items.map((item) => item.url), ["https://streamtape.com/v/Fixture03"]);
  assert.equal(vidara.hasMore, false);
  await assert.rejects(importPublicUploadPage("bluesky", "vidara", 1, async () => new Response(null, { status: 429 })), /HTTP 429/);
  const outOfRange = await importPublicUploadPage("bluesky", "vidara", 2, async () => assert.fail("No fetch beyond host list"));
  assert.deepEqual(outOfRange, { items: [], hasMore: false });
});

test("reads compatible URLs from the text and link fields of public Lemmy posts", async () => {
  const archive = "https://vidhidepro.com/f/FixturePublic";
  const tape = "https://streamtape.com/e/FixturePublic";
  const result = await importPublicUploadPage("lemmy", "lulu", 2, async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://lemmy.world");
    assert.equal(url.pathname, "/api/v3/search");
    assert.equal(url.searchParams.get("type_"), "Posts");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.authorization, undefined);
    return Response.json({ posts: [
      { post: { name: "Contoh", body: "Link " + tape, url: archive } },
      { post: { name: "Contoh", url: "https://streamta.pe/e/FixtureAlias" } },
      { post: { name: "Hidden cam", url: "https://streamwish.com/e/FixtureHidden" } },
      { post: { deleted: true, url: "https://vidhidepro.com/f/FixtureRemoved" } },
      null,
    ] });
  });
  assert.deepEqual(result.items.map((item) => item.url), [tape, archive]);
  assert.equal(result.hasMore, false);
});

test("stops at access or rate limits and redirects outside the selected site", async () => {
  for (const status of [401, 403, 429]) {
    await assert.rejects(importLinkPage("avtub", 1, request(() => new Response(null, { status }))),
      status === 401 ? /HTTP 401/ : /AVTUB memblokir permintaan otomatis/);
  }
  let calls = 0;
  await assert.rejects(importLinkPage("xvideos", 1, request(() => {
    calls++;
    return new Response(null, { status: 302, headers: { location: "https://example.test/list" } });
  })), /Xvideos memblokir permintaan otomatis|mengalihkan ke situs lain/);
  assert.ok(calls >= 1);

  let challengeCalls = 0;
  await assert.rejects(importLinkPage("pornhub", 1, request(() => {
    challengeCalls++;
    return new Response("<html></html>", { headers: { "cf-mitigated": "challenge" } });
  })), /Pornhub memblokir permintaan otomatis|meminta verifikasi browser/);
  assert.equal(challengeCalls, 8); // Sitemap index tried twice on www and twice on the de mirror, API, then www home page and two language mirrors.
});

const epornerChallenge = '<!doctype html><html><head><meta charset="utf-8"><title>.</title><script>(function(){var k=23;})();</script></head></html>';
const epornerIndex = '<sitemapindex><sitemap><loc>https://www.eporner.com/sitemap/c.xml</loc></sitemap>' +
  '<sitemap><loc>https://www.eporner.com/sitemap/flv9.xml</loc><lastmod>2026-12-17</lastmod></sitemap>' +
  '<sitemap><loc>https://www.eporner.com/sitemap/flv10.xml</loc><lastmod>2026-12-18</lastmod></sitemap></sitemapindex>';
const epornerFile = (rows) => '<urlset>' + rows.map(([id, date, title]) =>
  '<url><loc>https://www.eporner.com/video-' + id + '/' + id.toLowerCase() + '-slug/</loc><video:video>' +
  '<video:title>' + title + '</video:title><video:publication_date>' + date + '</video:publication_date></video:video></url>').join('') + '</urlset>';

test("Eporner falls back to its public video sitemaps when the API shows a browser check", async () => {
  const calls = [];
  const fetchPage = async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname === "/api/v2/video/search/") return new Response(epornerChallenge, { headers: { "content-type": "text/html" } });
    if (url.pathname === "/sitemap.xml") return new Response(epornerIndex);
    if (url.pathname === "/sitemap/flv10.xml") return new Response(epornerFile([["Newest00001", "2026-12-18T00:32:02+01:00", "Newest"], ["Older000002", "2026-12-16T10:00:00+01:00", "Older"]]));
    if (url.pathname === "/sitemap/flv9.xml") return new Response(epornerFile([["Middle00003", "2026-12-17T10:00:00+01:00", "Middle"], ["Newest00001", "2026-12-18T00:32:02+01:00", "Newest"]]));
    return new Response(null, { status: 404 });
  };
  const result = await importLinkPage("eporner", 1, fetchPage);
  assert.deepEqual(calls, ["/api/v2/video/search/", "/sitemap.xml", "/sitemap/flv10.xml", "/sitemap/flv9.xml"]);
  assert.deepEqual(result.items.map((item) => item.url), [
    "https://www.eporner.com/video-Newest00001/newest00001-slug/",
    "https://www.eporner.com/video-Middle00003/middle00003-slug/",
    "https://www.eporner.com/video-Older000002/older000002-slug/",
  ]);
  assert.equal(result.hasMore, false);
  const second = await importLinkPage("eporner", 2, fetchPage);
  assert.deepEqual(second, { items: [], hasMore: false });
});

test("Eporner sitemap fallback keeps pages of 100 and reports when everything is blocked", async () => {
  const many = Array.from({ length: 250 }, (_, i) => ["Bulk" + String(i).padStart(7, "0"), "2026-12-" + String(1 + (i % 17)).padStart(2, "0") + "T00:00:00+01:00", "T" + i]);
  const fetchPage = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/api/v2/video/search/") return new Response(epornerChallenge);
    if (url.pathname === "/sitemap.xml") return new Response(epornerIndex);
    if (url.pathname.startsWith("/sitemap/flv")) return new Response(epornerFile(many));
    return new Response(null, { status: 404 });
  };
  assert.equal((await importLinkPage("eporner", 1, fetchPage)).items.length, 100);
  const third = await importLinkPage("eporner", 3, fetchPage);
  assert.equal(third.items.length, 50);
  assert.equal(third.hasMore, false);

  await assert.rejects(importLinkPage("eporner", 1, async () => new Response(epornerChallenge)), /Eporner memblokir permintaan otomatis/);
});

test("Pornhub falls back to its home page listing when the webmasters API redirects away", async () => {
  const calls = [];
  const result = await importLinkPage("pornhub", 1, async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname === "/webmasters/search") return new Response(null, { status: 302, headers: { location: "/" } });
    return new Response('<a href="/view_video.php?viewkey=phSample123">Video</a><a href="/view_video.php?viewkey=phSample456">Two</a>');
  });
  assert.deepEqual(calls, ["/sitemaps.xml", "/sitemaps.xml", "/webmasters/search", "/", "/"]);
  assert.deepEqual(result.items.map((item) => item.url), [fixture.pornhub, "https://www.pornhub.com/view_video.php?viewkey=phSample456"]);
  assert.equal(result.hasMore, false);
  assert.deepEqual(await importLinkPage("pornhub", 2, async (input) => new URL(input).pathname === "/webmasters/search"
    ? new Response(null, { status: 302, headers: { location: "/" } })
    : new Response("")), { items: [], hasMore: false });

  const challenge = '<html><head><script type="text/javascript"><!-- function leastFactor(n) { return n; } --></script></head></html>';
  await assert.rejects(importLinkPage("pornhub", 1, async () => new Response(challenge)), /Pornhub memblokir permintaan otomatis[\s\S]*Ambil dari teks/);
});

test("Xvideos reads the public mirror listing and returns normal xvideos.com video page URLs", async () => {
  const hosts = [];
  const html = '<div class="thumb-block"><a href="/video.olmkuaf6402/60969756/0/a_cute_blonde_with_a_super-wet_pussy_is_riding_a_big_dick"></a>' +
    '<p class="title"><a href="/video.olmkuaf6402/60969756/0/a_cute_blonde_with_a_super-wet_pussy_is_riding_a_big_dick" title="Cute">Cute</a></p></div>' +
    '<a href="/video.olvpkmudf8d/dejalo_salir_por_dentro_carino.">Dos</a>';
  const fetchPage = async (input) => {
    const url = new URL(input);
    hosts.push(url.host + url.pathname);
    return new Response(html);
  };
  const first = await importLinkPage("xvideos", 1, fetchPage);
  const second = await importLinkPage("xvideos", 2, fetchPage);
  assert.deepEqual(hosts, ["www.xvideos.es/", "www.xvideos.es/new/1"]);
  assert.deepEqual(first.items.map((item) => item.url), [
    "https://www.xvideos.com/video.olmkuaf6402/a_cute_blonde_with_a_super-wet_pussy_is_riding_a_big_dick",
    "https://www.xvideos.com/video.olvpkmudf8d/dejalo_salir_por_dentro_carino.",
  ]);
  assert.equal(second.items.length, 2);

  // Mirror blocked too: fall back to xvideos.com, and say clearly when that is refused as well.
  const stub = "<h1>Please visit <a href='https://www.xvideos.com'>https://www.xvideos.com</a></h1>";
  const hosts2 = [];
  await assert.rejects(importLinkPage("xvideos", 1, async (input) => {
    hosts2.push(new URL(input).host);
    return new Response(stub);
  }), /Xvideos memblokir permintaan otomatis/);
  assert.deepEqual(hosts2, ["www.xvideos.es", "www.xvideos.es", "www.xvideos.com"]);
  const viaMain = await importLinkPage("xvideos", 1, async (input) => new URL(input).host === "www.xvideos.es"
    ? new Response(stub)
    : new Response('<a href="/video.sample123/sample-title">Video</a>'));
  assert.deepEqual(viaMain.items.map((item) => item.url), [fixture.xvideos]);
});

test("pasted Xvideos links from a mirror or with player segments become normal video page URLs", () => {
  assert.equal(normalizeImportedLink("xvideos", "https://www.xvideos.es/video.olmkuaf6402/60969756/THUMBNUM/a_cute_blonde")?.url,
    "https://www.xvideos.com/video.olmkuaf6402/a_cute_blonde");
  assert.equal(normalizeImportedLink("xvideos", "https://www.xvideos.com/video.olmkuaf6402/a_cute_blonde")?.url,
    "https://www.xvideos.com/video.olmkuaf6402/a_cute_blonde");
});

test("Pornhub reads its public video sitemaps, newest first, when the webmasters API redirects away", async () => {
  const calls = [];
  const challenge = '<html><head><script type="text/javascript"><!-- function leastFactor(n) { return n; } --></script></head></html>';
  const entry = (key, date, title = "Sample " + key) =>
    '<url><loc>https://www.pornhub.com/view_video.php?viewkey=' + key + '</loc><video:video><video:title>' + title +
    '</video:title><video:publication_date>' + date + '</video:publication_date></video:video></url>';
  const bulk = (prefix, count) => Array.from({ length: count }, (_, i) =>
    entry(prefix + String(i).padStart(6, "0"), "2026-12-" + String(10 + (i % 5)).padStart(2, "0") + "T00:00:00+00:00")).join("");
  const fetchPage = async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname === "/webmasters/search") return new Response(null, { status: 302, headers: { location: "/" } });
    if (url.pathname === "/") return new Response('<a href="/view_video.php?viewkey=phSample123">Home</a>');
    if (url.pathname === "/sitemaps.xml") return new Response('<sitemapindex><sitemap><loc>https://www.pornhub.com/sitemap_g_vids303.xml</loc></sitemap>' +
      '<sitemap><loc>https://www.pornhub.com/sitemap_g_vids304.xml</loc></sitemap><sitemap><loc>https://www.pornhub.com/sitemap_g_shorties1.xml</loc></sitemap></sitemapindex>');
    if (url.pathname === "/sitemap_g_vids304.xml") return new Response(challenge);
    if (url.pathname === "/sitemap_g_vids303.xml") return new Response('<urlset>' + entry("newest00001", "2026-12-18T05:00:00+00:00") +
      entry("blocked0002", "2026-12-17T05:00:00+00:00", "Hidden cam") + bulk("bulk", 250) + '</urlset>');
    return new Response(null, { status: 404 });
  };
  const first = await importLinkPage("pornhub", 1, fetchPage);
  assert.deepEqual(calls, ["/sitemaps.xml", "/sitemap_g_vids304.xml", "/sitemap_g_vids304.xml", "/sitemap_g_vids303.xml"]);
  assert.equal(first.items.length, 100);
  assert.equal(first.items[0].url, "https://www.pornhub.com/view_video.php?viewkey=newest00001");
  assert.ok(first.items.every((item) => /^https:\/\/www\.pornhub\.com\/view_video\.php\?viewkey=[a-z0-9]+$/.test(item.url)));
  assert.ok(!first.items.some((item) => item.url.includes("blocked0002")));
  assert.equal(first.hasMore, true);
  const third = await importLinkPage("pornhub", 3, fetchPage);
  assert.equal(third.items.length, 51);
  assert.equal(third.hasMore, false);
});

test("Pornhub retries a sitemap that briefly shows a browser check, without solving it", async () => {
  const challenge = '<html><head><script type="text/javascript"><!-- function leastFactor(n) { return n; } --></script></head></html>';
  let indexCalls = 0;
  const fetchPage = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/sitemaps.xml") {
      indexCalls++;
      return indexCalls === 1 ? new Response(challenge) : new Response('<sitemapindex><sitemap><loc>https://www.pornhub.com/sitemap_g_vids304.xml</loc></sitemap></sitemapindex>');
    }
    if (url.pathname === "/sitemap_g_vids304.xml") return new Response('<urlset>' + Array.from({ length: 120 }, (_, i) =>
      '<url><loc>https://www.pornhub.com/view_video.php?viewkey=retry0' + String(i).padStart(5, "0") + '</loc><video:video><video:title>Sample</video:title>' +
      '<video:publication_date>2026-12-18T0' + (i % 10) + ':00:00+00:00</video:publication_date></video:video></url>').join("") + '</urlset>');
    return new Response(null, { status: 404 });
  };
  const result = await importLinkPage("pornhub", 1, fetchPage);
  assert.equal(indexCalls, 2);
  assert.equal(result.items.length, 100);
  assert.equal(result.hasMore, true);
});

test("Pornhub uses the German mirror sitemaps when www keeps showing a browser check", async () => {
  const challenge = '<html><head><script type="text/javascript"><!-- function leastFactor(n) { return n; } --></script></head></html>';
  const hosts = [];
  const fetchPage = async (input) => {
    const url = new URL(input);
    hosts.push(url.hostname + url.pathname);
    if (url.hostname === "www.pornhub.com" && url.pathname.startsWith("/sitemap")) return new Response(challenge);
    if (url.hostname === "de.pornhub.com" && url.pathname === "/sitemaps.xml") return new Response('<sitemapindex><sitemap><loc>https://de.pornhub.com/sitemap_g_vids269.xml</loc></sitemap></sitemapindex>');
    if (url.hostname === "de.pornhub.com" && url.pathname === "/sitemap_g_vids269.xml") return new Response('<urlset>' + Array.from({ length: 150 }, (_, i) =>
      '<url><loc>https://de.pornhub.com/view_video.php?viewkey=mirror' + String(i).padStart(5, "0") + '</loc><video:video><video:title>Beispiel</video:title>' +
      '<video:publication_date>2026-12-18T0' + (i % 10) + ':00:00+00:00</video:publication_date></video:video></url>').join("") + '</urlset>');
    return new Response(null, { status: 404 });
  };
  const result = await importLinkPage("pornhub", 1, fetchPage);
  assert.deepEqual(hosts, ["www.pornhub.com/sitemaps.xml", "www.pornhub.com/sitemaps.xml", "de.pornhub.com/sitemaps.xml", "de.pornhub.com/sitemap_g_vids269.xml"]);
  assert.equal(result.items.length, 100);
  assert.ok(result.items.every((item) => /^https:\/\/www\.pornhub\.com\/view_video\.php\?viewkey=mirror\d+$/.test(item.url)));
});
