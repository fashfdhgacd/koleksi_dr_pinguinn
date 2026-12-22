#!/usr/bin/env node
/**
 * MyVidster auto-bookmark (GitHub Actions, .github/workflows/myvidster-bookmark.yml, every 8 h).
 *
 * One run = at most 10 public catalog videos (live in the public sitemap, not hidden/locked,
 * not bookmarked before), interleaved across categories (rotated start each run; IndoAV host first
 * within a category). Bookmarks go to the owner's "Collection Dr. Pinguin Porn, M.S.B." channel
 * via POST ?action=bookmark_video (private=2 adult public, content_meta=1, English /en/watch URL,
 * no UTM). Dedupe against live MyVidster user_videos and data/myvidster-bookmarked.json (committed
 * by the workflow, [skip ci]).
 *
 * Env: MYVIDSTER_API_KEY (GitHub Actions secret, never logged). Optional MYVIDSTER_USER_ID /
 * MYVIDSTER_CHANNEL_ID (repo variables) override the public defaults. If the API key is missing,
 * the script exits 0 and prints a clear skip message (no failure spam).
 *
 *   node scripts/myvidster-bookmark.mjs            bookmark (needs env)
 *   node scripts/myvidster-bookmark.mjs --dry-run  print what would be bookmarked, change nothing
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { watchIdsFromSitemap } from "./lib/watch-slugs.mjs";
import {
  CONTENT_META_HETERO, DEFAULT_CHANNEL_ID, DEFAULT_USER_ID, GAP_MS, MAX_PER_RUN,
  MYVIDSTER_USERNAME, ORIGIN, PRIVATE_ADULT, isTerminalBookmarkConflict, bookmarkedIdsFromState, bookmarkedIdsFromVideos,
  buildBookmark, pickNext, resolveChannelId, resolveUserId, watchUrl,
} from "./lib/myvidster-bookmark-lib.mjs";

const API = "https://api.myvidster.com/v1";
const STATE = new URL("../data/myvidster-bookmarked.json", import.meta.url);
const POSTERS = new URL("../data/latest-posters.json", import.meta.url);
const DATA_DIR = new URL("../data/", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const UA = "koleksi-myvidster-bookmark/1.0";

async function readJson(url, fallback) {
  try {
    return JSON.parse(await readFile(url, "utf8"));
  } catch {
    return fallback;
  }
}

async function getText(url) {
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA } });
      if (r.ok) return await r.text();
      console.warn(`${url} -> HTTP ${r.status}`);
    } catch (e) {
      console.warn(`${url} -> ${e.message}`);
    }
    await new Promise((res) => setTimeout(res, 2000 * i));
  }
  throw new Error(`gagal ambil ${url}`);
}

/** Video ids in the LIVE sitemap: public and indexable only (hidden / review-pending are not listed). */
async function liveIds() {
  const index = await getText(`${ORIGIN}/sitemap.xml`);
  const maps = [...index.matchAll(/<loc>([^<]+sitemap-watch-[^<]+)<\/loc>/g)].map((m) => m[1]);
  const ids = new Set();
  for (const m of maps) {
    const xml = await getText(m);
    for (const id of watchIdsFromSitemap(xml)) {
      ids.add(id);
    }
  }
  return ids;
}

async function loadCatalog() {
  const names = (await readdir(DATA_DIR)).filter((f) =>
    /^(videos-latest|putarin-latest)(-p\d+)?\.json$/.test(f),
  );
  const items = [];
  for (const f of names) {
    const d = await readJson(new URL(f, DATA_DIR), []);
    if (Array.isArray(d)) items.push(...d);
  }
  const posters = await readJson(POSTERS, {});
  return { items, posters: posters && typeof posters === "object" ? posters : {} };
}

function redact(value, token) {
  const s = String(value ?? "");
  if (!token) return s;
  return s.includes(token) ? s.split(token).join("[redacted]") : s;
}

/** Public GET. Do not send Authorization: Bearer — user_videos returns 401 INVALID_TOKEN with it. */
async function apiGet(action, query = {}) {
  const token = String(process.env.MYVIDSTER_API_KEY || "").trim();
  const url = new URL(API);
  url.searchParams.set("action", action);
  for (const [k, v] of Object.entries(query)) {
    if (v != null && v !== "") url.searchParams.set(k, String(v));
  }
  const headers = { "user-agent": UA, accept: "application/json" };
  let lastErr = "unknown";
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(url, { headers });
      const text = await r.text();
      const data = JSON.parse(text);
      if (!r.ok || data?.ok === false) {
        const err = data?.error || {};
        lastErr = redact(`${action}: HTTP ${r.status} ${err.code || ""} ${err.message || text.slice(0, 200)}`.trim(), token);
        if (r.status >= 500 || r.status === 429) {
          console.warn(lastErr);
          await new Promise((res) => setTimeout(res, 2000 * i));
          continue;
        }
        throw new Error(lastErr);
      }
      return data;
    } catch (e) {
      lastErr = redact(e.message, token);
      if (e.cause || /fetch|network|ECONN|ETIMEDOUT/i.test(String(e.message))) {
        console.warn(`${action} -> ${lastErr}`);
        await new Promise((res) => setTimeout(res, 2000 * i));
        continue;
      }
      throw e instanceof Error ? e : new Error(lastErr);
    }
  }
  throw new Error(lastErr);
}

async function fetchAllUserVideos() {
  const videos = [];
  for (let page = 1; page <= 50; page++) {
    const data = await apiGet("user_videos", {
      username: MYVIDSTER_USERNAME,
      sort: "recent",
      limit: 100,
      page,
    });
    const batch = data.videos || [];
    videos.push(...batch);
    if (batch.length < 100) break;
  }
  return videos;
}

/** Token goes in the JSON body only (Authorization: Bearer is rejected on some endpoints). */
async function bookmarkVideo(body) {
  const token = body?.token || "";
  const res = await fetch(`${API}?action=bookmark_video`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": UA,
      accept: "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = {};
  }
  if (!res.ok || data?.ok === false) {
    const err = data?.error || {};
    if (isTerminalBookmarkConflict(res.status, err.code)) return { conflict: err.code };
    throw new Error(redact(`bookmark_video: HTTP ${res.status} ${err.code || ""} ${err.message || text.slice(0, 200)}`.trim(), token));
  }
  return { data };
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

async function main() {
  const token = String(process.env.MYVIDSTER_API_KEY || "").trim();
  if (!DRY && !token) {
    console.log("MYVIDSTER_API_KEY belum di-set. Lewati (tidak gagal).");
    return;
  }

  const state = await readJson(STATE, { bookmarked: [] });
  state.bookmarked ||= [];
  const { items, posters } = await loadCatalog();
  const remoteVideos = await fetchAllUserVideos();
  const bookmarked = new Set([
    ...bookmarkedIdsFromState(state),
    ...bookmarkedIdsFromVideos(remoteVideos),
  ]);
  let profileId = DEFAULT_USER_ID;
  try {
    const profile = await apiGet("user", { username: MYVIDSTER_USERNAME });
    profileId = profile?.user?.id || profileId;
  } catch (e) {
    console.warn(`Profil user gagal diambil, pakai default: ${redact(e.message, token)}`);
  }
  const userId = resolveUserId(process.env.MYVIDSTER_USER_ID, profileId);
  const channelId = resolveChannelId(remoteVideos, process.env.MYVIDSTER_CHANNEL_ID);
  const ids = await liveIds();
  console.log(`Katalog: ${items.length} item · sitemap live: ${ids.size} video · sudah di MyVidster: ${bookmarked.size}.`);
  console.log(`user_id=${userId} channel_id=${channelId} (koleksi 4323125, bukan channel).`);
  const startCategory = String(state.nextStartCategory || "");
  const picked = pickNext(items, ids, bookmarked, { limit: MAX_PER_RUN, startCategory });
  if (picked.categories?.length) {
    console.log(`Kategori (mulai ${picked.categories[0]}): ${picked.categories.join(", ")}.`);
  }
  for (const [id, why] of picked.skipped.slice(0, 15)) console.log(`  lewati ${id}: ${why}`);
  if (picked.skipped.length > 15) console.log(`  … +${picked.skipped.length - 15} lainnya.`);
  if (!picked.items.length) {
    console.log("Tidak ada video baru yang lolos cek. Tidak bookmark.");
    return;
  }
  for (const item of picked.items) {
    const body = buildBookmark(item, { userId, token: DRY ? "" : token, channelId, posters });
    console.log(`Pilih ${item.id} [${item.category || "lainnya"}]: ${body.title || "(tanpa judul)"} → ${body.url}`);
  }
  if (DRY) {
    console.log(`(dry run) ${picked.items.length} video akan di-bookmark (private=${PRIVATE_ADULT}, content_meta=${CONTENT_META_HETERO}).`);
    console.log(JSON.stringify(picked.items.map((item) => {
      const body = buildBookmark(item, { userId, token: "", channelId, posters });
      delete body.token;
      return body;
    }), null, 2));
    return;
  }

  let wrote = 0;
  const conflicts = new Set(state.conflictIds || []);
  const before = conflicts.size;
  let authFailed = false;
  for (let i = 0; i < picked.items.length; i++) {
    const item = picked.items[i];
    const body = buildBookmark(item, { userId, token, channelId, posters });
    try {
      const res = await bookmarkVideo(body);
      if (res.conflict) {
        conflicts.add(String(item.id));
        console.log(`Lewati ${item.id}: ${res.conflict}`);
      } else {
        const videoId = res.data.video_id ?? res.data.videoId ?? null;
        state.bookmarked.push({
          id: String(item.id),
          title: item.title || "",
          video_id: videoId,
          url: watchUrl(item.id),
          at: new Date().toISOString(),
        });
        wrote += 1;
        console.log(`Ter-bookmark: ${item.id}${videoId ? ` (myvidster ${videoId})` : ""}`);
      }
    } catch (e) {
      const msg = redact(e.message, token);
      console.warn(`Gagal bookmark ${item.id}: ${msg}`);
      if (/TOKEN|AUTH|UNAUTHORIZED|FORBIDDEN|401|403/i.test(msg)) {
        authFailed = true;
        console.warn("Otentikasi gagal, berhenti.");
        break;
      }
    }
    if (i < picked.items.length - 1) await sleep(GAP_MS);
  }
  if (wrote || conflicts.size > before) {
    state.conflictIds = [...conflicts];
    console.log(`Konflik baru yang tidak akan diulang: ${conflicts.size - before}`);
    state.bookmarked = state.bookmarked.slice(-5000);
    if (picked.nextStartCategory) state.nextStartCategory = picked.nextStartCategory;
    await writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`);
    console.log(`Tersimpan ${wrote} bookmark baru ke data/myvidster-bookmarked.json. nextStartCategory=${state.nextStartCategory || ""}.`);
  } else {
    console.log("Tidak ada bookmark yang berhasil. State tidak diubah.");
  }
  if (authFailed && !wrote) {
    throw new Error("Otentikasi MyVidster gagal. Cek secret MYVIDSTER_API_KEY.");
  }
}

main().catch((e) => {
  const token = String(process.env.MYVIDSTER_API_KEY || "").trim();
  console.error(`GAGAL: ${redact(e.message, token)}`);
  process.exit(1);
});
