// Server-only: the Wynq THIRD popunder fallback (card-popunder.ts firePop opens WYNQ_POP_PATH only after
// TrafficStars AND ExoClick 6055468 were both blocked on the same entitled play tap).
//
// Why a first-party page instead of Wynq's site tag: the tag (rapidfire.cc anti-adblock, segment
// 0SBV0CWY9FC1A) installs a full-page transparent <a> over every page plus window/document click and
// touch listeners, i.e. its own popunder on ANY tap; that is why it was removed in #277. This page runs
// only inside the tab our tap already opened: it asks Wynq for one popunder link (placement
// WYNQ_POP_PLACEMENT, the same request the tag makes) and replaces itself with it. Nothing Wynq ever runs on
// our pages: no script on page load, no listeners, no banners, no push.
// Anti-adblock: the tab opens our own URL (blockers that stop known ad domains let it through). If the
// browser blocks the Wynq request itself, the page asks our Worker (WYNQ_LINK_PATH), which makes the same
// request server-side. No KV, no env vars; the page is static (edge/browser cached), the JSON path runs
// only on that rare double fallback.
// Nothing in the public paths names the vendor or says "ad" (neutral on purpose).

export const WYNQ_POP_PATH = "/static/lk7.html";
export const WYNQ_LINK_PATH = "/static/lk7.json";
export const WYNQ_POP_PLACEMENT = "0SBV6AS5BEK3V";
export const WYNQ_LINK_ENDPOINT = "https://rodexchange.com/adt/su.php";
const FETCH_TIMEOUT_MS = 4000;
const PAGE_TTL_S = 3600;

/**
 * Only http(s) links leave the page; anything else is treated as "no ad".
 * @param {unknown} u
 * @returns {string}
 */
export function safeAdUrl(u) {
  if (typeof u !== "string" || u.length > 4000) return "";
  try {
    const p = new URL(u);
    return p.protocol === "https:" || p.protocol === "http:" ? p.href : "";
  } catch {
    return "";
  }
}

export const WYNQ_POP_HTML = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Memuat…</title>
<style>html,body{margin:0;height:100%;background:#09090b}</style></head><body>
<script>
(function(){
  var done = false;
  function ok(u){ return typeof u === "string" && /^https?:\\/\\//i.test(u) && u.length < 4000; }
  function go(d){
    if (done || !d || !ok(d.url)) return false;
    done = true;
    if (ok(d.impUrl)) { try { fetch(d.impUrl, { mode: "no-cors", keepalive: true, credentials: "omit" }); } catch (e) {} }
    location.replace(d.url);
    return true;
  }
  function end(){ if (done) return; done = true; try { window.close(); } catch (e) {} location.replace("about:blank"); }
  function get(u){ return fetch(u, { cache: "no-store", credentials: "omit" }).then(function(r){ if (!r.ok) throw 0; return r.json(); }); }
  var q = "pid=${WYNQ_POP_PLACEMENT}&cbiframe=0&cbWidth=" + (window.innerWidth || 0);
  get("${WYNQ_LINK_ENDPOINT}?" + q).then(function(d){ if (!go(d)) throw 0; })
    .catch(function(){ return get("${WYNQ_LINK_PATH}?" + q).then(function(d){ if (!go(d)) end(); }); })
    .catch(end);
  setTimeout(end, 8000);
})();
</script></body></html>`;

/** Response for WYNQ_POP_PATH (static, cacheable). */
export function wynqPopPageResponse() {
  return new Response(WYNQ_POP_HTML, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": `public, max-age=${PAGE_TTL_S}`,
      "x-robots-tag": "noindex, nofollow",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    },
  });
}

/**
 * Response for WYNQ_LINK_PATH: the same Wynq link request made from the Worker (for browsers that block
 * the vendor domain). Forwards the visitor's user agent, language and IP so targeting matches. Never
 * throws; `{}` when nothing came back.
 * @param {Request} request
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 */
export async function wynqLinkResponse(request, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const inUrl = new URL(request.url);
  const width = Math.max(0, Math.min(10000, Number(inUrl.searchParams.get("cbWidth")) || 0));
  const up = `${WYNQ_LINK_ENDPOINT}?pid=${WYNQ_POP_PLACEMENT}&cbiframe=0&cbWidth=${width}`;
  const h = request.headers;
  /** @type {Record<string, string>} */
  const headers = { accept: "application/json", referer: `${inUrl.origin}/` };
  for (const k of ["user-agent", "accept-language", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"]) {
    const v = h.get(k);
    if (v) headers[k] = v;
  }
  const ip = h.get("cf-connecting-ip");
  if (ip) headers["x-forwarded-for"] = ip;
  let out = {};
  let status = 0;
  try {
    const res = await fetchImpl(up, {
      method: "GET",
      headers,
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(FETCH_TIMEOUT_MS) : undefined,
    });
    status = res.status;
    if (res.status === 200) {
      const d = await res.json();
      const url = safeAdUrl(d && d.url);
      if (url) out = { url, impUrl: safeAdUrl(d && d.impUrl) };
    }
  } catch {
    out = {};
  }
  return new Response(JSON.stringify(out), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
      // Upstream status only (no body), so a dry spell is diagnosable from the outside.
      "x-u": String(status),
    },
  });
}
