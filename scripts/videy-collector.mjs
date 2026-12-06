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
 *  3. Read new posts per channel (after the saved cursor), then a few older pages (backlog).
 *  4. Skip ids seen before (queued/approved/rejected/dead/site/blocked, kept forever in D1).
 *  5. Strict file check: cdn.videy.co answers 200/206 with a video type and size, on retries, AND
 *     ffmpeg decodes a frame. That frame becomes the card thumbnail (/thumb/<id>, R2).
 *  6. Send live items + dead ids + channel cursors in one ingest call.
 * One bad channel / timeout only logs a warning. Secrets: the workflow GITHUB_TOKEN only.
 *
 * Env: SITE_BASE (default https://koleksidrpinguin.com), DRY_RUN=1 (read + check, write nothing).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VIDEY_ANTREAN } from "../src/lib/videy-antrean/config.js";
import { linksWithCaptions, parseTelegramPage, videyFileUrl } from "../src/lib/videy-antrean/core.js";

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

let lastThumbError = "";

async function uploadThumb(id, buf) {
  for (let t = 0; t < 2; t++) {
    try {
      const res = await fetch(`${BASE}/api/antrean-videy?action=bot-thumb&id=${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "content-type": "image/jpeg", "user-agent": "kdp-videy-collector", authorization: `Bearer ${TOKEN}` },
        body: buf,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return true;
      const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 120);
      lastThumbError = `HTTP ${res.status} ${body}`;
    } catch (err) {
      lastThumbError = String(err instanceof Error ? err.message : err).slice(0, 120);
    }
  }
  return false;
}

/** True when /thumb/<id> already serves a stored image (no placeholder redirect). */
async function hasThumb(id) {
  try {
    const res = await fetch(`${BASE}/thumb/${id}`, { headers: { "user-agent": UA }, redirect: "manual", signal: AbortSignal.timeout(15_000) });
    await res.arrayBuffer().catch(() => null);
    // 200 = stored image; 302 = placeholder redirect (missing). Anything else (challenge, error): skip this run.
    return res.status !== 302;
  } catch {
    return true; // unknown: do not hammer it this run
  }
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

async function main() {
  if (!TOKEN && !DRY) throw new Error("GITHUB_TOKEN missing");
  const stats = { pendingChecked: 0, pendingDead: 0, posts: 0, links: 0, known: 0, site: 0, blocked: 0, checked: 0, alive: 0, dead: 0, broken: 0, unknown: 0, queued: 0, flagged: 0, thumbFail: 0, thumbFixed: 0, thumbMissing: 0 };
  const state = DRY && !TOKEN ? { dailyCap: 500, today: 0, pending: 0, allowance: { allowed: 125, reason: "" }, channels: [], pendingIds: [] } : await api("bot-state");
  console.log(`State: cap ${state.dailyCap}/day, today ${state.today}, pending ${state.pending}, allowance ${state.allowance.allowed} ${state.allowance.reason}`);

  // 1) Re-check queued files.
  const pendingIds = (state.pendingIds || []).slice(0, 2000);
  const pendingStates = await pool(pendingIds, 8, (id) => fileState(id));
  const deadNow = pendingIds.filter((_, i) => pendingStates[i] === "dead");
  stats.pendingChecked = pendingIds.length;
  stats.pendingDead = deadNow.length;
  if (deadNow.length && !DRY) await api("bot-dead", { ids: deadNow });
  console.log(`Queue re-check: ${pendingIds.length} checked, ${deadNow.length} dead removed.`);

  // 1b) Waiting items without a stored thumbnail (e.g. an earlier upload failed): make it again.
  if (!DRY) {
    const aliveIds = pendingIds.filter((_, i) => pendingStates[i] === "alive").slice(0, 300);
    const missing = (await pool(aliveIds, 8, async (id) => ((await hasThumb(id)) ? "" : id))).filter(Boolean).slice(0, 150);
    const fixed = await pool(missing, 6, async (id) => {
      const frame = await grabFrame(id);
      return frame ? await uploadThumb(id, frame) : false;
    });
    stats.thumbFixed = fixed.filter(Boolean).length;
    stats.thumbMissing = missing.length;
    if (missing.length) console.log(`Thumb repair: ${stats.thumbFixed}/${missing.length} fixed.`);
  }

  let allowed = Number(state.allowance?.allowed) || 0;
  if (!allowed) {
    console.log(`Not collecting: ${state.allowance?.reason || "no allowance"}.`);
    return finish(stats, state);
  }

  // 2) Read channels (one failing channel never stops the run).
  const cursors = new Map((state.channels || []).map((c) => [c.name, c]));
  const reads = [];
  for (const cfg of VIDEY_ANTREAN.channels) {
    reads.push(await readChannel(cfg, cursors.get(cfg.name)));
    await sleep(1200);
  }
  const useCaption = new Map(VIDEY_ANTREAN.channels.map((c) => [c.name, c.useCaptions !== false]));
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
  const channelOut = {};
  for (const r of reads) channelOut[r.name] = { ok: !r.error, error: r.error || "", newest: 0, oldest: 0 };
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
    if (!DRY && !(await uploadThumb(id, frame))) stats.thumbFail += 1;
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
        if (!st || (st === "alive" && items.length >= allowed)) {
          complete = false;
          break;
        }
        done.add(l.id);
        if (st === "alive") {
          stats.alive += 1;
          items.push({ id: l.id, caption: l.caption, channel: e.r.name, post: e.p.post, at: e.p.at, useCaption: useCaption.get(e.r.name) });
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
    stats.thumbFail ? `- Thumbnail gagal disimpan: ${stats.thumbFail}` : "",
    stats.thumbMissing ? `- Thumbnail diperbaiki: ${stats.thumbFixed} dari ${stats.thumbMissing}` : "",
    lastThumbError ? `- Error thumbnail terakhir: ${lastThumbError}` : "",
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
