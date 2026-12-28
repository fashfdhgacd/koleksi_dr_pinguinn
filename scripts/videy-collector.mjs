#!/usr/bin/env node
/**
 * Antrean Videy collector (GitHub Actions, free). Reads public Telegram channel previews
 * (https://t.me/s/<name>, no login), finds videy.co links, keeps only files that really play, and
 * puts them in the /pemilik "Antrean Videy" review queue (D1, through /api/antrean-videy).
 * Nothing goes live here: the owner approves in /pemilik.
 *
 * Per run:
 *  0. Re-check recent Mati ids (false-deads from a Worker/Range-only 404) and restore live ones.
 *  1. Re-check every queued file; drop only those that fail two independent checks (HTTP + ffmpeg).
 *  2. Stop when today's cap (Batas per hari, reset 07.00 WIB) or the backlog limit is reached.
 *  3. Read configured sources in rotated order. A failing source only warns.
 *  4. Skip ids seen before (queued/approved/rejected/dead/site/blocked, kept forever in D1).
 *  5. File check: try Range then a normal GET, with ffmpeg as a fallback. A file is queued if either HTTP or
 *     ffmpeg succeeds. It is marked dead only when BOTH fail. Cards preview the file straight from videy.
 *  6. Fill the daily quota with real-caption items first, across all sources, then caption-less ones.
 *  7. Send live items + confirmed-dead ids + channel cursors in one ingest call.
 * One bad channel / timeout only logs a warning. Secrets: the workflow GITHUB_TOKEN only.
 *
 * Env: SITE_BASE (default https://koleksidrpinguin.com), DRY_RUN=1 (read + check, write nothing).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VIDEY_ANTREAN, rotateSources, runAllowance, sourceBudgets, sourceGroup } from "../src/lib/videy-antrean/config.js";
import { dropReason, dropSourceOf, isGayItem } from "../src/lib/videy-antrean/content-filter.js";
import { cleanCaption, linksWithCaptions, parseTelegramPage, videyFileUrl, videqWrapperIds, videyIdFromVideqPlayer } from "../src/lib/videy-antrean/core.js";
import { gayAllowance, isRealCaption, pickForQuota, preferCaptionedPost, telegramCursors } from "../src/lib/videy-antrean/decide.js";
import { parseBskySearch, parseLemmySearch, parseMastoStatuses, parseNostrEvents, parseNostrWineSearch } from "../src/lib/videy-antrean/sources.js";

const BASE = (process.env.SITE_BASE || "https://koleksidrpinguin.com").replace(/\/+$/, "");
const DRY = process.env.DRY_RUN === "1";
const SEED_BEFORE = process.env.VIDEY_SEED_BEFORE;
const MANUAL_RUN = (process.env.VIDEY_MANUAL_RUN || "").trim();
const runRequest = MANUAL_RUN ? { manualRun: MANUAL_RUN } : {};
const TOKEN = (process.env.GITHUB_TOKEN || "").trim();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "videy-col-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const warn = (msg) => console.log(`::warning::${String(msg).replace(/\n/g, " ")}`);

function shouldDrop(it) {
  return dropReason({
    source: it.source || sourceGroup(it.channel),
    channel: it.channel,
    handle: it.handle || it.author,
    author: it.author,
    displayName: it.displayName,
    text: it.text,
    title: it.title,
    caption: it.caption,
    tags: it.tags,
    nsfw: it.nsfw === true,
  });
}


async function api(action, body = {}) {
  let last = "";
  for (let t = 0; t < 3; t++) {
    if (t) await sleep(3000 * t);
    try {
      const res = await fetch(`${BASE}/api/antrean-videy`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "user-agent": "kdp-videy-collector" },
        body: JSON.stringify({ action, ...body }),
        signal: AbortSignal.timeout(60_000),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) return data;
      last = `HTTP ${res.status} ${data?.error || ""}`;
      if (res.status < 500) break;
    } catch (err) {
      last = String(err?.message || err);
    }
  }
  throw new Error(`${action}: ${last}`);
}

async function telegramPage(channel, before = 0) {
  const url = `https://t.me/s/${channel}${before ? `?before=${before}` : ""}`;
  let last = "";
  for (let t = 0; t < 3; t++) {
    if (t) await sleep(2500 * t);
    try {
      const res = await fetch(url, { headers: { "user-agent": UA, "accept-language": "id,en;q=0.8" }, signal: AbortSignal.timeout(20_000) });
      if (res.status === 429) {
        last = "429";
        await sleep(8000);
        continue;
      }
      if (!res.ok) {
        last = `HTTP ${res.status}`;
        continue;
      }
      return parseTelegramPage(await res.text());
    } catch (err) {
      last = String(err?.message || err);
    }
  }
  throw new Error(`${channel}${before ? ` before ${before}` : ""}: ${last}`);
}

/** cdn.videy.co answer: alive (video bytes) / dead (404/410 on every try) / unknown.
 *  Range requests are tried first; the last try is a normal GET because some edges 404 Range only.
 */
export async function fileState(id, tries = 3) {
  let gone = 0;
  for (let t = 0; t < tries; t++) {
    if (t) await sleep(1500 * t);
    try {
      const headers = { "user-agent": UA };
      if (t < tries - 1) headers.Range = "bytes=0-1023";
      const res = await fetch(`${videyFileUrl(id)}?cb=${Date.now()}${t}`, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      });
      const type = String(res.headers.get("content-type") || "").toLowerCase();
      const total = Number(String(res.headers.get("content-range") || "").split("/")[1]) || Number(res.headers.get("content-length")) || 0;
      await res.body?.cancel().catch(() => {});
      const sized = !total || total > 50_000;
      if ((res.status === 200 || res.status === 206) && (type.startsWith("video/") || type === "application/octet-stream") && sized) return "alive";
      if (res.status === 404 || res.status === 410) gone += 1;
    } catch {
      /* retry */
    }
  }
  return gone === tries ? "dead" : "unknown";
}

/** Alive if HTTP or ffmpeg succeeds. Dead only when both fail. */
async function checkOne(id) {
  const http = await fileState(id);
  if (http === "alive") return "alive";
  const frame = await grabFrame(id);
  if (frame) return "alive";
  if (http === "dead") return "dead";
  return "unknown";
}

function runFfmpeg(args, ms) {
  return new Promise((resolve) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "ignore"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), ms);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(-1);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? -1);
    });
  });
}

/** One decoded frame (JPEG bytes) or null. Proves the file is a real, playable video. */
async function grabFrame(id) {
  const out = path.join(TMP, `${id}.jpg`);
  for (const seek of ["3", "0.5"]) {
    fs.rmSync(out, { force: true });
    const code = await runFfmpeg(
      ["-hide_banner", "-loglevel", "error", "-rw_timeout", "15000000", "-ss", seek, "-i", videyFileUrl(id), "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "6", "-y", out],
      30_000,
    );
    if (code === 0 && fs.existsSync(out) && fs.statSync(out).size > 800) {
      const buf = fs.readFileSync(out);
      fs.rmSync(out, { force: true });
      return buf;
    }
  }
  return null;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}


/** Resolve videq-l.ink wrapper ids to cdn.videy.co file ids. One fetch per wrapper, cached for the run. */
async function resolveVideqWrappers(reads) {
  const wanted = new Set();
  for (const r of reads) {
    for (const p of [...(r.fresh || []), ...(r.back || [])]) {
      for (const id of videqWrapperIds(p.text)) wanted.add(id);
    }
  }
  const map = new Map();
  const ids = [...wanted];
  if (!ids.length) return map;
  let i = 0;
  async function worker() {
    while (i < ids.length) {
      const id = ids[i++];
      try {
        const res = await fetch(`https://videq-l.ink/player.php?id=${encodeURIComponent(id)}`, {
          headers: { "user-agent": "Mozilla/5.0 kdp-videy-collector", accept: "text/html" },
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) continue;
        const vid = videyIdFromVideqPlayer(await res.text());
        if (vid) map.set(id, vid);
      } catch {
        // A wrapper that does not answer is skipped; the next run tries again.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, ids.length) }, () => worker()));
  for (const r of reads) {
    for (const p of [...(r.fresh || []), ...(r.back || [])]) {
      const extra = [];
      for (const id of videqWrapperIds(p.text)) {
        const vid = map.get(id);
        if (vid) extra.push(videyFileUrl(vid));
      }
      if (extra.length) p.text = `${p.text || ""}\n${extra.join("\n")}`;
    }
  }
  console.log(`videq-l.ink wrappers: ${ids.length} found, ${map.size} resolved to Videy files.`);
  return map;
}

async function readChannel(cfg, cursor) {
  const name = cfg.name;
  const res = { name, fresh: [], back: [], error: "" };
  const newest = Number(cursor?.newest) || 0;
  let oldest = Number(cursor?.oldest) || 0;
  try {
    let page = await telegramPage(name);
    const all = [...page];
    let pages = 1;
    while (newest && page.length && page[0].post > newest + 1 && pages < VIDEY_ANTREAN.pagesNewPerChannel) {
      page = await telegramPage(name, page[0].post);
      all.unshift(...page);
      pages += 1;
    }
    res.fresh = all.filter((p) => p.post > newest).sort((a, b) => a.post - b.post);
    if (!oldest && all.length) oldest = Math.min(...all.map((p) => p.post));
  } catch (err) {
    res.error = String(err?.message || err);
    warn(`Channel ${name}: ${res.error}`);
    return res;
  }
  // Older backlog, newest first.
  try {
    let before = oldest;
    for (let p = 0; p < VIDEY_ANTREAN.pagesBackfillPerChannel && before > 1; p++) {
      const page = await telegramPage(name, before);
      const older = page.filter((x) => x.post < before);
      if (!older.length) break;
      res.back.push(...older.sort((a, b) => b.post - a.post));
      before = Math.min(...older.map((x) => x.post));
    }
  } catch (err) {
    warn(`Channel ${name} backlog: ${String(err?.message || err)}`);
  }
  // Backlog exhausted earlier (oldest at the channel start): re-read older pages from the newest side
  // so links that were skipped before (old caps, check budget) and never recorded are found again.
  // Already-seen ids are dropped later by bot-filter, so re-reading never creates duplicates.
  if (oldest && oldest <= 1 && VIDEY_ANTREAN.pagesRescanPerChannel > 0) {
    try {
      let page = await telegramPage(name);
      // The newest page itself was skipped by the rescan (only older pages were re-read),
      // so links on posts already behind the cursor were never seen again after a source
      // changed its link format. Include that newest page.
      res.back.push(...page.filter((x) => x.post <= newest));
      let before = page.length ? Math.min(...page.map((x) => x.post)) : 0;
      for (let p = 0; p < VIDEY_ANTREAN.pagesRescanPerChannel && before > 1; p++) {
        const older = (await telegramPage(name, before)).filter((x) => x.post < before);
        if (!older.length) break;
        res.back.push(...older.filter((x) => x.post <= newest).sort((a, b) => b.post - a.post));
        before = Math.min(...older.map((x) => x.post));
        await sleep(400);
      }
    } catch (err) {
      warn(`Channel ${name} rescan: ${String(err?.message || err)}`);
    }
  }
  res.oldestStart = oldest;
  return res;
}


/** Manual harvest file (seed.json): [{id, caption, channel, at, post}]. Same filters as other sources. */
function readSeed(cfg) {
  const res = { items: [], error: "" };
  try {
    const raw = JSON.parse(fs.readFileSync(new URL("../" + cfg.file, import.meta.url), "utf8"));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
    const seen = new Set();
    if (SEED_BEFORE) {
      const previous = JSON.parse(fs.readFileSync(SEED_BEFORE, "utf8"));
      if (!Array.isArray(raw?.items) || !Array.isArray(previous?.items)) throw new Error("Invalid seed snapshot");
      for (const item of previous.items) seen.add(String(item.id).toLowerCase());
    }
    for (const it of list) {
      const id = String(it?.id || "");
      if (!/^[A-Za-z0-9]{8}[12]$/.test(id) || seen.has(id.toLowerCase())) continue;
      const channel = String(it.channel || "seed");
      if (/koleksidrpinguin|videyy\.icu|videqsss\.icu/i.test(channel + " " + String(it.post || ""))) continue;
      seen.add(id.toLowerCase());
      const caption = cleanCaption(it.caption || "");
      res.items.push({ id, caption, channel, at: Date.parse(String(it.at || "")) || 0, source: "seed", handle: channel.split("/")[1] || "", text: String(it.caption || "") });
    }
  } catch (err) {
    res.error = String(err?.message || err);
    if (SEED_BEFORE) throw new Error("Could not compare seed snapshots");
    warn("Seed: " + res.error);
  }
  return res;
}

async function readBsky(cfg) {
  const res = { name: cfg.id, items: [], error: "", newest: 0 };
  try {
    // Active accounts that keep posting Videy links (public author feed, no login). Only videy
    // links are extracted; every later filter (minor words, content, live check) is unchanged.
    for (const actor of cfg.authors || []) {
      const url = new URL("https://api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed");
      url.searchParams.set("actor", actor);
      url.searchParams.set("limit", "100");
      // posts_with_replies: these accounts also drop Videy links in their own replies.
      url.searchParams.set("filter", "posts_with_replies");
      await sleep(1200);
      const resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
      if (!resp || !resp.ok) continue;
      let feed = await resp.json().catch(() => ({}));
      for (let page = 0; page < (cfg.authorPages || 3); page++) {
        const parsed = parseBskySearch({ posts: (feed.feed || []).map((f) => f.post).filter(Boolean) }, VIDEY_ANTREAN.idWrapperHosts);
        res.items.push(...parsed.items);
        if (parsed.newest > res.newest) res.newest = parsed.newest;
        const cursor = String(feed.cursor || "");
        if (!cursor || !(feed.feed || []).length || page + 1 >= (cfg.authorPages || 3)) break;
        await sleep(1200);
        const next = new URL(url);
        next.searchParams.set("cursor", cursor);
        const r2 = await fetch(next, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
        if (!r2 || !r2.ok) break;
        feed = await r2.json().catch(() => ({}));
      }
    }
    for (const q of cfg.queries || ["videy.co"]) {
      let cursor = "";
      for (let p = 0; p < (cfg.pages || 4); p++) {
        const url = new URL("https://api.bsky.app/xrpc/app.bsky.feed.searchPosts");
        url.searchParams.set("q", q);
        url.searchParams.set("limit", "100");
        url.searchParams.set("sort", "latest");
        if (cursor) url.searchParams.set("cursor", cursor);
        if (p) await sleep(1200);
        let resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (resp.status === 403 || resp.status === 429) {
          await sleep(5000);
          resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        }
        if (!resp.ok) {
          // Rate-limited on a later page: keep what we already have, only a first-page failure is an error.
          if (res.items.length) break;
          throw new Error(`HTTP ${resp.status}`);
        }
        const parsed = parseBskySearch(await resp.json(), VIDEY_ANTREAN.idWrapperHosts);
        res.items.push(...parsed.items);
        if (parsed.newest > res.newest) res.newest = parsed.newest;
        cursor = parsed.cursor;
        if (!cursor) break;
      }
    }
  } catch (err) {
    res.error = String(err?.message || err);
    warn(`Source bsky: ${res.error}`);
  }
  return res;
}

/** Lemmy: public search JSON on a few instances; the first instance that answers per query wins. */
async function readLemmy(cfg) {
  const res = { name: cfg.id, items: [], error: "" };
  let ok = false;
  let lastErr = "";
  for (const q of cfg.queries || ["videy.co"]) {
    for (const host of cfg.instances || ["lemmy.world"]) {
      try {
        const url = `https://${host}/api/v3/search?q=${encodeURIComponent(q)}&type_=All&sort=New&limit=50`;
        const resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (!resp.ok) {
          lastErr = `${host} HTTP ${resp.status}`;
          continue;
        }
        res.items.push(...parseLemmySearch(await resp.json(), VIDEY_ANTREAN.idWrapperHosts).items);
        ok = true;
        break;
      } catch (err) {
        lastErr = `${host} ${String(err?.message || err)}`;
      }
    }
  }
  const seen = new Set();
  res.items = res.items.filter((i) => !seen.has(i.id.toLowerCase()) && seen.add(i.id.toLowerCase()));
  if (!ok) {
    res.error = lastErr || "no instance answered";
    warn(`Source lemmy: ${res.error}`);
  }
  return res;
}

function nostrQuery(relay, filter, ms = 15_000) {
  return new Promise((resolve) => {
    const out = [];
    let ws;
    let done = false;
    const finish = (err = "") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      resolve({ out, err });
    };
    const timer = setTimeout(() => finish(out.length ? "" : "timeout"), ms);
    try {
      ws = new WebSocket(relay);
    } catch (err) {
      return finish(String(err?.message || err));
    }
    ws.onopen = () => ws.send(JSON.stringify(["REQ", "videy", filter]));
    ws.onmessage = (m) => {
      try {
        const d = JSON.parse(String(m.data));
        if (d[0] === "EVENT") out.push(d[2]);
        else if (d[0] === "EOSE") finish();
        else if (d[0] === "CLOSED") finish(String(d[2] || "closed"));
      } catch {
        /* ignore */
      }
    };
    ws.onerror = () => finish("socket error");
  });
}

/** Public HTTP search (api.nostr.wine) — works on Node 20 without WebSocket. */
async function readNostrHttp(cfg) {
  const items = [];
  let ok = false;
  let lastErr = "";
  const base = cfg.http || "https://api.nostr.wine/search";
  for (const q of cfg.queries || ["videy.co"]) {
    let url = `${base}?query=${encodeURIComponent(q)}&limit=100`;
    for (let page = 0; page < 4 && url; page++) {
      try {
        const resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (!resp.ok) {
          lastErr = `HTTP ${resp.status}`;
          break;
        }
        const json = await resp.json();
        const parsed = parseNostrWineSearch(json, VIDEY_ANTREAN.idWrapperHosts);
        items.push(...parsed.items);
        ok = true;
        url = json?.pagination?.next_url || "";
      } catch (err) {
        lastErr = String(err?.message || err);
        break;
      }
    }
  }
  return { items, ok, error: lastErr };
}

/** Nostr: HTTP search first (Actions Node 20 has no WebSocket), then NIP-50 relays if WebSocket exists. */
async function readNostr(cfg) {
  const res = { name: cfg.id, items: [], error: "" };
  const http = await readNostrHttp(cfg);
  const events = [];
  let ok = http.ok;
  let lastErr = http.error;
  if (typeof WebSocket === "function") {
    for (const relay of cfg.relays || []) {
      for (const q of cfg.queries || ["videy.co"]) {
        const r = await nostrQuery(relay, { kinds: [1], search: q, limit: 200 });
        if (r.err && !r.out.length) {
          lastErr = `${relay} ${r.err}`;
          continue;
        }
        ok = true;
        events.push(...r.out);
      }
    }
  }
  const fromRelay = parseNostrEvents(events, VIDEY_ANTREAN.idWrapperHosts).items;
  const all = [...http.items, ...fromRelay];
  const seen = new Set();
  res.items = all.filter((i) => !seen.has(i.id.toLowerCase()) && seen.add(i.id.toLowerCase()));
  if (!ok) {
    res.error = lastErr || "no relay answered";
    warn(`Source nostr: ${res.error}`);
  }
  return res;
}

/** Mastodon public hashtag timelines (no login). A failing instance is skipped. */
async function readMasto(cfg) {
  const res = { name: cfg.id, items: [], error: "" };
  let ok = false;
  let lastErr = "";
  for (const host of cfg.instances || ["mastodon.social"]) {
    for (const tag of cfg.tags || ["videy"]) {
      try {
        const url = `https://${host}/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=40`;
        const resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (!resp.ok) {
          lastErr = `${host} HTTP ${resp.status}`;
          continue;
        }
        res.items.push(...parseMastoStatuses(await resp.json(), VIDEY_ANTREAN.idWrapperHosts).items);
        ok = true;
      } catch (err) {
        lastErr = `${host} ${String(err?.message || err)}`;
      }
    }
  }
  const seen = new Set();
  res.items = res.items.filter((i) => !seen.has(i.id.toLowerCase()) && seen.add(i.id.toLowerCase()));
  if (!ok) {
    res.error = lastErr || "no instance answered";
    warn(`Source masto: ${res.error}`);
  }
  return res;
}

async function main() {
  if (!TOKEN && !DRY) throw new Error("GITHUB_TOKEN missing");
  const stats = { pendingChecked: 0, pendingDead: 0, rescued: 0, posts: 0, links: 0, known: 0, site: 0, blocked: 0, rejected: 0, swept: 0, released: 0, checked: 0, alive: 0, dead: 0, broken: 0, unknown: 0, queued: 0, flagged: 0 };
  let sweepInfo = { dry: true, total: 0, removed: {}, reasons: {}, pendingLeft: 0, scanned: 0 };
  if (!SEED_BEFORE && !(DRY && !TOKEN)) {
    sweepInfo = await api("bot-sweep", { dry: DRY });
    stats.swept = Number(sweepInfo.total) || 0;
    stats.released = Number(sweepInfo.released) || 0;
    const parts = Object.entries(sweepInfo.removed || {}).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
    const rel = Object.entries(sweepInfo.releasedBySource || {}).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
    console.log(`Content sweep${DRY ? " (dry)" : ""}: ${stats.swept} pending removed (${parts}); released ${stats.released} old gay-filter rejects (${rel}); left ${sweepInfo.pendingLeft ?? "?"}.`);
  }
  const dailyCap = VIDEY_ANTREAN.dailyCapDefault;
  let state = DRY && !TOKEN ? {
    dailyCap, today: 0, todayGay: 0, pending: 0, todayBySource: {}, channels: [], pendingIds: [],
    allowance: runAllowance({ dailyCap, todayCount: 0, pending: 0 }),
  } : await api("bot-state", runRequest);
  console.log(`State: no daily cap (setting ${state.dailyCap}, 0 = paused), today ${state.today}, pending ${state.pending}, allowance ${state.allowance.allowed} ${state.allowance.reason}`);

  // 0) Re-check recent Mati rows (Range-only 404s were often false deads) and restore live ones.
  const deadList = !SEED_BEFORE && Array.isArray(state.deadIds) ? state.deadIds : [];
  if (deadList.length) {
    const rescueRes = await pool(deadList, 6, (row) => checkOne(row.id || row));
    const aliveRescue = deadList.filter((_, i) => rescueRes[i] === "alive").map((row) => (typeof row === "string" ? { id: row } : row));
    stats.rescued = aliveRescue.length;
    if (aliveRescue.length && !DRY) {
      const r = await api("bot-rescue", { items: aliveRescue });
      stats.rescued = r.restored ?? aliveRescue.length;
    }
    console.log(`Rescue: ${deadList.length} marked-dead re-checked, ${stats.rescued} restored to the queue.`);
  }

  // 1) Re-check queued files. Drop only when HTTP and ffmpeg both fail.
  const pendingIds = SEED_BEFORE ? [] : (state.pendingIds || []).slice(0, 2000);
  const pendingStates = await pool(pendingIds, 8, (id) => checkOne(id));
  const deadNow = pendingIds.filter((_, i) => pendingStates[i] === "dead");
  stats.pendingChecked = pendingIds.length;
  stats.pendingDead = deadNow.length;
  if (deadNow.length && !DRY) await api("bot-dead", { ids: deadNow, confirmed: true });
  console.log(`Queue re-check: ${pendingIds.length} checked, ${deadNow.length} confirmed-dead removed.`);

  // Recompute the available slots after maintenance adds or removes waiting items.
  if (!DRY && (stats.rescued || deadNow.length)) state = await api("bot-state", runRequest);
  const allowed = Number(state.allowance?.allowed) || 0;
  if (!allowed) {
    console.log(`Not collecting: ${state.allowance?.reason || "no allowance"}.`);
    return finish(stats, state);
  }

  // 2) Read sources in rotated order (one failing source never stops the run).
  const sources = SEED_BEFORE ? VIDEY_ANTREAN.sources.filter((s) => s.kind === "seed") : rotateSources(VIDEY_ANTREAN.sources);
  const { budget, ceiling } = sourceBudgets({
    dailyCap: state.dailyCap,
    todayBySource: state.todayBySource || {},
    runAllowed: allowed,
    sources,
  });
  console.log(`Source order: ${sources.map((s) => s.id).join(", ")}. Budget: ${sources.map((s) => `${s.id} ${budget[s.id] || 0}`).join(", ")}.`);
  const cursors = new Map((state.channels || []).map((c) => [c.name, c]));
  const reads = [];
  const otherItems = [];
  const channelOut = {};
  for (const cfg of sources) {
    if (cfg.kind === "telegram") {
      const r = await readChannel(cfg, cursors.get(cfg.name));
      reads.push(r);
      channelOut[r.name] = { ok: !r.error, error: r.error || "", newest: 0, oldest: 0 };
      await sleep(1200);
    } else if (cfg.kind === "bsky") {
      const r = await readBsky(cfg);
      otherItems.push(...r.items);
      stats.posts += r.items.length;
      channelOut.bsky = { ok: !r.error, error: r.error || "", newest: r.newest || 0, oldest: 0 };
    } else if (cfg.kind === "lemmy") {
      const r = await readLemmy(cfg);
      otherItems.push(...r.items);
      stats.posts += r.items.length;
      channelOut.lemmy = { ok: !r.error, error: r.error || "", newest: 0, oldest: 0 };
    } else if (cfg.kind === "nostr") {
      const r = await readNostr(cfg);
      otherItems.push(...r.items);
      stats.posts += r.items.length;
      channelOut.nostr = { ok: !r.error, error: r.error || "", newest: 0, oldest: 0 };
    } else if (cfg.kind === "seed") {
      const r = readSeed(cfg);
      otherItems.push(...r.items);
      stats.posts += r.items.length;
      channelOut.seed = { ok: !r.error, error: r.error || "", newest: 0, oldest: 0 };
    } else if (cfg.kind === "masto") {
      const r = await readMasto(cfg);
      otherItems.push(...r.items);
      stats.posts += r.items.length;
      channelOut.masto = { ok: !r.error, error: r.error || "", newest: 0, oldest: 0 };
    }
  }
  await resolveVideqWrappers(reads);
  const useCaption = new Map(VIDEY_ANTREAN.sources.map((c) => [c.id, c.useCaptions !== false]));
  const postLinks = (p) => linksWithCaptions(p.text, VIDEY_ANTREAN.idWrapperHosts);
  const filterItems = [];
  for (const r of reads) {
    for (const p of [...r.fresh, ...r.back]) {
      stats.posts += 1;
      for (const l of postLinks(p)) {
        stats.links += 1;
        filterItems.push({ id: l.id, caption: l.caption, channel: r.name });
      }
    }
  }
  for (const it of otherItems) {
    stats.links += 1;
    filterItems.push({
      id: it.id,
      caption: it.caption,
      channel: it.channel,
      handle: it.handle,
      displayName: it.displayName,
      text: it.text,
      tags: it.tags,
      nsfw: it.nsfw,
      source: it.source,
      author: it.author,
    });
  }
  const dropCounts = {};
  const dropReasons = {};
  for (const it of filterItems) {
    const why = shouldDrop(it);
    if (!why) continue;
    const src = dropSourceOf(it.channel);
    dropCounts[src] = (dropCounts[src] || 0) + 1;
    dropReasons[why] = (dropReasons[why] || 0) + 1;
  }
  if (Object.keys(dropCounts).length) {
    const parts = Object.entries(dropCounts).map(([k, v]) => `${k} ${v}`).join(", ");
    console.log(`Content filter dropped ${Object.values(dropCounts).reduce((s, n) => s + n, 0)} new links (${parts}).`);
  }
  const unknown = new Set();
  for (let i = 0; i < filterItems.length; i += 1000) {
    const chunk = filterItems.slice(i, i + 1000);
    if (DRY && !TOKEN) {
      chunk.forEach((x) => {
        if (!shouldDrop(x)) unknown.add(x.id);
      });
      continue;
    }
    const f = await api("bot-filter", { items: chunk });
    f.unknown.forEach((id) => unknown.add(id));
    stats.site += f.site || 0;
    stats.blocked += f.blocked || 0;
    stats.rejected += f.rejected || 0;
    stats.known += f.known || 0;
  }
  console.log(`Read ${stats.posts} posts, ${stats.links} links, ${unknown.size} new to check (site ${stats.site}, blocked ${stats.blocked}, rejected ${stats.rejected}, seen before ${stats.known}).`);

  // 3) Gather every new candidate, check captioned links first (so the check budget is
  //    spent on titled posts), then pick the daily quota caption-first across all sources.
  const candidatesById = new Map();
  const pushCand = (id, caption, channel, post, at, useCap, source, extra = {}) => {
    if (!id || !unknown.has(id)) return;
    const key = id.toLowerCase();
    const candidate = {
      id,
      caption: caption || "",
      channel,
      post: post || 0,
      at: at || 0,
      useCaption: useCap !== false,
      source: source || sourceGroup(channel) || channel,
      handle: extra.handle,
      displayName: extra.displayName,
      text: extra.text,
      tags: extra.tags,
      nsfw: extra.nsfw,
      author: extra.author,
    };
    const first = candidatesById.get(key);
    if (!first || (preferCaptionedPost(first, candidate) && !shouldDrop(candidate))) {
      candidatesById.set(key, candidate);
    }
  };
  for (const r of reads) {
    for (const p of r.fresh) for (const l of postLinks(p)) pushCand(l.id, l.caption, r.name, p.post, p.at, useCaption.get(r.name) !== false, r.name);
    for (const p of r.back) for (const l of postLinks(p)) pushCand(l.id, l.caption, r.name, p.post, p.at, useCaption.get(r.name) !== false, r.name);
  }
  for (const it of otherItems) {
    pushCand(it.id, it.caption, it.channel, 0, it.at, true, sourceGroup(it.channel) || it.source, it);
  }
  const candidates = [...candidatesById.values()];
  // Check order: captioned first, then caption-less; inside each tier take one link per source in
  // turn (round-robin over the rotated source order) so a big archive cannot use up the whole
  // check budget before the small sources get looked at.
  const isCap = (c) => c.useCaption && isRealCaption(c.caption, c.id);
  const interleave = (list) => {
    const by = new Map(sources.map((s) => [s.id, []]));
    for (const c of list) {
      if (!by.has(c.source)) by.set(c.source, []);
      by.get(c.source).push(c);
    }
    const out = [];
    for (let r = 0; out.length < list.length; r++) {
      let any = false;
      for (const q of by.values()) if (r < q.length) { out.push(q[r]); any = true; }
      if (!any) break;
    }
    return out;
  };
  const ordered = [...interleave(candidates.filter(isCap)), ...interleave(candidates.filter((c) => !isCap(c)))];
  candidates.length = 0;
  candidates.push(...ordered);

  const dead = [];
  const checkBudget = Math.max(0, Math.min(candidates.length, VIDEY_ANTREAN.checksPerRunMax, Math.max(60, allowed * 3)));
  const toCheck = candidates.slice(0, checkBudget);
  console.log(`Checking ${toCheck.length} new candidates for ${allowed} queue slots.`);
  const progress = setInterval(() => {
    console.log(`  checked ${stats.checked}/${toCheck.length} new candidates.`);
  }, 60_000);
  let checkRes;
  try {
    checkRes = await pool(toCheck, 6, async (it) => {
      const status = await checkOne(it.id);
      stats.checked += 1;
      return status;
    });
  } finally {
    clearInterval(progress);
  }
  const aliveItems = [];
  toCheck.forEach((it, i) => {
    const st = checkRes[i];
    if (st === "alive") {
      stats.alive += 1;
      aliveItems.push(it);
    } else if (st === "dead") {
      stats.dead += 1;
      dead.push({ id: it.id, channel: it.channel, confirmed: true, http: "dead", ffmpeg: "fail" });
    } else if (st === "broken") {
      stats.broken += 1;
    } else stats.unknown += 1;
  });
  if (toCheck.length) console.log(`  checked ${stats.checked} (alive ${stats.alive}, captioned among alive ${aliveItems.filter((i) => i.useCaption && isRealCaption(i.caption, i.id)).length})`);

  const gayRun = gayAllowance(allowed);
  // No daily gay cap any more; the ~10% share of this run is the only reduction.
  const gayLeft = gayRun;
  const taggedAlive = aliveItems.map((it) => ({
    ...it,
    caption: it.useCaption ? it.caption : "",
    gay: isGayItem(it),
  }));
  const gayAlive = taggedAlive.filter((i) => i.gay).length;
  const picked = pickForQuota(
    taggedAlive,
    { allowance: allowed, budget, order: sources.map((s) => s.id), ceilingLeft: Object.fromEntries(sources.map((s) => [s.id, ceiling - (Number(state.todayBySource?.[s.id]) || 0)])), gayRun, gayLeft },
  );
  const items = picked.map((it) => ({
    id: it.id,
    caption: it.caption,
    channel: it.channel,
    post: it.post,
    at: it.at,
    useCaption: it.useCaption !== false,
    gay: it.gay === true,
    handle: it.handle,
    displayName: it.displayName,
    text: it.text,
    tags: it.tags,
    nsfw: it.nsfw,
    source: it.source,
    author: it.author,
  }));
  const gayPicked = items.filter((i) => i.gay).length;
  console.log(`  picked ${items.length}/${allowed} (captioned first: ${items.filter((i) => isRealCaption(i.caption, i.id)).length}; gay-tagged alive ${gayAlive}, picked ${gayPicked} of cap ${gayRun}, day left ${gayLeft})`);
  // Per-source summary: links found, new to check, alive, picked, and how many have a real caption.
  const rows = [];
  for (const cfg of sources) {
    const sid = cfg.id;
    const inSrc = (x) => (sourceGroup(x.channel) || x.source) === sid;
    const found = filterItems.filter((x) => (sourceGroup(x.channel) || x.channel) === sid).length;
    const cand = candidates.filter(inSrc);
    const aliveS = aliveItems.filter(inSrc);
    const pickS = items.filter(inSrc);
    const capOf = (arr) => arr.filter((x) => (x.useCaption !== false) && isRealCaption(x.caption, x.id)).length;
    rows.push({ id: sid, found, fresh: cand.length, alive: aliveS.length, picked: pickS.length, captioned: capOf(pickS), capAliveRate: aliveS.length ? Math.round((capOf(aliveS) / aliveS.length) * 100) : 0, error: channelOut[sid]?.error || "" });
  }
  stats.perSource = rows;
  console.log("  per source (found / new / alive / picked / captioned of picked):");
  for (const r of rows) console.log(`    ${r.id.padEnd(15)} ${String(r.found).padStart(4)} ${String(r.fresh).padStart(4)} ${String(r.alive).padStart(4)} ${String(r.picked).padStart(4)} ${String(r.captioned).padStart(4)}${r.error ? `  [${r.error}]` : ""}`);

  // Unsubmitted links must remain in the next scan. The server commits the cursor
  // only after it records the submitted items, including when the quota changes mid-run.
  const submitted = new Set([...items, ...dead].map(({ id }) => id));
  const hasPendingLink = (post) => postLinks(post).some(({ id }) => unknown.has(id) && !submitted.has(id));
  for (const r of reads) {
    const previousNewest = Number(cursors.get(r.name)?.newest) || 0;
    channelOut[r.name].cursor = telegramCursors(r, hasPendingLink, previousNewest);
  }

  if (DRY) {
    console.log(`DRY RUN: would queue ${items.length}; dead ${dead.length}.`);
    stats.queued = items.length;
    return finish(stats, state, items);
  }
  // Request batching only: send ingest in batches of ingestBatch items so no single Worker request
  // grows without bound. Channel cursors go with the last batch; if any batch deferred items, the
  // server keeps the cursors so those links are read again next run.
  const size = Math.max(1, VIDEY_ANTREAN.ingestBatch || 250);
  const batches = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  if (!batches.length) batches.push([]);
  const res = { queued: 0, flagged: 0, blocked: 0, dead: 0, skipped: 0 };
  let anyDeferred = false;
  for (let b = 0; b < batches.length; b++) {
    const last = b === batches.length - 1;
    const r = await api("bot-ingest", {
      items: batches[b],
      dead: b === 0 ? dead : [],
      channels: last && !anyDeferred ? channelOut : {},
      ...(b > 0 ? { followUp: true } : {}),
      ...runRequest,
    });
    res.queued += r.queued || 0;
    res.flagged += r.flagged || 0;
    res.blocked += r.blocked || 0;
    res.dead += r.dead || 0;
    res.skipped += r.skipped || 0;
    if (r.deferred) anyDeferred = true;
  }
  if (batches.length > 1) console.log(`Ingest sent in ${batches.length} batches of up to ${size}.`);
  stats.queued = res.queued;
  stats.flagged = res.flagged;
  stats.blocked += res.blocked || 0;
  console.log(`Ingest: queued ${res.queued} (flagged ${res.flagged}), blocked ${res.blocked}, dead stored ${res.dead}, skipped ${res.skipped}.`);
  return finish(stats, state, items);
}

function finish(stats, state, items = []) {
  const checkedFiles = stats.alive + stats.dead + stats.broken;
  const deadRate = checkedFiles ? Math.round(((stats.dead + stats.broken) / checkedFiles) * 100) : 0;
  const lines = [
    SEED_BEFORE ? "## Antrean Videy · seed baru" : "## Antrean Videy",
    `- Antrean menunggu (sebelum pengumpulan): ${state.pending}, hari ini sudah masuk: ${state.today} (tanpa batas jumlah)`,
    `- Cek ulang antrean: ${stats.pendingChecked} dicek, ${stats.pendingDead} mati dibuang`,
    `- Rescue Mati: ${stats.rescued} dikembalikan ke antrean`,
    `- Post dibaca: ${stats.posts}, link videy: ${stats.links}, baru: ${stats.checked} dicek`,
    `- Hidup: ${stats.alive}, mati: ${stats.dead}, rusak (tidak bisa diputar): ${stats.broken}, tidak menjawab: ${stats.unknown} (link mati ${deadRate}%)`,
    `- Masuk antrean: ${stats.queued} (tanda kuning ${stats.flagged}), diblokir kata minor: ${stats.blocked}, ditolak filter isi: ${stats.rejected}, sudah di situs: ${stats.site}`,
    `- Sapu antrean tertunda: ${stats.swept}; dilepas (bekas tolak filter gay): ${stats.released || 0}`,
    `- Per sumber (run ini): ${
      Object.entries(
        items.reduce((acc, it) => {
          const g = sourceGroup(it.channel);
          acc[g] = (acc[g] || 0) + 1;
          return acc;
        }, {}),
      )
        .map(([k, v]) => `${k} ${v}`)
        .join(", ") || "0"
    }`,
    ...(Array.isArray(stats.perSource)
      ? ["- Sumber (ditemukan / baru / hidup / masuk / pakai judul):", ...stats.perSource.map((r) => `  - ${r.id}: ${r.found} / ${r.fresh} / ${r.alive} / ${r.picked} / ${r.captioned}${r.error ? ` (gagal: ${r.error})` : ""}`)]
      : []),
  ].filter(Boolean);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
  if (process.env.COLLECTOR_REPORT) fs.writeFileSync(process.env.COLLECTOR_REPORT, JSON.stringify({ stats, deadRate, sample: items.slice(0, 5).map((i) => ({ id: i.id, channel: i.channel })) }, null, 1));
  fs.rmSync(TMP, { recursive: true, force: true });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.log(`::error::${String(err?.message || err)}`);
    process.exit(1);
  });
}
