#!/usr/bin/env node
/**
 * Antrean Videy collector (GitHub Actions, free). Reads public Telegram channel previews
 * (https://t.me/s/<name>, no login), finds videy.co links, keeps only files that really play, and
 * puts them in the /pemilik "Antrean Videy" review queue (D1, through /api/antrean-videy).
 * Nothing goes live here: the owner approves in /pemilik.
 *
 * Per run:
 *  1. Re-check every queued file; drop the ones that died while waiting.
 *  2. Stop when today's cap (Batas per hari, reset 07.00 WIB) or the backlog limit is reached.
 *  3. Read sources in rotated order (Telegram previews, Bluesky, Reddit). A failing source only warns.
 *  4. Skip ids seen before (queued/approved/rejected/dead/site/blocked, kept forever in D1).
 *  5. Strict file check: cdn.videy.co answers 200/206 with a video type and size, on retries, AND
 *     ffmpeg decodes a frame (proves the file really plays). Cards preview the file straight from videy.
 *  6. Send live items + dead ids + channel cursors in one ingest call.
 * One bad channel / timeout only logs a warning. Secrets: the workflow GITHUB_TOKEN only.
 *
 * Env: SITE_BASE (default https://koleksidrpinguin.com), DRY_RUN=1 (read + check, write nothing).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VIDEY_ANTREAN, rotateSources, sourceBudgets, sourceGroup } from "../src/lib/videy-antrean/config.js";
import { isUsableTitle, linksWithCaptions, parseTelegramPage, videyFileUrl } from "../src/lib/videy-antrean/core.js";
import { parseBskySearch, parseRedditListing } from "../src/lib/videy-antrean/sources.js";

const BASE = (process.env.SITE_BASE || "https://koleksidrpinguin.com").replace(/\/+$/, "");
const DRY = process.env.DRY_RUN === "1";
const TOKEN = (process.env.GITHUB_TOKEN || "").trim();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "videy-col-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const warn = (msg) => console.log(`::warning::${String(msg).replace(/\n/g, " ")}`);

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

/** cdn.videy.co answer: alive (video bytes) / dead (404/410 on every try) / unknown. */
export async function fileState(id, tries = 3) {
  let gone = 0;
  for (let t = 0; t < tries; t++) {
    if (t) await sleep(1500 * t);
    try {
      const res = await fetch(`${videyFileUrl(id)}?cb=${Date.now()}${t}`, {
        headers: { Range: "bytes=0-1023", "user-agent": UA },
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      });
      const type = String(res.headers.get("content-type") || "").toLowerCase();
      const total = Number(String(res.headers.get("content-range") || "").split("/")[1]) || Number(res.headers.get("content-length")) || 0;
      await res.body?.cancel().catch(() => {});
      if ((res.status === 200 || res.status === 206) && (type.startsWith("video/") || type === "application/octet-stream") && total > 50_000) return "alive";
      if (res.status === 404 || res.status === 410) gone += 1;
    } catch {
      /* retry */
    }
  }
  return gone === tries ? "dead" : "unknown";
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

async function readChannel(cfg, cursor) {
  const name = cfg.name;
  const res = { name, fresh: [], back: [], newestSeen: 0, oldestSeen: 0, error: "" };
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
    if (all.length) {
      res.newestSeen = Math.max(...all.map((p) => p.post));
      if (!oldest) oldest = Math.min(...all.map((p) => p.post));
    }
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
  res.oldestStart = oldest;
  return res;
}


async function readBsky(cfg) {
  const res = { name: cfg.id, items: [], error: "", newest: 0 };
  try {
    for (const q of cfg.queries || ["videy.co"]) {
      let cursor = "";
      for (let p = 0; p < (cfg.pages || 4); p++) {
        const url = new URL("https://api.bsky.app/xrpc/app.bsky.feed.searchPosts");
        url.searchParams.set("q", q);
        url.searchParams.set("limit", "100");
        url.searchParams.set("sort", "latest");
        if (cursor) url.searchParams.set("cursor", cursor);
        const resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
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

async function readReddit(cfg) {
  const res = { name: cfg.id, items: [], error: "" };
  const bases = ["https://old.reddit.com/search.json", "https://www.reddit.com/search.json"];
  try {
    let ok = false;
    let lastErr = "";
    for (const q of cfg.queries || ["videy.co"]) {
      for (const base of bases) {
        try {
          const url = `${base}?q=${encodeURIComponent(q)}&sort=new&limit=100&raw_json=1`;
          const resp = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
          const type = String(resp.headers.get("content-type") || "");
          if (!resp.ok || !type.includes("json")) {
            lastErr = `HTTP ${resp.status}`;
            continue;
          }
          const parsed = parseRedditListing(await resp.json(), VIDEY_ANTREAN.idWrapperHosts);
          res.items.push(...parsed.items);
          ok = true;
          break;
        } catch (err) {
          lastErr = String(err?.message || err);
        }
      }
    }
    if (!ok) throw new Error(lastErr || "no json");
  } catch (err) {
    res.error = String(err?.message || err);
    warn(`Source reddit: ${res.error}`);
  }
  return res;
}

async function main() {
  if (!TOKEN && !DRY) throw new Error("GITHUB_TOKEN missing");
  const stats = { pendingChecked: 0, pendingDead: 0, posts: 0, links: 0, known: 0, site: 0, blocked: 0, checked: 0, alive: 0, dead: 0, broken: 0, unknown: 0, queued: 0, flagged: 0 };
  const state = DRY && !TOKEN ? { dailyCap: 500, today: 0, pending: 0, todayBySource: {}, allowance: { allowed: 125, reason: "" }, channels: [], pendingIds: [] } : await api("bot-state");
  console.log(`State: cap ${state.dailyCap}/day, today ${state.today}, pending ${state.pending}, allowance ${state.allowance.allowed} ${state.allowance.reason}`);

  // 1) Re-check queued files.
  const pendingIds = (state.pendingIds || []).slice(0, 2000);
  const pendingStates = await pool(pendingIds, 8, (id) => fileState(id));
  const deadNow = pendingIds.filter((_, i) => pendingStates[i] === "dead");
  stats.pendingChecked = pendingIds.length;
  stats.pendingDead = deadNow.length;
  if (deadNow.length && !DRY) await api("bot-dead", { ids: deadNow });
  console.log(`Queue re-check: ${pendingIds.length} checked, ${deadNow.length} dead removed.`);

  let allowed = Number(state.allowance?.allowed) || 0;
  if (!allowed) {
    console.log(`Not collecting: ${state.allowance?.reason || "no allowance"}.`);
    return finish(stats, state);
  }

  // 2) Read sources in rotated order (one failing source never stops the run).
  const sources = rotateSources(VIDEY_ANTREAN.sources);
  const { budget } = sourceBudgets({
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
    } else if (cfg.kind === "reddit") {
      const r = await readReddit(cfg);
      otherItems.push(...r.items);
      stats.posts += r.items.length;
      channelOut.reddit = { ok: !r.error, error: r.error || "", newest: 0, oldest: 0 };
    }
  }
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
    filterItems.push({ id: it.id, caption: it.caption, channel: it.channel });
  }
  const unknown = new Set();
  for (let i = 0; i < filterItems.length; i += 1000) {
    if (DRY && !TOKEN) {
      filterItems.slice(i, i + 1000).forEach((x) => unknown.add(x.id));
      continue;
    }
    const f = await api("bot-filter", { items: filterItems.slice(i, i + 1000) });
    f.unknown.forEach((id) => unknown.add(id));
    stats.site += f.site || 0;
    stats.blocked += f.blocked || 0;
    stats.known += f.known || 0;
  }
  console.log(`Read ${stats.posts} posts, ${stats.links} links, ${unknown.size} new to check (site ${stats.site}, blocked ${stats.blocked}, seen before ${stats.known}).`);

  // 3) Check in order: new posts first (oldest new first), then backlog. Links are checked in
  //    parallel windows; cursors move only past posts that were fully handled, so a capped run
  //    continues next time.
  const items = [];
  const dead = [];
  const taken = Object.fromEntries(Object.keys(budget).map((k) => [k, 0]));
  const canTake = (source) => items.length < allowed && (taken[source] || 0) < (budget[source] || 0);
  const ordered = [];
  for (const r of reads) for (const p of r.fresh) ordered.push({ r, p, side: "new" });
  for (const r of reads) for (const p of r.back) ordered.push({ r, p, side: "back" });
  const done = new Set();
  const checked = new Map();
  async function checkOne(id) {
    const st = await fileState(id);
    if (st !== "alive") return st;
    const frame = await grabFrame(id);
    if (!frame) return "broken";
    return "alive";
  }
  let k = 0;
  let full = false;
  while (k < ordered.length && !full) {
    // Window: next posts until ~16 unchecked links.
    const win = [];
    let n = 0;
    while (k < ordered.length && n < 16) {
      const e = ordered[k++];
      e.links = postLinks(e.p).filter((l) => unknown.has(l.id));
      win.push(e);
      n += e.links.filter((l) => !checked.has(l.id)).length;
    }
    const todo = [...new Set(win.flatMap((e) => e.links.map((l) => l.id)))].filter((id) => !checked.has(id));
    const budget = Math.max(0, VIDEY_ANTREAN.checksPerRunMax - stats.checked);
    const now = todo.slice(0, budget);
    const res = await pool(now, 6, (id) => checkOne(id));
    now.forEach((id, i) => checked.set(id, res[i]));
    stats.checked += now.length;
    if (now.length) console.log(`  checked ${stats.checked} (queue so far ${items.length}/${allowed})`);
    for (const e of win) {
      let complete = true;
      for (const l of e.links) {
        if (done.has(l.id)) continue;
        const st = checked.get(l.id);
        if (!st || (st === "alive" && !canTake(e.r.name))) {
          complete = false;
          break;
        }
        done.add(l.id);
        if (st === "alive") {
          stats.alive += 1;
          taken[e.r.name] = (taken[e.r.name] || 0) + 1;
          items.push({ id: l.id, caption: l.caption, channel: e.r.name, post: e.p.post, at: e.p.at, useCaption: useCaption.get(e.r.name) !== false });
        } else if (st === "dead" || st === "broken") {
          stats[st] += 1;
          dead.push({ id: l.id, channel: e.r.name });
        } else stats.unknown += 1;
      }
      if (!complete) {
        full = true;
        break;
      }
      const out = channelOut[e.r.name];
      if (e.side === "new") out.newest = Math.max(out.newest, e.p.post);
      else out.oldest = out.oldest ? Math.min(out.oldest, e.p.post) : e.p.post;
    }
    if (stats.checked >= VIDEY_ANTREAN.checksPerRunMax) full = true;
  }
  for (const r of reads) {
    const out = channelOut[r.name];
    // Every new post handled: jump the cursor to the newest post we saw.
    if (!full && r.newestSeen) out.newest = Math.max(out.newest, r.newestSeen);
    // First run of a channel: the backlog starts below the first page we saw.
    if (!out.oldest && r.oldestStart && !(cursors.get(r.name)?.oldest)) out.oldest = r.oldestStart;
  }


  // Non-Telegram sources: captioned links first, then the rest, still under per-source budgets.
  const extras = otherItems
    .filter((it) => unknown.has(it.id) && !checked.has(it.id))
    .sort((a, b) => Number(isUsableTitle(b.caption)) - Number(isUsableTitle(a.caption)) || (b.at || 0) - (a.at || 0));
  const extraTodo = [];
  const seenExtra = new Set();
  for (const it of extras) {
    const src = sourceGroup(it.channel) || it.source;
    if (seenExtra.has(it.id.toLowerCase())) continue;
    if ((taken[src] || 0) + extraTodo.filter((x) => (sourceGroup(x.channel) || x.source) === src).length >= (budget[src] || 0)) continue;
    if (items.length + extraTodo.length >= allowed) break;
    seenExtra.add(it.id.toLowerCase());
    extraTodo.push(it);
  }
  const extraBudget = Math.max(0, VIDEY_ANTREAN.checksPerRunMax - stats.checked);
  const extraNow = extraTodo.slice(0, extraBudget);
  if (extraNow.length) {
    const extraRes = await pool(extraNow.map((it) => it.id), 6, (id) => checkOne(id));
    extraNow.forEach((it, i) => {
      const st = extraRes[i];
      checked.set(it.id, st);
      stats.checked += 1;
      const src = sourceGroup(it.channel) || it.source;
      if (st === "alive") {
        if (!canTake(src)) return;
        stats.alive += 1;
        taken[src] = (taken[src] || 0) + 1;
        items.push({ id: it.id, caption: it.caption, channel: it.channel, post: 0, at: it.at, useCaption: true });
      } else if (st === "dead" || st === "broken") {
        stats[st] += 1;
        dead.push({ id: it.id, channel: it.channel });
      } else stats.unknown += 1;
    });
    console.log(`  checked ${stats.checked} (queue so far ${items.length}/${allowed}) [bsky/reddit]`);
  }

  if (DRY) {
    console.log(`DRY RUN: would queue ${items.length}; dead ${dead.length}.`);
    stats.queued = items.length;
    return finish(stats, state, items);
  }
  const res = await api("bot-ingest", { items, dead, channels: channelOut });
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
    "## Antrean Videy",
    `- Antrean menunggu (awal run): ${state.pending}, hari ini sudah masuk: ${state.today} dari ${state.dailyCap}`,
    `- Cek ulang antrean: ${stats.pendingChecked} dicek, ${stats.pendingDead} mati dibuang`,
    `- Post dibaca: ${stats.posts}, link videy: ${stats.links}, baru: ${stats.checked} dicek`,
    `- Hidup: ${stats.alive}, mati: ${stats.dead}, rusak (tidak bisa diputar): ${stats.broken}, tidak menjawab: ${stats.unknown} (link mati ${deadRate}%)`,
    `- Masuk antrean: ${stats.queued} (tanda kuning ${stats.flagged}), diblokir kata minor: ${stats.blocked}, sudah di situs: ${stats.site}`,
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
