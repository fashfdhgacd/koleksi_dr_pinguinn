/**
 * Pure helpers for the SEO guard (scripts/seo-guard.mjs). No network, no fs: unit-tested in
 * scripts/seo-guard-lib.test.mjs. The guard runs twice:
 *   - in CI against the freshly built site (node-server build on 127.0.0.1), so a PR that breaks
 *     canonicals / noindex / redirects / sitemap fails before merge (e.g. the #261 move of
 *     Malaysia/JAV/Hentai to /id that lost Google traffic);
 *   - live on a schedule and after each deploy (site-health.yml), with safe auto-repair.
 */

export const ORIGIN = "https://koleksidrpinguin.com";

/**
 * Category slugs that may deliberately live on /id/kategori/<slug> (canonical there, bare URL
 * 301s). Empty on purpose: Google ranks the bare /kategori URLs (#317 Videy, #390 Malaysia/JAV/
 * Hentai). Adding a slug here is the only way a PR may move a category to /id.
 */
export const ALLOWED_ID_CATEGORIES = new Set([]);

const ATTR_RE = /([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(ATTR_RE)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  return out;
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'");
}

/** Head facts the guard checks: canonicals, robots meta, title, JSON-LD blocks. */
export function parseHead(html) {
  const text = String(html || "");
  const canonicals = [];
  for (const m of text.matchAll(/<link\s[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a.rel || "").toLowerCase() === "canonical" && a.href) canonicals.push(decodeEntities(a.href));
  }
  const robots = [];
  for (const m of text.matchAll(/<meta\s[^>]*>/gi)) {
    const a = attrs(m[0]);
    const name = (a.name || "").toLowerCase();
    if ((name === "robots" || name === "googlebot") && a.content != null) robots.push(a.content.toLowerCase());
  }
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  const title = titleMatch ? decodeEntities(titleMatch[1]).trim() : "";
  const jsonLd = [];
  const jsonLdErrors = [];
  for (const m of text.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      jsonLd.push(JSON.parse(m[1]));
    } catch (e) {
      jsonLdErrors.push(String(e?.message || e).slice(0, 80));
    }
  }
  return { canonicals, robots, title, jsonLd, jsonLdErrors };
}

/** Every JSON-LD node (top level, arrays and @graph), flattened. */
export function jsonLdNodes(blocks) {
  const out = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    out.push(n);
    if (Array.isArray(n["@graph"])) n["@graph"].forEach(walk);
  };
  blocks.forEach(walk);
  return out;
}

function hasType(node, type) {
  const t = node["@type"];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

export function isNoindex(robotsValues, xRobotsTag) {
  return [...robotsValues, String(xRobotsTag || "").toLowerCase()].some((v) => /(^|[\s,])(noindex|none)([\s,]|$)/.test(v));
}

/** Path + search of an absolute or relative URL, relative to ORIGIN. */
export function pathOf(url) {
  const u = new URL(url, ORIGIN);
  return u.pathname + u.search;
}

/** Category info for a public path: { slug, idPrefixed } or null. */
export function categoryOf(path) {
  const m = /^\/(?:(ms|en|id)\/)?kategori\/([a-z0-9-]+)(?:\/halaman\/\d+)?$/.exec(path.split("?")[0]);
  return m ? { slug: m[2], prefix: m[1] || "" } : null;
}

/**
 * Problems of one indexable public page (fetched without following redirects).
 * res: { status, headers: { [lower]: string }, body }. kind: "page" | "watch".
 */
export function pageProblems(path, res, { kind = "page" } = {}) {
  const p = [];
  if (res.status !== 200) {
    const loc = res.headers?.location ? " -> " + res.headers.location : "";
    return [{ code: res.status >= 500 || res.status === 0 ? "http-5xx" : res.status === 404 ? "http-404" : "http-status", path, detail: "HTTP " + res.status + loc }];
  }
  const head = parseHead(res.body);
  const expected = ORIGIN + path;
  if (head.canonicals.length !== 1) p.push({ code: "canonical-count", path, detail: head.canonicals.length + " canonical tags" });
  else if (head.canonicals[0] !== expected) {
    const cat = categoryOf(pathOf(head.canonicals[0]));
    const toId = cat && cat.prefix === "id" && !ALLOWED_ID_CATEGORIES.has(cat.slug);
    p.push({ code: toId ? "canonical-to-id" : "canonical-mismatch", path, detail: "canonical " + head.canonicals[0] });
  }
  if (isNoindex(head.robots, res.headers?.["x-robots-tag"])) p.push({ code: "noindex", path, detail: "robots " + [...head.robots, res.headers?.["x-robots-tag"] || ""].filter(Boolean).join(" | ") });
  if (!head.title) p.push({ code: "no-title", path, detail: "empty <title>" });
  if (head.jsonLdErrors.length) p.push({ code: "jsonld-invalid", path, detail: head.jsonLdErrors[0] });
  if (kind === "watch") {
    const video = jsonLdNodes(head.jsonLd).find((n) => hasType(n, "VideoObject"));
    if (!video) p.push({ code: "no-videoobject", path, detail: "no VideoObject JSON-LD" });
    else {
      const missing = ["name", "thumbnailUrl", "uploadDate"].filter((k) => !video[k] || (Array.isArray(video[k]) && !video[k].length));
      if (missing.length) p.push({ code: "videoobject-incomplete", path, detail: "VideoObject missing " + missing.join(", ") });
    }
  }
  return p;
}

/** A redirect that must be permanent (301/308) and land on target (path or absolute). */
export function redirectProblems(label, res, target) {
  const loc = res.headers?.location || "";
  if (res.status !== 301 && res.status !== 308) return [{ code: "redirect-not-permanent", path: label, detail: "HTTP " + res.status + (loc ? " -> " + loc : "") + ", expected 301 -> " + target }];
  const want = new URL(target, ORIGIN);
  const got = new URL(loc, ORIGIN);
  if (got.host !== want.host || got.pathname !== want.pathname) return [{ code: "redirect-target", path: label, detail: "301 -> " + loc + ", expected " + target }];
  return [];
}

/** <loc> values of a sitemap or sitemap index. */
export function sitemapLocs(xml) {
  return [...String(xml || "").matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => decodeEntities(m[1]));
}

/** Sitemap entries that must never be listed (non-canonical /id category copies). */
export function sitemapForbidden(locs) {
  return locs
    .map((u) => pathOf(u))
    .filter((path) => {
      const cat = categoryOf(path);
      return cat && cat.prefix === "id" && !ALLOWED_ID_CATEGORIES.has(cat.slug);
    })
    .map((path) => ({ code: "sitemap-id-category", path, detail: "sitemap lists a non-canonical /id category URL" }));
}

/** Deterministic-ish sample (seeded) so CI is reproducible and live runs rotate. */
export function sample(list, n, seed = 1) {
  const arr = [...list];
  let s = seed >>> 0 || 1;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) >>> 0;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n);
}

/**
 * Overall verdict: "down" when the key entry pages are unreachable/5xx, "mass" when at least
 * 30 percent of checked pages answer 404/5xx, else "ok" / "problems".
 */
export function verdict(problems, checkedCount, keyResults) {
  const keyDown = keyResults.length > 0 && keyResults.every((r) => r.status === 0 || r.status >= 500);
  if (keyDown) return "down";
  const http = problems.filter((p) => p.code === "http-5xx" || p.code === "http-404").length;
  if (checkedCount >= 10 && http / checkedCount >= 0.3) return "mass";
  return problems.length ? "problems" : "ok";
}

/** Stable fingerprint of a problem set (issue dedupe). */
export function fingerprint(problems) {
  return [...new Set(problems.map((p) => p.code + " " + p.path))].sort().join("\n");
}

const STATE_RE = /<!-- seo-guard-state (\{[\s\S]*?\}) -->/;

export function readIssueState(body) {
  const m = STATE_RE.exec(String(body || ""));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

export function issueBody(problems, { verdictText, runUrl, repairs = [], now = new Date().toISOString() }) {
  const state = { fingerprint: fingerprint(problems), paths: [...new Set(problems.map((p) => p.path))].slice(0, 200), at: now };
  const lines = problems.slice(0, 80).map((p) => "- " + "\u0060" + p.code + "\u0060 " + "\u0060" + p.path + "\u0060 " + p.detail);
  return [
    "SEO guard menemukan masalah di koleksidrpinguin.com (" + verdictText + ").",
    "",
    "Terakhir dicek: " + now + (runUrl ? " — " + runUrl : ""),
    "",
    "### Masalah (" + problems.length + ")",
    ...lines,
    problems.length > 80 ? "- … " + (problems.length - 80) + " lagi" : "",
    "",
    "### Auto-repair yang dicoba",
    ...(repairs.length ? repairs.map((r) => "- " + r) : ["- (tidak ada yang aman untuk diperbaiki otomatis)"]),
    "",
    "Issue ini di-update otomatis (satu issue saja) dan ditutup sendiri begitu semua cek lulus.",
    "<!-- seo-guard-state " + JSON.stringify(state) + " -->",
  ].join("\n");
}

/** Commits the guard must never auto-revert: data syncs, bot state, and its own commits. */
export function isDataOrBotCommit(message) {
  const first = String(message || "").split("\n")[0];
  return /^(chore|stats|bot|data)\b|\[skip ci\]|\[seo-guard\]|^Revert "/i.test(first);
}
