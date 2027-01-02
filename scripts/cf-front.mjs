/**
 * Front Worker entry (Jan 2027, CPU cost). Becomes .output/server/front.mjs and the Worker `main`
 * (scripts/cf-patch-wrangler.mjs). It imports nothing heavy: the full app (index.mjs, ~2.4 MB code
 * + catalog) is only loaded with a dynamic import when a request really needs it, so a fresh isolate
 * that only serves prebuilt pages never pays the ~1 s app start-up.
 *
 * Public pages and their catalog JSON are rendered once per build (scripts/prerender.mjs) into the
 * static assets (<path>.html and /_s/...json). For an anonymous GET/HEAD without a query parameter
 * that changes the page, the prebuilt file is served straight from the ASSETS binding. Everything
 * else (search ?q=, ?page=, ?s=, owner panel, APIs, thumbs, a path that has no prebuilt file) goes to
 * the app exactly as before.
 *
 * Moderation stays immediate: a watch page or /_s JSON of a video the owner hid after the build
 * (KV owner:hide:v1 / owner:catalog-block:v1, read at most every 30 s per isolate) is never served
 * from the prebuilt copy; the app answers instead (404 / removed page). Owner changes also ask
 * GitHub for a rebuild (the existing scheduled-deploy.yml, mode rebuild) so lists drop the video within
 * minutes. GitHub keeps at most one waiting run, so a burst of owner edits becomes one build.
 */
// A promise started in one request cannot settle inside another on Workers: if the visitor who
// triggered the first load leaves early, later awaits throw. Drop the shared promise and start again.
let appPromise = null;
async function app() {
  for (let attempt = 0; ; attempt++) {
    const p = (appPromise ??= import("./index.mjs").then((m) => m.default));
    try {
      return await p;
    } catch (err) {
      if (appPromise === p) appPromise = null;
      if (attempt >= 1) throw err;
    }
  }
}

/** Query parameters that never change the rendered page (tracking, cache busters). */
const NEUTRAL_PARAM = /^(?:utm_[a-z]+|fbclid|gclid|yclid|msclkid|ttclid|ref|src|source|from|via|v|_|s_|amp)$/i;

function staticEligible(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (request.headers.has("x-online-key") || request.headers.has("authorization")) return false;
  const p = url.pathname;
  if (p.startsWith("/api/") || p.startsWith("/pemilik") || p.startsWith("/cdn-cgi/") || p.startsWith("/thumb/")) return false;
  if (p.length > 1 && p.endsWith("/")) return false; // app normalises trailing slashes
  for (const key of url.searchParams.keys()) if (!NEUTRAL_PARAM.test(key)) return false;
  return true;
}

const WATCH_ID = /^\/(?:(?:ms|en|id)\/)?(?:watch|v)\/([^/]+)/;
const STATIC_ID = /^\/_s\/(?:detail|related)\/([^/]+)\.json$/;

let hidden = { at: 0, ids: new Set(), loading: null };
async function loadHidden(env) {
  const kv = env?.ANALYTICS_KV;
  if (!kv) return new Set();
  const ids = new Set();
  for (const key of ["owner:hide:v1", "owner:catalog-block:v1"]) {
    const raw = await kv.get(key); // throws on KV failure -> caller treats as "unknown"
    if (!raw) continue;
    const obj = JSON.parse(raw);
    const map = obj && typeof obj === "object" ? obj.ids : null;
    if (map && typeof map === "object") for (const id of Object.keys(map)) ids.add(id);
  }
  return ids;
}
/** true = hidden (or moderation state unknown): never serve the prebuilt copy. */
async function isHiddenNow(id, env) {
  const now = Date.now();
  if (now - hidden.at > 30_000) {
    hidden.loading ??= loadHidden(env)
      .then((ids) => {
        hidden = { at: Date.now(), ids, loading: null };
      })
      .catch(() => {
        hidden = { at: 0, ids: hidden.ids, loading: null };
        throw new Error("kv");
      });
    const p = hidden.loading;
    try {
      await p;
    } catch {
      // KV failure, or the load belonged to a request that already ended (its promise can never
      // settle here): forget it so the next visitor starts a fresh read instead of waiting forever.
      if (hidden.loading === p) hidden.loading = null;
      return true;
    }
  }
  return hidden.ids.has(id);
}

function pageId(pathname) {
  const m = pathname.match(WATCH_ID) || pathname.match(STATIC_ID);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

const HTML_HEADERS = {
  "cache-control": "public, max-age=60",
  "content-security-policy": "object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

async function fromStatic(request, env, url) {
  if (!env?.ASSETS?.fetch) return null;
  const id = pageId(url.pathname);
  if (id && (await isHiddenNow(id, env))) return null;
  const clean = new URL(url.toString());
  clean.search = "";
  let res;
  try {
    res = await env.ASSETS.fetch(new Request(clean.toString(), { method: request.method, headers: request.headers }));
  } catch {
    return null;
  }
  if (res.status === 304) return res;
  if (res.status !== 200) return null;
  const type = res.headers.get("content-type") || "";
  const isHtml = type.includes("text/html");
  const isJson = url.pathname.startsWith("/_s/") && type.includes("json");
  // Any other static file (icons, sw.js, robots.txt, ...): same bytes the asset layer served before.
  if (!isHtml && !isJson) return res;
  const headers = new Headers(res.headers);
  if (isHtml) for (const [k, v] of Object.entries(HTML_HEADERS)) headers.set(k, v);
  else headers.set("cache-control", "public, max-age=120");
  headers.set("x-static", "1");
  return new Response(res.body, { status: 200, headers });
}

/** Owner changes -> ask GitHub for a static rebuild, at most once a minute per isolate. */
let lastDispatch = 0;
function wantsRebuild(request, url) {
  if (request.method !== "POST" || !request.headers.has("x-online-key")) return false;
  const p = url.pathname;
  return p.startsWith("/api/owner") || p === "/api/player-log" || p === "/api/comments-admin" || p === "/api/reports-admin";
}
async function dispatchRebuild(env) {
  const now = Date.now();
  if (now - lastDispatch < 60_000) return;
  lastDispatch = now;
  await dispatchDeploy(env, "rebuild");
}
async function dispatchDeploy(env, mode) {
  const token = String(env?.GITHUB_TOKEN || env?.GH_TOKEN || "").replace(/^GH_TOKEN\s*=\s*/i, "").trim();
  if (!token) return;
  await fetch("https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn/actions/workflows/scheduled-deploy.yml/dispatches", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "koleksi-front-worker", "content-type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { mode } }),
  }).catch(() => undefined);
}

/**
 * Visitor player beacons (POST /api/player-log) and the watch page like counter (GET /api/like): the app checked that the video
 * is public by building the whole catalog in each fresh isolate (~80 ms CPU per beacon). A video with a
 * prebuilt /_s/detail JSON that the owner has not hidden since the build is public, so the front says so
 * in x-kdp-public and the app skips that check. The header is always stripped from the visitor request
 * first, so only this module can set it; anything unknown (no prebuilt file, KV down) leaves the app's
 * own check in place.
 */
const PUBLIC_HINT = "x-kdp-public";
const BEACON_ID = /^[A-Za-z0-9_-]{4,64}$/;
async function hintIfPublic(id, env, url, headers) {
  if (!id || !BEACON_ID.test(id) || !env?.ASSETS?.fetch || (await isHiddenNow(id, env))) return;
  try {
    const res = await env.ASSETS.fetch(new Request(new URL(`/_s/detail/${id}.json`, url.origin).toString(), { method: "HEAD" }));
    if (res.status === 200) headers.set(PUBLIC_HINT, "1");
  } catch {
    /* unknown: app checks */
  }
}
async function withPublicHint(request, env, url) {
  const headers = new Headers(request.headers);
  headers.delete(PUBLIC_HINT);
  const stripped = () => (request.headers.has(PUBLIC_HINT) ? new Request(request, { headers }) : request);
  if (request.headers.has("x-online-key")) return stripped();
  // Watch page like counter (GET /api/like?id=..., once per watch page view).
  if (request.method === "GET" && url.pathname === "/api/like") {
    await hintIfPublic(url.searchParams.get("id") || "", env, url, headers);
    return new Request(request, { headers });
  }
  if (request.method !== "POST" || url.pathname !== "/api/player-log") return stripped();
  const text = await request.text().catch(() => "");
  let id = "";
  try {
    const body = JSON.parse(text);
    id = typeof body?.id === "string" ? body.id : "";
  } catch {
    /* app answers 400 */
  }
  await hintIfPublic(id, env, url, headers);
  return new Request(request.url, { method: request.method, headers, body: text, redirect: request.redirect });
}

export default {
  async fetch(request, env, context) {
    let url = null;
    try {
      url = new URL(request.url);
    } catch {
      /* app answers */
    }
    if (url && staticEligible(request, url)) {
      const res = await fromStatic(request, env, url);
      if (res) return res;
      // A /_s JSON that is not prebuilt (or hidden): the client falls back to /api/data.
      if (url.pathname.startsWith("/_s/")) {
        return new Response("not found", { status: 404, headers: { "cache-control": "public, max-age=60" } });
      }
    }
    const handler = await app();
    if (url) request = await withPublicHint(request, env, url);
    const response = await handler.fetch(request, env, context);
    if (url && wantsRebuild(request, url) && response.ok && context?.waitUntil) {
      context.waitUntil(dispatchRebuild(env));
    }
    return response;
  },
  async scheduled(event, env, context) {
    // Backup for the 6-hourly page rebuild (Jan 2, 2027): uploads now wait for it ([skip ci]), and GitHub
    // sometimes drops scheduled runs. This hourly cron (:07) asks for the same "auto" run at 05/11/17/23
    // UTC; if GitHub's own run already deployed, the workflow sees nothing pending and stops.
    const at = new Date(event?.scheduledTime || Date.now());
    if ([5, 11, 17, 23].includes(at.getUTCHours()) && context?.waitUntil) {
      context.waitUntil(dispatchDeploy(env, "auto"));
    }
    const handler = await app();
    if (typeof handler.scheduled === "function") return handler.scheduled(event, env, context);
  },
};
