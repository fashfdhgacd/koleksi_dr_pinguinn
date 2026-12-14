import test from "node:test";
import assert from "node:assert/strict";
import { fingerprint, isDataOrBotCommit, issueBody, pageProblems, readIssueState, redirectProblems, sitemapForbidden, verdict } from "./lib/seo-guard-lib.mjs";

const page = (canonical, extra = "", title = "Judul") => ({
  status: 200,
  headers: {},
  body: '<html><head><title>' + title + '</title><link rel="canonical" href="' + canonical + '"/>' + extra + '</head></html>',
});
const video = '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"VideoObject","name":"a","thumbnailUrl":"https://x/y.jpg","uploadDate":"2026-12-01"}]}</script>';

test("self-canonical indexable page passes", () => {
  assert.deepEqual(pageProblems("/kategori/jilbab", page("https://koleksidrpinguin.com/kategori/jilbab", '<meta name="robots" content="index,follow"/>')), []);
});

test("category canonical moved to /id is flagged as canonical-to-id (#261)", () => {
  const p = pageProblems("/kategori/malaysia", page("https://koleksidrpinguin.com/id/kategori/malaysia"));
  assert.equal(p[0].code, "canonical-to-id");
  assert.equal(pageProblems("/ms", page("https://koleksidrpinguin.com/"))[0].code, "canonical-mismatch");
});

test("noindex in meta or x-robots-tag, missing title, broken JSON-LD", () => {
  assert.equal(pageProblems("/ms", page("https://koleksidrpinguin.com/ms", '<meta name="robots" content="noindex,follow"/>'))[0].code, "noindex");
  const hdr = page("https://koleksidrpinguin.com/ms");
  hdr.headers["x-robots-tag"] = "noindex";
  assert.equal(pageProblems("/ms", hdr)[0].code, "noindex");
  assert.equal(pageProblems("/ms", page("https://koleksidrpinguin.com/ms", "", " "))[0].code, "no-title");
  assert.equal(pageProblems("/ms", page("https://koleksidrpinguin.com/ms", '<script type="application/ld+json">{bad</script>'))[0].code, "jsonld-invalid");
});

test("watch pages need a complete VideoObject", () => {
  const ok = page("https://koleksidrpinguin.com/watch/a/b", video);
  assert.deepEqual(pageProblems("/watch/a/b", ok, { kind: "watch" }), []);
  assert.equal(pageProblems("/watch/a/b", page("https://koleksidrpinguin.com/watch/a/b"), { kind: "watch" })[0].code, "no-videoobject");
  const partial = page("https://koleksidrpinguin.com/watch/a/b", video.replace('"uploadDate":"2026-12-01"', '"uploadDate":""'));
  assert.equal(pageProblems("/watch/a/b", partial, { kind: "watch" })[0].code, "videoobject-incomplete");
});

test("non-200 maps to http codes", () => {
  assert.equal(pageProblems("/x", { status: 404, headers: {}, body: "" })[0].code, "http-404");
  assert.equal(pageProblems("/x", { status: 502, headers: {}, body: "" })[0].code, "http-5xx");
  assert.equal(pageProblems("/x", { status: 302, headers: { location: "/y" }, body: "" })[0].code, "http-status");
});

test("redirects must be permanent and land on the target", () => {
  assert.deepEqual(redirectProblems("/", { status: 301, headers: { location: "/ms" } }, "/ms"), []);
  assert.deepEqual(redirectProblems("www", { status: 301, headers: { location: "https://koleksidrpinguin.com/kategori/jilbab" } }, "https://koleksidrpinguin.com/kategori/jilbab"), []);
  assert.equal(redirectProblems("/", { status: 302, headers: { location: "/ms" } }, "/ms")[0].code, "redirect-not-permanent");
  assert.equal(redirectProblems("/", { status: 307, headers: { location: "/ms" } }, "/ms")[0].code, "redirect-not-permanent");
  assert.equal(redirectProblems("/", { status: 301, headers: { location: "/id" } }, "/ms")[0].code, "redirect-target");
});

test("sitemap must not list /id category copies", () => {
  const bad = sitemapForbidden(["https://koleksidrpinguin.com/id/kategori/jav", "https://koleksidrpinguin.com/kategori/jav", "https://koleksidrpinguin.com/ms/kategori/jav", "https://koleksidrpinguin.com/id"]);
  assert.deepEqual(bad.map((p) => p.path), ["/id/kategori/jav"]);
});

test("verdict: down, mass, problems, ok", () => {
  assert.equal(verdict([], 2, [{ status: 0 }, { status: 503 }]), "down");
  assert.equal(verdict([], 2, [{ status: 200 }, { status: 503 }]), "ok");
  const many = Array.from({ length: 4 }, (_, i) => ({ code: "http-404", path: "/w" + i }));
  assert.equal(verdict(many, 10, [{ status: 200 }]), "mass");
  assert.equal(verdict(many.slice(0, 1), 10, [{ status: 200 }]), "problems");
});

test("issue state round-trips and dedupes by fingerprint", () => {
  const probs = [{ code: "noindex", path: "/ms", detail: "x" }, { code: "noindex", path: "/ms", detail: "y" }];
  const body = issueBody(probs, { verdictText: "problems", runUrl: "", now: "2026-12-14T00:00:00Z" });
  const st = readIssueState(body);
  assert.equal(st.fingerprint, fingerprint(probs));
  assert.deepEqual(st.paths, ["/ms"]);
  assert.equal(readIssueState("no state"), null);
});

test("auto-revert never targets data/bot/guard commits", () => {
  for (const m of ["chore(sync): daily video titles", "bot: upload 1 video", "stats: refresh", "Revert \"x\"", "ci: ulang deploy [seo-guard] redeploy", "x [skip ci]"]) assert.equal(isDataOrBotCommit(m), true, m);
  assert.equal(isDataOrBotCommit("seo: kembalikan malaysia (#390)"), false);
});
