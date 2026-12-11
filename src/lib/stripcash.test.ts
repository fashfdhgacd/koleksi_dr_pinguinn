import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  LiveCamNavLink,
  LiveCamWatchCard,
  STRIPCASH_HREF,
  STRIPCASH_REL,
  stripcashOnPublicPage,
  stripcashWatchCopy,
} from "./stripcash.ts";

const NAV_URL =
  "https://go.whitetrafsa.com/api/goToTheTag?campaignId=nav&sourceId=koleksidrpinguin&tag=girls%2Fasian&userId=1051bdf877c29fa0559c7efad74a5b0aabbdd2febab6f0662f8975254f39330b";
const WATCH_URL =
  "https://go.whitetrafsa.com/api/goToTheTag?campaignId=watch&sourceId=koleksidrpinguin&tag=girls%2Fasian&userId=1051bdf877c29fa0559c7efad74a5b0aabbdd2febab6f0662f8975254f39330b";

const SRC = fileURLToPath(new URL("..", import.meta.url));

function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1].replace(/&amp;/g, "&"));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx?|jsx?|mjs)$/.test(name) && !/\.test\./.test(name)) out.push(path);
  }
  return out;
}

test("StripCash hrefs keep the given query strings", () => {
  assert.equal(STRIPCASH_HREF.nav, NAV_URL);
  assert.equal(STRIPCASH_HREF.watch, WATCH_URL);
  assert.equal(new URL(STRIPCASH_HREF.nav).searchParams.get("campaignId"), "nav");
  assert.equal(new URL(STRIPCASH_HREF.watch).searchParams.get("campaignId"), "watch");
  assert.equal(STRIPCASH_HREF.nav.split("?")[1], NAV_URL.split("?")[1]);
  assert.equal(STRIPCASH_HREF.watch.split("?")[1], WATCH_URL.split("?")[1]);
  assert.match(STRIPCASH_HREF.nav, /tag=girls%2Fasian/);
  assert.match(STRIPCASH_HREF.watch, /tag=girls%2Fasian/);
  assert.equal(STRIPCASH_REL, "sponsored noopener noreferrer");
});

test("nav link is one sponsored anchor with the nav campaign", () => {
  const html = renderToStaticMarkup(createElement(LiveCamNavLink, { path: "/kategori/jav" }));
  assert.deepEqual(hrefs(html), [NAV_URL]);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="sponsored noopener noreferrer"/);
  assert.match(html, /Live Cam/);
  assert.doesNotMatch(html, /Asia|Asian|iframe|<script|onclick|data-kdp-pop/);
  assert.equal(html.match(/<a\b/g)?.length, 1);
});

test("watch card copy is localized and uses the watch campaign", () => {
  for (const language of ["id", "ms"] as const) {
    assert.deepEqual(stripcashWatchCopy(language), {
      title: "Live Cam Asia",
      label: "Siaran langsung",
    });
    const html = renderToStaticMarkup(
      createElement(LiveCamWatchCard, { path: "/watch/abc", language }),
    );
    assert.deepEqual(hrefs(html), [WATCH_URL]);
    assert.match(html, /target="_blank"/);
    assert.match(html, /rel="sponsored noopener noreferrer"/);
    assert.match(html, /Live Cam Asia/);
    assert.match(html, /Siaran langsung/);
    assert.doesNotMatch(html, /iframe|<script|onclick|data-kdp-pop|campaignId=nav/);
    assert.equal(html.match(/<a\b/g)?.length, 1);
  }
  assert.deepEqual(stripcashWatchCopy("en"), {
    title: "Asian Live Cams",
    label: "Live broadcasts",
  });
  const en = renderToStaticMarkup(
    createElement(LiveCamWatchCard, { path: "/en/watch/abc", language: "en" }),
  );
  assert.deepEqual(hrefs(en), [WATCH_URL]);
  assert.match(en, /Asian Live Cams/);
  assert.match(en, /Live broadcasts/);
  assert.match(en, /rel="sponsored noopener noreferrer"/);
});

test("/pemilik, admin, login, and API render neither placement", () => {
  for (const path of [
    "/pemilik",
    "/pemilik/",
    "/pemilik?x=1",
    "/PEMILIK",
    "/pemilik/stats",
    "/ms/pemilik",
    "/id/pemilik/foo",
    "/en/pemilik",
    "/api",
    "/api/owner-stats14",
    "/admin",
    "/admin/login",
    "/login",
    "/en/login",
  ]) {
    assert.equal(stripcashOnPublicPage(path), false, path);
    assert.equal(renderToStaticMarkup(createElement(LiveCamNavLink, { path })), "", path);
    assert.equal(
      renderToStaticMarkup(createElement(LiveCamWatchCard, { path, language: "id" })),
      "",
      path,
    );
  }
});

test("public pages, including locales, keep the placements", () => {
  for (const path of [
    "/",
    "/ms",
    "/id",
    "/en",
    "/en/home",
    "/watch/abc",
    "/ms/watch/abc",
    "/kategori/jav",
  ]) {
    assert.equal(stripcashOnPublicPage(path), true, path);
    assert.match(
      renderToStaticMarkup(createElement(LiveCamNavLink, { path })),
      /campaignId=nav/,
      path,
    );
  }
});

test("the URL and the two components stay in the public header and watch page only", () => {
  const files = walk(SRC);
  const rels = (needle: string) =>
    files
      .filter((file) => readFileSync(file, "utf8").includes(needle))
      .map((file) => relative(join(SRC, ".."), file).replaceAll("\\", "/"))
      .sort();
  assert.deepEqual(rels("whitetrafsa"), ["src/lib/stripcash.ts"]);
  assert.deepEqual(rels("LiveCamNavLink"), [
    "src/components/layout/header.tsx",
    "src/lib/stripcash.ts",
  ]);
  assert.deepEqual(rels("LiveCamNavAnchor"), [
    "src/components/layout/header.tsx",
    "src/lib/stripcash.ts",
  ]);
  assert.deepEqual(rels("LiveCamWatchCard"), [
    "src/lib/stripcash.ts",
    "src/lib/watch/watch-page.tsx",
  ]);
  const pemilik = readFileSync(join(SRC, "routes/pemilik.tsx"), "utf8");
  const panel = readFileSync(join(SRC, "components/owner-panel.tsx"), "utf8");
  assert.doesNotMatch(pemilik + panel, /whitetrafsa|LiveCam|stripcash|goToTheTag/);
});
