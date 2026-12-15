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
  const avtub = await importLinkPage("avtub", 2, request((url) => {
    calls.push(url.pathname);
    if (url.pathname.startsWith("/wp-json/")) return new Response(null, { status: 404 });
    return new Response('<nav><a href="/faq/">Navigation</a></nav><h2 class="entry-title"><a href=/test-post-123/>Post</a></h2>');
  }));
  assert.deepEqual(calls, ["/wp-json/wp/v2/posts", "/page/2/"]);
  assert.deepEqual(avtub.items.map((item) => item.url), [fixture.avtub]);
});

test("reads a public first listing when the feed is empty, while honoring next-page links", async () => {
  const calls = [];
  const result = await importLinkPage("pornhub", 1, request((url) => {
    calls.push(url.pathname);
    if (url.pathname === "/webmasters/search") return Response.json({ videos: [] });
    assert.equal(url.pathname, "/");
    return new Response('<a href="/view_video.php?viewkey=phSample123">Video</a>');
  }));
  assert.deepEqual(calls, ["/webmasters/search", "/"]);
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
    let calls = 0;
    await assert.rejects(importLinkPage("avtub", 1, request(() => {
      calls++;
      return new Response(null, { status });
    })), new RegExp("HTTP " + status));
    assert.equal(calls, 1);
  }
  let calls = 0;
  await assert.rejects(importLinkPage("xvideos", 1, request(() => {
    calls++;
    return new Response(null, { status: 302, headers: { location: "https://example.test/list" } });
  })), /mengalihkan ke situs lain/);
  assert.equal(calls, 1);

  let challengeCalls = 0;
  await assert.rejects(importLinkPage("pornhub", 1, request(() => {
    challengeCalls++;
    return new Response("<html></html>", { headers: { "cf-mitigated": "challenge" } });
  })), /meminta verifikasi browser/);
  assert.equal(challengeCalls, 1);
});
