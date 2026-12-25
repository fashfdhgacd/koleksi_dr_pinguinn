/**
 * Plurk auto-poster for https://www.plurk.com/koleksidrpinguin (Plurk API 2.0, OAuth 1.0a HMAC-SHA1).
 *
 * Runs inside the Cloudflare Worker hourly cron (scripts/cf-worker-entry.mjs `scheduled`, cron
 * "7 * * * *"), after the Discord step and isolated from it. Reads the Worker secrets
 * PLURK_APP_KEY, PLURK_APP_SECRET, PLURK_ACCESS_TOKEN, PLURK_ACCESS_TOKEN_SECRET (never logged).
 * Signing uses Web Crypto (crypto.subtle), so there is no dependency and it runs natively in Workers.
 *
 * Source of "new videos": the public /rss.xml feed (built from the sitemap entries, so hidden /
 * minor-locked / thin Videy pages are never listed) plus the same placeholder / minor-title guard
 * as the Discord poster.
 *
 * Dedup: KV plurk:posted = { seeded: true, ids: [...] }. When the key is missing (not seeded) the
 * current feed is only recorded and nothing is posted, so the backlog is never dripped out.
 * Later runs post at most MAX_PER_RUN new videos, oldest first. Every plurk is sent with porn=1
 * (Plurk's official Adults-Only / NSFW flag). Status -> KV plurk:last.
 * Pure apart from fetch/KV/crypto passed in, unit-tested in scripts/plurk-post.test.mjs.
 */
import { parseRssItems, isPostable } from "./discord-post-lib.mjs";
import { hashtagsFor } from "./poster-common.mjs";

export { parseRssItems, isPostable };

export const ORIGIN = "https://koleksidrpinguin.com";
export const FEED_URL = `${ORIGIN}/rss.xml`;
export const PLURK_ADD_URL = "https://www.plurk.com/APP/Timeline/plurkAdd";
export const STATE_KEY = "plurk:posted";
export const STATUS_KEY = "plurk:last";
export const MAX_PER_RUN = 2;
export const MAX_CONTENT = 300;
export const LANG = "en";
const MAX_STATE_IDS = 1500;

/** RFC 3986 percent-encoding as required by OAuth 1.0a. */
export function pctEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function b64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function randomNonce() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Build the OAuth 1.0a Authorization header for a request.
 * creds: { appKey, appSecret, token, tokenSecret }
 * params: request parameters (body/query) that take part in the signature.
 */
export async function oauthHeader(method, url, params, creds, opts = {}) {
  const oauth = {
    oauth_consumer_key: creds.appKey,
    oauth_nonce: opts.nonce || randomNonce(),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(opts.timestamp || Math.floor(Date.now() / 1000)),
    oauth_token: creds.token,
    oauth_version: "1.0",
  };
  const all = [];
  for (const [k, v] of Object.entries({ ...params, ...oauth })) all.push([pctEncode(k), pctEncode(v)]);
  all.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const paramStr = all.map(([k, v]) => `${k}=${v}`).join("&");
  const u = new URL(url);
  const baseUrl = `${u.protocol}//${u.host.toLowerCase()}${u.pathname}`;
  const base = [method.toUpperCase(), pctEncode(baseUrl), pctEncode(paramStr)].join("&");
  const key = `${pctEncode(creds.appSecret)}&${pctEncode(creds.tokenSecret)}`;
  const enc = new TextEncoder();
  const ck = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = b64(await crypto.subtle.sign("HMAC", ck, enc.encode(base)));
  const parts = { ...oauth, oauth_signature: sig };
  return "OAuth " + Object.keys(parts).sort().map((k) => `${pctEncode(k)}="${pctEncode(parts[k])}"`).join(", ");
}

export function readCreds(env) {
  const c = {
    appKey: String(env?.PLURK_APP_KEY || "").trim(),
    appSecret: String(env?.PLURK_APP_SECRET || "").trim(),
    token: String(env?.PLURK_ACCESS_TOKEN || "").trim(),
    tokenSecret: String(env?.PLURK_ACCESS_TOKEN_SECRET || "").trim(),
  };
  return c.appKey && c.appSecret && c.token && c.tokenSecret ? c : null;
}

export function msWatchUrl(id) {
  return `${ORIGIN}/ms/watch/${encodeURIComponent(id)}`;
}

/** Plurk text: clean title + Malay watch URL + 2-3 hashtags, never longer than MAX_CONTENT. */
export function buildContent(item) {
  const url = msWatchUrl(item.id);
  const tags = ["#nsfw", "#18plus", ...hashtagsFor(item, { base: [], max: 2 }).map((t) => `#${t}`)]
    .filter((t, i, a) => a.indexOf(t) === i)
    .slice(0, 3);
  const tail = ` ${url} ${tags.join(" ")}`;
  let title = String(item.title || "").replace(/\s+/g, " ").trim();
  const room = MAX_CONTENT - tail.length;
  if (title.length > room) {
    title = title.slice(0, Math.max(0, room - 1));
    const cut = title.lastIndexOf(" ");
    if (cut > 20) title = title.slice(0, cut);
    title = `${title.trim()}…`;
  }
  return `${title}${tail}`;
}

/** Form fields for plurkAdd (porn=1 = Adults-Only / NSFW). */
export function buildParams(item) {
  return { content: buildContent(item), qualifier: "shares", lang: LANG, porn: "1" };
}

/**
 * state: null (not seeded) or { seeded: true, ids }.
 * Not seeded -> seed only, post nothing. Seeded -> at most `max` new postable videos, oldest first.
 */
export function planPosts(items, state, max = MAX_PER_RUN) {
  if (!state?.seeded) return { toPost: [], seedIds: items.map((it) => it.id), firstRun: true };
  const posted = new Set(Array.isArray(state.ids) ? state.ids : []);
  const fresh = items.filter((it) => !posted.has(it.id) && isPostable(it));
  return { toPost: fresh.slice(0, max).reverse(), seedIds: [], firstRun: false };
}

function mergeIds(oldIds, add) {
  const out = [];
  const seen = new Set();
  for (const id of [...add, ...(oldIds || [])]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.slice(0, MAX_STATE_IDS);
}

/** POST one plurk. Returns { ok, status, plurkId, error }. Never includes credentials. */
export async function postPlurk(fetchImpl, creds, item, opts = {}) {
  const params = buildParams(item);
  const auth = await oauthHeader("POST", PLURK_ADD_URL, params, creds, opts);
  const res = await fetchImpl(PLURK_ADD_URL, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text().catch(() => "");
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const plurkId = json?.plurk_id ?? null;
  const ok = res.status === 200 && plurkId != null;
  return { ok, status: res.status, plurkId, error: ok ? "" : String(json?.error_text || json?.error || text || "").slice(0, 120) };
}

/** One cron tick. Never throws: returns a status object (also written to KV plurk:last). */
export async function runPlurkPost(env, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const kv = env?.ANALYTICS_KV;
  const status = { at: (opts.now ? opts.now() : new Date()).toISOString(), posted: [], skipped: "" };
  const save = async () => {
    if (opts.dryRun || !kv?.put) return;
    try {
      await kv.put(STATUS_KEY, JSON.stringify(status));
    } catch {
      /* status only */
    }
  };
  try {
    const creds = readCreds(env);
    if (!opts.dryRun && !creds) {
      status.skipped = "no-credentials";
      await save();
      return status;
    }
    if (!kv?.get || !kv?.put) {
      status.skipped = "no-kv";
      await save();
      return status;
    }
    let state = null;
    try {
      state = JSON.parse((await kv.get(STATE_KEY)) || "null");
    } catch {
      state = null;
    }
    const r = await fetchImpl(FEED_URL, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; kdp-plurk-post/1.0)", "cache-control": "no-cache" },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`/rss.xml HTTP ${r.status}`);
    const items = parseRssItems(await r.text());
    if (!items.length) {
      status.skipped = "empty-feed";
      await save();
      return status;
    }
    const plan = planPosts(items, state);
    status.firstRun = plan.firstRun;
    status.planned = plan.toPost.map((it) => it.id);
    if (opts.dryRun) {
      status.skipped = "dry-run";
      status.payloads = plan.toPost.map((it) => buildParams(it));
      return status;
    }
    if (plan.firstRun) {
      await kv.put(STATE_KEY, JSON.stringify({ seeded: true, ids: mergeIds([], plan.seedIds), updatedAt: status.at }));
      status.skipped = "seeded";
      status.seeded = plan.seedIds.length;
      await save();
      return status;
    }
    let ids = Array.isArray(state.ids) ? state.ids : [];
    for (let i = 0; i < plan.toPost.length; i++) {
      const it = plan.toPost[i];
      let out;
      try {
        out = await postPlurk(fetchImpl, creds, it);
      } catch (err) {
        status.errors = [...(status.errors || []), `${it.id}: ${String(err?.name || "fetch-error")}`];
        break;
      }
      if (!out.ok) {
        status.errors = [...(status.errors || []), `${it.id}: HTTP ${out.status}${out.error ? " " + out.error : ""}`];
        break;
      }
      status.posted.push({ id: it.id, plurkId: out.plurkId, status: out.status });
      ids = mergeIds(ids, [it.id]);
      await kv.put(STATE_KEY, JSON.stringify({ seeded: true, ids, updatedAt: status.at }));
      if (i < plan.toPost.length - 1) await sleep(3000);
    }
    await save();
    return status;
  } catch (err) {
    status.errors = [...(status.errors || []), String(err?.message || err).slice(0, 200)];
    await save();
    return status;
  }
}
