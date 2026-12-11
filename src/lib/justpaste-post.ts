/**
 * Justpaste.it post builder for the /pemilik panel.
 * Pure helpers: no network, no KV, no secrets, no runtime AI. Used IDs stay in localStorage.
 *
 * Watch links: utm_source=justpaste&utm_medium=paste&utm_campaign=organic
 * Promo links on our own sites (videyy.icu, videqsss.icu): utm_campaign=promo.
 * Images: only the first IMAGE_CAP videos (Justpaste free/registered cap is 40).
 */
import { watchPath } from "./watch-slug.ts";

export const SITE_ORIGIN = "https://koleksidrpinguin.com";
export const JUSTPASTE_ORIGIN = "https://justpaste.it/";
export const USED_STORAGE_KEY = "drp-justpaste-used-ids";
export const COUNTS = [50, 100, 150] as const;
export const DEFAULT_COUNT = 100;
export const POOL_LIMIT = 2000;
export const USED_IDS_CAP = 5000;
export const JUSTPASTE_IMAGE_LIMIT = 40;
export const IMAGE_CAP = 36;

/**
 * Tags every Justpaste post must carry, in this order, with this capitalization.
 * Justpaste still allows at most 6 tags even on Premium (official Premium list does not raise
 * the tag cap; the live editor still says "Too many tags (max 6 allowed)").
 */
export const FIXED_TAGS = ["Doodstream", "bokep", "bokepindo", "Video", "porn", "viral"] as const;

/** Comma-separated list for the /pemilik "Salin tag" button. */
export function formatFixedTags(tags: readonly string[] = FIXED_TAGS): string {
  return tags.join(", ");
}

export type JustpasteItem = { id: string; title: string; category?: string };

export type JustpasteCopy = {
  title: string;
  heading: string;
  intro: string;
  closing: string;
  firstHeading: string;
  variation: number;
  /** Index of the title pattern used (0-based), for utm_content like s20-t07. */
  titleIndex: number;
  /** Short line under the intro; placeholders like {videyy} are filled at build time. */
  promoTop: string;
  /** Short promo block after the closing CTA. */
  promoClosing: string;
};

export function justpasteWatchUrl(id: string, content = "", title?: string | null): string {
  const q = new URLSearchParams({
    utm_source: "justpaste",
    utm_medium: "paste",
    utm_campaign: "organic",
  });
  if (content) q.set("utm_content", content);
  return `${SITE_ORIGIN}${watchPath(id, title)}?${q}`;
}

export function justpasteThumbUrl(id: string): string {
  return `${SITE_ORIGIN}/thumb/${encodeURIComponent(id)}`;
}

export function justpasteHomeUrl(content = ""): string {
  const q = new URLSearchParams({
    utm_source: "justpaste",
    utm_medium: "paste",
    utm_campaign: "organic",
  });
  if (content) q.set("utm_content", content);
  return `${SITE_ORIGIN}/?${q}`;
}


/** UTM on promo links that point at our own sites (never on t.me). */
export const PROMO_UTM = {
  utm_source: "justpaste",
  utm_medium: "paste",
  utm_campaign: "promo",
} as const;

export type PromoLink = {
  id: "videyy" | "videqsss" | "telegram" | "bluesky" | "myvidster";
  label: string;
  href: string;
  /** True only for sites we operate; those get PROMO_UTM. */
  ownSite: boolean;
};

/**
 * Official channels verified in the repo or on the live site.
 * - videyy.icu / videqsss.icu: satellite sites, listed on /teman as situs saudara.
 * - Telegram https://t.me/kododks: public channel titled koleksidrpinguin.com.
 * - Bluesky: the auto-poster account koleksidrpinguin1.bsky.social.
 * - MyVidster: the auto-bookmark account readmi559.
 * Partner directories on /teman are third-party listings, not ours, so they stay out.
 */
export const PROMO_LINKS: readonly PromoLink[] = [
  { id: "videyy", label: "videyy.icu", href: "https://videyy.icu/", ownSite: true },
  { id: "videqsss", label: "videqsss.icu", href: "https://videqsss.icu/", ownSite: true },
  { id: "telegram", label: "t.me/kododks", href: "https://t.me/kododks", ownSite: false },
  { id: "bluesky", label: "@koleksidrpinguin1", href: "https://bsky.app/profile/koleksidrpinguin1.bsky.social", ownSite: false },
  { id: "myvidster", label: "readmi559", href: "https://www.myvidster.com/profile/readmi559", ownSite: false },
];

export function promoHref(link: PromoLink): string {
  if (!link.ownSite) return link.href;
  const url = new URL(link.href);
  url.searchParams.set("utm_source", PROMO_UTM.utm_source);
  url.searchParams.set("utm_medium", PROMO_UTM.utm_medium);
  url.searchParams.set("utm_campaign", PROMO_UTM.utm_campaign);
  return url.toString();
}

export function promoById(id: PromoLink["id"]): PromoLink {
  const found = PROMO_LINKS.find((l) => l.id === id);
  if (!found) throw new Error(`unknown promo id ${id}`);
  return found;
}

const PROMO_TOP_PATTERNS = [
  "Mirror: {videyy} \u00b7 {videqsss}. Telegram: {telegram}.",
  "Situs lain: {videyy} dan {videqsss}. Channel Telegram: {telegram}.",
  "Juga ada di {videyy}, {videqsss}, dan Telegram {telegram}.",
  "Mirror & Telegram: {videyy} \u00b7 {videqsss} \u00b7 {telegram}.",
  "Saluran lain: {telegram}, plus mirror {videyy} dan {videqsss}.",
  "Videy: {videyy} \u00b7 Indo: {videqsss} \u00b7 Telegram: {telegram}.",
];

const PROMO_CLOSING_PATTERNS = [
  "Situs saudara: {videyy} dan {videqsss}. Channel Telegram: {telegram}. Bluesky: {bluesky}. MyVidster: {myvidster}.",
  "Kalau mau yang lebih banyak: {videyy}, {videqsss}, atau channel Telegram {telegram}. Ada juga di Bluesky ({bluesky}) dan MyVidster ({myvidster}).",
  "Telegram: {telegram}. Mirror: {videyy} \u00b7 {videqsss}. Akun resmi: {bluesky} dan {myvidster}.",
  "Ikut update di Telegram {telegram}. Mirror: {videyy} dan {videqsss}. Bluesky {bluesky}, MyVidster {myvidster}.",
  "Channel resmi: {telegram}. Situs lain: {videyy}, {videqsss}. Bluesky: {bluesky}. MyVidster: {myvidster}.",
  "Mirror {videyy} dan {videqsss}, channel Telegram {telegram}, plus Bluesky {bluesky} dan MyVidster {myvidster}.",
];

/** Fill {videyy}/{telegram}/\u2026 with HTML anchors or plain "label (url)" text. */
export function fillPromo(template: string, mode: "html" | "plain"): string {
  return String(template || "").replace(/\{(videyy|videqsss|telegram|bluesky|myvidster)\}/g, (_, id: PromoLink["id"]) => {
    const link = promoById(id);
    const href = promoHref(link);
    if (mode === "html") return `<a href="${escapeHtml(href)}">${escapeHtml(link.label)}</a>`;
    return link.ownSite ? `${link.label} (${href})` : href;
  });
}

export function wibDateLabel(now = new Date()): string {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(now);
}

export function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function titleCaseWord(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * Display-only cleanup for the generated post. Does not change catalog data.
 */
export function cleanTitle(value: string): string {
  let t = String(value || "").trim();
  t = t.replace(/\s*[-–—]?\s*koleksidrpinguin\.com\s*/gi, " ");
  t = t.replace(/\s*\((?:koleksi|collection)\s+dr\.?\s*pinguin[^)]*\)/gi, " ");
  t = t.replace(/\s*\(koleksi pencolikiawan\)/gi, " ");
  t = t.replace(/\s*\(\s*(?:dibuat\s+oleh|buatan(?:\s+secrets?)?)\s+ai\s*\)/gi, " ");
  t = t.replace(/\bbuatan\s+(?:secrets?\s+)?ai\b/gi, "AI");
  t = t.replace(/\s*\(\s*(240|360|480|720|1080|1440|2160)\s*p?\s*\)/gi, " ");
  t = t.replace(/\b[Bb]okepindo\b/g, "Bokep Indo");
  t = t.replace(/\bIndoTante\b/g, "Indo Tante");
  t = t.replace(/\b[Bb]okepmalaysia\b/g, "Bokep Malaysia");
  t = t.replace(/\b[Bb]okepindo\b/g, "Bokep Indo");
  t = t.replace(/\s{2,}/g, " ").trim();
  t = t.replace(/^[-–—,\s]+|[-–—,\s]+$/g, "").trim();
  // If we stripped "(Dibuat Oleh AI)", keep a short AI mark when the title no longer says AI.
  if (/\b(dibuat oleh|buatan)\s+ai\b/i.test(value) && !/\bAI\b/i.test(t)) t = `${t} AI`.trim();
  return t || String(value || "").trim();
}

const KEEP_CAPS = new Set(["MILF", "JAV", "AI", "HD", "4K", "POV", "BBC", "3GP", "MP4", "OVA"]);

function softenCaps(text: string): string {
  return text.replace(/\b[A-Z0-9]{2,}(?:\s+[A-Z0-9]{2,})*\b/g, (run) =>
    run
      .split(/\s+/)
      .map((word) => (KEEP_CAPS.has(word) || /^\d+$/.test(word) ? word : titleCaseWord(word)))
      .join(" "),
  );
}

/** Short, readable phrase for weaving a catalog title into a sentence or post title. */
export function hookPhrase(value: string, max = 42): string {
  let t = cleanTitle(value);
  t = softenCaps(t);
  if (t.length > max) {
    const cut = t.slice(0, max);
    const sp = cut.lastIndexOf(" ");
    t = (sp > 16 ? cut.slice(0, sp) : cut).replace(/[-–—,:]+$/, "").trim();
    // Never end on a dangling connector ("... Dapur Sambil").
    t = t.replace(/(?:\s+(?:sambil|di|ke|yang|dan|sama|dengan|untuk|pada|lagi|jadi|dari|buat|si|ada|saat|sedang|with|and|the|of|in|on))+$/i, "").trim();
  }
  return t;
}

const HOOK_SKIP = /\b(bocil|underage|\bsmp\b|anak\s+sd|anak\s+smp)\b/i;

export function hookTitles(items: JustpasteItem[], want = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const title = hookPhrase(it.title || "", 56);
    const key = title.toLowerCase();
    if (!title || title.length < 6 || seen.has(key) || HOOK_SKIP.test(title)) continue;
    seen.add(key);
    out.push(title);
    if (out.length >= want) break;
  }
  while (out.length < want) out.push("judul terbaru");
  return out;
}

const CAT_THEME: Record<string, string> = {
  jav: "JAV",
  hentai: "Hentai",
  "ai-plus": "AI",
  "ai-indo": "AI",
  "ai-gay": "AI",
  "ai drama": "AI",
  "ai drama indo": "AI",
  "ai gay": "AI",
  jilbab: "Hijab",
  hijab: "Hijab",
  tante: "Tante",
  viral: "Viral",
  malaysia: "Malaysia",
  tiktok: "TikTok",
  "kelas-bintang": "Kelas Bintang",
  "kelas bintang": "Kelas Bintang",
  videy: "Videy",
  "drpinguin videy": "Videy",
  live: "Live",
  selingkuh: "Selingkuh",
  percakapan: "Percakapan",
  chindo: "Chindo",
  amatir: "Amatir",
  istri: "Istri",
  "open-bo": "Open BO",
  "open bo": "Open BO",
  selebgram: "Selebgram",
  colmek: "Colmek",
  tobrut: "Tobrut",
  "koleksi dr. pinguin bokep": "Indo",
  bokep: "Indo",
};

function themeFromText(text: string): string {
  const s = text.toLowerCase();
  if (/\b(jilbab|hijab|ukhti)\b/.test(s)) return "Hijab";
  if (/\btante\b|\bmilf\b/.test(s)) return "Tante";
  if (/\b(buatan\s+ai|\bai\b|secret\s+ai)\b/.test(s)) return "AI";
  if (/\b(viral|tiktok)\b/.test(s)) return "Viral";
  if (/\b(malaysia|melayu)\b/.test(s)) return "Malaysia";
  if (/\bjav\b/.test(s)) return "JAV";
  if (/\bkelas\s+bintang\b/.test(s)) return "Kelas Bintang";
  if (/\bchindo\b/.test(s)) return "Chindo";
  return "";
}

export function itemTheme(item: JustpasteItem): string {
  const cat = String(item.category || "").trim();
  const fromCat = CAT_THEME[cat.toLowerCase()] || CAT_THEME[cat.toLowerCase().replace(/\s+/g, "-")] || "";
  if (fromCat && fromCat !== "Indo" && fromCat !== "Videy") return fromCat;
  const fromText = themeFromText(`${item.title || ""} ${cat}`);
  if (fromText) return fromText;
  return fromCat || "Indo";
}

export function groupByTheme(items: JustpasteItem[]): { theme: string; items: JustpasteItem[] }[] {
  const groups: { theme: string; items: JustpasteItem[] }[] = [];
  const index = new Map<string, { theme: string; items: JustpasteItem[] }>();
  for (const it of items) {
    const theme = itemTheme(it);
    let g = index.get(theme);
    if (!g) {
      g = { theme, items: [] };
      index.set(theme, g);
      groups.push(g);
    }
    g.items.push(it);
  }
  return groups;
}

export function hookCategories(items: JustpasteItem[], want = 2): string[] {
  const counts = new Map<string, number>();
  for (const it of items) {
    const theme = itemTheme(it);
    if (!theme) continue;
    counts.set(theme, (counts.get(theme) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, want)
    .map(([name]) => name);
}

type FillCtx = {
  n: string;
  date: string;
  year: string;
  title1: string;
  title2: string;
  title3: string;
  short1: string;
  short2: string;
  cat1: string;
  cat2: string;
};

function fill(template: string, ctx: FillCtx): string {
  return template.replace(/\{(n|date|year|title1|title2|title3|short1|short2|cat1|cat2)\}/g, (_, key: keyof FillCtx) => ctx[key]);
}

function mod(index: number, len: number): number {
  if (len <= 0) return 0;
  return ((index % len) + len) % len;
}

const TITLE_PATTERNS = [
  "Bokep Indo Viral Terbaru {date}: {n} Video {cat1}, {cat2} & {short1}",
  "Kumpulan {n} Bokep Indo Terbaru {date}",
  "Bokep Indo, Hijab & Tante Viral {date} di Koleksi Dr. Pinguin",
  "Update {date}: {n} Bokep Indo dan JAV Terbaru",
  "Bokep Indo Terbaru {year}: {short1} dan {n} Video Lain",
  "Nonton Bokep Viral {date}: {short1}, {short2}, dan kawanannya",
  "Koleksi Dr. Pinguin {date} — {n} Bokep Indo, JAV & Viral",
  "Bokep {cat1} dan {cat2} Terbaru {date} ({n} video)",
  "{n} Bokep Indo Viral {year}: dari {short1} sampai {short2}",
  "Bokep Indo Full {date}: {short1} di Koleksi Dr. Pinguin",
  "Yang Viral {date}: Bokep Indo {short1} plus {n} Judul Baru",
  "Kumpulan Bokep Indo, Malaysia, dan JAV {date}",
  "Bokep Terbaru Koleksi Dr. Pinguin {date} ({n} judul)",
  "Cari Bokep Indo Terbaru {year}? Ada {n} Video, Termasuk {short1}",
  "Update Katalog {date}: Bokep Hijab, Tante, dan Indo Viral",
  "Bokep Indo {year} di Koleksi Dr. Pinguin: {n} Video Baru",
  "{short1} dan {n} Bokep Indo Terbaru {date}",
  "Daftar {n} Bokep Viral {date} — Koleksi Dr. Pinguin",
  "Bokep JAV, Indo, dan Viral Terbaru {date}",
  "Nonton {n} Bokep Indo Terbaru {date} di Koleksi Dr. Pinguin",
  "Pilihan {date}: Bokep {cat1}, {short1}, dan {n} judul lain",
  "Bokep Indo Viral {date}: Kelas Bintang, Hijab & Tante",
  "{n} Video Bokep Indo Terbaru {year} — Koleksi Dr. Pinguin",
  "Baru {date}: {short1} dan Bokep Indo Viral Lainnya",
];

const INTRO_PATTERNS = [
  "Hari ini ada {title1}, {title2}, sampai {title3}. Total {n} video di Koleksi Dr. Pinguin, bisa diputar langsung di HP. Khusus dewasa 18+.",
  "Baru masuk {title1} dan {title2}. Ada juga {title3}, plus puluhan judul lain. Klik judulnya untuk nonton. 18+.",
  "Kumpulan {n} bokep terbaru {date}, mulai dari {title1} sampai {title2}. Diputar di browser, tanpa daftar akun. Khusus dewasa 18+.",
  "Kalau cari bokep Indo yang baru, hari ini ada {title1}, {title2}, dan {title3}. Semua di Koleksi Dr. Pinguin. 18+.",
  "Ada {n} judul baru: {title1}, {title2}, lalu {title3} dan seterusnya. Tinggal pilih, langsung nonton di HP. Khusus dewasa 18+.",
  "Update {date} di Koleksi Dr. Pinguin merangkum {n} video. Yang baru kelihatan: {title1}, {title2}, dan {title3}. 18+.",
  "Dari {title1} ke {title2}, terus {title3}. Itu sebagian dari {n} bokep yang baru masuk katalog. Khusus dewasa 18+.",
  "Yang lagi ramai hari ini termasuk {title1} dan {title2}. Total {n} judul, siap dibuka di HP atau komputer. 18+.",
  "Bokep Indo, hijab, tante, sampai JAV: {n} video baru, antara lain {title1} dan {title3}. Khusus dewasa 18+.",
  "{title1}, {title2}, {title3} — tiga yang paling baru, lalu puluhan judul lain. Semua pemain dewasa 18+.",
  "Ini {n} bokep yang baru ditambahkan {date}. Mulai dari {title1}, lanjut ke {title2}. Diputar di situs, tanpa daftar akun. 18+.",
  "Cari yang baru? Ada {title1}, ada {title2}, ada juga {title3}. Semuanya dari Koleksi Dr. Pinguin. Khusus dewasa 18+.",
  "Satu halaman, {n} judul. Yang paling atas {title1}, diikuti {title2} dan {title3}. Klik untuk nonton. 18+.",
  "Katalog {date} sudah ditambah {n} video, termasuk {title1} dan {title2}. Bisa diputar langsung di browser. 18+.",
  "Kalau mau nonton {title1}, atau {title2}, atau {title3}, tautannya ada di bawah. Total {n} judul. Khusus dewasa 18+.",
  "Yang baru masuk ke Koleksi Dr. Pinguin: {title1}, {title2}, dan {title3}. Masih ada puluhan lagi di daftar ini. 18+.",
  "{n} bokep {cat1} dan {cat2} terbaru, plus Indo viral. Contoh yang baru: {title1} dan {title2}. 18+.",
  "Buat yang cari update harian: {title1}, {title2}, sampai {title3}. {n} video, khusus dewasa 18+.",
  "Mulai dari {title1}. Lanjutannya {title2} dan {title3}, lalu sisa {n} judul di halaman ini. 18+.",
  "Bokep Indo terbaru {date} ada di sini, dari {title1} sampai {title2}. Klik judul, langsung buka playernya. Khusus dewasa 18+.",
  "Ada {title1}. Ada {title2}. Ada {title3}. Itu tiga dari {n} judul baru Koleksi Dr. Pinguin. 18+.",
  "Yang dicari orang hari ini sering yang seperti {title1} atau {title2}. Daftar lengkapnya {n} video. Khusus dewasa 18+.",
];

const CLOSING_PATTERNS = [
  "Masih banyak judul lain di koleksidrpinguin.com. Katalognya ditambah hampir setiap hari. 18+.",
  "Mau yang lebih lengkap? Lanjut nonton di koleksidrpinguin.com. Khusus dewasa 18+.",
  "Semua tautan di atas menuju Koleksi Dr. Pinguin. Buka koleksidrpinguin.com untuk judul yang lebih baru. 18+.",
  "Situs resminya koleksidrpinguin.com, diputar di browser tanpa aplikasi tambahan. 18+.",
  "Kalau daftar ini kurang, cek koleksidrpinguin.com. Update biasanya masuk setiap hari. Khusus dewasa 18+.",
  "Itu {n} judul untuk sekarang. Lanjutannya ada di koleksidrpinguin.com. 18+.",
  "Katalog utamanya tetap di koleksidrpinguin.com. Silakan buka di HP atau komputer. Khusus dewasa 18+.",
  "Simpan koleksidrpinguin.com kalau mau kembali nanti, atau cek lagi besok untuk judul baru. 18+.",
  "Nonton langsung di koleksidrpinguin.com, situs resmi Koleksi Dr. Pinguin. Khusus dewasa 18+.",
  "Cari judul lain lewat koleksidrpinguin.com. Halaman ini hanya cuplikan yang baru masuk. 18+.",
  "Semua pemain di situs ini dewasa 18+. Lanjut nonton di koleksidrpinguin.com.",
  "Tautan di atas sudah mengarah ke koleksidrpinguin.com. Buka saja, lalu pilih judul berikutnya. 18+.",
];

const FIRST_HEADINGS = [
  "Yang baru masuk {date}",
  "Update terbaru Koleksi Dr. Pinguin",
  "Bokep Indo, hijab, dan viral hari ini",
  "Mulai dari sini",
  "{n} judul terbaru",
  "Yang baru di katalog {date}",
  "Daftar bokep terbaru",
  "Update {date}",
];

const THEME_HEADINGS = [
  "Lanjutan {theme}",
  "Kumpulan {theme}",
  "{theme} di daftar ini",
  "Judul {theme} berikutnya",
  "Masih ada {theme}",
  "Bokep {theme} selanjutnya",
];

/** Wording that must never reach a published post (meta labels, layout notes, weak titles). */
export const LEAK_RE =
  /pembuka yang menarik|judul yang menonjol|yang paling baru:|tanpa gambar|dengan gambar|dengan thumbnail|cuplikan dengan|bagian\s*[12]\s*[—\-]|lihat koleksi lengkap|video siap ditonton di hp|yang paling baru, lengkap/i;

export function copyContext(items: JustpasteItem[], count: number, date: string): FillCtx {
  const [title1, title2, title3] = hookTitles(items, 3);
  const cats = hookCategories(items, 2);
  const year = (date.match(/\d{4}/) || ["2026"])[0];
  return {
    n: String(Math.max(0, Math.floor(count))),
    date,
    year,
    title1,
    title2,
    title3,
    short1: hookPhrase(title1, 36),
    short2: hookPhrase(title2, 36),
    cat1: cats[0] || "Indo",
    cat2: cats[1] || "JAV",
  };
}

export function pickCopy(opts: {
  count: number;
  variation: number;
  date: string;
  items?: JustpasteItem[];
}): JustpasteCopy {
  const items = opts.items || [];
  const n = items.length || opts.count;
  const ctx = copyContext(items, n, opts.date);
  const v = opts.variation;
  const titleIndex = mod(v, TITLE_PATTERNS.length);
  const title = fill(TITLE_PATTERNS[titleIndex], ctx);
  return {
    title,
    heading: title,
    intro: fill(INTRO_PATTERNS[mod(v, INTRO_PATTERNS.length)], ctx),
    closing: fill(CLOSING_PATTERNS[mod(v, CLOSING_PATTERNS.length)], ctx),
    firstHeading: fill(FIRST_HEADINGS[mod(v, FIRST_HEADINGS.length)], ctx),
    promoTop: PROMO_TOP_PATTERNS[mod(v, PROMO_TOP_PATTERNS.length)],
    promoClosing: PROMO_CLOSING_PATTERNS[mod(v, PROMO_CLOSING_PATTERNS.length)],
    variation: v,
    titleIndex,
  };
}

export function themeHeading(theme: string, variation: number, offset = 0): string {
  const tmpl = THEME_HEADINGS[mod(variation + offset, THEME_HEADINGS.length)];
  return tmpl.replace(/\{theme\}/g, theme);
}

export function copyPoolSizes(): { titles: number; intros: number; closings: number; firstHeadings: number; promoTops: number; promoClosings: number } {
  return {
    titles: TITLE_PATTERNS.length,
    intros: INTRO_PATTERNS.length,
    closings: CLOSING_PATTERNS.length,
    firstHeadings: FIRST_HEADINGS.length,
    promoTops: PROMO_TOP_PATTERNS.length,
    promoClosings: PROMO_CLOSING_PATTERNS.length,
  };
}

export function allPoolStrings(): string[] {
  return [...TITLE_PATTERNS, ...INTRO_PATTERNS, ...CLOSING_PATTERNS, ...FIRST_HEADINGS, ...THEME_HEADINGS, ...PROMO_TOP_PATTERNS, ...PROMO_CLOSING_PATTERNS];
}

function itemHtml(item: JustpasteItem, index: number, withImage: boolean, content = ""): string {
  const href = escapeHtml(justpasteWatchUrl(item.id, content, item.title));
  const title = escapeHtml(cleanTitle(item.title || item.id));
  const label = `${index}. ${title}`;
  const head = `<p><strong><a href="${href}">${label}</a></strong>`;
  if (!withImage) return `${head}</p>`;
  const src = escapeHtml(justpasteThumbUrl(item.id));
  return `${head}<br><a href="${href}"><img src="${src}" alt="${title}" width="320" style="max-width:100%;height:auto;border:0;display:block"></a></p>`;
}

function linkClosing(closing: string, home: string): string {
  const escaped = escapeHtml(closing);
  const anchor = `<a href="${escapeHtml(home)}">koleksidrpinguin.com</a>`;
  return escaped.replace(/koleksidrpinguin\.com/, anchor);
}

function plainClosing(closing: string, home: string): string {
  if (closing.includes(home) || !closing.includes("koleksidrpinguin.com")) return closing;
  return closing.replace(/koleksidrpinguin\.com/, `koleksidrpinguin.com (${home})`);
}

export function plusMentions(text: string): number {
  const folded = String(text || "").replace(/dewasa[\s.,]*18\s*\+/gi, "18+");
  return (folded.match(/18\s*\+|\bdewasa\b/gi) || []).length;
}

export type BuildOptions = {
  /** Videos that get an image (default IMAGE_CAP; Premium accounts allow up to 100 per note). */
  imageCap?: number;
  /** utm_content added to every link (e.g. "s20-t07"). */
  utmContent?: string;
};

/** Clean, self-contained HTML fragment. No scripts. Number and title stay on one line. */
export function buildPostHtml(items: JustpasteItem[], copy: JustpasteCopy, opts: BuildOptions = {}): string {
  const title = escapeHtml(copy.heading || copy.title);
  const intro = escapeHtml(copy.intro);
  const utm = opts.utmContent || "";
  const home = justpasteHomeUrl(utm);
  const thumbCount = Math.min(opts.imageCap ?? IMAGE_CAP, items.length);
  const rest = items.slice(thumbCount);
  const parts = [`<h2>${title}</h2>`, `<p>${intro}</p>`, `<p>${fillPromo(copy.promoTop, "html")}</p>`];
  if (thumbCount) {
    parts.push(`<h3>${escapeHtml(copy.firstHeading)}</h3>`);
    for (let i = 0; i < thumbCount; i++) parts.push(itemHtml(items[i], i + 1, true, utm));
  }
  if (rest.length) {
    const groups = groupByTheme(rest);
    let n = thumbCount;
    groups.forEach((g, gi) => {
      const heading = groups.length === 1 ? themeHeading(g.theme, copy.variation, 0) : themeHeading(g.theme, copy.variation, gi);
      parts.push(`<h3>${escapeHtml(heading)}</h3>`);
      for (const it of g.items) {
        n += 1;
        parts.push(itemHtml(it, n, false, utm));
      }
    });
  }
  parts.push(`<p>${linkClosing(copy.closing, home)}</p>`);
  parts.push(`<p>${fillPromo(copy.promoClosing, "html")}</p>`);
  return parts.join("\n");
}

export function buildPostPlain(items: JustpasteItem[], copy: JustpasteCopy, opts: BuildOptions = {}): string {
  const utm = opts.utmContent || "";
  const thumbCount = Math.min(opts.imageCap ?? IMAGE_CAP, items.length);
  const rest = items.slice(thumbCount);
  const home = justpasteHomeUrl(utm);
  const lines = [copy.title, "", copy.intro, "", fillPromo(copy.promoTop, "plain"), "", copy.firstHeading, ""];
  for (let i = 0; i < thumbCount; i++) {
    const it = items[i];
    lines.push(`${i + 1}. ${cleanTitle(it.title || it.id)}`);
    lines.push(justpasteWatchUrl(it.id, utm, it.title));
    lines.push("");
  }
  if (rest.length) {
    const groups = groupByTheme(rest);
    let n = thumbCount;
    groups.forEach((g, gi) => {
      const heading = groups.length === 1 ? themeHeading(g.theme, copy.variation, 0) : themeHeading(g.theme, copy.variation, gi);
      lines.push(heading, "");
      for (const it of g.items) {
        n += 1;
        lines.push(`${n}. ${cleanTitle(it.title || it.id)}`);
        lines.push(justpasteWatchUrl(it.id, utm, it.title));
        lines.push("");
      }
    });
  }
  lines.push(plainClosing(copy.closing, home));
  lines.push("");
  lines.push(fillPromo(copy.promoClosing, "plain"));
  return lines.join("\n").trim() + "\n";
}

export function parseUsedIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    const list = Array.isArray(data)
      ? data
      : data && typeof data === "object" && Array.isArray((data as { ids?: unknown }).ids)
        ? (data as { ids: unknown[] }).ids
        : [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const v of list) {
      const id = String(v || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= USED_IDS_CAP) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function serializeUsedIds(ids: string[]): string {
  const unique = parseUsedIds(JSON.stringify({ ids }));
  return JSON.stringify({ ids: unique.slice(-USED_IDS_CAP) });
}

export function mergeUsedIds(existing: string[], added: string[]): string[] {
  return parseUsedIds(JSON.stringify({ ids: [...existing, ...added] }));
}

export function selectVideos(
  catalog: JustpasteItem[],
  count: number,
  usedIds: Iterable<string>,
  skipUsed = true,
): { items: JustpasteItem[]; usedSkipped: number; leftover: number } {
  const want = Math.max(0, Math.floor(count));
  const used = new Set(Array.from(usedIds, (id) => String(id)));
  const items: JustpasteItem[] = [];
  let usedSkipped = 0;
  const seen = new Set<string>();
  for (const it of catalog) {
    const id = String(it?.id || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (skipUsed && used.has(id)) {
      usedSkipped += 1;
      continue;
    }
    items.push({ id, title: String(it.title || id), category: it.category });
    if (items.length >= want) break;
  }
  let leftover = 0;
  if (items.length >= want) {
    for (const it of catalog) {
      const id = String(it?.id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (skipUsed && used.has(id)) continue;
      leftover += 1;
    }
  }
  return { items, usedSkipped, leftover };
}

export function countImages(html: string): number {
  return (html.match(/<img\b/gi) || []).length;
}

export function htmlLooksSafe(html: string): boolean {
  return !/<\/?script\b|javascript:|<[^>]*\son[a-z]+\s*=|<iframe\b|<object\b|<embed\b/i.test(html);
}
