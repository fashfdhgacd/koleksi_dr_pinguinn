/**
 * Pure helpers for scripts/justpaste-post.mjs (tested in scripts/justpaste-post.test.mjs).
 * No network, no secrets. Copy/HTML comes from the same generator /pemilik uses
 * (src/lib/justpaste-post.ts); this file only chooses videos, tags, slots and state.
 */
import { uploadModeration } from "../../src/lib/catalog/moderation.js";
import { reviewPendingReason, titleReviewReason } from "../../src/lib/catalog/review-pending.js";
import { titleHold } from "../../src/lib/bot/title-hold.js";
import { isLockedMinorId, lockedMinorReason } from "../../src/lib/catalog/minor-lock.js";
import { isPlaceholderVideyTitle } from "../../src/lib/catalog/thin-videy.ts";
import { FIXED_TAGS, cleanTitle, itemTheme } from "../../src/lib/justpaste-post.ts";
import { toEnglishTitle } from "./bluesky-english.mjs";
import { englishBlockReason } from "./bluesky-post-lib.mjs";
export { FIXED_TAGS };

export const ORIGIN = "https://koleksidrpinguin.com";

// ---- Easy-to-change knobs -------------------------------------------------------------------
/** Posts per rolling 24 h. Raise together with SLOTS_WIB and the cron lines in the workflow. */
export const POSTS_PER_DAY = 5;
/** Planned slots, WIB hours (cron: 00, 05, 10, 13, 16 UTC). 8/day later adds 9, 15 and 1. */
export const SLOTS_WIB = [7, 12, 17, 20, 23];
export const VIDEOS_PER_POST = 50;
/** About this many proven-popular videos per post (rest = newest never-posted). */
export const POPULAR_PER_POST = 12;
/**
 * Language lanes, in rotation (state.laneCursor): 2 English (US/EU/global), 1 Malay (MY/SG), 2 Indonesian
 * per 5 posts. English notes link /en/watch/<id>/<slug>, Malay notes /ms/watch/<id>/<slug>.
 */
export const LANE_CYCLE = ["en", "id", "ms", "en", "id"];
/** Never two notes closer than this (minutes), even when GitHub runs delayed crons back to back. */
export const MIN_GAP_MINUTES = 120;
/** A post needs at least this many videos, else the run is skipped. */
export const MIN_VIDEOS = 30;
/** A popular video may come back at most once every N days. New videos never repeat. */
export const POPULAR_COOLDOWN_DAYS = 4;
/** Popular picks are drawn at random from the top N by views (after the cooldown filter). */
export const POPULAR_POOL = 150;
/** Premium = 100 images per note (free 40, we stay at 36). */
export const PREMIUM_IMAGE_CAP = 100;
export const FREE_IMAGE_CAP = 36;
/** justpaste.it rejects more tags ("Too many tags (max 6 allowed)" in its editor). */
export const MAX_TAGS = 6;
/** After a captcha / rejected save the poster stays quiet this long (hours). */
export const COOLDOWN_HOURS = 6;
export const STATE_POSTS_KEEP = 300;

// ---- Titles from the live sitemap -----------------------------------------------------------
export function decodeEntities(s = "") {
  return String(s)
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
}

/** /watch/<id>[/<slug>] entries (not /ms|/en copies) of a sitemap-watch-N.xml: [{id,title,date,category,slug}]. */
export function parseWatchSitemap(xml = "") {
  const out = [];
  const re = /<url>\s*<loc>https:\/\/koleksidrpinguin\.com\/watch\/([^<?#/]+)(?:\/([a-z0-9-]+))?<\/loc>([\s\S]*?)<\/url>/g;
  for (const m of String(xml).matchAll(re)) {
    const body = m[3];
    const get = (tag) => (body.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1] || "";
    const id = decodeURIComponent(m[1]);
    const title = decodeEntities(get("video:title")).trim();
    if (!id || !title) continue;
    out.push({
      id,
      title,
      date: get("video:publication_date").slice(0, 10) || get("lastmod").slice(0, 10),
      category: decodeEntities((body.match(/<video:tag>([^<]*)</) || [])[1] || ""),
      slug: m[2] || "",
    });
  }
  return out;
}

// ---- Safety: nothing minor-like, family, non-consent or leak-like is ever auto-posted ----------
const BLOCK_RE = new RegExp(
  "\\b(?:" +
    [
      "bocil", "bocah", "smp", "sma", "smk", "sd", "sekolah", "seragam", "pelajar", "siswi?", "murid", "osis", "pramuka",
      "abg", "teen\\w*", "belia", "loli\\w*", "underage", "minor", "kids?", "child\\w*", "anak\\w*", "dedek", "adek", "adik\\w*", "tocil",
      "school\\w*", "student\\w*", "young", "umur", "virgin", "perawan", "polos", "imut", "petite", "tiny",
      "ayah\\w*", "bapak\\w*", "papa\\w*", "papi", "mama\\w*", "mami", "ibu\\w*", "emak", "kakak\\w*", "keponakan", "paman",
      "incest", "inses", "sedarah", "keluarga", "mertua", "tiri\\w*", "ipar", "saudara\\w*", "sodara\\w*", "bude", "pakde",
      "guru\\w*", "dosen", "daughter", "father", "mother", "mom", "sister", "brother", "teacher", "step\\w*",
      "perkosa\\w*", "diperkosa", "rape\\w*", "paksa\\w*", "dipaksa", "bius", "dibius", "pingsan", "mabuk", "tidur\\w*", "drunk", "asleep",
      "bocor\\w*", "leak\\w*", "sebar\\w*", "tersebar", "disebar\\w*", "ngintip\\w*", "intip\\w*", "voyeur", "hidden\\s*cam\\w*", "spy\\s*cam\\w*", "cctv",
      "ancam\\w*", "peras\\w*", "revenge", "balas\\s+dendam",
      "ponakan\\w*", "sepupu", "cucu", "balita", "baby", "niece", "nephew", "cousin", "ortu", "orang\\s+tua",
    ].join("|") +
    ")\\b",
  "i",
);
const AGE_RE = /\b\d{1,2}\s?(?:yo|y\.?o\.?|years?|tahun|thn|th)\b/i;

/** "" when the title may go in a post, else a short reason (logged only). */
export function blockReason(item) {
  const raw = String(item?.title || "");
  const t = cleanTitle(raw);
  if (!t || t.length < 6) return "judul kosong/pendek";
  // Defensive (the sitemap already leaves these out): placeholder Videy titles and minor-locked videos never go in a note.
  if (isPlaceholderVideyTitle(raw)) return "placeholder-videy";
  // Auto-generated file names ("Video g1ivmkwd") say nothing to a reader or a search engine.
  const auto = /^(?:video|vid|file|clip)[\s_-]*([a-z0-9]{5,})$/i.exec(t);
  if (auto && (/\d/.test(auto[1]) || (auto[1].match(/[aeiou]/gi) || []).length < 2)) return "judul-otomatis";
  if (isLockedMinorId(item.id) || lockedMinorReason(raw)) return "minor-lock";
  const mod = uploadModeration(raw, { category: item.category });
  if (mod.hide) return `moderation:${mod.hide}`;
  if (mod.review) return "review-pending";
  if (reviewPendingReason(item.id, [raw], { category: item.category })) return "review-pending";
  if (titleReviewReason(raw)) return "title-review";
  if (titleHold(raw)) return "title-hold";
  const norm = t.replace(/[0134]/g, (c) => ({ 0: "o", 1: "i", 3: "e", 4: "a" })[c]);
  const m = norm.match(BLOCK_RE) || t.match(BLOCK_RE);
  if (m) return `kata "${m[0].toLowerCase()}"`;
  if (AGE_RE.test(t)) return "angka umur";
  return "";
}

// ---- Time / slots -----------------------------------------------------------------------------
export function wibParts(now = Date.now()) {
  const d = new Date(now + 7 * 3600_000);
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

/** Nearest planned slot to `now` (WIB), e.g. { hour: 20, label: "s20" }. */
export function slotFor(now = Date.now(), slots = SLOTS_WIB) {
  const { hour, minute } = wibParts(now);
  const x = hour + minute / 60;
  let best = slots[0];
  let bestD = 99;
  for (const s of slots) {
    const d = Math.min(Math.abs(x - s), 24 - Math.abs(x - s));
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return { hour: best, label: `s${String(best).padStart(2, "0")}` };
}

export function utmContent(slotLabel, titleIndex, lane = "id") {
  const base = `${slotLabel}-t${String(titleIndex).padStart(2, "0")}`;
  return lane === "id" ? base : `${base}-${lane}`;
}

/** Lane of the next note: rotates through LANE_CYCLE with a cursor that survives state trimming. */
export function nextLane(state) {
  const c = Number.isInteger(state?.laneCursor) && state.laneCursor >= 0 ? state.laneCursor : 0;
  return LANE_CYCLE[c % LANE_CYCLE.length];
}

/** Minutes since the newest recorded post (Infinity when there is none). */
export function minutesSinceLastPost(state, now = Date.now()) {
  const last = Math.max(0, ...state.posts.map((p) => Date.parse(p.at) || 0));
  return last ? (now - last) / 60_000 : Infinity;
}

/** English gloss for the English lane (shown in brackets after the real title), or null when it would read as noise. */
export function englishLabel(item) {
  const en = toEnglishTitle(cleanTitle(item?.title || ""), item?.id || "");
  if (en.fallback) return null;
  if (englishBlockReason(en.title)) return null;
  // The word map drops unknown words, so very short or repetitive results read as noise ("Long sex long").
  const words = en.title.toLowerCase().split(/\s+/).filter((w) => /[a-z0-9]/.test(w));
  if (words.length < 3 || words.length > 14) return null;
  if (new Set(words).size < words.length) return null;
  return en.title;
}

// ---- State ------------------------------------------------------------------------------------
export function emptyState() {
  return { version: 1, enabled: false, block: null, laneCursor: 0, lastPosted: {}, posts: [] };
}

export function normalizeState(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    enabled: s.enabled === true,
    block: s.block && typeof s.block === "object" ? s.block : null,
    laneCursor: Number.isInteger(s.laneCursor) && s.laneCursor >= 0 ? s.laneCursor : 0,
    lastPosted: s.lastPosted && typeof s.lastPosted === "object" ? s.lastPosted : {},
    posts: Array.isArray(s.posts) ? s.posts : [],
  };
}

export function postsLast24h(state, now = Date.now()) {
  return state.posts.filter((p) => now - Date.parse(p.at) < 86_400_000).length;
}

/** True when this slot already posted today (WIB), so a delayed or re-run job cannot double-post. */
export function slotDoneToday(state, slotLabel, now = Date.now()) {
  const today = wibParts(now).date;
  return state.posts.some((p) => p.slot === slotLabel && p.date === today);
}

/** Active block (login rejected: until reset; captcha/rejected save: cooldown) or null. */
export function activeBlock(state, now = Date.now()) {
  const b = state.block;
  if (!b) return null;
  if (!b.until) return b;
  return Date.parse(b.until) > now ? b : null;
}

export function recordPost(state, post, ids, now = Date.now()) {
  const day = wibParts(now).date;
  for (const id of ids) state.lastPosted[id] = day;
  state.posts.push(post);
  state.posts = state.posts.slice(-STATE_POSTS_KEEP);
  state.laneCursor = (Number.isInteger(state.laneCursor) ? state.laneCursor : 0) + 1;
  return state;
}

// ---- Choosing the 50 videos -------------------------------------------------------------------
function shuffled(list, random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function daysSince(day, today) {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
}

/** Spread popular picks evenly among the new ones; `first` always leads. */
export function interleave(first, fresh, popular) {
  const out = first ? [first] : [];
  const n = fresh.length + popular.length;
  let f = 0;
  let p = 0;
  for (let i = 0; i < n; i++) {
    const targetPop = Math.round(((i + 1) * popular.length) / n);
    if (p < targetPop && p < popular.length) out.push(popular[p++]);
    else if (f < fresh.length) out.push(fresh[f++]);
    else out.push(popular[p++]);
  }
  return out;
}

/**
 * @param catalog [{id,title,date,category}] from the live sitemap (public, indexable only)
 * @param stats   {id: [views, duration, likes]} (src/lib/catalog/video-stats.json)
 */
export function pickBatch(catalog, stats, state, { now = Date.now(), random = Math.random, total = VIDEOS_PER_POST, popularTarget = POPULAR_PER_POST, lane = "id" } = {}) {
  const today = wibParts(now).date;
  const skipped = {};
  const seenTitle = new Set();
  const safe = [];
  catalog.forEach((it, index) => {
    const key = cleanTitle(it.title).toLowerCase();
    if (seenTitle.has(key)) return;
    const why = blockReason(it);
    if (why) {
      const k = why.split(" ")[0];
      skipped[k] = (skipped[k] || 0) + 1;
      return;
    }
    const gloss = lane === "en" ? englishLabel(it) : null;
    seenTitle.add(key);
    safe.push({ ...it, index, views: Number(stats?.[it.id]?.[0]) || 0, ...(gloss ? { gloss } : {}) });
  });

  const unposted = safe
    .filter((it) => !state.lastPosted[it.id])
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.index - b.index);
  const popularEligible = safe
    .filter((it) => it.views > 0)
    .filter((it) => {
      const last = state.lastPosted[it.id];
      return !last || daysSince(last, today) >= POPULAR_COOLDOWN_DAYS;
    })
    .sort((a, b) => b.views - a.views);

  const freshWanted = Math.max(0, total - popularTarget);
  const fresh = unposted.slice(0, freshWanted).map((it) => ({ ...it, kind: "new" }));
  const taken = new Set(fresh.map((it) => it.id));
  const pool = popularEligible.filter((it) => !taken.has(it.id)).slice(0, POPULAR_POOL);
  // Not enough new videos: popular ones fill the post up to `total`.
  const popular = shuffled(pool, random)
    .slice(0, Math.max(0, total - fresh.length))
    .map((it) => ({ ...it, kind: "popular" }))
    .sort((a, b) => b.views - a.views);

  // The strongest popular video leads (its title feeds the hook); else the newest one.
  const first = popular.length ? popular.shift() : fresh.shift();
  const ordered = first ? interleave(first, fresh, popular) : [];
  const items = ordered.map((it) => ({
    id: it.id, title: it.title, category: it.category, views: it.views, kind: it.kind,
    ...(it.gloss ? { gloss: it.gloss } : {}),
    ...(typeof it.slug === "string" ? { slug: it.slug } : {}),
  }));
  return {
    items,
    newCount: items.filter((x) => x.kind === "new").length,
    popularCount: items.filter((x) => x.kind === "popular").length,
    unpostedLeft: Math.max(0, unposted.length - items.filter((x) => x.kind === "new").length),
    safeCount: safe.length,
    skipped,
  };
}

// ---- Tags (justpaste: max 6, one word each: letters/digits/underscore) -------------------------
export const TAG_POOL = [
  "bokep_indo", "bokep_indo_terbaru", "bokep_viral", "bokep_terbaru", "bokep_hijab", "bokep_jilbab", "bokep_tante",
  "bokep_jav", "bokep_malaysia", "bokep_chindo", "bokep_ai", "bokep_kelas_bintang", "bokep_tobrut", "bokep_colmek",
  "bokep_selingkuh", "bokep_amatir", "bokep_hd", "bokep_full", "bokep_durasi_panjang", "bokep_gratis", "bokep_streaming",
  "bokep_update", "bokep_hari_ini", "bokep_tiktok", "bokep_videy", "bokep_asia", "bokep_jepang", "bokep_pemersatu_bangsa",
  "video_viral", "video_viral_terbaru", "video_viral_indo", "video_dewasa", "video_18plus", "video_bokep_terbaru",
  "indo_viral", "indo_terbaru", "indo_hot", "jilbab_viral", "hijab_viral", "tante_girang", "tante_indo", "ukhti_hijab",
  "jav_sub_indo", "jav_terbaru", "jav_hd", "jav_uncensored", "asia_viral", "malay_viral", "viral_hari_ini",
  "viral_terbaru", "viral_tiktok", "link_bokep", "link_bokep_terbaru", "link_viral", "nonton_bokep", "nonton_bokep_indo",
  "nonton_viral", "download_bokep", "streaming_dewasa", "situs_bokep", "situs_bokep_terbaru", "koleksi_dr_pinguin",
  "koleksidrpinguin", "dr_pinguin_bokep", "indo_porn", "indonesian_porn", "indonesian_viral", "asian_porn", "asian_viral",
  "hijab_porn", "milf_indo", "milf_asia", "japan_av", "free_porn_video", "new_porn_video", "viral_video_18plus",
  "update_harian", "daftar_bokep", "kumpulan_bokep", "rekomendasi_bokep",
];

const THEME_TAGS = {
  Hijab: ["bokep_hijab", "bokep_jilbab", "jilbab_viral", "hijab_viral", "ukhti_hijab", "hijab_porn"],
  Tante: ["bokep_tante", "tante_girang", "tante_indo", "milf_indo"],
  Viral: ["bokep_viral", "indo_viral", "viral_terbaru", "viral_hari_ini", "video_viral_indo"],
  JAV: ["bokep_jav", "jav_sub_indo", "jav_terbaru", "japan_av", "bokep_jepang"],
  AI: ["bokep_ai"],
  Malaysia: ["bokep_malaysia", "malay_viral"],
  Chindo: ["bokep_chindo", "asia_viral"],
  TikTok: ["bokep_tiktok", "viral_tiktok"],
  "Kelas Bintang": ["bokep_kelas_bintang"],
  Videy: ["bokep_videy"],
  Indo: ["bokep_indo", "bokep_indo_terbaru", "indo_terbaru", "indo_hot"],
};

const STOP = new Set([
  "dengan", "yang", "dari", "untuk", "video", "bokep", "indo", "viral", "terbaru", "full", "part", "episode", "sama", "lagi",
  "banget", "aja", "dan", "di", "ke", "ini", "itu", "nya", "pada", "atau", "jadi", "kena", "habis", "sampai", "dalam", "saat",
  "porn", "sex", "with", "the", "and", "for",
  "because", "where", "which", "their", "there", "about", "would", "could", "when", "what", "this", "that", "from", "have", "been",
  "your", "more", "very", "into", "over", "after", "before", "only", "same", "also", "just", "than", "then", "them", "they", "were", "will",
]);
const MONTHS = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"];
const TAG_OK = /^(?=.*[A-Za-z])[A-Za-z0-9_]{2,128}$/;

export function validTag(tag) {
  return TAG_OK.test(String(tag || ""));
}

/** One lowercase ASCII word from a title (>=4 letters), skipping filler and blocked words. */
export function titleWords(title) {
  const t = cleanTitle(title).toLowerCase().normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
  return (t.match(/[a-z]{4,14}/g) || []).filter((w) => !STOP.has(w) && !BLOCK_RE.test(w));
}

/**
 * Tags for a post: Doni's 6 fixed tags first (exact capitalization and order), then — only if
 * MAX_TAGS is ever raised above 6 — rotating tags from the post's themes and TAG_POOL.
 */
/**
 * Overseas lanes: justpaste still allows 6 tags. Doni's fixed Indonesian set stays on the Indonesian
 * lane; English and Malay notes use their own search words, with one slot for the batch's top theme.
 */
export const LANE_TAGS = {
  en: {
    fixed: ["porn", "asian", "indonesian", "video", "viral"],
    byTheme: { Hijab: "hijab", Tante: "milf", JAV: "jav", Malaysia: "malaysian", Videy: "amateur", Amatir: "amateur", Chindo: "chindo", AI: "ai" },
    pool: ["jav", "hijab", "milf", "amateur", "malaysian", "newvideo"],
  },
  ms: {
    fixed: ["video", "porn", "viral", "melayu", "malaysia"],
    byTheme: { Hijab: "tudung", Tante: "milf", JAV: "jav", Indo: "indo", Videy: "amatur", Amatir: "amatur", Chindo: "chindo", AI: "ai" },
    pool: ["indo", "jav", "tudung", "milf", "amatur", "terkini"],
  },
};

export function buildTags(items, { now = Date.now(), random = Math.random, max = MAX_TAGS, lane = "id" } = {}) {
  if (lane !== "id" && LANE_TAGS[lane]) {
    const cfg = LANE_TAGS[lane];
    const out = [];
    const add = (t) => {
      if (validTag(t) && !out.some((x) => x.toLowerCase() === t.toLowerCase()) && out.length < max) out.push(t);
    };
    cfg.fixed.forEach(add);
    const counts = new Map();
    for (const it of items || []) {
      const th = itemTheme(it);
      counts.set(th, (counts.get(th) || 0) + 1);
    }
    for (const [th] of [...counts.entries()].sort((a, b) => b[1] - a[1])) if (cfg.byTheme[th]) add(cfg.byTheme[th]);
    for (const t of shuffled(cfg.pool, random)) add(t);
    return out;
  }
  const tags = [];
  const seen = new Set();
  const add = (raw, keepCase = false) => {
    const tag = keepCase ? String(raw || "").trim() : String(raw || "").trim().toLowerCase();
    const key = tag.toLowerCase();
    if (!validTag(tag) || seen.has(key) || tags.length >= max) return;
    seen.add(key);
    tags.push(tag);
  };
  for (const t of FIXED_TAGS) add(t, true);
  if (tags.length >= max) return tags;

  const words = [...new Set((items || []).slice(0, 8).flatMap((it) => titleWords(it.title)))];
  if (words.length) add(`bokep_${words[Math.floor(random() * words.length)]}`);
  const counts = new Map();
  for (const it of items || []) {
    const th = itemTheme(it);
    counts.set(th, (counts.get(th) || 0) + 1);
  }
  const themes = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  for (const th of themes.slice(0, 2)) {
    const opts = THEME_TAGS[th] || [];
    if (opts.length) add(opts[Math.floor(random() * opts.length)]);
  }
  for (const t of shuffled(TAG_POOL, random)) {
    if (tags.length >= max) break;
    add(t);
  }
  return tags;
}
