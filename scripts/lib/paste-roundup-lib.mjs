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
/** Language lanes rotate per post: 80% foreign — 2 English (/en), 2 Malay (/ms), 1 Indonesian (/). */
export const LANE_CYCLE = ["en", "ms", "en", "ms", "id"];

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
    { path: "/duration/long-videos", label: "Long-duration videos (10+ min)" },
    { path: "/best/2026-12", label: "Best picks of December 2026" },
    { path: "/kategori/amatir", label: "Indonesian amateur videos" },
    { path: "/kategori/jav", label: "Japanese JAV" },
    { path: "/kategori/malaysia", label: "Malay videos" },
  ],
  ms: [
    { path: "/durasi/panjang", label: "Video durasi panjang (10+ minit)" },
    { path: "/terbaik/2026-12", label: "Pilihan terbaik Disember 2026" },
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

const PLATFORM_COPY = {
  rentry: {
    en: {
      titles: [
        (n, d) => `Curated Asian & Malay Digest (${n} Picks) – ${d}`,
        (n, d) => `${n} Hand-Picked Indonesian & Malay Clips for ${d}`,
        (n, d) => `Daily Southeast Asian Archive: ${n} Streams – ${d}`,
      ],
      intros: [
        (n) => `A fresh editorial roundup of ${n} adult (18+) Indonesian, Malay, and Asian streams from Koleksi Dr. Pinguin. Every entry opens directly in the browser with no registration wall. All performers are consenting adults.`,
        (n) => `Here are ${n} newly checked 18+ clips from across the Malay and Indonesian catalog, grouped for quick late-night browsing without pop-up sign-ups. Adults 18+ only.`,
      ],
      others: [
        ["ms", (n) => `Versi Melayu: ${n} pilihan video Melayu, Indonesia dan Asia percuma untuk penonton dewasa 18+. `],
        ["id", (n) => `Versi Indonesia: ${n} pilihan video Indo, Melayu, dan Asia gratis untuk penonton 18+. `],
      ],
      listHead: "Curated Stream List",
      home: "Explore the full daily catalog",
      hubsHead: "Jump to a Topic Shelf",
      indexHead: "Archive of Past Digests",
    },
    ms: {
      titles: [
        (n, d) => `Himpunan Pilihan Melayu & Asia (${n} Klip) – ${d}`,
        (n, d) => `${n} Tontonan Amatur Melayu & Indonesia Segar – ${d}`,
        (n, d) => `Arkib Harian: ${n} Video Dewasa Pilihan ${d}`,
      ],
      intros: [
        (n) => `Ringkasan pilihan harian memuatkan ${n} klip dewasa 18+ Melayu, Indonesia dan Asia daripada Koleksi Dr. Pinguin. Terus strim dalam pelayar tanpa pendaftaran. Semua pelakon adalah dewasa.`,
        (n) => `Senarai ${n} video 18+ yang disemak hari ini untuk peminat koleksi Melayu dan serumpun—ringkas, pantas dibuka di telefon, dan tanpa akaun.`,
      ],
      others: [
        ["en", (n) => `English edition: ${n} curated Malay, Indonesian and Asian 18+ clips, updated daily. `],
        ["id", (n) => `Edisi Indonesia: ${n} rangkuman video Melayu, Indo, dan Asia 18+ terbaru. `],
      ],
      listHead: "Senarai Pilihan Terkini",
      home: "Buka katalog penuh setiap hari",
      hubsHead: "Pintas ke Rak Kategori",
      indexHead: "Arkib Himpunan Lalu",
    },
    id: {
      titles: [
        (n, d) => `Kurasi Pilihan Indo & Melayu (${n} Video) – ${d}`,
        (n, d) => `${n} Rekomendasi Klip Amatur Nusantara – ${d}`,
        (n, d) => `Rangkuman Harian: ${n} Tontonan 18+ Terbaru ${d}`,
      ],
      intros: [
        (n) => `Rangkuman editorial berisi ${n} video dewasa 18+ Indo, Melayu, dan Asia dari Koleksi Dr. Pinguin. Semua tautan langsung diputar di browser tanpa daftar akun. Seluruh pemeran adalah dewasa.`,
        (n) => `Berikut ${n} pilihan klip 18+ terbaru yang siap tonton di HP maupun desktop, disusun ringkas biar nggak perlu cari satu per satu.`,
      ],
      others: [
        ["en", (n) => `English edition: ${n} curated Indonesian, Malay and Asian 18+ clips, updated daily. `],
        ["ms", (n) => `Edisi Melayu: ${n} himpunan video Indonesia, Melayu dan Asia 18+ terbaru. `],
      ],
      listHead: "Daftar Pilihan Hari Ini",
      home: "Lihat katalog lengkap harian",
      hubsHead: "Lompat ke Rak Kategori",
      indexHead: "Arsip Rangkuman Sebelumnya",
    },
  },
  pastelink: {
    en: {
      titles: [
        (n, d) => `Direct Links: ${n} Malay & Indonesian Streams (${d})`,
        (n, d) => `Watchlist ${d} – ${n} Free Asian Amateur Clips`,
        (n, d) => `${n} Quick-Play SEA & Malay Adult Links – ${d}`,
      ],
      intros: [
        (n) => `Clean direct links to ${n} streaming 18+ videos on Koleksi Dr. Pinguin (Malay, Indonesian, JAV, and Asian amateur). Tap any URL to play immediately in your mobile browser. 18+ adults only.`,
        (n) => `Updated link sheet for ${n} working adult clips across our Malay and Indonesian shelves—no login or app install needed. All performers are adults.`,
      ],
      others: [
        ["ms", (n) => `Pautan Bahasa Melayu: ${n} video Melayu & Indonesia terus main (18+). `],
        ["id", (n) => `Tautan Bahasa Indonesia: ${n} video Indo & Melayu siap putar (18+). `],
      ],
      listHead: "Direct Watch Links",
      home: "More streams updated every day",
      hubsHead: "Category Shortcuts",
      indexHead: "Previous Link Sheets",
    },
    ms: {
      titles: [
        (n, d) => `Pautan Terus: ${n} Video Melayu & Indo (${d})`,
        (n, d) => `Senarai Tonton ${d} – ${n} Klip Amatur Asia`,
        (n, d) => `${n} Link Cepat Video Melayu & Serumpun – ${d}`,
      ],
      intros: [
        (n) => `Helaian pautan terus ke ${n} video 18+ yang aktif di Koleksi Dr. Pinguin (Melayu, Indonesia dan Asia). Klik mana-mana pautan untuk strim terus di telefon tanpa daftar.`,
        (n) => `Kemas kini ${n} pautan tontonan dewasa 18+ pilihan hari ini—ringan dibuka dan tanpa perlu muat turun aplikasi. Semua pelakon adalah dewasa.`,
      ],
      others: [
        ["en", (n) => `English links: ${n} direct Malay & Indonesian adult streams (18+). `],
        ["id", (n) => `Tautan Indonesia: ${n} link langsung video Melayu & Indo (18+). `],
      ],
      listHead: "Pautan Terus Hari Ini",
      home: "Lebih banyak video dikemas kini harian",
      hubsHead: "Pintasan Kategori",
      indexHead: "Helaian Pautan Sebelumnya",
    },
    id: {
      titles: [
        (n, d) => `Link Langsung: ${n} Video Indo & Melayu (${d})`,
        (n, d) => `Daftar Putar ${d} – ${n} Klip Amatur Asia`,
        (n, d) => `${n} Tautan Cepat Tontonan Indo & Melayu – ${d}`,
      ],
      intros: [
        (n) => `Kumpulan tautan langsung ke ${n} video 18+ aktif di Koleksi Dr. Pinguin (Indo, Melayu, dan Asia). Klik link mana saja untuk langsung putar di browser HP tanpa login.`,
        (n) => `Update ${n} link tontonan dewasa 18+ hari ini yang siap streaming tanpa ribet dan tanpa pasang aplikasi tambahan. Semua pemeran sudah dewasa.`,
      ],
      others: [
        ["en", (n) => `English links: ${n} direct Indonesian & Malay adult streams (18+). `],
        ["ms", (n) => `Pautan Melayu: ${n} link terus video Indonesia & Melayu (18+). `],
      ],
      listHead: "Link Putar Hari Ini",
      home: "Tonton lebih banyak video harian",
      hubsHead: "Pintasan Kategori",
      indexHead: "Daftar Link Sebelumnya",
    },
  },
};

function mdSafe(s) {
  return String(s).replace(/([\[\]\\`*_<>])/g, "\\$1");
}

function copyFor(source, lang) {
  const bank = PLATFORM_COPY[source] || PLATFORM_COPY.rentry;
  return bank[lang] || bank.en;
}

/**
 * Build one roundup with platform-distinct copy (rentry vs pastelink) so Google's
 * anti-duplicate paste filter never collapses cross-posted pages.
 * @param format "md" (rentry Markdown) or "text" (pastelink plain text, bare URLs auto-linked)
 * @param hubs   verified hub links [{path,label}] for the lane
 * @param previous earlier post URLs for this paste site (latest first), optional
 */
export function buildRoundup(items, { source = "rentry", lane = "en", format = "md", hubs = [], previous = [], now = new Date(), random = Math.random } = {}) {
  const L = LANE_CYCLE.includes(lane) ? lane : "en";
  const c = copyFor(source, L);
  const n = items.length;
  const title = c.titles[Math.floor(random() * c.titles.length)](n, dateLabel(now, L)).slice(0, 150);
  const intro = c.intros[Math.floor(random() * c.intros.length)](n);
  const md = format === "md";
  const link = (label, url) => (md ? `[${mdSafe(label)}](${url})` : `${label}: ${url}`);
  const lines = [];
  lines.push(md ? `# ${title}` : title, "");
  lines.push(intro, "");
  for (const [lang, fn] of c.others) lines.push(link(fn(n).trim(), siteUrl("", source, lang)), "");
  lines.push(md ? `## ${c.listHead}` : `${c.listHead}:`, "");

  // Group by topic/category on Markdown digests when 2+ categories appear; keep crisp numbered sheet on plain-text.
  const groups = new Map();
  if (md && items.length >= 4) {
    for (const it of items) {
      const key = (it.category || "Featured").trim() || "Featured";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
  }
  if (md && groups.size >= 2) {
    for (const [cat, list] of groups.entries()) {
      lines.push(`### ${mdSafe(cat)}`, "");
      list.forEach((it, i) => {
        lines.push(`${i + 1}. [${mdSafe(it.title)}](${watchUrl(it, source, L)})`);
      });
      lines.push("");
    }
  } else {
    items.forEach((it, i) => {
      lines.push(md ? `${i + 1}. [${mdSafe(it.title)}](${watchUrl(it, source, L)})` : `${i + 1}. ${it.title}\n   ${watchUrl(it, source, L)}`);
    });
  }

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

/** Master index page listing every published roundup (latest first), distinct per platform. */
export function buildIndex(posts, { source = "rentry", format = "md", siteName = "" } = {}) {
  const md = format === "md";
  const isPastelink = source === "pastelink";
  const title = isPastelink
    ? "Koleksi Dr. Pinguin – Direct Watchlist Archive (Malay, Indo & Asian)"
    : "Koleksi Dr. Pinguin – Curated Asian, Malay & Indonesian Video Digests";
  const desc = isPastelink
    ? "Updated archive of direct 18+ streaming link sheets across Malay, Indonesian, and Asian categories. Adults only."
    : "Daily editorial digests of free 18+ Indonesian, Malay and Asian amateur videos. All performers are adults.";
  const lines = [md ? `# ${title}` : title, "", desc, ""];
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
