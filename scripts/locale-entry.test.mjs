import test from "node:test";
import assert from "node:assert/strict";
import localeEntry from "../server/middleware/locale-entry.ts";

function call(path, { method = "GET", cookie, search = "" } = {}) {
  const url = new URL(path + search, "https://koleksidrpinguin.com");
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return localeEntry({ url, req: { method, headers } }, () => "next");
}

function redirect(res) {
  assert.ok(res instanceof Response);
  return { status: res.status, location: res.headers.get("Location"), vary: res.headers.get("Vary"), cache: res.headers.get("Cache-Control") };
}

test("bare / 301s to /ms by default and keeps the query string", () => {
  const res = redirect(call("/"));
  assert.equal(res.status, 301);
  assert.equal(res.location, "/ms");
  assert.equal(res.vary, "Cookie");
  assert.equal(call("/kategori", {}), "next");
  assert.equal(call("/", { method: "POST" }), "next");
  assert.equal(redirect(call("/", { search: "?utm_source=justpaste" })).location, "/ms?utm_source=justpaste");
  assert.equal(redirect(call("/", { cookie: "dp_lang=ms" })).status, 301);
  assert.equal(redirect(call("/", { cookie: "other=1" })).location, "/ms");
});

test("dp_lang=id and en stay a temporary redirect", () => {
  const id = redirect(call("/", { cookie: "dp_lang=id" }));
  assert.equal(id.status, 302);
  assert.equal(id.location, "/id");
  assert.equal(id.cache, "private, no-store");
  assert.equal(redirect(call("/", { cookie: "theme=dark; dp_lang=en", search: "?q=1" })).location, "/en/home?q=1");
});
