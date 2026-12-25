/**
 * Discord auto-poster for the server "Koleksi Dr. Pinguin 18+" (channel #update-video).
 *
 * Runs inside the Cloudflare Worker hourly cron (scripts/cf-worker-entry.mjs `scheduled`, cron
 * "7 * * * *"), so it keeps posting without GitHub Actions. Reads env.DISCORD_WEBHOOK_URL (Worker
 * secret; never logged). Source of "new videos": the public /rss.xml feed (built from the sitemap
 * entries, so hidden / minor-locked / thin Videy pages are never listed) plus an extra title guard.
 *
 * Dedup: KV key discord:posted holds the ids already posted (or seeded). On the very first run the
 * current feed is seeded and only the newest video is posted, so the backlog is never dripped out.
 * Later runs post at most MAX_PER_RUN videos that are new since then, oldest first.
 * Pure apart from fetch/KV passed in, so it is unit-tested in scripts/discord-post.test.mjs.
 */
import { isPlaceholderTitle } from "./poster-common.mjs";
import { minorContentReason } from "../../src/lib/catalog/hidden-ids.js";

export const ORIGIN = "https://koleksidrpinguin.com";
export const FEED_URL = `${ORIGIN}/rss.xml`;
export const DURATIONS_URL = `${ORIGIN}/durations.json`;
export const STATE_KEY = "discord:posted";
export const STATUS_KEY = "discord:last";
export const MAX_PER_RUN = 3;
const MAX_STATE_IDS = 1500;
const WEBHOOK_RE = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

export function isWebhookUrl(value) {
  return WEBHOOK_RE.test(String(value || "").trim());
}

function decode(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : "";
}

/** Category label from the RSS synopsis, when one of the synopsis templates names it. */
export function categoryFromDescription(desc) {
  const d = String(desc || "");
  const pats = [
    /kategori\s+([^,.]+?)(?:,|\.| file|$)/i,
    /”\s*:\s*([^,.]+?),/,
    /masuk kategori\s+([^,.]+)/i,
    /rak\s+([^,.]+?)\s*\(/i,
    /^Rekaman\s+(.+?)\s+dari\s/i,
    /kategori\s+([^,.]+)/i,
  ];
  for (const re of pats) {
    const m = d.match(re);
    if (m && m[1] && m[1].trim().length <= 40) return m[1].trim();
  }
  return "";
}

/** Parse /rss.xml into [{ id, title, link, thumb, category, pubDate }] in feed order (newest first). */
export function parseRssItems(xml) {
  const out = [];
  const seen = new Set();
  for (const m of String(xml || "").matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1];
    const link = tag(block, "link");
    const idm = link.match(/^https:\/\/koleksidrpinguin\.com\/watch\/([A-Za-z0-9_-]{3,64})(?:[/?#]|$)/);
    if (!idm || seen.has(idm[1])) continue;
    seen.add(idm[1]);
    const thumbM = block.match(/<media:thumbnail\s+url="([^"]+)"/) || block.match(/<enclosure\s+url="([^"]+)"/);
    const thumb = thumbM ? decode(thumbM[1]) : "";
    out.push({
      id: idm[1],
      title: tag(block, "title").replace(/\s*[-\u2013|]\s*koleksidrpinguin\.com\s*$/i, "").trim(),
      link,
      thumb: /^https:\/\//i.test(thumb) ? thumb : "",
      category: categoryFromDescription(tag(block, "description")),
      pubDate: tag(block, "pubDate"),
    });
  }
  return out;
}

/** Extra guard on top of the feed: placeholder Videy titles and minor/school-themed titles never post. */
export function isPostable(item) {
  if (!item?.id || !item.title) return false;
  if (isPlaceholderTitle(item.title)) return false;
  if (minorContentReason(item.title)) return false;
  return true;
}

export function watchUrl(id) {
  return `${ORIGIN}/watch/${encodeURIComponent(id)}`;
}

export function formatDuration(sec) {
  const s = Math.round(Number(sec));
  if (!Number.isFinite(s) || s <= 0) return "";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

/** Discord webhook JSON: one clean embed (title, category, duration if known, watch link, thumbnail). */
export function buildPayload(item, durationSec) {
  const url = watchUrl(item.id);
  const fields = [];
  if (item.category) fields.push({ name: "Kategori", value: String(item.category).slice(0, 100), inline: true });
  const dur = formatDuration(durationSec);
  if (dur) fields.push({ name: "Durasi", value: dur, inline: true });
  const embed = {
    title: String(item.title).slice(0, 250),
    url,
    description: `Tonton: ${url}\nKonten 18+.`,
    color: 0xe0245e,
    footer: { text: "koleksidrpinguin.com" },
  };
  if (fields.length) embed.fields = fields;
  if (item.thumb) embed.image = { url: item.thumb };
  const ts = Date.parse(item.pubDate || "");
  if (Number.isFinite(ts)) embed.timestamp = new Date(ts).toISOString();
  return { username: "Koleksi Dr. Pinguin", embeds: [embed], allowed_mentions: { parse: [] } };
}

/**
 * Decide what to post.
 * state: null (first run) or { seeded: true, ids: string[] }.
 * Returns { toPost (oldest first), seedIds }.
 */
export function planPosts(items, state, max = MAX_PER_RUN) {
  const posted = new Set(Array.isArray(state?.ids) ? state.ids : []);
  const fresh = items.filter((it) => !posted.has(it.id) && isPostable(it));
  if (!state?.seeded) {
    return { toPost: fresh.slice(0, 1), seedIds: items.map((it) => it.id), firstRun: true };
  }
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

async function fetchText(fetchImpl, url) {
  const r = await fetchImpl(url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; kdp-discord-post/1.0)", "cache-control": "no-cache" },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`${new URL(url).pathname} HTTP ${r.status}`);
  return r.text();
}

/**
 * One cron tick. Never throws: returns a status object (also written to KV discord:last).
 * opts: { dryRun?: boolean, fetchImpl?: fetch, sleep?: (ms)=>Promise, now?: ()=>Date }
 */
export async function runDiscordPost(env, opts = {}) {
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
    const hook = String(env?.DISCORD_WEBHOOK_URL || "").trim();
    if (!opts.dryRun && !hook) {
      status.skipped = "no-webhook";
      await save();
      return status;
    }
    if (!opts.dryRun && !isWebhookUrl(hook)) {
      status.skipped = "bad-webhook";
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
    const items = parseRssItems(await fetchText(fetchImpl, FEED_URL));
    if (!items.length) {
      status.skipped = "empty-feed";
      await save();
      return status;
    }
    let durations = {};
    try {
      durations = JSON.parse(await fetchText(fetchImpl, DURATIONS_URL)) || {};
    } catch {
      durations = {};
    }
    const plan = planPosts(items, state);
    status.firstRun = plan.firstRun;
    status.planned = plan.toPost.map((it) => it.id);
    if (opts.dryRun) {
      status.skipped = "dry-run";
      status.payloads = plan.toPost.map((it) => buildPayload(it, durations[it.id]));
      return status;
    }
    let ids = Array.isArray(state?.ids) ? state.ids : [];
    // First run: remember the current feed (minus the one video about to be posted) before posting,
    // so the backlog is never dripped out later and a failed first post is retried next hour.
    if (plan.firstRun) {
      const planned = new Set(plan.toPost.map((it) => it.id));
      ids = mergeIds(ids, plan.seedIds.filter((id) => !planned.has(id)));
      await kv.put(STATE_KEY, JSON.stringify({ seeded: true, ids, updatedAt: status.at }));
    }
    for (let i = 0; i < plan.toPost.length; i++) {
      const it = plan.toPost[i];
      let res;
      try {
        res = await fetchImpl(hook, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(buildPayload(it, durations[it.id])),
          signal: AbortSignal.timeout(15000),
        });
      } catch (err) {
        status.errors = [...(status.errors || []), `${it.id}: ${String(err?.name || "fetch-error")}`];
        break;
      }
      if (res.status === 429) {
        status.errors = [...(status.errors || []), `${it.id}: HTTP 429`];
        break;
      }
      if (res.status !== 200 && res.status !== 204) {
        status.errors = [...(status.errors || []), `${it.id}: HTTP ${res.status}`];
        // 404/401: webhook deleted or invalid -> stop; other errors: stop this run, retry next hour.
        break;
      }
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      status.posted.push({ id: it.id, status: res.status });
      ids = mergeIds(ids, [it.id]);
      await kv.put(STATE_KEY, JSON.stringify({ seeded: true, ids, updatedAt: status.at }));
      if (i < plan.toPost.length - 1) await sleep(1200);
    }
    await save();
    return status;
  } catch (err) {
    status.errors = [...(status.errors || []), String(err?.message || err).slice(0, 200)];
    await save();
    return status;
  }
}
