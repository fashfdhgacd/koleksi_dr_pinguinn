/**
 * Shared helpers for the paste-site auto-posters:
 *   scripts/post-rentry.mjs    (rentry.co, Markdown)
 *   scripts/post-pastelink.mjs (pastelink.net, plain text, API key)
 * Pure except nothing: no network, no secrets. Tested in scripts/paste-roundup.test.mjs.
 *
 * Same catalog rules as the justpaste.it poster: videos come from the LIVE sitemap (public +
 * indexable only), titles pass the justpaste safety filter (blockReason: minor-lock, moderation,
 * review-pending incl. the "Andini Permata" name, title hold, blocked words), plus explicit
 * Andini Permata / LuluStream / locked exclusions. Unposted videos first (newest half + random
 * half); once every safe video was posted, repeats are allowed but shuffled (owner, 18 Dec 2026).
 */
import { blockReason } from "./justpaste-post-lib.mjs";
import { cleanTitle } from "../../src/lib/justpaste-post.ts";

export const ORIGIN = "https://koleksidrpinguin.com";
export const MIN_ITEMS = 8;
export const MAX_ITEMS = 12;
export const STATE_POSTS_KEEP = 200;
/** Language lanes rotate per post: English (/en), Malay (/ms), Indonesian (/). */
export const LANE_CYCLE = ["en", "ms", "id"];

const ANDINI_RE = /andini[\W_]*permata/i;
const LULU_RE = /lulu\s*(?:stream|vdo|vido|play)|lulustream|lplaygo/i;

export function shuffled(list, random = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Extra hard exclusions on top of the justpaste filter ("" = allowed). */
export function extraBlockReason(item) {
  const title = String(item?.title || "");
  if (ANDINI_RE.test(title)) return "andini-permata";
  if (item?.locked || item?.minor || item?.hidden) return "locked";
  const id = String(item?.id || "");
  if (/^lu-/i.test(id) || LULU_RE.test(title) || LULU_RE.test(String(item?.host || item?.source || item?.embed || ""))) return "lulustream";
  return "";
}

export function safeTitle(item) {
  return cleanTitle(String(item?.title || "")).replace(/\s*[-\u2013|]\s*koleksidrpinguin\.com\s*$/i, "").trim();
}

/**
 * Pick up to MAX_ITEMS videos.
 * @param catalog [{id,title,date,category,slug}] from the live sitemap
 * @param state   { lastPosted: {id: iso} }
 */
export function pickRoundup(catalog, state, { random = Math.random, max = MAX_ITEMS, min = MIN_ITEMS } = {}) {
  const skipped = {};
  const seenTitle = new Set();
  const safe = [];
  for (const it of catalog || []) {
    if (!it?.id) continue;
    const why = extraBlockReason(it) || blockReason(it);
    if (why) {
      const k = why.split(" ")[0];
      skipped[k] = (skipped[k] || 0) + 1;
      continue;
    }
    const title = safeTitle(it);
    const key = title.toLowerCase();
    if (!title || seenTitle.has(key)) continue;
    seenTitle.add(key);
    safe.push({ id: String(it.id), title, date: String(it.date || ""), category: it.category || "", slug: it.slug || "" });
  }
  const posted = state?.lastPosted && typeof state.lastPosted === "object" ? state.lastPosted : {};
  const newest = safe.slice().sort((a, b) => b.date.localeCompare(a.date));
  const fresh = newest.filter((x) => !posted[x.id]);
  const used = newest.filter((x) => posted[x.id]);
  const target = Math.max(min, Math.min(max, min + Math.floor(random() * (max - min + 1))));
  const half = Math.ceil(target / 2);
  const out = fresh.slice(0, half);
  const rest = shuffled(fresh.slice(half), random);
  for (const x of rest) {
    if (out.length >= target) break;
    out.push(x);
  }
  let repeated = 0;
  if (out.length < target && used.length) {
    // Repeats: least recently posted first, shuffled within, so the order is never the same.
    const old = shuffled(used, random).sort((a, b) => String(posted[a.id]).localeCompare(String(posted[b.id])));
    for (const x of old) {
      if (out.length >= target) break;
      out.push(x);
      repeated++;
    }
  }
  return { items: shuffled(out, random), repeated, safeCount: safe.length, freshLeft: Math.max(0, fresh.length - (out.length - repeated)), skipped, target };
}

export function nextLane(state) {
  const c = Number.isInteger(state?.laneCursor) && state.laneCursor >= 0 ? state.laneCursor : 0;
  return LANE_CYCLE[c % LANE_CYCLE.length];
}

const PREFIX = { en: "/en", ms: "/ms", id: "" };
/** Locale home pages that answer 200 ("/" redirects to /ms by geo, so Indonesian uses /id). */
const HOME_PREFIX = { en: "/en", ms: "/ms", id: "/id" };

export function siteUrl(path, source, lang = "id") {
  const q = new URLSearchParams({ utm_source: source, utm_medium: "paste", utm_campaign: "organic" });
  if (path === "" || path === "/") return `${ORIGIN}${HOME_PREFIX[lang] || "/id"}?${q}`;
  return `${ORIGIN}${PREFIX[lang] || ""}${path}?${q}`;
}

export function watchUrl(item, source, lang = "id") {
  const slug = item.slug && /^[a-z0-9-]+$/.test(item.slug) ? `/${item.slug}` : "";
  return siteUrl(`/watch/${encodeURIComponent(item.id)}${slug}`, source, lang);
}

/** Category hub candidates (checked live by the poster before use). */
export const HUBS = {
  en: [
    { path: "/kategori/amatir", label: "Indonesian amateur videos" },
    { path: "/kategori/jav", label: "Japanese JAV" },
    { path: "/kategori/malaysia", label: "Malay videos" },
  ],
  ms: [
    { path: "/kategori/malaysia", label: "Video Melayu" },
    { path: "/kategori/amatir", label: "Video amatur Indonesia" },
    { path: "/kategori/jav", label: "JAV Jepun" },
  ],
  id: [
    { path: "/kategori/amatir", label: "Bokep Indo" },
    { path: "/kategori/jav", label: "JAV" },
    { path: "/kategori/malaysia", label: "Video Melayu" },
  ],
};

export function dateLabel(now = new Date(), lang = "en") {
  const d = new Date(now.getTime() + 7 * 3600_000);
  const loc = lang === "id" ? "id-ID" : lang === "ms" ? "ms-MY" : "en-GB";
  return d.toLocaleDateString(loc, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

const COPY = {
  en: {
    titles: [
      (n, d) => `${n} New Free Indonesian, Malay & Asian Videos – ${d}`,
      (n, d) => `Free Asian Amateur Videos Updated ${d} (${n} picks)`,
      (n, d) => `Watch Free: ${n} Indonesian & Malay Amateur Clips – ${d}`,
    ],
    intro: (n) => `${n} free 18+ videos from Koleksi Dr. Pinguin, updated daily. Indonesian, Malay and Asian amateur clips that stream in the browser, no sign-up needed. All performers are adults.`,
    others: [
      ["ms", (n) => `Bahasa Melayu: ${n} video lucah Melayu, Indonesia dan Asia percuma, dikemas kini setiap hari. Semua pelakon ialah dewasa. `],
      ["id", (n) => `Bahasa Indonesia: ${n} video bokep Indo, Melayu, dan Asia gratis, diperbarui setiap hari. Semua pemain sudah dewasa. `],
    ],
    listHead: "Today's picks",
    home: "More free videos, updated daily",
    hubsHead: "Browse by category",
    indexHead: "Earlier lists",
  },
  ms: {
    titles: [
      (n, d) => `${n} Video Lucah Melayu & Indonesia Percuma Terbaru – ${d}`,
      (n, d) => `Video Amatur Asia Percuma ${d} (${n} pilihan)`,
      (n, d) => `Tonton Percuma: ${n} Klip Amatur Melayu & Indonesia – ${d}`,
    ],
    intro: (n) => `${n} video 18+ percuma dari Koleksi Dr. Pinguin, dikemas kini setiap hari. Klip amatur Melayu, Indonesia dan Asia, strim dalam pelayar, tanpa daftar. Semua pelakon ialah dewasa.`,
    others: [
      ["en", (n) => `English: ${n} free Malay, Indonesian and Asian amateur videos, updated daily. All performers are adults. `],
      ["id", (n) => `Bahasa Indonesia: ${n} video bokep Melayu, Indo, dan Asia gratis, diperbarui setiap hari. Semua pemain sudah dewasa. `],
    ],
    listHead: "Pilihan hari ini",
    home: "Lebih banyak video percuma, dikemas kini setiap hari",
    hubsHead: "Layari ikut kategori",
    indexHead: "Senarai sebelum ini",
  },
  id: {
    titles: [
      (n, d) => `${n} Video Bokep Indo & Melayu Terbaru Gratis – ${d}`,
      (n, d) => `Bokep Amatur Asia Gratis ${d} (${n} pilihan)`,
      (n, d) => `Nonton Gratis: ${n} Klip Amatur Indo & Melayu – ${d}`,
    ],
    intro: (n) => `${n} video 18+ gratis dari Koleksi Dr. Pinguin, diperbarui setiap hari. Klip amatur Indo, Melayu, dan Asia, streaming langsung di browser, tanpa daftar. Semua pemain sudah dewasa.`,
    others: [
      ["en", (n) => `English: ${n} free Indonesian, Malay and Asian amateur videos, updated daily. All performers are adults. `],
      ["ms", (n) => `Bahasa Melayu: ${n} video lucah Indonesia, Melayu dan Asia percuma, dikemas kini setiap hari. Semua pelakon ialah dewasa. `],
    ],
    listHead: "Pilihan hari ini",
    home: "Lebih banyak video gratis, diperbarui setiap hari",
    hubsHead: "Jelajahi per kategori",
    indexHead: "Daftar sebelumnya",
  },
};

function mdSafe(s) {
  return String(s).replace(/([\[\]\\`*_<>])/g, "\\$1");
}

/**
 * Build one roundup.
 * @param format "md" (rentry Markdown) or "text" (pastelink plain text, bare URLs auto-linked)
 * @param hubs   verified hub links [{path,label}] for the lane
 * @param previous earlier post URLs for this paste site (latest first), optional
 */
export function buildRoundup(items, { source, lane = "en", format = "md", hubs = [], previous = [], now = new Date(), random = Math.random } = {}) {
  const L = LANE_CYCLE.includes(lane) ? lane : "en";
  const c = COPY[L];
  const n = items.length;
  const title = c.titles[Math.floor(random() * c.titles.length)](n, dateLabel(now, L)).slice(0, 150);
  const md = format === "md";
  const link = (label, url) => (md ? `[${mdSafe(label)}](${url})` : `${label}: ${url}`);
  const lines = [];
  lines.push(md ? `# ${title}` : title, "");
  lines.push(c.intro(n), "");
  for (const [lang, fn] of c.others) lines.push(link(fn(n).trim(), siteUrl("", source, lang)), "");
  lines.push(md ? `## ${c.listHead}` : `${c.listHead}:`, "");
  items.forEach((it, i) => {
    lines.push(md ? `${i + 1}. [${mdSafe(it.title)}](${watchUrl(it, source, L)})` : `${i + 1}. ${it.title}\n   ${watchUrl(it, source, L)}`);
  });
  lines.push("", link(c.home, siteUrl("/", source, L)), "");
  if (hubs.length) {
    lines.push(md ? `## ${c.hubsHead}` : `${c.hubsHead}:`, "");
    for (const h of hubs) lines.push(md ? `- [${mdSafe(h.label)}](${siteUrl(h.path, source, L)})` : `- ${h.label}: ${siteUrl(h.path, source, L)}`);
    lines.push("");
  }
  if (previous.length) {
    lines.push(md ? `## ${c.indexHead}` : `${c.indexHead}:`, "");
    previous.slice(0, 30).forEach((u, i) => lines.push(md ? `- [${c.indexHead} ${i + 1}](${u})` : `- ${u}`));
    lines.push("");
  }
  const body = lines.join("\n");
  return { title, body, lane: L };
}

/** Master index page listing every published roundup (latest first). */
export function buildIndex(posts, { source, format = "md", siteName = "" } = {}) {
  const md = format === "md";
  const title = "Koleksi Dr. Pinguin – Free Indonesian, Malay & Asian Video Lists";
  const lines = [md ? `# ${title}` : title, "", "Daily lists of free 18+ Indonesian, Malay and Asian amateur videos. All performers are adults.", ""];
  lines.push(md ? `[koleksidrpinguin.com](${siteUrl("", source, "en")})` : siteUrl("", source, "en"), "");
  for (const p of posts.slice().reverse().slice(0, 150)) {
    const d = String(p.at || "").slice(0, 10);
    lines.push(md ? `- [${mdSafe(p.title || p.url)}](${p.url}) (${d})` : `- ${p.title || ""} ${p.url}`);
  }
  void siteName;
  return { title, body: lines.join("\n") + "\n" };
}

export function emptyState() {
  return { version: 1, laneCursor: 0, lastPosted: {}, posts: [], index: null };
}

export function normalizeState(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    laneCursor: Number.isInteger(s.laneCursor) && s.laneCursor >= 0 ? s.laneCursor : 0,
    lastPosted: s.lastPosted && typeof s.lastPosted === "object" ? s.lastPosted : {},
    posts: Array.isArray(s.posts) ? s.posts : [],
    index: s.index && typeof s.index === "object" ? s.index : null,
  };
}

export function recordPost(state, post, ids, now = new Date()) {
  for (const id of ids) state.lastPosted[id] = now.toISOString();
  state.posts.push(post);
  state.posts = state.posts.slice(-STATE_POSTS_KEEP);
  state.laneCursor = (state.laneCursor || 0) + 1;
  // Keep lastPosted bounded: drop entries older than the kept posts window.
  const keep = new Set(state.posts.flatMap((p) => p.ids || []));
  for (const id of Object.keys(state.lastPosted)) if (!keep.has(id)) delete state.lastPosted[id];
  return state;
}

/** Content guard: never publish Andini Permata or LuluStream mentions. */
export function contentLooksSafe(text) {
  return !ANDINI_RE.test(text) && !LULU_RE.test(text);
}
