/**
 * Cloudflare Worker entry (Nitro `entry` option, set in nitro.config.ts).
 *
 * Wraps Nitro's stock cloudflare-module handler with two layers:
 *
 * 1. A request whose path is not valid percent-encoding (e.g. "/%", "/kategori/%ff") used to throw
 *    `URIError: URI malformed` inside h3's H3Event constructor, before any middleware could run, so
 *    Cloudflare answered with error 1101 (500). Such requests now get a plain 400.
 *
 * 2. An edge cache (Cache API, per data centre) in front of the whole app. A Worker always runs
 *    before Cloudflare's CDN cache, so the `s-maxage` headers the routes already send were never
 *    used: every page view re-rendered the page, and every one of the ~35 thumbnails per page booted
 *    the full router just to reach the thumb route's own cache lookup. Cacheable GETs are now answered
 *    straight from the cache before Nitro starts.
 *    - Only anonymous GETs: requests carrying the owner key or an Authorization header, /pemilik and
 *      /api/online always go to the app.
 *    - Only responses the app itself marks public (s-maxage or max-age, no private/no-store, no
 *      Set-Cookie, status 200) are stored, so owner and per-user responses are never shared.
 *    - HTML is fresh for at most HTML_FRESH_MAX seconds, so new uploads and hidden videos show up
 *      within a few minutes. After that it is served stale (up to its stale-while-revalidate) while
 *      one background render refreshes it.
 *
 *    - Pages and data are cached per deploy: the key carries the deploy's version id (binding
 *      CF_VERSION_METADATA, added by scripts/cf-patch-wrangler.mjs). Without it, HTML cached before a
 *      deploy kept pointing to hashed /assets files the new deploy no longer has (JS 404, dead page)
 *      for up to HTML_FRESH_MAX seconds plus the stale window. Images and other static files keep a
 *      version-free key so a deploy does not empty their cache. Without the binding the key has no
 *      version (old behaviour).
 *
 * 3. Owner title/category/description edits (/api/owner-videy save, /api/owner-tools edit) purge the cached pages
 *    that show that video in this data centre: /watch/<id>, /, /kategori/videy and the edited
 *    category, on both hosts. A second purge ~29 s later catches a page another isolate rendered
 *    before its 30 s owner-edit sync. The panel asks again (action purge-watch) ~70 s and ~130 s after
 *    a save: KV reads are edge-cached up to 60 s, so an isolate can render the old edit for ~90 s.
 *    Only owner POSTs are read for this; visitors pay nothing.
 *
 * 4. /pemilik "Edit" (POST /api/owner-tools, action edit-video): the typed title gets exactly one
 *    " - koleksidrpinguin.com" (other site/Telegram branding at the end removed) before the app sees
 *    it, the same brandUploadTitle() as bot uploads and the Videy panel. The app's own checks
 *    (owner key, minor-lock, length) then run on that final title.
 *
 * nitro is pinned to an exact version in package.json, so this internal path is stable; if a future
 * nitro moves it, `vite build` fails loudly instead of deploying something broken.
 */
import nitroHandler from "../node_modules/nitro/dist/presets/cloudflare/runtime/cloudflare-module.mjs";
import { readFlushGroups } from "../src/lib/bot/videy-queue.js";
import { brandUploadTitle } from "../src/lib/bot/title-brand.js";
import { watchSlug } from "../src/lib/watch-slug.ts";
import { runDiscordPost } from "./lib/discord-post-lib.mjs";
import { runPlurkPost } from "./lib/plurk-post-lib.mjs";
import { fetchJsonFromGithub, upsertVideosBatch } from "../src/lib/bot/github.js";
import { runCostAndBotGuard } from "./lib/cf-guard-lib.mjs";
import { timingSafeEqualStr } from "../src/lib/owner-auth.ts";

/**
 * Longest time (s) a cached HTML page counts as fresh. 600 s (Oct 2026, cost cut, was 180): new uploads
 * still show at once because every upload lands through a GitHub commit + deploy, and the cache key
 * carries the deploy version; owner edits are purged (purgeAfterEdit). Only an owner hide waits up to
 * this long (then the stale copy is dropped when the refresh no longer gets a 200).
 */
const HTML_FRESH_MAX = 600;
/**
 * Busy-day freshness (s) for cached pages/JSON while the traffic valve samples analytics
 * (src/lib/traffic-valve.ts; the rate this isolate last read is on globalThis.__kdpValve__). On a
 * viral day most views hit a few popular URLs, so an hour of freshness turns almost every view into a
 * cache hit (~1–2 ms CPU instead of a full render). Uploads still show at once (deploy = new key).
 */
const BUSY_FRESH = 3600;
function valveBusy() {
  try {
    return Number(globalThis.__kdpValve__?.n || 1) > 1;
  } catch {
    return false;
  }
}
/** Longest stale window (s) for HTML when the page sets a larger stale-while-revalidate. */
const HTML_STALE_MAX = 86_400;
/**
 * Longer edge freshness (Oct 2026, TTFB): a watch page only changes on a deploy (new cache key),
 * an owner edit or an owner hide (both purged, see purgeAfterEdit), so it may stay fresh 6 h and be
 * served stale up to 7 days while one background render refreshes it. Category lists 30 min / 1 day.
 * Home and every other page keep HTML_FRESH_MAX.
 */
const WATCH_FRESH_MAX = 21_600;
const WATCH_STALE_MAX = 604_800;
const CATEGORY_FRESH_MAX = 1_800;
function htmlLimits(path) {
  // Locale watch pages (/ms/watch/, /en/watch/) are the same page in another language: same limits.
  if (/^\/(?:(?:ms|en)\/)?watch\//.test(path)) return [WATCH_FRESH_MAX, WATCH_STALE_MAX];
  if (path === "/kategori" || path.startsWith("/kategori/")) return [CATEGORY_FRESH_MAX, HTML_STALE_MAX];
  return [HTML_FRESH_MAX, HTML_STALE_MAX];
}
/** Longest time (s) any other cached response (images, xml, json) is kept. */
const OTHER_TTL_MAX = 86_400;
/** Background refreshes in flight in this isolate, so one stale page triggers one render. */
const refreshing = new Set();

function badRequest() {
  return new Response("Bad Request", {
    status: 400,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-robots-tag": "noindex",
      "x-content-type-options": "nosniff",
    },
  });
}

function hasMalformedPath(request) {
  try {
    decodeURI(new URL(request.url).pathname);
    return false;
  } catch {
    return true;
  }
}

function edgeCache() {
  try {
    return typeof caches !== "undefined" && caches.default ? caches.default : null;
  } catch {
    return null;
  }
}

/** Whether this request may be answered from / stored in the shared cache. */
function cacheableRequest(request, url) {
  if (request.method !== "GET") return false;
  if (request.headers.has("x-online-key") || request.headers.has("authorization")) return false;
  const p = url.pathname;
  if (p === "/pemilik" || p.startsWith("/pemilik/")) return false;
  if (p === "/api/online" || p.startsWith("/api/owner") || p.startsWith("/api/analytics")) return false;
  if (p.startsWith("/cdn-cgi/")) return false;
  return true;
}

/** Paths whose cached copy does not depend on the deploy (images, hashed or static files). */
const VERSION_FREE =
  /^\/(?:assets\/|thumb\/|videy-thumbs\/|api\/(?:img-proxy|tape-thumb|embed-thumb|puterin-thumb|og|frame)\b)|\.(?:jpe?g|png|webp|gif|avif|svg|ico|woff2?|css|js|mp4)$/i;

/**
 * Content key (Dec 2026, CPU cost): hash of the built server code + bundled data, written by
 * scripts/cf-patch-wrangler.mjs. The deploy version id changed on EVERY deploy, including the
 * ~hourly commits that only add videy-thumb images or touch data/ files the worker never reads, so
 * every such deploy threw away the edge page cache and the catalog snapshot in every data centre and
 * the next visitor of each page paid a full render (and cold isolates a ~3 s catalog build). The
 * content key only changes when the worker's code or bundled data changes. Hashed /assets names are
 * part of the bundle, so a code change that changes client files still starts a new cache. Without
 * the stamp (placeholder not replaced) the deploy version id is used as before.
 */
const CONTENT_KEY = "__KDP_CONTENT_KEY__";
function deployVersion(env) {
  if (/^[a-f0-9]{16,64}$/.test(CONTENT_KEY)) return CONTENT_KEY.slice(0, 16);
  const id = env?.CF_VERSION_METADATA?.id;
  return typeof id === "string" && id ? id.slice(0, 12) : "";
}

/** Cache key: the URL, plus the deploy version for pages and data. */
function cacheKey(url, env) {
  const v = VERSION_FREE.test(url.pathname) ? "" : deployVersion(env);
  if (!v) return new Request(url.toString(), { method: "GET" });
  const k = new URL(url.toString());
  k.searchParams.set("__edge_v", v);
  return new Request(k.toString(), { method: "GET" });
}

/**
 * Pages that may fall back to the previous deploy's copy: HTML routes only (no api, files, data).
 * Watch pages (/watch/, /v/) never do: a deploy can hide a video (hidden flag, hidden-ids list,
 * minor-guard) without any owner request to purge it, and the old copy would show that video once
 * more before the refresh finds the 404. They always render fresh, so visibility is checked first.
 */
function lastDeployKey(url, env) {
  if (!deployVersion(env) || VERSION_FREE.test(url.pathname)) return null;
  if (/^\/(?:(?:ms|en|id)\/)?(?:watch|v)\//.test(url.pathname)) return null;
  if (url.pathname.startsWith("/api/") || /\.[a-z0-9]{2,5}$/i.test(url.pathname)) return null;
  const k = new URL(url.toString());
  k.searchParams.set("__edge_v", "last");
  return new Request(k.toString(), { method: "GET" });
}

/** The page's client entry script (hashed name; it changes only when the client code changes). */
const ENTRY_ASSET_RE = /\/assets\/index-[A-Za-z0-9_-]+\.js/;

function directive(cc, name) {
  const m = cc.match(new RegExp(`(?:^|,)\\s*${name}\\s*=\\s*(\\d+)`, "i"));
  return m ? Number(m[1]) : null;
}

/** Fresh/stale seconds for a response, or null when it must not be shared. */
function cachePolicy(response, path = "") {
  if (response.status !== 200) return null;
  if (response.headers.has("set-cookie")) return null;
  // /thumb placeholder (no poster yet): kept only briefly, so a real image takes over soon.
  if (response.headers.has("x-thumb-fallback")) return { fresh: 300, stale: 0 };
  const cc = response.headers.get("cache-control") || "";
  if (!/\bpublic\b/i.test(cc) || /\b(private|no-store|no-cache)\b/i.test(cc)) return null;
  const ttl = directive(cc, "s-maxage") ?? directive(cc, "max-age");
  if (!ttl || ttl <= 0) return null;
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) {
    const swr = directive(cc, "stale-while-revalidate") || 0;
    const [freshMax, staleMax] = htmlLimits(path);
    return { fresh: Math.min(ttl, freshMax), stale: Math.min(swr, staleMax) };
  }
  // Catalog JSON feeds the same lists as the pages, so it follows the HTML freshness limit.
  if (type.includes("json")) return { fresh: Math.min(ttl, HTML_FRESH_MAX), stale: 0 };
  return { fresh: Math.min(ttl, OTHER_TTL_MAX), stale: 0 };
}

/** Stores a copy of `response` under `key`; the client copy keeps the app's own headers. */
function store(cache, key, response, policy, context, lastKey = null) {
  const headers = new Headers(response.headers);
  headers.set("x-edge-cc", response.headers.get("cache-control") || "");
  headers.set("x-edge-at", String(Date.now()));
  headers.set("x-edge-fresh", String(policy.fresh));
  headers.set("cache-control", `public, max-age=${policy.fresh + policy.stale}`);
  headers.delete("cdn-cache-control");
  const body = response.clone().body;
  if (!lastKey) {
    const put = cache.put(key, new Response(body, { status: 200, headers })).catch(() => undefined);
    if (context?.waitUntil) context.waitUntil(put);
    return;
  }
  // HTML page: the same bytes also go under the deploy-free key (see lastDeployKey), tagged with
  // the page's client entry script so a later deploy only reuses it while that script still exists.
  const put = new Response(body)
    .text()
    .then((text) => {
      const asset = text.match(ENTRY_ASSET_RE)?.[0] || "";
      const lastHeaders = new Headers(headers);
      if (asset) lastHeaders.set("x-edge-asset", asset);
      return Promise.all([
        cache.put(key, new Response(text, { status: 200, headers })),
        asset ? cache.put(lastKey, new Response(text, { status: 200, headers: lastHeaders })) : null,
      ]);
    })
    .catch(() => undefined);
  if (context?.waitUntil) context.waitUntil(put);
}

/** Cached entry → client response, restoring the app's cache-control and tagging the hit. */
function fromCache(hit, state) {
  const headers = new Headers(hit.headers);
  const original = headers.get("x-edge-cc");
  if (original) headers.set("cache-control", original);
  headers.delete("x-edge-cc");
  headers.delete("x-edge-at");
  headers.delete("x-edge-fresh");
  headers.delete("x-edge-asset");
  headers.set("x-edge-cache", state);
  return new Response(hit.body, { status: hit.status, headers });
}

/**
 * Shared page cache in KV (Jan 1, 2027, CPU cost). The Cache API above is per data centre, and
 * foreign visitors land on many of them, so most cache lookups missed and the isolate rendered the
 * page again, often on a fresh isolate that first had to load the whole catalog (0.5-6 s CPU; Workers
 * Logs Jan 1: 75% of /api/data detail and search requests used >0.5 s). KV is global: a page or JSON
 * rendered once anywhere is reused in every data centre for its fresh window.
 * - Only HTML pages and /api/data (the expensive renders). Images, likes, comments, etc. stay out,
 *   which keeps KV writes far under the included 1M a month.
 * - Same key as the Cache API (URL + content version), so a deploy that changes data or code starts
 *   fresh, exactly like the edge cache. Entries live only for their fresh window (no stale copies), so
 *   an owner hide behaves as before, and purgeAfterEdit deletes the KV copies too (globally).
 */
const KV_PAGE_PREFIX = "pc:";
const KV_PAGE_MAX_BYTES = 2_000_000;
const KV_DROP_HEADERS = new Set(["set-cookie", "date", "content-length", "content-encoding", "x-edge-cache", "age"]);
function pageKv(env) {
  const kv = env?.ANALYTICS_KV;
  return kv && typeof kv.get === "function" && typeof kv.put === "function" ? kv : null;
}
function kvPageKey(key) {
  const u = new URL(key.url);
  if (u.searchParams.get("__edge_v") === "last" || !u.searchParams.get("__edge_v")) return null;
  const p = u.pathname;
  if (!(p === "/api/data" || (!p.startsWith("/api/") && !/\.[a-z0-9]{2,5}$/i.test(p)))) return null;
  const k = KV_PAGE_PREFIX + u.host + p + u.search;
  return k.length <= 480 ? k : null;
}
async function kvPageGet(env, key) {
  const kv = pageKv(env);
  const k = kv ? kvPageKey(key) : null;
  if (!k) return null;
  try {
    const v = await kv.get(k, { type: "json" });
    if (!v || typeof v.b !== "string" || !Array.isArray(v.h) || !v.at || !v.fresh) return null;
    if (Date.now() - v.at >= v.fresh * 1000) return null;
    return v;
  } catch {
    return null;
  }
}
function kvPagePut(env, key, response, policy, context) {
  const kv = pageKv(env);
  const k = kv ? kvPageKey(key) : null;
  if (!k || !context?.waitUntil || !policy || policy.fresh < 60) return;
  const type = response.headers.get("content-type") || "";
  if (!type.includes("text/html") && !type.includes("json")) return;
  const h = [];
  for (const [name, value] of response.headers) if (!KV_DROP_HEADERS.has(name.toLowerCase())) h.push([name, value]);
  context.waitUntil(
    response
      .clone()
      .text()
      .then((b) => {
        if (b.length > KV_PAGE_MAX_BYTES) return;
        return kv.put(k, JSON.stringify({ at: Date.now(), fresh: policy.fresh, h, b }), { expirationTtl: Math.max(60, policy.fresh) });
      })
      .catch(() => undefined),
  );
}
/** KV entry → Response with the app's own headers, plus a copy into this data centre's cache. */
function kvPageResponse(v, env, context, cache, key, url) {
  const response = new Response(v.b, { status: 200, headers: v.h });
  const left = Math.floor(v.fresh - (Date.now() - v.at) / 1000);
  if (cache && left >= 30) {
    const policy = cachePolicy(response, url.pathname);
    if (policy) {
      const headers = new Headers(response.headers);
      headers.set("x-edge-cc", response.headers.get("cache-control") || "");
      headers.set("x-edge-at", String(v.at));
      headers.set("x-edge-fresh", String(v.fresh));
      headers.set("cache-control", `public, max-age=${left + policy.stale}`);
      headers.delete("cdn-cache-control");
      const put = cache.put(key, new Response(v.b, { status: 200, headers })).catch(() => undefined);
      if (context?.waitUntil) context.waitUntil(put);
    }
  }
  return response;
}
function kvPageDelete(env, keys, context) {
  const kv = pageKv(env);
  if (!kv || typeof kv.delete !== "function") return Promise.resolve();
  const names = [...new Set(keys.map((k) => kvPageKey(k)).filter(Boolean))];
  return Promise.all(names.map((n) => kv.delete(n).catch(() => undefined)));
}

async function renderAndStore(request, env, context, cache, key) {
  const response = await nitroHandler.fetch(request, env, context);
  const url = new URL(request.url);
  const policy = cachePolicy(response, url.pathname);
  const last = lastDeployKey(url, env);
  const html = (response.headers.get("content-type") || "").includes("text/html");
  if (policy) {
    store(cache, key, response, policy, context, html ? last : null);
    kvPagePut(env, key, response, policy, context);
  }
  // No longer cacheable (e.g. a video was hidden and now 404s): drop the old copy right away.
  else if (context?.waitUntil) {
    context.waitUntil(
      Promise.all([cache.delete(key), last ? cache.delete(last) : null]).catch(() => undefined),
    );
  }
  return response;
}

/** Background render that refreshes `key`, at most one per URL per isolate. */
function refreshInBackground(request, env, context, cache, key) {
  const href = key.url;
  if (refreshing.has(href) || !context?.waitUntil) return;
  refreshing.add(href);
  context.waitUntil(
    // One-shot yield so the cached copy is written to the visitor before the render (the catalog
    // build on a fresh isolate is ~0.7 s of synchronous CPU) takes the isolate's thread.
    new Promise((resolve) => setTimeout(resolve, 50))
      .then(async () => {
        // Another data centre may already have rendered a fresh copy: take it instead of rendering.
        const v = await kvPageGet(env, key);
        if (v) return kvPageResponse(v, env, context, cache, key, new URL(request.url));
        return renderAndStore(new Request(request), env, context, cache, key);
      })
      .then((r) => r.body?.cancel?.())
      .catch(() => undefined)
      .finally(() => refreshing.delete(href)),
  );
}

/**
 * First visit to a page after a deploy (Oct 2026, cold load): the new deploy's cache key is empty,
 * so without this every page in every data centre waited for a full render (2–6 s on a fresh isolate,
 * the bundled catalog is built once per isolate) after each of the ~10 deploys an hour on busy upload
 * days. Instead the previous deploy's copy is served at once as STALE while one background render
 * stores the new deploy's page, so the next visitor sees the new uploads. Only reused while its
 * client entry script still exists in this deploy's static assets (a code deploy that changes the
 * JS renders fresh as before) and within its own stale window (the cache drops it after that).
 */
async function previousDeployCopy(cache, url, env) {
  const last = lastDeployKey(url, env);
  if (!last || !env?.ASSETS?.fetch) return null;
  let hit = null;
  try {
    hit = (await cache.match(last)) || null;
  } catch {
    return null;
  }
  if (!hit) return null;
  const asset = hit.headers.get("x-edge-asset") || "";
  if (!asset.startsWith("/assets/")) return null;
  try {
    const res = await env.ASSETS.fetch(new Request(new URL(asset, url.origin).toString(), { method: "HEAD" }));
    if (res.status !== 200) return null;
  } catch {
    return null;
  }
  return hit;
}

async function cachedFetch(request, env, context, url) {
  const cache = edgeCache();
  if (!cache || !cacheableRequest(request, url)) return nitroHandler.fetch(request, env, context);
  const key = cacheKey(url, env);

  let hit = null;
  try {
    hit = (await cache.match(key)) || null;
  } catch {
    hit = null;
  }

  // Placeholder stored with the old 1 h lifetime: ignore it and render again.
  if (hit && hit.headers.has("x-thumb-fallback") && Number(hit.headers.get("x-edge-fresh") || 0) > 300) hit = null;

  if (hit) {
    const at = Number(hit.headers.get("x-edge-at") || 0);
    const stored = Number(hit.headers.get("x-edge-fresh") || 0);
    // Busy day: keep cached pages fresh longer (only entries this wrapper stored, never /thumb placeholders).
    const fresh = at && stored > 0 && !hit.headers.has("x-thumb-fallback") && valveBusy() ? Math.max(stored, BUSY_FRESH) : stored;
    // Entries written by a route itself (e.g. /thumb) carry no x-edge-at: their own max-age governs.
    if (!at || Date.now() - at < fresh * 1000) return fromCache(hit, "HIT");
    // Stale but within its stale window (the cache drops it after that): serve it, refresh once.
    refreshInBackground(request, env, context, cache, key);
    return fromCache(hit, "STALE");
  }

  const shared = await kvPageGet(env, key);
  if (shared) {
    const res = kvPageResponse(shared, env, context, cache, key, url);
    res.headers.set("x-edge-cache", "HIT-KV");
    return res;
  }

  const previous = await previousDeployCopy(cache, url, env);
  if (previous) {
    refreshInBackground(request, env, context, cache, key);
    return fromCache(previous, "STALE");
  }

  const response = await renderAndStore(request, env, context, cache, key);
  if (!cachePolicy(response, url.pathname)) return response;
  const headers = new Headers(response.headers);
  headers.set("x-edge-cache", "MISS");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Owner Edit: brand the typed title. Any parsing problem leaves the request untouched. */
async function brandEditRequest(request) {
  if (!request.headers.has("x-online-key")) return request;
  let text = "";
  try {
    text = await request.clone().text();
  } catch {
    return request;
  }
  if (!text || text.length > 20_000) return request;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return request;
  }
  if (body?.action !== "edit-video" || typeof body.title !== "string") return request;
  const typed = body.title.replace(/\s+/g, " ").trim();
  if (!typed) return request;
  const branded = brandUploadTitle(typed);
  if (!branded || branded.length > 200) return request;
  return new Request(request, { body: JSON.stringify({ ...body, title: branded }) });
}

/**
 * /thumb/<id> placeholder (the route found no poster): a Videy video has its own frame as a static
 * file (public/videy-thumbs/<id>.jpg, videy-thumbs workflow), so that is served instead; anything
 * else gets the pixel-art penguin brand poster (/brand-poster-v2.jpg, same as the header logo and
 * og image). Both come from the static assets binding, only on placeholder answers.
 */
async function realThumb(env, url, response) {
  if (!response.headers.has("x-thumb-fallback") || !env?.ASSETS?.fetch) return response;
  const id = decodeURIComponent(url.pathname.slice("/thumb/".length)).replace(/\.(jpe?g|webp|png)$/i, "");
  const tries = /^[A-Za-z0-9]{4,40}$/.test(id)
    ? [[`/videy-thumbs/${id}.jpg`, "public, max-age=2592000, stale-while-revalidate=604800", "videy"]]
    : [];
  tries.push(["/brand-poster-v2.jpg", "public, max-age=300", "brand"]);
  for (const [path, cc, tag] of tries) {
    try {
      const res = await env.ASSETS.fetch(new Request(new URL(path, url.origin).toString()));
      if (!res.ok || !/image\/jpe?g/i.test(res.headers.get("content-type") || "")) continue;
      const headers = new Headers({ "content-type": "image/jpeg", "cache-control": cc, "x-thumb-src": tag });
      const edge = response.headers.get("x-edge-cache");
      if (edge) headers.set("x-edge-cache", edge);
      if (tag === "brand") headers.set("x-thumb-fallback", "1");
      return new Response(res.body, { status: 200, headers });
    } catch {
      /* next */
    }
  }
  return response;
}

const PURGE_HOSTS = ["https://koleksidrpinguin.com", "https://www.koleksidrpinguin.com"];

function purgeKeys(env, id, category, titles = []) {
  const paths = [`/watch/${id}`, "/ms/watch/" + id, "/en/watch/" + id, "/", "/kategori/videy"];
  // Client JSON for the same video (src/lib/catalog/client.ts param order), edge cached 1 h.
  const eid = encodeURIComponent(id);
  paths.push(`/api/data?type=detail&id=${eid}&v=2`, `/api/data?type=related&limit=12&id=${eid}&v=2`);
  // Keyword-slug watch URLs (src/lib/watch-slug.ts) for the new title (and the old one when the
  // response names it): the slugged page is the cached one, in every language.
  for (const t of titles) {
    const slug = typeof t === "string" ? watchSlug(t) : "";
    if (slug) for (const pre of ["", "/ms", "/en"]) paths.push(`${pre}/watch/${id}/${slug}`);
  }
  if (category && /^[A-Za-z0-9_-]{1,60}$/.test(category)) paths.push(`/kategori/${category}`);
  const keys = [];
  for (const origin of PURGE_HOSTS) {
    for (const p of paths) {
      const u = new URL(p, origin);
      keys.push(cacheKey(u, env));
      const last = lastDeployKey(u, env);
      if (last) keys.push(last);
    }
  }
  return keys;
}

/** Owner satellite save: drop the cached public config so the next sync reads the new copy. */
async function purgeSatelitConfig(response, env, context) {
  const cache = edgeCache();
  if (!cache || !context?.waitUntil || response.status !== 200) return;
  let data = null;
  try {
    data = await response.clone().json();
  } catch {
    return;
  }
  if (!data?.ok || data.purgeConfig !== true) return;
  const keys = [];
  for (const origin of PURGE_HOSTS) keys.push(cacheKey(new URL("/api/satelit/config.json", origin), env));
  context.waitUntil(Promise.all(keys.map((key) => cache.delete(key).catch(() => false))));
}

/** After a successful owner edit: drop the cached pages that show the edited video. */
/**
 * Slug text of the canonical /watch/<id>/<slug> URL (from the app's own 301 for /watch/<id>), as a
 * title-like string purgeKeys can slug again; "" when the page has no slug or the lookup fails.
 */
async function currentWatchTitleSlug(env, context, id) {
  try {
    const res = await nitroHandler.fetch(new Request(`${PURGE_HOSTS[0]}/watch/${id}`, { method: "HEAD", redirect: "manual" }), env, context);
    const loc = res.status === 301 ? res.headers.get("location") || "" : "";
    const m = /^\/watch\/[^/]+\/([a-z0-9-]+)$/.exec(loc ? new URL(loc, PURGE_HOSTS[0]).pathname : "");
    return m ? m[1].replace(/-/g, " ") : "";
  } catch {
    return "";
  }
}

async function purgeAfterEdit(request, response, env, context) {
  const cache = edgeCache();
  if (!cache || !context?.waitUntil || response.status !== 200) return;
  let data = null;
  try {
    data = await response.clone().json();
  } catch {
    return;
  }
  const id = typeof data?.id === "string" ? data.id : "";
  const hideChange = typeof data?.hidden === "boolean";
  const descChange = typeof data?.description === "string";
  const asked = data?.purge === true;
  if (!data?.ok || !/^[A-Za-z0-9_-]{3,64}$/.test(id) || (!data.title && !data.category && !hideChange && !descChange && !asked))
    return;
  const keys = purgeKeys(env, id, typeof data.category === "string" ? data.category : "", [data.title, data.previousTitle]);
  const run = async () => {
    // The cached watch page lives at its keyword-slug URL; ask the app which one (owner edits only).
    const extra = purgeKeys(env, id, "", [await currentWatchTitleSlug(env, context, id)]).filter((k) => /\/watch\/[^/]+\/[^/?]+/.test(k.url));
    return Promise.all([...[...keys, ...extra].map((k) => cache.delete(k).catch(() => false)), kvPageDelete(env, [...keys, ...extra])]);
  };
  context.waitUntil(
    run().then(() => new Promise((r) => setTimeout(r, 29_000))).then(run).catch(() => undefined),
  );
}

/**
 * /pemilik "DomesticVids" card (Jan 1, 2027): visits, sources, countries and pages of
 * domesticvids.pages.dev from Cloudflare Web Analytics (free beacon on that site, no Worker there).
 * Owner key only; read with the existing CF_GUARD_TOKEN (Account Analytics Read). Cached 10 min in
 * this data centre under an /api/owner… key, which the public edge cache never serves.
 */
const DV_SITE_TAG = "2dc3eca6534a4a78b70200dfae0fcf72";
const DV_ACCOUNT = "1ef0240f16747fd792f70e13c29790e0";
async function ownerKeyOk(request, env) {
  const secret = String(env?.ONLINE_VIEW_SECRET || env?.OWNER_SECRET || env?.PEMILIK_SECRET || "").trim();
  const given = String(request.headers.get("x-online-key") || "").trim();
  if (!secret || !given) return false;
  return timingSafeEqualStr(given, secret);
}
async function ownerDvStats(request, env) {
  const out = (data, status = 200) =>
    Response.json(data, { status, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
  if (!(await ownerKeyOk(request, env))) return out({ ok: false, error: "forbidden" }, 403);
  const token = String(env?.CF_GUARD_TOKEN || "");
  if (!token) return out({ ok: false, error: "not_configured" }, 503);
  const cache = edgeCache();
  const ck = new Request(new URL("/api/owner-dv-cache-v1", request.url).toString());
  try {
    const hit = cache ? await cache.match(ck) : null;
    if (hit) return out({ ...(await hit.json()), cached: true });
  } catch {
    /* fall through */
  }
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const f = `{siteTag: "${DV_SITE_TAG}", datetime_geq: "${since}", bot: 0}`;
  const g = (name, dim) =>
    `${name}: rumPageloadEventsAdaptiveGroups(limit: ${name === "days" ? 10 : 15}, filter: ${f}, orderBy: [${name === "days" ? "date_ASC" : "sum_visits_DESC"}]) { count sum { visits } dimensions { ${dim} } }`;
  const query = `{ viewer { accounts(filter: {accountTag: "${DV_ACCOUNT}"}) { ${g("days", "date")} ${g("refs", "refererHost")} ${g("countries", "countryName")} ${g("pages", "requestPath")} } } }`;
  let r;
  try {
    const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ query }),
    });
    r = await res.json();
  } catch {
    return out({ ok: false, error: "busy" }, 503);
  }
  const acc = r?.data?.viewer?.accounts?.[0];
  if (!acc) return out({ ok: false, error: "analytics", hint: String(r?.errors?.[0]?.message || "").slice(0, 160) }, 502);
  const rows = (list, key) => (list || []).map((x) => ({ key: x.dimensions?.[key] ?? "", visits: x.sum?.visits || 0, views: x.count || 0 }));
  const data = {
    ok: true,
    site: "https://domesticvids.pages.dev",
    at: new Date().toISOString(),
    days: rows(acc.days, "date"),
    refs: rows(acc.refs, "refererHost"),
    countries: rows(acc.countries, "countryName"),
    pages: rows(acc.pages, "requestPath"),
  };
  try {
    if (cache) await cache.put(ck, new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "cache-control": "public, max-age=600" } }));
  } catch {
    /* optional */
  }
  return out(data);
}

/** Cron heartbeat (step 1 of the upload queue): only records the last run in KV. */
const CRON_LAST_KEY = "cron:last";
const FLUSH_LAST_KEY = "cron:flush:last";
const FLUSH_REAL_KEY = "cron:flush:realAt";
const FLUSH_EVERY_MS = 55 * 60_000;
const QUEUE_FLAG_KEY = "bot:queue:on";
const QUEUE_DEFAULT_MODE = "1"; // must match src/lib/bot/upload-handler.js

async function queueMode(env) {
  try {
    const v = String((await env?.ANALYTICS_KV?.get(QUEUE_FLAG_KEY)) ?? "").trim();
    return v || QUEUE_DEFAULT_MODE;
  } catch {
    return "0";
  }
}

/**
 * Step 2 dry-run flush: reads the shadow copies (bot:qdry:*) of real Videy uploads, groups them per
 * feed file and checks each against GitHub (read-only). Commits nothing. Report -> cron:flush:last.
 */
async function dryFlush(env) {
  const kv = env?.ANALYTICS_KV;
  if (!kv?.list) return;
  const listed = await kv.list({ prefix: "bot:qdry:", limit: 200 });
  const keys = (listed?.keys || []).map((k) => k.name);
  const byFile = new Map();
  let bad = 0;
  for (const name of keys) {
    try {
      const v = JSON.parse((await kv.get(name)) || "null");
      if (!v?.record?.id) {
        bad += 1;
        continue;
      }
      const f = String(v.fileName || "videos.json");
      byFile.set(f, [...(byFile.get(f) || []), v.record]);
    } catch {
      bad += 1;
    }
  }
  const files = {};
  for (const [f, recs] of byFile) {
    const got = await fetchJsonFromGithub(env, f === "videos.json" ? "videos-latest.json" : f);
    const ids = new Set((got.items || []).map((x) => String(x?.id || "").toLowerCase()));
    const inGithub = recs.filter((r) => ids.has(String(r.id).toLowerCase())).length;
    files[f] = { queued: recs.length, inGithub, wouldCreate: recs.length - inGithub, readOk: Boolean(got.ok) };
  }
  await kv.put(
    FLUSH_LAST_KEY,
    JSON.stringify({ at: new Date().toISOString(), mode: "dry", entries: keys.length, bad, files }),
  );
  for (const name of keys) await kv.delete(name).catch(() => undefined);
}

/** Telegram text to a chat (bot token from the existing Worker secrets). Never throws. */
async function tgText(env, chatId, text) {
  const token = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 3900), disable_web_page_preview: true }),
    });
  } catch {
    /* report only */
  }
}

/** Ask GitHub to run videy-thumbs.yml now (same token as the bot). Never throws. */
async function triggerThumbs(env) {
  const token = String(env?.GITHUB_TOKEN || env?.GH_TOKEN || "").trim();
  if (!token) return "no-token";
  try {
    const r = await fetch(
      "https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn/actions/workflows/videy-thumbs.yml/dispatches",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "kdp-telegram-bot",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ref: "main" }),
      },
    );
    return String(r.status);
  } catch {
    return "error";
  }
}

/**
 * Real flush (mode "1"): all queued Videy records -> ONE upsertVideosBatch per feed file (one commit,
 * one deploy). Entries are deleted only after GitHub accepted them; on failure they stay for the next
 * run and the uploader is told. Each chat gets a final report.
 */
async function realFlush(env) {
  const kv = env?.ANALYTICS_KV;
  if (!kv?.list) return;
  const listed = await kv.list({ prefix: "bot:q:", limit: 500 });
  const keys = (listed?.keys || []).map((k) => k.name);
  // At most one real flush (= one commit + one deploy) per ~hour, whatever the cron schedule is
  // (a deploy may keep an older */10 trigger).
  const lastReal = Number((await kv.get(FLUSH_REAL_KEY)) || 0);
  if (keys.length && Date.now() - lastReal < FLUSH_EVERY_MS) {
    await kv.put(
      FLUSH_LAST_KEY,
      JSON.stringify({ at: new Date().toISOString(), mode: "1", entries: keys.length, waiting: true, nextAfter: new Date(lastReal + FLUSH_EVERY_MS).toISOString() }),
    );
    return;
  }
  if (keys.length) await kv.put(FLUSH_REAL_KEY, String(Date.now()));
  if (!keys.length) {
    await kv.put(FLUSH_LAST_KEY, JSON.stringify({ at: new Date().toISOString(), mode: "1", entries: 0 }));
    return;
  }
  const { byFile, count } = await readFlushGroups(kv, keys, 500);
  // Videy only: re-check each queued file right before it goes live; dead (404 on 3 tries) -> stored hidden.
  // 8 at a time: a few hundred queued links must not serialize into minutes inside the cron budget.
  const deadCheck = [];
  for (const entries of byFile.values()) {
    for (const x of entries) {
      if (String(x.record?.category || "") !== "videy" || x.record.hidden) continue;
      deadCheck.push(x);
    }
  }
  let dcNext = 0;
  await Promise.all(
    Array.from({ length: Math.min(8, deadCheck.length) || 1 }, async () => {
      while (dcNext < deadCheck.length) {
        const x = deadCheck[dcNext++];
        try {
          if (await isDeadVideyFile(x.record.id)) x.record = { ...x.record, hidden: true, hidden_reason: DEAD_VIDEY_REASON };
        } catch {
          /* treat as alive */
        }
      }
    }),
  );
  const files = {};
  const perChat = new Map();
  let committed = 0;
  for (const [f, entries] of byFile) {
    let result;
    try {
      result = await upsertVideosBatch(env, f, entries.map((x) => x.record));
    } catch (err) {
      result = { ok: false, errors: [String(err?.message || err)] };
    }
    files[f] = { queued: entries.length, ok: Boolean(result?.ok), created: result?.created || 0, skipped: result?.skipped || 0, errors: (result?.errors || []).slice(0, 3) };
    const created = new Set((result?.records || []).map((r) => String(r.id || "").toLowerCase()));
    for (const x of entries) {
      const chat = String(x.chatId || "");
      const lines = perChat.get(chat) || [];
      if (!result?.ok) lines.push(`⚠️ ${x.record.id} — ${x.title || ""} (gagal, dicoba lagi flush berikutnya)`);
      else if (created.has(String(x.record.id).toLowerCase()) && x.record.hidden_reason === DEAD_VIDEY_REASON)
        lines.push(`🙈 ${x.record.id} — ${x.title || ""} · disembunyikan: video mati`);
      else if (created.has(String(x.record.id).toLowerCase())) lines.push(`✅ ${x.record.id} — ${x.title || ""}`);
      else lines.push(`⏭️ ${x.record.id} — ${x.title || ""} (sudah ada)`);
      perChat.set(chat, lines);
    }
    if (result?.ok) {
      committed += result.created || 0;
      for (const name of new Set(entries.map(x => x.name))) await kv.delete(name).catch(() => undefined);
    }
  }
  const thumbs = committed > 0 ? await triggerThumbs(env) : "skip";
  await kv.put(
    FLUSH_LAST_KEY,
    JSON.stringify({ at: new Date().toISOString(), mode: "1", entries: count, committed, thumbs, files }),
  );
  for (const [chat, lines] of perChat) {
    await tgText(env, chat, [`Flush antrean selesai: ${lines.filter((l) => l.startsWith("✅")).length} tayang setelah deploy (±3 menit).`, "", ...lines].join("\n"));
  }
}

/**
 * Videy thumbnails without relying on GitHub's (unreliable) schedule:
 *  - every ~6 h the cron dispatches videy-thumbs.yml (it skips ffmpeg when nothing is missing);
 *  - commits made by that workflow (github-actions[bot]) do not trigger a Cloudflare deploy, so when
 *    a new thumbs commit shows up, the cron writes a tiny stamp file with the bot token
 *    (data/.thumbs-deploy.json), which does deploy. At most one such commit per new thumbs commit.
 */
const THUMBS_DISPATCH_KEY = "thumbs:dispatchAt";
const THUMBS_SEEN_KEY = "thumbs:deployedSha";
const THUMBS_STATUS_KEY = "thumbs:status";
// Dec 29, 2026 (cost cut): every ~6 h instead of ~2 h. Each new thumbs commit ends in a deploy (stamp below),
// and every deploy empties the per-deploy edge page cache in every data centre (~2 s CPU per re-render).
const THUMBS_EVERY_MS = 355 * 60_000;
const REPO_API = "https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn";

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "kdp-telegram-bot",
    "Content-Type": "application/json",
  };
}

const DEAD_VIDEY_REASON = "dead-videy-mp4";

function videyFileUrl(id) {
  const s = String(id || "");
  return `https://cdn.videy.co/${s}.${s.length === 9 && s.endsWith("2") ? "mov" : "mp4"}`;
}

/** True only when cdn.videy.co answers 404/410 on 3 tries (cache-busted, ~1.5 s apart). */
async function isDeadVideyFile(id) {
  if (!/^[A-Za-z0-9]{4,40}$/.test(String(id || ""))) return false;
  for (let t = 0; t < 3; t++) {
    if (t) await new Promise((r) => setTimeout(r, 1500));
    try {
      const r = await fetch(`${videyFileUrl(id)}?cb=${Date.now()}${t}`, {
        headers: { Range: "bytes=0-1", "User-Agent": "Mozilla/5.0" },
        redirect: "follow",
      });
      try {
        await r.body?.cancel();
      } catch {
        /* ignore */
      }
      if (r.status !== 404 && r.status !== 410) return false;
    } catch {
      return false;
    }
  }
  return true;
}


async function thumbsTick(env) {
  const kv = env?.ANALYTICS_KV;
  const token = String(env?.GITHUB_TOKEN || env?.GH_TOKEN || "").trim();
  if (!kv || !token) return;
  const status = {};
  const lastDispatch = Number((await kv.get(THUMBS_DISPATCH_KEY)) || 0);
  if (Date.now() - lastDispatch > THUMBS_EVERY_MS) {
    status.dispatch = await triggerThumbs(env);
    await kv.put(THUMBS_DISPATCH_KEY, String(Date.now()));
  }
  // Latest commit touching public/videy-thumbs.
  const [r, rh] = await Promise.all(
    ["public/videy-thumbs", "src/lib/catalog/hidden-ids.js"].map((p) =>
      fetch(`${REPO_API}/commits?path=${p}&per_page=1&sha=main`, { headers: ghHeaders(token) }),
    ),
  );
  if (r.ok && rh.ok) {
    const [c] = await r.json();
    const [ch] = await rh.json();
    // Only bot (workflow) commits need the stamp; user-token commits deploy on their own.
    const bot = (x) => /github-actions/i.test(String(x?.author?.login || x?.commit?.author?.name || ""));
    const pick = [c, ch].filter(bot).sort((a, b) => String(b?.commit?.committer?.date || "").localeCompare(String(a?.commit?.committer?.date || "")))[0];
    const sha = String(pick?.sha || (await kv.get(THUMBS_SEEN_KEY)) || "");
    const seen = String((await kv.get(THUMBS_SEEN_KEY)) || "");
    status.thumbsSha = sha.slice(0, 7);
    if (sha && sha !== seen) {
      const p = `${REPO_API}/contents/data/.thumbs-deploy.json`;
      const cur = await fetch(`${p}?ref=main`, { headers: ghHeaders(token) });
      const curSha = cur.ok ? (await cur.json())?.sha : undefined;
      const body = {
        message: "chore: deploy new Videy thumbnails [skip ci]", // ikut scheduled-deploy.yml (Dec 31, 2026: hemat CPU, cache tidak kosong tiap thumbnail)
        content: btoa(JSON.stringify({ thumbsCommit: sha, at: new Date().toISOString() }) + "\n"),
        branch: "main",
        ...(curSha ? { sha: curSha } : {}),
      };
      const put = await fetch(p, { method: "PUT", headers: ghHeaders(token), body: JSON.stringify(body) });
      status.stamp = String(put.status);
      if (put.ok) await kv.put(THUMBS_SEEN_KEY, sha);
    }
  } else {
    status.commits = String(r.status);
  }
  await kv.put(THUMBS_STATUS_KEY, JSON.stringify({ at: new Date().toISOString(), ...status }));
}

async function cronStatus(env) {
  let last = null;
  let flush = null;
  let thumbs = null;
  try {
    last = (await env?.ANALYTICS_KV?.get(CRON_LAST_KEY)) || null;
    flush = (await env?.ANALYTICS_KV?.get(FLUSH_LAST_KEY)) || null;
    thumbs = (await env?.ANALYTICS_KV?.get(THUMBS_STATUS_KEY)) || null;
  } catch {
    last = null;
  }
  const mode = await queueMode(env);
  return new Response(JSON.stringify({ ok: true, last, mode, flush, thumbs }), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

/**
 * Anti-scrape guard for the catalog API (/api/data): obvious HTTP libraries and download tools
 * (curl, wget, python-requests, scrapy, yt-dlp, Go, Java, axios, ...) or an empty user agent get a
 * 403 before the edge cache, so they cannot page through the catalog or harvest player links via
 * type=detail. Browsers (our own pages) and search crawlers are untouched. No KV/D1, no cost.
 * Requests with the owner key pass (owner tools).
 */
const SCRAPER_UA =
  /\b(?:curl|wget|python-requests|python-urllib|aiohttp|httpx|scrapy|yt-dlp|youtube-dl|go-http-client|java\/|okhttp|axios|node-fetch|undici|libwww-perl|httrack|httpclient|guzzle|colly|ahrefsbot|semrushbot|mj12bot|dotbot|petalbot|bytespider|gptbot|ccbot|claudebot|dataforseobot|serpstatbot)\b/i;

function scraperBlocked(request, url) {
  if (url.pathname !== "/api/data") return false;
  if (request.headers.has("x-online-key")) return false;
  const ua = (request.headers.get("user-agent") || "").trim();
  return !ua || SCRAPER_UA.test(ua);
}

async function workerGuard(env) {
  const { notes, problems } = await runCostAndBotGuard(String(env.CF_GUARD_TOKEN || ""));
  await env?.ANALYTICS_KV?.put("guard:last", JSON.stringify({ at: new Date().toISOString(), notes, problems }));
  if (!problems.length) return;
  const token = String(env.GITHUB_TOKEN || env.GH_TOKEN || "").replace(/^GH_TOKEN\s*=\s*/i, "").trim();
  if (!token) return;
  const api = (p, init = {}) =>
    fetch(`https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn${p}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "koleksi-guard-worker", ...(init.headers || {}) },
    });
  const body = ["## 🛡️ Penjaga situs (cron Worker)", "", ...notes.map((n) => `- ${n}`), "", "### Perlu dicek", ...problems.map((p) => `- ${p}`)].join("\n");
  const open = await (await api("/issues?state=open&labels=penjaga&per_page=5")).json().catch(() => []);
  const existing = Array.isArray(open) ? open.find((i) => i.title === "🛡️ Penjaga situs") : null;
  if (existing) await api(`/issues/${existing.number}/comments`, { method: "POST", body: JSON.stringify({ body }) });
  else await api("/issues", { method: "POST", body: JSON.stringify({ title: "🛡️ Penjaga situs", body, labels: ["penjaga"] }) });
}

export default {
  ...nitroHandler,
  async scheduled(event, env, context) {
    try {
      await env?.ANALYTICS_KV?.put(
        CRON_LAST_KEY,
        JSON.stringify({ at: new Date().toISOString(), cron: event?.cron || "" }),
      );
    } catch {
      /* heartbeat only */
    }
    try {
      const mode = await queueMode(env);
      if (mode === "dry") await dryFlush(env);
      else if (mode === "1") {
        // Shadow copies left from dry mode are no longer needed.
        await dryFlush(env).catch(() => undefined);
        await realFlush(env);
      }
    } catch (err) {
      try {
        await env?.ANALYTICS_KV?.put(
          FLUSH_LAST_KEY,
          JSON.stringify({ at: new Date().toISOString(), error: String(err?.message || err).slice(0, 200) }),
        );
      } catch {
        /* ignore */
      }
    }
    try {
      await thumbsTick(env);
    } catch (err) {
      try {
        await env?.ANALYTICS_KV?.put(THUMBS_STATUS_KEY, JSON.stringify({ at: new Date().toISOString(), error: String(err?.message || err).slice(0, 200) }));
      } catch {
        /* ignore */
      }
    }
    // Discord #update-video auto-post (hourly, max 3 new public videos, dedup in KV discord:posted).
    // Isolated: any failure is recorded in KV discord:last and never affects the steps above.
    try {
      await runDiscordPost(env);
    } catch (err) {
      try {
        await env?.ANALYTICS_KV?.put("discord:last", JSON.stringify({ at: new Date().toISOString(), error: String(err?.message || err).slice(0, 200) }));
      } catch {
        /* ignore */
      }
    }
    // Plurk auto-post (hourly, max 2 new public videos, dedup in KV plurk:posted, Adults-Only porn=1).
    // Isolated: any failure is recorded in KV plurk:last and never affects Discord or the steps above.
    try {
      await runPlurkPost(env);
    } catch (err) {
      try {
        await env?.ANALYTICS_KV?.put("plurk:last", JSON.stringify({ at: new Date().toISOString(), error: String(err?.message || err).slice(0, 200) }));
      } catch {
        /* ignore */
      }
    }
    // Penjaga biaya + bot boros (Jan 1, 2027): tiap 6 jam (jam UTC 0/6/12/18), beberapa subrequest ke API
    // Cloudflare, CPU kecil. Hasil di KV guard:last; ada masalah -> issue GitHub "🛡️ Penjaga situs".
    try {
      if (env?.CF_GUARD_TOKEN && new Date().getUTCHours() % 6 === 0) await workerGuard(env);
    } catch (err) {
      try {
        await env?.ANALYTICS_KV?.put("guard:last", JSON.stringify({ at: new Date().toISOString(), error: String(err?.message || err).slice(0, 200) }));
      } catch {
        /* ignore */
      }
    }
    if (typeof nitroHandler.scheduled === "function") {
      try {
        await nitroHandler.scheduled(event, env, context);
      } catch {
        /* keep cron alive */
      }
    }
  },
  async fetch(request, env, context) {
    if (hasMalformedPath(request)) return badRequest();
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return nitroHandler.fetch(request, env, context);
    }
    if (scraperBlocked(request, url)) {
      return new Response("forbidden", { status: 403, headers: { "cache-control": "private, no-store" } });
    }
    if (url.pathname === "/api/cron-status" && request.method === "GET") return cronStatus(env);
    if (url.pathname === "/api/owner-dv-stats" && request.method === "GET") return ownerDvStats(request, env);
    // Wynq removed (Dec 13, 2026): its old hand-off page and link proxy answer 404 instead of falling through to the app.
    if ((url.pathname === "/static/lk7.html" || url.pathname === "/static/lk7.json") && (request.method === "GET" || request.method === "HEAD")) {
      return new Response("not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    if (request.method === "POST" && url.pathname === "/api/owner-satelit" && request.headers.has("x-online-key")) {
      const response = await nitroHandler.fetch(request, env, context);
      await purgeSatelitConfig(response, env, context).catch(() => undefined);
      return response;
    }
    if (request.method === "POST" && (url.pathname === "/api/owner-videy" || url.pathname === "/api/owner-tools")) {
      const req = url.pathname === "/api/owner-tools" ? await brandEditRequest(request).catch(() => request) : request;
      const response = await nitroHandler.fetch(req, env, context);
      await purgeAfterEdit(request, response, env, context).catch(() => undefined);
      return response;
    }
    // Owner hide/unhide (POST /api/player-log, action owner-hide): purge the cached watch page so a
    // hidden video disappears now instead of after the 6 h watch freshness. Only owner requests
    // (key header) are inspected; visitor logs pass straight through.
    if (request.method === "POST" && url.pathname === "/api/player-log" && request.headers.has("x-online-key")) {
      const response = await nitroHandler.fetch(request, env, context);
      await purgeAfterEdit(request, response, env, context).catch(() => undefined);
      return response;
    }
    // Build-time prerender (scripts/prerender.mjs, local workerd only; production never has this var):
    // render straight through, without the edge/KV page caches.
    if (env?.KDP_PRERENDER === "1") {
      globalThis.__KDP_STATIC_BUILD__ = true;
      return nitroHandler.fetch(request, env, context);
    }
    if (url.pathname.startsWith("/thumb/") && request.method === "GET") {
      let res;
      try {
        res = await cachedFetch(request, env, context, url);
      } catch {
        res = await nitroHandler.fetch(request, env, context);
      }
      return realThumb(env, url, res).catch(() => res);
    }
    try {
      return await cachedFetch(request, env, context, url);
    } catch {
      return nitroHandler.fetch(request, env, context);
    }
  },
};
