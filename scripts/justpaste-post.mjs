#!/usr/bin/env node
/**
 * justpaste.it auto-poster (GitHub Actions, .github/workflows/justpaste-post.yml).
 *
 * One run = at most ONE public justpaste note, in the next language lane of the rotation (en, id, ms, en, id:
 * English notes link /en/watch/<id>/<slug> with English labels, Malay notes /ms/watch/..., Indonesian /watch/...):
 * 50 videos (mostly the newest never-posted ones, about
 * 12 proven-popular ones mixed in), every video with an image, copy from the same generator as the
 * /pemilik "Posting Justpaste" tool, links tagged utm_source=justpaste&utm_medium=paste&
 * utm_campaign=organic&utm_content=sHH-tNN (slot hour WIB + title pattern), up to 6 tags.
 * Videos come from the LIVE sitemap (public + indexable only), popularity from
 * src/lib/catalog/video-stats.json. State (what was posted, URLs, tags) is data/justpaste-posted.json,
 * committed by the workflow ([skip ci]); no KV, no Cloudflare variable.
 *
 * justpaste.it has no official API: scripts/lib/justpaste-client.mjs replicates the site's own
 * JSON calls (login, new-article, save-article), same as the unofficial JustPaste.py library.
 * Env: JUSTPASTE_EMAIL, JUSTPASTE_PASSWORD (GitHub secrets, never logged).
 *
 *   node --experimental-strip-types scripts/justpaste-post.mjs --dry-run      build the post, write HTML, no login
 *   node --experimental-strip-types scripts/justpaste-post.mjs --check-login  login + draft only, posts nothing
 *   node --experimental-strip-types scripts/justpaste-post.mjs                post (needs enabled:true + secrets)
 * Env switches: JUSTPASTE_IGNORE_PREMIUM=1 (try even if the account still shows as not Premium),
 *               JUSTPASTE_RESET_BLOCK=1 (clear a stored block).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { buildPostHtml, buildPostPlain, countImages, hubCandidates, htmlLooksSafe, itemTheme, pickCopy, wibDateLabel } from "../src/lib/justpaste-post.ts";
import { JustpasteClient, JustpasteError } from "./lib/justpaste-client.mjs";
import {
  COOLDOWN_HOURS, FREE_IMAGE_CAP, LANE_CYCLE, MIN_GAP_MINUTES, ORIGIN, POSTS_PER_DAY, PREMIUM_IMAGE_CAP, MIN_VIDEOS, VIDEOS_PER_POST,
  activeBlock, buildTags, minutesSinceLastPost, nextLane, normalizeState, parseWatchSitemap, pickBatch, postsLast24h, recordPost,
  slotDoneToday, slotFor, utmContent, wibParts,
} from "./lib/justpaste-post-lib.mjs";

const STATE = process.env.JUSTPASTE_STATE_FILE ? new URL(`file://${process.env.JUSTPASTE_STATE_FILE}`) : new URL("../data/justpaste-posted.json", import.meta.url);
const STATS = new URL("../src/lib/catalog/video-stats.json", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const CHECK = process.argv.includes("--check-login");
const OUT_DIR = new URL("../justpaste-dry-run/", import.meta.url);
const UA = "koleksi-justpaste-post/1.0 (+https://koleksidrpinguin.com)";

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

/** Every public video (live sitemap, /watch/<id> entries only). */
async function loadCatalog() {
  const index = await getText(`${ORIGIN}/sitemap.xml`);
  const maps = [...index.matchAll(/<loc>([^<]+sitemap-watch-[^<]+)<\/loc>/g)].map((m) => m[1]);
  const seen = new Set();
  const out = [];
  for (const m of maps) {
    for (const it of parseWatchSitemap(await getText(m))) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      out.push(it);
    }
  }
  return out;
}

/** Own-site hub pages that really answer 200 right now (a dead hub link never goes into a note). */
async function liveHubs(candidates) {
  const out = [];
  for (const c of candidates) {
    try {
      const r = await fetch(`${ORIGIN}${c.path}`, { method: "HEAD", headers: { "user-agent": UA }, redirect: "manual" });
      if (r.status === 200) out.push(c);
      else console.warn(`hub ${c.path} -> HTTP ${r.status}, dilewati`);
    } catch (e) {
      console.warn(`hub ${c.path} -> ${e.message}, dilewati`);
    }
  }
  return out.length >= 2 ? out : [];
}

/** Login / draft are safe to repeat (nothing is saved yet); a failed network call gets 3 tries. */
async function withNetworkRetry(fn) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof JustpasteError) || e.kind !== "network" || i >= 3) throw e;
      console.warn(`Jaringan gagal (${e.message}), coba lagi ${i + 1}/3 setelah ${20 * i} detik.`);
      await new Promise((res) => setTimeout(res, 20_000 * i));
    }
  }
}

async function saveState(state) {
  const { lastPosted, ...rest } = state;
  const head = JSON.stringify(rest, null, 2).replace(/\n}$/, "");
  const ids = JSON.stringify(Object.fromEntries(Object.entries(lastPosted).sort(([a], [b]) => a.localeCompare(b))));
  await writeFile(STATE, `${head},\n  "lastPosted": ${ids}\n}\n`);
}

function block(state, kind, reason, hours) {
  state.block = { kind, reason, at: new Date().toISOString(), ...(hours ? { until: new Date(Date.now() + hours * 3600_000).toISOString() } : {}) };
}

async function main() {
  const now = Date.now();
  const state = normalizeState(await readJson(STATE, null));
  if (process.env.JUSTPASTE_RESET_BLOCK === "1" && state.block) {
    console.log(`Block dihapus (${state.block.kind}: ${state.block.reason}).`);
    state.block = null;
    if (!DRY) await saveState(state);
  }
  const slot = slotFor(now);
  const email = process.env.JUSTPASTE_EMAIL;
  const password = process.env.JUSTPASTE_PASSWORD;
  const hasSecrets = Boolean(email && password);

  // ---- Gates (real runs only; a dry run just builds the post) ----
  if (!DRY) {
    if (!hasSecrets) {
      console.log("SKIP: secret JUSTPASTE_EMAIL / JUSTPASTE_PASSWORD belum di-set di repo (Settings > Secrets and variables > Actions). Tidak posting.");
      return 0;
    }
    if (!CHECK) {
      if (!state.enabled) {
        console.log('SKIP: posting belum dinyalakan ("enabled": false di data/justpaste-posted.json). Jalankan dry run dulu, lalu nyalakan.');
        return 0;
      }
      const b = activeBlock(state, now);
      if (b) {
        console.log(`SKIP: diblokir (${b.kind}: ${b.reason}${b.until ? `, sampai ${b.until}` : ""}). Tidak login ulang. Hapus dengan input reset_block / JUSTPASTE_RESET_BLOCK=1.`);
        return 0;
      }
      const recent = postsLast24h(state, now);
      if (recent >= POSTS_PER_DAY) {
        console.log(`SKIP: sudah ${recent} post dalam 24 jam (maks ${POSTS_PER_DAY}).`);
        return 0;
      }
      const gap = minutesSinceLastPost(state, now);
      if (gap < MIN_GAP_MINUTES) {
        console.log(`SKIP: catatan terakhir baru ${Math.round(gap)} menit lalu (minimal jarak ${MIN_GAP_MINUTES} menit).`);
        return 0;
      }
      if (slotDoneToday(state, slot.label, now)) {
        console.log(`SKIP: slot ${slot.label} hari ini (${wibParts(now).date} WIB) sudah diposting.`);
        return 0;
      }
    }
  }

  // ---- Login check only ----
  if (CHECK) {
    const client = new JustpasteClient({ origin: process.env.JUSTPASTE_ORIGIN || undefined });
    await withNetworkRetry(() => client.login(email, password));
    const draft = await withNetworkRetry(() => client.newArticle());
    console.log(`Login OK. premiumLevel=${draft.premiumLevel || "?"}. Tidak ada yang diposting.`);
    return 0;
  }

  // ---- Build the post ----
  const catalog = await loadCatalog();
  const stats = await readJson(STATS, {});
  console.log(`Sitemap live: ${catalog.length} video · statistik: ${Object.keys(stats).length} id.`);
  let lane = process.env.JUSTPASTE_LANE || nextLane(state);
  if (!LANE_CYCLE.includes(lane)) lane = nextLane(state);
  let picked = pickBatch(catalog, stats, state, { now, lane });
  if (picked.items.length < MIN_VIDEOS && lane !== "id") {
    console.log(`Lane ${lane}: hanya ${picked.items.length} video layak, pakai lane id.`);
    lane = "id";
    picked = pickBatch(catalog, stats, state, { now, lane });
  }
  console.log(`Lane: ${lane}`);
  console.log(`Aman diposting: ${picked.safeCount} · belum pernah diposting: ${picked.unpostedLeft + picked.newCount} · dilewati: ${JSON.stringify(picked.skipped)}`);
  if (picked.items.length < MIN_VIDEOS) {
    console.log(`SKIP: hanya ${picked.items.length} video yang layak (minimal ${MIN_VIDEOS}). Tidak posting.`);
    return 0;
  }
  const variation = Math.floor(Math.random() * 100000);
  const copy = pickCopy({ count: picked.items.length, variation, date: wibDateLabel(new Date(now), lane), items: picked.items, lang: lane });
  const utm = utmContent(slot.label, copy.titleIndex, lane);
  const tags = buildTags(picked.items, { now, lane });
  const themeCount = new Map();
  for (const it of picked.items) themeCount.set(itemTheme(it), (themeCount.get(itemTheme(it)) || 0) + 1);
  const themes = [...themeCount.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const hubs = await liveHubs(hubCandidates(lane, themes));
  console.log(`Hub: ${hubs.map((h) => h.path).join(", ") || "tidak ada"}`);
  const build = (imageCap) => ({
    html: buildPostHtml(picked.items, copy, { imageCap, utmContent: utm, lang: lane, hubs }),
    plain: buildPostPlain(picked.items, copy, { imageCap, utmContent: utm, lang: lane, hubs }),
  });

  if (DRY) {
    const { html, plain } = build(PREMIUM_IMAGE_CAP);
    if (!htmlLooksSafe(html)) throw new Error("HTML tidak aman (script/iframe terdeteksi).");
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(new URL("post.html", OUT_DIR), `${html}\n`);
    await writeFile(new URL("post.txt", OUT_DIR), plain);
    const urls = (html.match(/https:\/\/koleksidrpinguin\.com(?:\/(?:en|ms))?\/watch\/[^"]+/g) || []).length;
    console.log("=== DRY RUN (tidak login, tidak posting) ===");
    console.log(`Judul    : ${copy.title}`);
    console.log(`Slot     : ${slot.label} · lane ${lane} · utm_content=${utm}`);
    console.log(`Video    : ${picked.items.length} (separuh terbaru ${picked.newCount}, acak ${picked.popularCount}) · gambar ${countImages(html)} · link ${urls}`);
    console.log(`Tag (${tags.length}) : ${tags.join(", ")}`);
    console.log(`Pembuka  : ${copy.intro}`);
    console.log(`Penutup  : ${copy.closing}`);
    console.log("--- 14 baris pertama ---");
    console.log(plain.split("\n").slice(0, 14).join("\n"));
    console.log(`HTML ${html.length} byte ditulis ke justpaste-dry-run/post.html`);
    return 0;
  }

  // ---- Real post ----
  const client = new JustpasteClient({ origin: process.env.JUSTPASTE_ORIGIN || undefined });
  try {
    await withNetworkRetry(() => client.login(email, password));
    const draft = await withNetworkRetry(() => client.newArticle());
    const level = draft.premiumLevel;
    const premium = !["", "anonymous", "registered"].includes(level);
    if (!premium && process.env.JUSTPASTE_IGNORE_PREMIUM !== "1") {
      console.log(`SKIP: akun belum Premium (premiumLevel=${level || "?"}), justpaste masih minta captcha. Tidak menyimpan catatan. Akan dicoba lagi di slot berikutnya.`);
      return 0;
    }
    const imageCap = premium ? PREMIUM_IMAGE_CAP : FREE_IMAGE_CAP;
    const { html } = build(imageCap);
    if (!htmlLooksSafe(html)) throw new Error("HTML tidak aman (script/iframe terdeteksi).");
    const url = await client.saveArticle(draft, { title: copy.title, html, tags, privacy: "public", description: copy.intro.slice(0, 300) });
    recordPost(state, {
      at: new Date(now).toISOString(), date: wibParts(now).date, slot: slot.label, lane, utm, url, title: copy.title, tags,
      videos: picked.items.length, newCount: picked.newCount, popularCount: picked.popularCount,
      hubs: hubs.length, images: countImages(html), first: picked.items[0].id, premiumLevel: level,
    }, picked.items.map((x) => x.id), now);
    await saveState(state);
    console.log(`Terposting: ${url} (${picked.items.length} video, ${countImages(html)} gambar, tag: ${tags.join(", ")})`);
    try {
      const page = await client.getPage(url);
      const lower = page.html.toLowerCase();
      const savedTags = tags.filter((t) => lower.includes(t)).length;
      console.log(`Cek halaman: HTTP ${page.status} · <img> ${(page.html.match(/<img\b/gi) || []).length} · src rusak "!http" ${(page.html.match(/src="!https?:/g) || []).length} · tag terlihat ${savedTags}/${tags.length}`);
    } catch (e) {
      console.warn(`Cek halaman dilewati: ${e.message}`);
    }
    return 0;
  } catch (e) {
    if (!(e instanceof JustpasteError)) throw e;
    if (e.kind === "login") block(state, "login", e.message);
    else if (e.kind === "captcha" || e.kind === "validation" || e.kind === "api") block(state, e.kind, e.message, COOLDOWN_HOURS);
    if (state.block) await saveState(state);
    console.error(`GAGAL (${e.kind}): ${e.message}${state.block ? " — diblokir, tidak mencoba ulang." : ""}`);
    return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`GAGAL: ${e.message}`);
    process.exit(1);
  },
);
