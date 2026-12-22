import { enWatchUrl, hashtagsFor, isPlaceholderTitle } from "./poster-common.mjs";
import { isLockedMinorId, lockedMinorReason } from "../../src/lib/catalog/minor-lock.js";
import { uploadModeration } from "../../src/lib/catalog/moderation.js";
/**
 * Pure helpers for scripts/myvidster-bookmark.mjs (tested in scripts/myvidster-bookmark.test.mjs).
 * No network, no secrets.
 */

export const ORIGIN = "https://koleksidrpinguin.com";
export const MYVIDSTER_USERNAME = "readmi559";
/** Public user.id from GET ?action=user&username=readmi559 */
export const DEFAULT_USER_ID = 5341430;
/**
 * Channel "Collection Dr. Pinguin Porn, M.S.B." (/channel/4928921).
 * Distinct from collection id 4323125 (/collection/4323125, also /readmi5597748).
 * bookmark_video requires channel_id, not collection_id.
 */
export const DEFAULT_CHANNEL_ID = 4928921;
export const MAX_PER_RUN = 10;
export const GAP_MS = 4000;
export const PRIVATE_ADULT = 2;
export const CONTENT_META_HETERO = 1;

/** English watch URL (/en/watch/<id>/<slug>, no UTM): MyVidster visitors are mostly foreign. */
export function watchUrl(id) {
  return enWatchUrl(id);
}

/**
 * Extract a katalog watch id from a MyVidster type_url (or any URL).
 * Accepts https/http, www, optional /en/, and query/hash (?v=13).
 * Returns "" when the URL is not a koleksidrpinguin.com watch page.
 */
export function catalogWatchId(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return "";
  }
  if (!/^(?:www\.)?koleksidrpinguin\.com$/i.test(parsed.hostname)) return "";
  const m = parsed.pathname.match(/^\/(?:en\/|ms\/)?watch\/([^/]+)(?:\/[^/]+)?\/?$/i);
  if (!m) return "";
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Real thumbnail only (item poster/thumbnail/thumb, else latest-posters.json). */
export function thumbnailOf(item, posters = {}) {
  const raw = item?.poster || item?.thumbnail || item?.thumb || posters?.[String(item?.id || "")] || "";
  const t = String(raw || "").trim();
  if (/^https:\/\//i.test(t)) return t;
  if (t.startsWith("//")) return `https:${t}`;
  return "";
}

/** Repeated leading words ("DVAJ 746 DVAJ 746 Obsesi ...") shown once; collapse whitespace. */
export function cleanTitle(title) {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  const m = t.match(/^(.{3,40}?)\s+\1(?=\s|$)/i);
  return m && /\d/.test(m[1]) ? t.replace(m[0], m[1]) : t; // only codes ("DVAJ 746"), never words like "Ahh Ahh"
}

/** Catalog tags plus English discovery words (category-based, e.g. "jav japanese asian") for foreign searchers. */
export function discoveryTags(item) {
  const have = tagsOf(item);
  const seen = new Set(have.split(" ").filter(Boolean).map((w) => w.toLowerCase()));
  const extra = hashtagsFor(item, { base: ["asian"], max: 4 }).filter((w) => !seen.has(w));
  return [have, ...extra].filter(Boolean).join(" ");
}

/** Tags string from category + catalog tags. */
export function tagsOf(item) {
  const parts = [];
  const cat = String(item?.category || "").trim();
  if (cat) parts.push(cat);
  const tags = item?.tags;
  if (Array.isArray(tags)) {
    for (const t of tags) {
      const s = String(t || "").trim();
      if (s) parts.push(s);
    }
  } else if (tags) {
    const s = String(tags).trim();
    if (s) parts.push(s);
  }
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.join(" ");
}

/**
 * Skip hidden/locked the same way the sitemap/Bluesky poster does for those flags.
 * Does not apply the Bluesky-only social blocklist (MyVidster is an adult bookmark
 * library, not a social post). Live-sitemap membership is checked by pickNext.
 * "" when the item may be bookmarked, else a short reason.
 */
export function skipReason(item) {
  if (!item?.id) return "no id";
  if (item.hidden || item.hidden_reason) return "hidden";
  if (item.title_hold) return "title_hold";
  if (item.locked) return "locked";
  const raw = String(item.title || "");
  // Bot placeholder Videy titles are noindex / not in the sitemap: nothing to bookmark.
  if (isPlaceholderTitle(raw)) return "placeholder-videy";
  // Hard-locked minor / school-themed titles and anything moderation would hide or hold for review.
  if (isLockedMinorId(item.id) || lockedMinorReason(raw)) return "minor-locked";
  const mod = uploadModeration(raw, { category: item.category });
  if (mod.hide) return `moderation:${mod.hide}`;
  if (mod.review) return "review-pending";
  const cat = String(item.category || "").toLowerCase();
  if (RISK_CATEGORIES.has(cat) || cat.startsWith("ai-gay")) return `kategori ${cat}`;
  const m = raw.match(RISK_RE);
  if (m) return `kata "${m[0].toLowerCase()}"`;
  if (UNDER_AGE_RE.test(raw)) return "angka umur";
  return "";
}

/** Categories never bookmarked (age / school / amateur-leak themes). */
const RISK_CATEGORIES = new Set(["teen-18", "college-18", "abg", "sma", "pelajar", "kosan", "selebgram", "tiktok"]);
/**
 * MyVidster is an adult bookmark library, so only the high-risk themes are left out: voyeur /
 * hidden camera, leaks, non-consent, school / age words, family-role (incest-theme) words.
 */
const RISK_RE = new RegExp(
  "(?:^|[^\\p{L}\\p{N}])(?:" +
    [
      "ngintip\\w*", "intip\\w*", "mengintip", "voyeur\\w*", "peeping", "hidden\\s*cam\\w*", "spy\\s*cam\\w*", "kamera\\s+tersembunyi", "cctv",
      "bocor\\w*", "leak\\w*", "kesebar", "tersebar", "disebar\\w*",
      "perkosa\\w*", "diperkosa", "rape\\w*", "paksa\\w*", "dipaksa", "forced", "chikan", "molest\\w*", "dibius", "drugged", "pingsan", "non-?consent\\w*",
      "sekolah", "school\\w*", "student\\w*", "siswi?", "murid", "pelajar", "seragam", "smp", "smk", "jk", "joshi\\w*", "kyoushitsu", "classroom", "osis", "pramuka",
      "abg", "abege", "teen\\w*", "bocil", "bocah", "loli\\w*", "underage", "under\\s*age", "minor", "belia", "perawan", "virgin", "kids?", "child\\w*", "dedek", "adek",
      "ayah\\w*", "bapak\\w*", "papa\\w*", "papi", "mama\\w*", "mami", "ibu\\w*", "emak", "kakak\\w*", "adik\\w*", "anak\\w*", "keponakan", "ponakan", "paman", "bibi", "incest", "inses", "sedarah",
      "haha", "okaa\\w*", "oyako", "imouto", "otouto", "onii\\w*", "onee\\w*", "mertua", "menantu", "tiri\\w*", "step\\w*", "mother\\w*", "daughter\\w*", "sister\\w*", "brother\\w*", "father\\w*", "sibling\\w*", "nephew", "niece",
    ].join("|") +
    ")(?![\\p{L}\\p{N}])",
  "iu",
);
/** Under-18 age numbers in the title ("17yo", "16 tahun"). */
const UNDER_AGE_RE = /\b(?:[1-9]|1[0-7])\s?(?:yo|y\.?o\.?|years?\s?old|tahun|thn)\b/i;

export function isTerminalBookmarkConflict(status, code) {
  return status === 409 && (code === "BOOKMARK_ALREADY_EXISTS" || code === "BOOKMARK_RESTORE_UNAVAILABLE");
}

export function bookmarkedIdsFromState(state) {
  const ids = new Set((state?.bookmarked || []).map((b) => String(b.id || b)).filter(Boolean));
  for (const id of state?.conflictIds || []) ids.add(String(id));
  return ids;
}

/** Watch ids already on MyVidster, from user_videos type_url values. */
export function bookmarkedIdsFromVideos(videos) {
  const ids = new Set();
  for (const v of videos || []) {
    const id = catalogWatchId(v?.type_url || v?.url || "");
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * Most common channel_id among this account's koleksidrpinguin.com bookmarks,
 * else DEFAULT_CHANNEL_ID. An explicit env/repo value wins when it is a positive int.
 */
export function resolveChannelId(videos, envValue) {
  const n = Number(String(envValue || "").trim());
  if (Number.isInteger(n) && n > 0) return n;
  const counts = new Map();
  for (const v of videos || []) {
    if (!catalogWatchId(v?.type_url || "")) continue;
    const cid = Number(v.channel_id);
    if (!Number.isInteger(cid) || cid <= 0) continue;
    counts.set(cid, (counts.get(cid) || 0) + 1);
  }
  let best = 0;
  let bestN = 0;
  for (const [cid, c] of counts) {
    if (c > bestN) {
      best = cid;
      bestN = c;
    }
  }
  return best || DEFAULT_CHANNEL_ID;
}

export function resolveUserId(envValue, profileId) {
  for (const raw of [envValue, profileId, DEFAULT_USER_ID]) {
    const n = Number(String(raw ?? "").trim());
    if (Number.isInteger(n) && n > 0) return n;
  }
  return DEFAULT_USER_ID;
}

/** Same IndoAV host check as src/lib/catalog/local-shared.ts. */
export function isIndoAv(item) {
  return /indoav/i.test(`${item?.embed || ""} ${item?.source || ""} ${item?.direct || ""}`);
}

/** Stored catalog category, or "lainnya" when empty. */
export function categoryOf(item) {
  const s = String(item?.ownerCategory || item?.category || "").toLowerCase().trim();
  return s || "lainnya";
}

/** Public /kategori slugs in site nav order; unknown slugs sort after these, A–Z. */
export const CATEGORY_ORDER = [
  "jav", "hentai", "ai-plus", "ai-gay", "ai-indo", "jilbab", "tante", "amatir",
  "viral", "percakapan", "kosan", "colmek", "teen-18", "istri", "live", "doggy",
  "open-bo", "malaysia", "chindo", "gangbang", "selingkuh", "barat", "college-18",
  "sepong", "tobrut", "selebgram", "outdoor", "hotel", "kamar-mandi", "wot",
  "crot-dalam", "hamil", "ojol", "blunder", "kelas-bintang", "tiktok", "mantan",
  "vcs", "kompilasi", "tetangga", "kacamata", "kantor", "anal", "cantik",
  "lainnya", "videy", "bokep",
];

export function compareCategories(a, b) {
  const ia = CATEGORY_ORDER.indexOf(a);
  const ib = CATEGORY_ORDER.indexOf(b);
  const ra = ia === -1 ? CATEGORY_ORDER.length : ia;
  const rb = ib === -1 ? CATEGORY_ORDER.length : ib;
  if (ra !== rb) return ra - rb;
  return String(a).localeCompare(String(b));
}

function recency(item) {
  return String(item?.updated_at || item?.date || "");
}

/** IndoAV-hosted first, then newest first. */
export function compareWithinCategory(a, b) {
  const ia = isIndoAv(a) ? 0 : 1;
  const ib = isIndoAv(b) ? 0 : 1;
  if (ia !== ib) return ia - ib;
  return recency(b).localeCompare(recency(a));
}

export function sortCategories(slugs) {
  return [...new Set(slugs)].sort(compareCategories);
}

/** Index to start the round-robin; if startCategory is missing this run, use the next one in order. */
export function startIndexFor(cats, startCategory) {
  if (!cats.length) return 0;
  const want = String(startCategory || "").toLowerCase().trim();
  if (!want) return 0;
  const exact = cats.indexOf(want);
  if (exact >= 0) return exact;
  for (let i = 0; i < cats.length; i++) {
    if (compareCategories(cats[i], want) > 0) return i;
  }
  return 0;
}

/**
 * Up to `limit` public videos not yet bookmarked, interleaved across categories.
 * Newest first within a category, IndoAV-hosted first inside that category.
 * `startCategory` rotates which category leads each run (stored in the state file).
 * Shortfall is filled by continuing the round-robin among categories that still have stock.
 */
export function pickNext(items, liveIds, bookmarkedIds, { limit = MAX_PER_RUN, startCategory = "" } = {}) {
  const taken = new Set([...bookmarkedIds].map(String));
  const skipped = [];
  const seen = new Set();
  const byCat = new Map();
  for (const it of items || []) {
    const id = String(it?.id || "");
    if (!id || seen.has(id) || taken.has(id)) continue;
    seen.add(id);
    if (!liveIds.has(id)) {
      skipped.push([id, "tidak ada di sitemap live"]);
      continue;
    }
    const why = skipReason(it);
    if (why) {
      skipped.push([id, why]);
      continue;
    }
    const cat = categoryOf(it);
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat).push(it);
  }
  for (const list of byCat.values()) list.sort(compareWithinCategory);
  const cats = sortCategories(byCat.keys());
  const start = startIndexFor(cats, startCategory);
  const order = cats.slice(start).concat(cats.slice(0, start));
  const queues = new Map(order.map((c) => [c, [...(byCat.get(c) || [])]]));
  const picked = [];
  while (picked.length < limit) {
    let progressed = false;
    for (const cat of order) {
      const q = queues.get(cat) || [];
      if (!q.length) continue;
      picked.push(q.shift());
      progressed = true;
      if (picked.length >= limit) break;
    }
    if (!progressed) break;
  }
  const nextStartCategory = order.length > 1 ? order[1] : (order[0] || startCategory || "");
  return { items: picked, skipped, categories: order, nextStartCategory };
}

/** POST body for bookmark_video. Caller injects user_id / token / channel_id. */
export function buildBookmark(item, { userId, token, channelId, posters = {} } = {}) {
  const thumb = thumbnailOf(item, posters);
  const tags = discoveryTags(item);
  const title = cleanTitle(item?.title);
  const body = {
    user_id: userId,
    token,
    url: watchUrl(item.id),
    channel_id: channelId,
    private: PRIVATE_ADULT,
    content_meta: CONTENT_META_HETERO,
  };
  if (title) body.title = title;
  if (tags) body.tags = tags;
  if (thumb) body.thumbnail = thumb;
  return body;
}
