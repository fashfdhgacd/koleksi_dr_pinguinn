// Source-level SEO invariants (no server needed). The rendered checks run in CI via
// scripts/seo-guard.mjs --ci against the built site; these catch the same mistakes earlier.
import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES } from "../src/lib/catalog/categories.ts";
import { canonicalHref } from "../src/lib/catalog/listing-head.ts";
import { legacyPageRedirect } from "../src/lib/catalog/halaman.ts";
import { localizedPath } from "../src/lib/public-locale.ts";
import localeEntry from "../server/middleware/locale-entry.ts";
import canonicalHost from "../server/middleware/canonical-host.ts";
import { ALLOWED_ID_CATEGORIES } from "./lib/seo-guard-lib.mjs";

const ORIGIN = "https://koleksidrpinguin.com";

test("every category is self-canonical on the bare, /ms and /en URL (never moved to /id)", () => {
  assert.ok(CATEGORIES.length > 10);
  for (const { slug } of CATEGORIES) {
    if (ALLOWED_ID_CATEGORIES.has(slug)) continue;
    for (const path of ["/kategori/" + slug, "/kategori/" + slug + "/halaman/2", "/ms/kategori/" + slug, "/en/kategori/" + slug]) {
      assert.equal(canonicalHref(path), ORIGIN + path, path);
    }
    assert.equal(localizedPath("/kategori/" + slug, "id"), "/kategori/" + slug, slug);
    assert.equal(legacyPageRedirect("/id/kategori/" + slug, ""), "/kategori/" + slug, slug);
  }
});

test("bare / is a permanent redirect to /ms", () => {
  const res = localeEntry({ url: new URL(ORIGIN + "/"), req: { method: "GET", headers: new Headers() } }, () => "next");
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("Location"), "/ms");
});

test("www and the old .site domain 301 to the .com host", () => {
  for (const host of ["www.koleksidrpinguin.com", "koleksidrpinguin.site"]) {
    const res = canonicalHost({ url: new URL("https://" + host + "/kategori/jilbab"), req: { method: "GET", headers: new Headers({ host }) } }, () => "next");
    assert.equal(res.status, 301, host);
    assert.equal(res.headers.get("location"), ORIGIN + "/kategori/jilbab");
  }
  assert.equal(canonicalHost({ url: new URL(ORIGIN + "/ms"), req: { method: "GET", headers: new Headers({ host: "koleksidrpinguin.com" }) } }, () => "next"), "next");
});
