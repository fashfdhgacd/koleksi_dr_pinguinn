import { localizedPath, type PublicLanguage } from "./public-locale";
import { watchPath } from "./watch-slug.ts";
import { publicationDate } from "./catalog/publication-date.js";
import { findCategory } from "@/lib/catalog/categories";
import { curatedDescription } from "@/lib/catalog/video-descriptions";
import { fallbackTitleNumber } from "./videy-antrean/core.js";

export const SITE_ORIGIN = "https://koleksidrpinguin.com";
export const SITE_NAME = "Koleksi Dr. Pinguin";
/** Nama brand persis seperti yang dicari orang di Google (judul video di IndoAV/UserBokep pakai suffix ini). */
export const BRAND_NAME = "Koleksi Dr. Pinguin Bokep, M.S.B.";
/** og:site_name: nama situs di kartu share / sinyal nama situs. */
export const OG_SITE_NAME = "Koleksi Dr. Pinguin Bokep";
/** Suffix judul halaman: domain (keputusan pemilik), contoh "Judul | koleksidrpinguin.com". */
export const TITLE_SUFFIX = "koleksidrpinguin.com";
/** Suffix ringkas untuk judul halaman tonton agar tidak terpotong di SERP HP (95% trafik HP). */
export const WATCH_TITLE_SUFFIX = "Dr. Pinguin";
/** Kartu share: logo situs. Query v= bust cache Telegram/X. */
export const DEFAULT_OG = `${SITE_ORIGIN}/og-v2.jpg?v=14`;
/** Logo persegi (ikon pinguin pixel 512x512, dilayani middleware brand-icons). */
export const SITE_LOGO = `${SITE_ORIGIN}/icon-512.png`;

/** Snippet beranda: update harian + streaming tanpa VPN (pola growth, teks sendiri). */
export const HOME_DESCRIPTION =
  "Bokep Dr Pinguin: video bokep Indo, Videy Indo, JAV, AI drama, Malaysia dan hentai terbaru di koleksidrpinguin.com. Update setiap hari, khusus dewasa 18+.";

/** Judul beranda. Brand di depan, frasa update harian, tetap di bawah 60 karakter. */
export const HOME_TITLE = "Koleksi Dr. Pinguin: Bokep Indo, Videy, JAV & AI Terbaru";

/** H1 beranda, selaras dengan judul tab. */
export const HOME_H1 = "Koleksi Dr. Pinguin: Bokep Indo, Videy, JAV & AI Terbaru";

/** Kalimat pendek di bawah H1 beranda. */
export const HOME_INTRO =
  "Bokep Dr Pinguin mengumpulkan bokep Indo, Videy Indo, JAV, bokep AI drama, Malaysia, dan hentai dalam satu katalog. Videonya berasal dari IndoAV, UserBokep, Videy, dan sumber lain. Judul baru masuk setiap hari dan bisa diputar langsung di HP. Khusus dewasa 18+.";

function categoryLabel(slugOrLabel?: string | null): string {
  const key = (slugOrLabel || "").trim().toLowerCase();
  if (!key) return "Indo";
  const cat = findCategory(key) || findCategory(key.replace(/\s+/g, "-"));
  return (cat?.label || slugOrLabel || "Indo").trim();
}


/** Jangan amplify kategori yang mengarah ke minor / underage di meta. */
function safeSeoLabel(slugOrLabel?: string | null): string {
  const label = categoryLabel(slugOrLabel);
  if (MINOR_RE.test(label) || /\b(remap)\b/i.test(label)) {
    return "Dewasa";
  }
  return label;
}

export function categoryKeywords(slugOrLabel?: string | null): string {
  const label = safeSeoLabel(slugOrLabel);
  return `bokep ${label}, ${label} indo, Dr. Pinguin`;
}

export function pageTitle(parts: Array<string | null | undefined>): string {
  const clean = parts.map((p) => (p || "").trim()).filter(Boolean);
  const unique = clean.filter((p, i) => clean.findIndex((x) => x.toLowerCase() === p.toLowerCase()) === i);
  if (!unique.length) return HOME_TITLE;
  const last = unique[unique.length - 1]?.toLowerCase();
  if (last === TITLE_SUFFIX.toLowerCase() || last === SITE_NAME.toLowerCase()) {
    return unique.join(" | ");
  }
  return `${unique.join(" | ")} | ${TITLE_SUFFIX}`;
}

const MINOR_RE =
  /\b(abg|tocil|teen|teens|underage|under\s*18|minor|schoolgirl|schoolboy|bocil|anak|smp|sma|smk|loli|lolita|shota|remaja|bocah|pelajar|sekolah|seragam\s+sekolah|perawan\s+kecil|gadis\s+kecil|dedek|adek|adik)\b/i;

/** Hapus suffix branding situs dari judul tampil (data asli tidak diubah). */
export function cleanDisplayTitle(raw?: string | null): string {
  let t = String(raw || "").replace(/_+/g, " ").trim().replace(/\s+/g, " ");
  t = t.replace(/\s*[([]\s*(koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]\s*$/gi, "");
  for (let i = 0; i < 3; i++) {
    t = t.replace(/[\s\-–—|:·,]*\b(koleksi\s+)?dr\.?\s*pinguin\.?\s*$/gi, "");
    t = t.replace(/\s*[-|–—,]\s*M\.?S\.?B\.?\s*$/gi, "");
  }
  t = t.replace(/[\s\-–—|:·,]+$/g, "").trim();
  // "TerakotaEpisode 2" -> "Terakota Episode 2" (display only, the stored title is unchanged).
  t = t.replace(/(\p{Ll})(Episode|Eps|Ep|Part|Bagian)(?=\.?\s*#?\s*\d)/gu, "$1 $2");
  return t || String(raw || "").replace(/_+/g, " ").replace(/\s+/g, " ").trim() || "Video";
}

/**
 * Upload bot baru menyimpan judul "Judul - koleksidrpinguin.com" (keputusan pemilik; tetap tampil
 * di kartu/H1/og:title). Untuk <title> dan kalimat deskripsi, akhiran domain itu dilepas supaya
 * tidak jadi "… - koleksidrpinguin.com | koleksidrpinguin.com": pageTitle() memasang domain sekali,
 * dan tetap utuh walau judul panjang dipotong.
 */
export function withoutDomainSuffix(raw?: string | null): string {
  const t = String(raw || "");
  const cut = t
    .replace(/\s*[-–—|·:]?\s*(?:https?:\/\/)?(?:www\.)?koleksidrpinguin\.(?:com|site)\/?\s*$/i, "")
    .trim();
  return cut || t.trim();
}

/**
 * Label kategori untuk kalimat/judul SEO halaman tonton. Kategori "bokep" berlabel nama brand
 * ("Koleksi Dr. Pinguin Bokep") dan Videy berlabel "drpinguin videy": di judul dan deskripsi itu
 * jadi "Bokep Koleksi Dr. Pinguin Bokep" / "penggemar Koleksi Dr. Pinguin Bokep", jadi dipetakan
 * ke kata yang dicari orang.
 */
function videoTextLabel(category?: string | null): string {
  const key = (category || "").trim().toLowerCase();
  // Videy first: its label is "drpinguin videy", which the /pinguin/ brand check would turn into "Indo".
  if (key === "videy") return "Videy";
  if (!key || key === "bokep" || key === "lainnya" || /pinguin/i.test(categoryLabel(category))) return "Indo";
  return safeSeoLabel(category);
}

/** Potong di batas kata (tanpa sisa tanda baca/pemisah), tambah "…" hanya kalau benar-benar dipotong. */
function clipWords(s: string, max: number): string {
  const t = s.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  const head = sp >= Math.floor(max * 0.5) ? cut.slice(0, sp) : cut;
  return `${head.replace(/[\s,.;:·|–—-]+$/, "")}…`;
}

/**
 * Untuk judul yang terlalu panjang saja: "(Koleksi Dr. Pinguin Bokep, M.S.B.)" di tengah judul dilepas
 * sebelum dipotong, supaya hasilnya tidak berhenti di "(Koleksi Dr…". Domain " | koleksidrpinguin.com"
 * tetap dipasang pageTitle(), dan judul yang muat utuh tidak diubah.
 */
function clipTitleText(s: string, max: number): string {
  if (s.length <= max) return s;
  const compact = s.replace(/\s*[([]\s*(?:koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]/gi, "").replace(/\s+/g, " ").trim();
  return clipWords(compact || s, max);
}

/** Batas panjang bagian judul sebelum " | Dr. Pinguin" (14 karakter) -> total <= 58 karakter di SERP HP. */
const VIDEO_TITLE_HEAD_MAX = 44;

const SEO_ACRONYMS = new Set([
  "ai", "hd", "uhd", "4k", "jav", "sg", "my", "id", "bo", "stw", "vcs", "cod",
  "vip", "pov", "milf", "asmr", "ntr", "bbc", "bwc", "usa", "uk", "jp", "cn",
]);
const SEO_CONNECTORS = new Set([
  "di", "ke", "dan", "yang", "dari", "untuk", "sama", "pada", "atau", "dengan",
  "in", "on", "of", "to", "the", "at", "by", "for", "with", "and", "or", "a", "an",
]);

/** Rapikan judul huruf kecil mentah jadi Title Case tanpa merusak akronim (AI, HD, JAV) atau kode rilis (MGOLD-022, S01E10). */
export function toSeoTitleCase(raw?: string | null): string {
  const s = String(raw || "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  const words = s.split(" ");
  return words
    .map((word, idx) => {
      if (/[A-Z]/.test(word) && (/[0-9]/.test(word) || /[A-Z]{2,}/.test(word) || /.[A-Z]/.test(word))) {
        return word;
      }
      if (/^\d+(?:p|x|k)$/i.test(word)) return word.toLowerCase();
      const lead = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(word);
      if (!lead || !lead[2]) return word;
      const [, pre, core, post] = lead;
      const lower = core.toLowerCase();
      if (lower === "dr") return pre + "Dr" + post;
      if (SEO_ACRONYMS.has(lower)) return pre + lower.toUpperCase() + post;
      if (idx > 0 && SEO_CONNECTORS.has(lower) && core === lower) return pre + lower + post;
      if (core === lower) {
        return pre + core.charAt(0).toUpperCase() + core.slice(1) + post;
      }
      return word;
    })
    .join(" ");
}

/** Format durasi ringkas (M:SS atau H:MM:SS) untuk judul SERP HP. */
export function compactDurationBadge(sec?: number | null): string {
  const s = Math.floor(Number(sec || 0));
  if (!Number.isFinite(s) || s < 30 || s > 86_400) return "";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return h + ":" + String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
  return m + ":" + String(r).padStart(2, "0");
}

/** Judul tanpa domain dan tanpa "(Koleksi Dr. Pinguin …)" walau keduanya menempel ("… (Koleksi Dr. Pinguin) - koleksidrpinguin.com"). */
function seoBaseTitle(raw?: string | null): string {
  return withoutDomainSuffix(cleanDisplayTitle(withoutDomainSuffix(raw)));
}

/**
 * Video name for VideoObject.name and video:title: the real title without the site brand stuck in it
 * (" - koleksidrpinguin.com", "(Koleksi Dr. Pinguin Bokep, M.S.B.)" anywhere in the title). 12k
 * sitemap titles carried the brand; repeating it in every video name reads as keyword stuffing.
 */
export function structuredVideoName(raw?: string | null): string {
  const base = seoBaseTitle(raw);
  const t = base.replace(/\s*[([]\s*(?:koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]/gi, " ").replace(/\s+/g, " ").trim();
  return t || base;
}

/**
 * English watch pages: the category tail of the <title> becomes English (" – Bokep Amatir" →
 * " – Amateur Videos", " – Bokep" → " – Indonesian Videos", " – Jilbab" → " – Hijab Videos"). Only a
 * tail that videoSeoTitle itself appends is changed; the video's own title text is untouched.
 * Malay and Indonesian titles are returned unchanged.
 */
const EN_TITLE_TAIL: Record<string, string> = {
  "": "Indonesian Videos",
  indo: "Indonesian Videos",
  videy: "Videy Videos",
  amatir: "Amateur Videos",
  jilbab: "Hijab Videos",
  jav: "JAV",
  hentai: "Hentai",
  "kelas bintang": "Kelas Bintang",
  tante: "Mature Videos",
  viral: "Viral Videos",
  malaysia: "Malay Videos",
  istri: "Wife Videos",
  ojol: "Ojol Videos",
  "ai drama": "AI Drama",
  "ai-plus": "AI Drama",
  "open bo": "Open BO Videos",
  selingkuh: "Affair Videos",
  kosan: "Boarding House",
  colmek: "Solo Videos",
  percakapan: "Talk Videos",
  chindo: "Chindo Videos",
};

const WATCH_TITLE_MAX = 58;

/**
 * Final watch <title> for every language:
 * - always ends with "| Dr. Pinguin" (old curated titles ended with "| koleksidrpinguin.com",
 *   placeholder titles with "| Koleksi Dr. Pinguin");
 * - stays <= 58 characters: an English category tail (" – Indonesian Videos") is dropped first,
 *   then any other " – ..." tail, then the title is clipped at a word boundary.
 */
export function finalizeWatchTitle(title: string, language: PublicLanguage = "id"): string {
  const suffix = " | " + WATCH_TITLE_SUFFIX;
  let head = String(title || "").replace(/\s+/g, " ").trim();
  head = head.replace(/\s*[|–—-]\s*(?:koleksidrpinguin\.com|(?:koleksi\s+)?dr\.?\s*pinguin)\s*$/i, "").trim();
  if (!head) head = "Video";
  let out = head + suffix;
  if (out.length <= WATCH_TITLE_MAX) return out;
  const dropTail = (value: string) => value.replace(/\s+[–-]\s+[^–|]+$/, "").trim();
  if (language === "en" || out.length > WATCH_TITLE_MAX) {
    const stripped = dropTail(head);
    if (stripped && stripped !== head) {
      head = stripped;
      out = head + suffix;
      if (out.length <= WATCH_TITLE_MAX) return out;
    }
  }
  const budget = WATCH_TITLE_MAX - suffix.length;
  let clipped = clipTitleText(head, budget).replace(/[\s–—|:-]+$/, "").trim();
  // Keep a trailing duration badge such as "(2:05)" when it still fits.
  const dur = /\s(\(\d{1,2}:\d{2}(?::\d{2})?\))$/.exec(head);
  if (dur && !clipped.endsWith(dur[1])) {
    const room = budget - dur[0].length;
    if (room >= 12) clipped = clipTitleText(head.slice(0, head.length - dur[0].length), room).replace(/[\s–—|:-]+$/, "").trim() + " " + dur[1];
  }
  return (clipped || head.slice(0, budget)).trim() + suffix;
}

export function localizedWatchTitle(title: string, language: PublicLanguage, category?: string | null): string {
  if (language !== "en") return title;
  const m = /^(.*\S)(\s+[–-]\s+)([^–|]+?)(\s+\|\s+[^|]+)?$/.exec(title);
  if (!m) return title;
  const tail = m[3].trim();
  const label = videoTextLabel(category);
  const bokep = /^Bokep(?:\s+(.+))?$/i.exec(tail);
  let key: string | null = null;
  if (bokep) key = (bokep[1] || "").trim().toLowerCase();
  else if (tail.toLowerCase() === label.toLowerCase()) key = tail.toLowerCase();
  if (key === null) return title;
  const known = EN_TITLE_TAIL[key];
  const en = known ?? (bokep ? toSeoTitleCase(bokep[1]!.trim()) + " Videos" : toSeoTitleCase(tail) + " Videos");
  return m[1] + m[2] + en + (m[4] || "");
}

export function videoSeoTitle(title: string, category?: string | null, durationSec?: number | null): string {
  const base = toSeoTitleCase(structuredVideoName(title));
  const dur = compactDurationBadge(durationSec);
  const durTag = dur ? " (" + dur + ")" : "";
  const label = videoTextLabel(category);
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hasLabel = new RegExp("(?:^|[^\\p{L}\\p{N}])" + esc + "(?![\\p{L}\\p{N}])", "iu").test(base);
  const hasBokep = /\bbokep\b/i.test(base);
  // Kategori & durasi hanya ditempel kalau muat utuh di batas HP (<= 58 karakter total).
  const tails = hasLabel ? (hasBokep ? [] : [" – Bokep"]) : hasBokep ? [" – " + label] : [" – Bokep " + label, " – Bokep"];
  for (const tail of tails) {
    if (base.length + durTag.length + tail.length <= VIDEO_TITLE_HEAD_MAX) {
      return base + durTag + tail + " | " + WATCH_TITLE_SUFFIX;
    }
  }
  if (durTag && base.length + durTag.length <= VIDEO_TITLE_HEAD_MAX) {
    return base + durTag + " | " + WATCH_TITLE_SUFFIX;
  }
  for (const tail of tails) {
    if (base.length + tail.length <= VIDEO_TITLE_HEAD_MAX) {
      return base + tail + " | " + WATCH_TITLE_SUFFIX;
    }
  }
  if (durTag) {
    const clipped = clipTitleText(base, Math.max(18, VIDEO_TITLE_HEAD_MAX - durTag.length));
    return clipped + durTag + " | " + WATCH_TITLE_SUFFIX;
  }
  return clipTitleText(base, VIDEO_TITLE_HEAD_MAX) + " | " + WATCH_TITLE_SUFFIX;
}

/** Hash stabil biar deskripsi meta tidak berubah tiap load. */
function stablePick(seed: string, n: number): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return Math.abs(h | 0) % n;
}

function clipAtWord(s: string, max: number): string {
  const t = s.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > 48 ? cut.slice(0, sp) : cut).trimEnd().replace(/[,.;:·—-]+$/, "")}…`;
}

/** Catatan internal/dev yang tidak boleh tampil ke pengunjung. "seo:" / "todo:" wajib ada titik duanya, supaya "seorang" tidak ikut terhapus. */
const INTERNAL_NOTE_RE =
  /[\s.,·—-]*(?:deskripsi natural,?\s*bukan spam(?:\s+kata(?:\s+kunci)?)?|bukan spam kata(?:\s+kunci)?|halaman tonton lengkap biar gampang ketemu di pencarian|\btodo\s*:[^.]*|\bseo\s*:[^.]*)\.?/gi;

export function stripInternalNotes(s?: string | null): string {
  return String(s || "").replace(INTERNAL_NOTE_RE, ". ").replace(/\s*\.\s*(\.\s*)+/g, ". ").replace(/\s+/g, " ").replace(/^\.\s*/, "").trim();
}

function durationPhrase(sec?: number | null, language: PublicLanguage = "id"): string {
  const s = Number(sec || 0);
  if (!s || s < 30) return "";
  const m = Math.round(s / 60);
  if (m < 1) return "";
  if (language === "en") {
    if (m < 60) return m + " min";
    return m % 60 ? Math.floor(m / 60) + " h " + (m % 60) + " min" : Math.floor(m / 60) + " h";
  }
  if (language === "ms") {
    if (m < 60) return m + " minit";
    return m % 60 ? Math.floor(m / 60) + " jam " + (m % 60) + " minit" : Math.floor(m / 60) + " jam";
  }
  if (m < 60) return `${m} menit`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} jam ${r} menit` : `${h} jam`;
}

/** Panjang maksimum deskripsi manual pemilik (owner-tools "edit-video"). */
export const MANUAL_DESCRIPTION_MAX = 1000;

/** Teks bawaan katalog lama yang artinya "tidak ada deskripsi". */
const EMPTY_DESCRIPTION_RE = /^(tidak ada sinopsis|no description)\.?$/i;

/**
 * Filter keamanan deskripsi manual: kata terlarang (minor/sekolah) tidak pernah tampil.
 * Server memakai ini juga saat menyimpan, jadi deskripsi yang ditolak tidak diam-diam hilang.
 */
export function isSafeManualDescription(s?: string | null): boolean {
  const t = String(s || "").trim();
  return Boolean(t) && !MINOR_RE.test(t);
}

/**
 * Deskripsi manual pemilik (field `description`), sudah dibersihkan dari catatan internal.
 * "" = kosong atau tidak lolos filter keamanan → pakai deskripsi otomatis.
 */
export function manualDescription(item: Pick<SeoVideoInput, "description">): string {
  const t = stripInternalNotes(item.description).slice(0, MANUAL_DESCRIPTION_MAX).trim();
  if (!t || EMPTY_DESCRIPTION_RE.test(t)) return "";
  return isSafeManualDescription(t) ? t : "";
}

/**
 * Deskripsi publik halaman tonton. Satu teks, dipakai meta, paragraf, VideoObject, dan sitemap.
 * Manual pemilik (/pemilik) selalu menang. Kalau kosong: teks kurasi per id, lalu kalimat yang
 * beda tiap video (judul sekali, kategori, durasi, sumber). Judul halaman tidak diubah.
 */
export function publicWatchDescription(item: SeoVideoInput, max = 0, language: PublicLanguage = "id"): string {
  // Owner/curated text is Indonesian: Malay pages keep it (near-identical wording), English pages
  // get a generated English line instead.
  const editorial = language === "en" ? "" : editorialWatchDescription(item);
  const text = editorial || numberedVideyDescription(item, language) || generatedWatchDescription(item, language);
  return max > 0 ? clipAtWord(text, max) : text;
}

const SYNOPSIS_BOILERPLATE_RE = [
  /^di antara pilihan video\b/i,
  /^salah satu judul yang berasal\b/i,
  /^dalam koleksi\b[^.!?]*rekaman ini dikenal\b/i,
  /^koleksi dr\.?\s*pinguin (?:menempatkan|files)\b/i,
  /^versi yang tersedia di halaman tonton ini\b/i,
  /^di koleksi dr\.?\s*pinguin,\s*tanggal publikasi\b/i,
  /^durasi rekaman dari\b/i,
  /^waktu putar yang tercatat\b/i,
  /^dari awal hingga akhir,\s*video\b/i,
  /^di luar kategori utamanya,\s*rekaman ini\b/i,
  /^from the\b[^.!?]*section comes\b/i,
  /^from the koleksi dr\.?\s*pinguin\b/i,
  /^in the\b[^.!?]*collection,\s*this recording\b/i,
  /^one of the\b[^.!?]*recordings? in the\b/i,
  /^the version available here comes from\b/i,
  /^the entry joined the koleksi dr\.?\s*pinguin\b/i,
  /^from start to finish,\s*the video lasts\b/i,
  /^beyond its main category,\b/i,
  /^dua kata merangkum pokok cerita ini\b/i,
];

function extractSynopsisHook(synopsis: string, maxLen: number): string {
  const flat = stripInternalNotes(synopsis).replace(/\s+/g, " ").trim();
  if (!flat || !isSafeManualDescription(flat)) return "";
  // Jangan potong kalimat di singkatan 'Dr.' (mis. 'Koleksi Dr. Pinguin files ...').
  const sentences = flat.replace(/\bDr\.\s+/g, "Dr\u0000 ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/Dr\u0000 /g, "Dr. ").trim())
    .filter((s) => s.length >= 18);
  for (const s of sentences) {
    if (SYNOPSIS_BOILERPLATE_RE.some((re) => re.test(s))) continue;
    if (/\bpinguin\b/i.test(s)) continue;
    if (s.length <= maxLen) return s;
    if (maxLen >= 40) return clipAtWord(s, maxLen);
  }
  return "";
}

const EN_META_CATEGORY: Record<string, string> = {
  videy: "Videy Indo",
  malaysia: "Malay",
  jilbab: "Hijab",
  "ai-plus": "AI Drama",
  "ai-indo": "AI Drama",
  amatir: "Amateur",
  colmek: "Solo",
  viral: "Viral",
  jav: "JAV",
  hentai: "Hentai",
  tante: "Mature",
  istri: "Wife",
  selingkuh: "Affair",
  ojol: "Ojol",
  kosan: "Boarding House",
  percakapan: "Talk",
  chindo: "Chindo",
  live: "Live",
  barat: "Western",
  bokep: "Indonesian",
  lainnya: "Indonesian",
};

/**
 * Meta description halaman tonton yang dioptimalkan untuk SERP HP (<= 145 karakter):
 * - Manual pemilik (/pemilik) tetap prioritas utama di ID/MS.
 * - Menghapus pembuka boilerplate sinopsis ("Di antara pilihan video...", "Koleksi Dr. Pinguin files...").
 * - Menampilkan judul rapi (Title Case), durasi asli, kategori terlokalisasi, dan 1 kalimat inti.
 */
export function watchMetaDescription(
  item: SeoVideoInput,
  synopsis: string,
  language: PublicLanguage = "id",
): string {
  const MAX = 145;
  if (language !== "en") {
    const owner = manualDescription(item);
    if (owner) return clipAtWord(owner, MAX);
  }
  const cleanSynopsis = (synopsis || "").trim();
  // No usable synopsis, or a synopsis the safety filter rejects: still use the clean lead below
  // (without a hook) instead of the older generated meta ("... bisa ditonton di kategori ..., file dari ...").
  const synopsisUsable = Boolean(cleanSynopsis) && isSafeManualDescription(cleanSynopsis);
  const title = toSeoTitleCase(structuredVideoName(item.title));
  const dur = compactDurationBadge(item.duration);
  const rawCat = (item.category || "").trim().toLowerCase();
  const catLabel =
    language === "en"
      ? EN_META_CATEGORY[rawCat] || displayLabel(videoTextLabel(item.category))
      : displayLabel(videoTextLabel(item.category));
  const metaParts = [dur, catLabel].filter(Boolean);
  const meta = metaParts.length ? " (" + metaParts.join(", ") + ")" : "";
  const lead =
    language === "en"
      ? "Watch " + title + meta + " free on mobile."
      : language === "ms"
        ? "Tonton " + title + meta + " percuma di telefon."
        : "Tonton " + title + meta + " gratis di HP.";
  const close = "18+.";
  const budgetForHook = MAX - lead.length - close.length - 2;
  const hook = synopsisUsable && budgetForHook >= 36 ? extractSynopsisHook(cleanSynopsis, budgetForHook) : "";
  const assembled = hook ? lead + " " + hook + " " + close : lead + " " + close;
  if (assembled.length <= MAX) return assembled;
  const clippedTitle = clipTitleText(title, Math.max(24, MAX - (lead.length - title.length) - close.length - 2));
  const fallbackLead =
    language === "en"
      ? "Watch " + clippedTitle + meta + " free on mobile."
      : language === "ms"
        ? "Tonton " + clippedTitle + meta + " percuma di telefon."
        : "Tonton " + clippedTitle + meta + " gratis di HP.";
  return clipAtWord(fallbackLead + " " + close, MAX);
}

export function editorialWatchDescription(item: SeoVideoInput): string {
  return manualDescription(item) || curatedWatchText(item.id);
}

export type SeoVideoInput = {
  id?: string | null;
  title: string;
  description?: string | null;
  category?: string | null;
  creator?: string | null;
  source?: string | null;
  duration?: number | null;
  year?: string | null;
  quality?: string | null;
  subjects?: string[] | null;
};

export function numberedVideyDescription(item: SeoVideoInput, language: PublicLanguage): string {
  const number = fallbackTitleNumber(withoutDomainSuffix(item.title));
  if (!number) return "";
  const intro = {
    id: `Tonton klip nomor ${number} dari arsip Videy di Koleksi Dr. Pinguin.`,
    ms: `Tonton klip nombor ${number} daripada koleksi Videy di Koleksi Dr. Pinguin.`,
    en: `Watch clip ${number} from the Videy archive on Koleksi Dr. Pinguin.`,
  };
  const seconds = Math.floor(item.duration || 0);
  const duration = Number.isFinite(seconds) && seconds > 0
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : "";
  const quality = item.quality?.trim();
  const details = [
    duration && `${{ id: "Durasi", ms: "Tempoh", en: "Runtime" }[language]} ${duration}`,
    quality && /^\d{3,4}p$|^(?:HD|Full HD|UHD|4K)$/i.test(quality) && quality,
  ].filter(Boolean);
  return details.length ? `${intro[language]} ${details.join(" · ")}.` : intro[language];
}

/** Teks kurasi per id, hanya kalau lolos filter yang sama dengan deskripsi manual. */
function curatedWatchText(id?: string | null): string {
  const text = stripInternalNotes(curatedDescription(id));
  return isSafeManualDescription(text) ? text : "";
}

/** Cuplikan meta. Kalimat generator muat di sini, jadi teks yang kelihatan sama dengan meta. */
const WATCH_DESC_MAX = 158;

const WATCH_PLAY = [
  "Putar langsung di HP, tanpa akun.",
  "Streaming tanpa daftar dan tanpa VPN.",
  "Bisa dibuka di HP maupun desktop.",
  "Tidak perlu login untuk memutar.",
  "Langsung play di browser.",
  "Tonton di koleksidrpinguin.com, tanpa download.",
  "Siap diputar, tanpa ribet daftar.",
  "Putar di sini, gratis tanpa akun.",
];

const WATCH_CLOSE = ["Khusus 18+.", "Penonton 18+ saja.", "Konten dewasa 18+.", "Hanya untuk usia 18+."];

function displayLabel(label: string): string {
  const t = label.trim();
  if (!t) return "Indo";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function watchSource(item: SeoVideoInput, label: string): string {
  const src0 = String(item.creator || item.source || "").replace(/\s+/g, " ").trim();
  if (!src0 || /^(unknown|text import|import)$/i.test(src0)) return "";
  if (MINOR_RE.test(src0) || /pinguin/i.test(src0)) return "";
  if (src0.toLowerCase() === label.toLowerCase()) return "";
  return src0;
}

function quoteTitle(title: string, budget: number, language: PublicLanguage = "id"): string {
  const bare = title.replace(/[“”"]/g, "").replace(/\s+/g, " ").trim();
  if (!bare) return language === "en" ? "This video" : "Video ini";
  if (bare.length <= budget) return `“${bare}”`;
  // "Part 2" / "Episode 3" di ujung tetap, biar seri yang judulnya mirip tidak dapat kalimat yang sama.
  const ep = bare.match(/\b(?:part|episode|eps|ep|bagian)\.?\s*#?\s*\d+\s*$/i);
  const suffix = ep ? ` ${ep[0].trim()}` : "";
  const headSrc = ep ? bare.slice(0, bare.length - ep[0].length).trim() : bare;
  const room = Math.max(8, budget - suffix.length);
  const head = headSrc.length <= room ? headSrc : clipTitleText(headSrc, room);
  return `“${head}${suffix}”`;
}

type WatchBits = { q: string; label: string; dur: string; src: string; year: string; play: string; close: string };

/** Delapan rangkaian kalimat. Fakta yang sama tetap beda karena urutan dan penutupnya lain. */
function watchShapes(): Array<(b: WatchBits) => string> {
  return [
    (b) => {
      const facts = [b.dur, `kategori ${b.label}`, b.src ? `dari ${b.src}` : ""].filter(Boolean).join(", ");
      return `${b.q}${facts ? `, ${facts}` : ""}. ${b.play} ${b.close}`;
    },
    (b) => {
      const facts = [`Kategori ${b.label}`, b.dur, b.src ? `sumber ${b.src}` : ""].filter(Boolean).join(", ");
      return `${facts}: ${b.q}. ${b.play} ${b.close}`;
    },
    (b) => {
      const where = b.src ? `di rak ${b.label} (${b.src})` : `di rak ${b.label}`;
      return b.dur ? `${b.q} berjalan ${b.dur} ${where}. ${b.play} ${b.close}` : `${b.q} ada ${where}. ${b.play} ${b.close}`;
    },
    (b) => {
      const head = b.src ? `Dari ${b.src}, ${b.q}` : b.q;
      const year = b.year ? ` tahun ${b.year}` : "";
      const dur = b.dur ? `, durasi ${b.dur}` : "";
      return `${head} masuk kategori ${b.label}${year}${dur}. ${b.play} ${b.close}`;
    },
    (b) => {
      const meta = [b.dur, b.src ? `dari ${b.src}` : ""].filter(Boolean).join(" ");
      return `Rekaman ${b.label}${meta ? ` ${meta}` : ""} berjudul ${b.q}. ${b.play} ${b.close}`;
    },
    (b) => {
      const extra = [b.year ? `tahun ${b.year}` : "", b.dur ? `sekitar ${b.dur}` : "", b.src ? `file dari ${b.src}` : ""].filter(Boolean).join(", ");
      return `${b.q} bisa ditonton di kategori ${b.label}${extra ? `, ${extra}` : ""}. ${b.play} ${b.close}`;
    },
    (b) => {
      const meta = [b.label, b.dur, b.src].filter(Boolean).join(", ");
      return `Halaman tonton ${b.q}: ${meta}. ${b.play} ${b.close}`;
    },
    (b) => {
      const dur = b.dur ? ` (${b.dur})` : "";
      const src = b.src ? ` lewat ${b.src}` : "";
      return `Video ${b.label} ${b.q}${dur}${src}. ${b.play} ${b.close}`;
    },
  ];
}

function tidySentence(s: string): string {
  return s.replace(/\s+/g, " ").replace(/\s+([,.])/g, "$1").replace(/,\s*,/g, ",").trim();
}

const LOCAL_WATCH_PLAY: Record<"ms" | "en", string[]> = {
  ms: [
    "Tonton terus di telefon, tanpa akaun.",
    "Strim tanpa perlu mendaftar.",
    "Boleh dibuka di telefon dan desktop.",
    "Tidak perlu log masuk untuk menonton.",
    "Terus main dalam pelayar.",
    "Tonton di koleksidrpinguin.com, tanpa muat turun.",
    "Sedia dimainkan, tanpa perlu mendaftar.",
    "Tonton di sini, percuma tanpa akaun.",
  ],
  en: [
    "Play it straight on your phone, no account.",
    "Streams without signing up.",
    "Opens on phone and desktop.",
    "No login needed to play.",
    "Plays right in the browser.",
    "Watch on koleksidrpinguin.com, no download.",
    "Ready to play, no sign-up hassle.",
    "Free to play here, no account.",
  ],
};

const LOCAL_WATCH_CLOSE: Record<"ms" | "en", string[]> = {
  ms: ["Khas 18+.", "Untuk penonton 18+ sahaja.", "Kandungan dewasa 18+.", "Hanya untuk umur 18+."],
  en: ["18+ only.", "Adult viewers only (18+).", "Adult content, 18+.", "For ages 18+ only."],
};

/** Malay and English twins of watchShapes(). Same eight layouts, so facts stay unique per video. */
function localizedWatchShapes(language: "ms" | "en"): Array<(b: WatchBits) => string> {
  const tail = (b: WatchBits) => b.play + " " + b.close;
  if (language === "ms") return [
    (b) => {
      const facts = [b.dur && "tempoh " + b.dur, "kategori " + b.label, b.src ? "daripada " + b.src : ""].filter(Boolean).join(", ");
      return b.q + ", " + facts + ". " + tail(b);
    },
    (b) => {
      const facts = ["Kategori " + b.label, b.dur && "tempoh " + b.dur, b.src ? "sumber " + b.src : ""].filter(Boolean).join(", ");
      return facts + ": " + b.q + ". " + tail(b);
    },
    (b) => {
      const where = b.src ? "dalam kategori " + b.label + " (" + b.src + ")" : "dalam kategori " + b.label;
      return (b.dur ? b.q + " berdurasi " + b.dur + " " + where : b.q + " ada " + where) + ". " + tail(b);
    },
    (b) => {
      const head = b.src ? "Daripada " + b.src + ", " + b.q : b.q;
      const year = b.year ? " tahun " + b.year : "";
      const dur = b.dur ? ", tempoh " + b.dur : "";
      return head + " tersenarai dalam kategori " + b.label + year + dur + ". " + tail(b);
    },
    (b) => {
      const meta = [b.dur, b.src ? "daripada " + b.src : ""].filter(Boolean).join(" ");
      return "Rakaman " + b.label + (meta ? " " + meta : "") + " bertajuk " + b.q + ". " + tail(b);
    },
    (b) => {
      const extra = [b.year ? "tahun " + b.year : "", b.dur ? "sekitar " + b.dur : "", b.src ? "fail " + b.src : ""].filter(Boolean).join(", ");
      return b.q + " boleh ditonton dalam kategori " + b.label + (extra ? ", " + extra : "") + ". " + tail(b);
    },
    (b) => "Halaman tonton " + b.q + ": " + [b.label, b.dur, b.src].filter(Boolean).join(", ") + ". " + tail(b),
    (b) => "Video " + b.label + " " + b.q + (b.dur ? " (" + b.dur + ")" : "") + (b.src ? " melalui " + b.src : "") + ". " + tail(b),
  ];
  return [
    (b) => {
      const facts = [b.dur, b.label + " category", b.src ? "from " + b.src : ""].filter(Boolean).join(", ");
      return b.q + ", " + facts + ". " + tail(b);
    },
    (b) => {
      const facts = [b.label + " category", b.dur, b.src ? "source " + b.src : ""].filter(Boolean).join(", ");
      return facts + ": " + b.q + ". " + tail(b);
    },
    (b) => {
      const where = b.src ? "in the " + b.label + " category (" + b.src + ")" : "in the " + b.label + " category";
      return (b.dur ? b.q + " runs " + b.dur + " " + where : b.q + " is listed " + where) + ". " + tail(b);
    },
    (b) => {
      const head = b.src ? "From " + b.src + ", " + b.q : b.q;
      const year = b.year ? " (" + b.year + ")" : "";
      const dur = b.dur ? ", " + b.dur + " long" : "";
      return head + " is filed under " + b.label + year + dur + ". " + tail(b);
    },
    (b) => {
      const meta = [b.dur, b.src ? "from " + b.src : ""].filter(Boolean).join(" ");
      return b.label + " recording" + (meta ? " " + meta : "") + " titled " + b.q + ". " + tail(b);
    },
    (b) => {
      const extra = [b.year ? "from " + b.year : "", b.dur ? "about " + b.dur : "", b.src ? "file from " + b.src : ""].filter(Boolean).join(", ");
      return b.q + " is available in the " + b.label + " category" + (extra ? ", " + extra : "") + ". " + tail(b);
    },
    (b) => "Watch page for " + b.q + ": " + [b.label, b.dur, b.src].filter(Boolean).join(", ") + ". " + tail(b),
    (b) => b.label + " video " + b.q + (b.dur ? " (" + b.dur + ")" : "") + (b.src ? " via " + b.src : "") + ". " + tail(b),
  ];
}

/** Kalimat unik per video. Stabil dari id, judul muncul sekali, muat di cuplikan meta. */
function generatedWatchDescription(item: SeoVideoInput, language: PublicLanguage = "id"): string {
  const label = displayLabel(videoTextLabel(item.category));
  const rawTitle = seoBaseTitle(item.title);
  const title = rawTitle && rawTitle.toLowerCase() !== "video" ? rawTitle : "";
  const src = watchSource(item, label);
  const dur = durationPhrase(item.duration, language);
  const year = /^\d{4}$/.test(String(item.year || "").trim()) ? String(item.year).trim() : "";
  const seed = `${item.id || ""}|${rawTitle}|desc`;
  const shapes = language === "id" ? watchShapes() : localizedWatchShapes(language);
  const shape = shapes[stablePick(`${seed}|s`, shapes.length)]!;
  const plays = language === "id" ? WATCH_PLAY : LOCAL_WATCH_PLAY[language];
  const closes = language === "id" ? WATCH_CLOSE : LOCAL_WATCH_CLOSE[language];
  let play = plays[stablePick(`${seed}|p`, plays.length)]!;
  let close = closes[stablePick(`${seed}|c`, closes.length)]!;
  const build = (budget: number) => tidySentence(shape({ q: quoteTitle(title, budget, language), label, dur, src, year, play, close }));
  let budget = Math.max(title.length, 8);
  let text = build(budget);
  if (language !== "id" && text.length > WATCH_DESC_MAX) {
    // The Malay and English lines are wordier. Shorten the closing sentences before the title is cut.
    const shortest = (list: string[]) => list.reduce((a, b) => (b.length < a.length ? b : a));
    play = shortest(plays);
    close = shortest(closes);
    text = build(budget);
  }
  while (text.length > WATCH_DESC_MAX && budget > 8) {
    budget -= Math.max(1, text.length - WATCH_DESC_MAX);
    text = build(budget);
  }
  return text.length <= WATCH_DESC_MAX ? text : clipAtWord(text, WATCH_DESC_MAX);
}

export function videoSeoDescription(
  title: string | SeoVideoInput,
  category?: string | null,
  extra?: { creator?: string | null; source?: string | null },
): string {
  const item: SeoVideoInput =
    typeof title === "string" ? { title, category, creator: extra?.creator, source: extra?.source } : title;
  return publicWatchDescription(item, WATCH_DESC_MAX);
}

/** Paragraf tampil di halaman tonton. Sama dengan deskripsi publik, tanpa kalimat tambahan. */
export function videoBodyDescription(item: SeoVideoInput): string {
  return publicWatchDescription(item);
}

/** Deskripsi manual pemilik dulu; kalau kosong, teks kurasi atau generator. */
export function resolveVideoSeoDescription(item: SeoVideoInput): string {
  return publicWatchDescription(item, WATCH_DESC_MAX);
}

export function absoluteThumb(thumbnail?: string | null): string {
  const raw = String(thumbnail || "").trim();
  if (!raw) return DEFAULT_OG;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/")) return `${SITE_ORIGIN}${raw}`;
  return DEFAULT_OG;
}

/** True if URL looks like JPEG/PNG Google Video accepts (not webp/avif/svg). */
export function isGoogleVideoThumbFormat(url: string): boolean {
  const path = url.split("?")[0].toLowerCase();
  if (/\.(webp|avif|svg|gif|bmp|ico)($|\/)/i.test(path)) return false;
  if (/\.(jpe?g|png)($|\/)/i.test(path)) return true;
  // same-origin OG/proxy endpoints that we force to JPEG
  if (/\/api\/og(\?|$)/i.test(url) || /\/og\/[A-Za-z0-9_-]+(?:\.jpe?g)?(\?|$)/i.test(url) || /\/og(-v2)?\.jpg(\?|$)/i.test(url) || /\/brand-poster(-v2)?\.jpg(\?|$)/i.test(url)) {
    return true;
  }
  return false;
}

/**
 * Thumbnail for VideoObject / GSC video indexing.
 * Prefer same-origin /og/<id>.jpg (JPEG) so bots are not sent unreachable .webp hosters.
 */
export function seoVideoThumbnail(id?: string | null, thumbnail?: string | null): string {
  const idClean = (id || "").trim();
  if (idClean && /^[A-Za-z0-9_-]{3,64}$/.test(idClean)) {
    return `${SITE_ORIGIN}/og/${encodeURIComponent(idClean)}.jpg`;
  }
  const raw = String(thumbnail || "").trim();
  if (raw && isGoogleVideoThumbFormat(raw)) {
    return absoluteThumb(raw);
  }
  return DEFAULT_OG;
}

/** Canonical homepage URL — must match sitemap loc trailing slash. */
export const HOME_CANONICAL = `${SITE_ORIGIN}/`;

export function homeSeo(q?: string, category?: string) {
  if (q) {
    return {
      title: pageTitle([`Cari “${q}”`]),
      description: `Hasil pencarian “${q}” di ${SITE_NAME}. Konten 18+.`,
      keywords: `${q}, ${SITE_NAME}`,
    };
  }
  const cat = findCategory(category);
  if (cat) {
    const label = safeSeoLabel(cat.slug || cat.label);
    return {
      title: pageTitle([`Bokep ${label}`]),
      description: `Katalog bokep ${label} 18+ di ${SITE_NAME}. Streaming embed, update berkala.`,
      keywords: categoryKeywords(cat.slug),
    };
  }
  return {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    keywords: "bokep dr pinguin, koleksi dr pinguin, M.S.B., 18+",
  };
}

function normalizeEmbedUrl(url: string): string {
  try {
    const u = new URL(url);
    if (/indoav|userbokep|puterin|putarin|streamtape|strcloud|lulu/i.test(`${u.hostname}${u.pathname}`)) {
      u.pathname = u.pathname.replace(/\/(?:v|d|watch)\//, "/e/");
    }
    return u.toString();
  } catch {
    return url;
  }
}

export function videoJsonLd(input: {
  id: string;
  pageUrl?: string;
  title: string;
  description: string;
  thumbnail?: string | null;
  category?: string | null;
  embedUrl?: string | null;
  contentUrl?: string | null;
  durationSec?: number | null;
  /** Total pageviews for this video — emitted as interactionStatistic (WatchAction count). */
  views?: number | null;
  /** Tanggal unggah asli (createdAt/date katalog). Bukti originalitas: tanggal kita lebih awal dari situs penyalin. */
  uploadDate?: string | number | null;
  /** Page language (/ms, /watch = id, /en); VideoObject.inLanguage. Default "id". */
  language?: PublicLanguage;
}) {
  const embed = (input.embedUrl || "").trim();
  const content = (input.contentUrl || "").trim();
  const thumb = seoVideoThumbnail(input.id, input.thumbnail);
  const pageUrl = input.pageUrl ?? `${SITE_ORIGIN}/watch/${input.id}`;
  const label = videoTextLabel(input.category);
  const uploaded = publicationDate(input.uploadDate);
  if (!uploaded) return null;

  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: String(input.title || "Video").trim(),
    // Google needs a description; if the synopsis and meta text are both empty, the video name is the fallback.
    description: ((input.description || "").trim() || String(input.title || "Video").trim()).slice(0, 1200),
    thumbnailUrl: thumb,
    uploadDate: uploaded,
    inLanguage: input.language ?? "id",
    isPartOf: { "@id": `${HOME_CANONICAL}#website` },
    copyrightHolder: { "@id": `${HOME_CANONICAL}#organization` },
    publisher: {
      "@type": "Organization",
      "@id": `${HOME_CANONICAL}#organization`,
      name: BRAND_NAME,
      url: HOME_CANONICAL,
      logo: {
        "@type": "ImageObject",
        url: SITE_LOGO,
        width: 512,
        height: 512,
      },
    },
    genre: label,
    isFamilyFriendly: false,
    url: pageUrl,
    mainEntityOfPage: pageUrl,
    potentialAction: {
      "@type": "WatchAction",
      target: pageUrl,
    },
    ...(typeof input.views === "number" && input.views > 0
      ? {
          interactionStatistic: {
            "@type": "InteractionCounter",
            interactionType: "https://schema.org/WatchAction",
            userInteractionCount: Math.floor(input.views),
          },
        }
      : {}),
    ...(embed && embed !== content ? { embedUrl: normalizeEmbedUrl(embed) } : {}),
    ...(content ? { contentUrl: content } : {}),
    ...(typeof input.durationSec === "number" && Number.isFinite(input.durationSec) && input.durationSec >= 1
      ? { duration: `PT${Math.round(input.durationSec)}S` }
      : {}),
  };
}

const BRAND_ALT_NAMES = [
  "Koleksi Dr. Pinguin Bokep",
  "Koleksi Dr. Pinguin",
  "Dr. Pinguin",
  "M.S.B.",
  "bokep dr pinguin",
  "koleksidrpinguin.com",
  "Koleksi Dr Pinguin",
  "Dr Pinguin",
  "koleksidrpinguin",
  "Bokep Dr Pinguin",
];

function websiteNode() {
  return {
    "@type": "WebSite",
    "@id": `${HOME_CANONICAL}#website`,
    name: BRAND_NAME,
    alternateName: BRAND_ALT_NAMES,
    url: HOME_CANONICAL,
    inLanguage: "id",
    description: HOME_DESCRIPTION,
    publisher: { "@id": `${HOME_CANONICAL}#organization` },
    potentialAction: {
      "@type": "SearchAction",
      target: `${SITE_ORIGIN}/?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };
}

function organizationNode() {
  return {
    "@type": "Organization",
    "@id": `${HOME_CANONICAL}#organization`,
    name: BRAND_NAME,
    alternateName: BRAND_ALT_NAMES,
    url: HOME_CANONICAL,
    logo: {
      "@type": "ImageObject",
      url: SITE_LOGO,
      width: 512,
      height: 512,
    },
    email: "dmca@koleksidrpinguin.com",
    foundingLocation: "Indonesia",
  };
}

/** BreadcrumbList untuk halaman non-watch (kategori, tentang). */
export function breadcrumbJsonLd(items: Array<{ name: string; url: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: it.url })),
  };
}

/** CollectionPage untuk halaman kategori, terhubung ke WebSite brand. */
/**
 * CollectionPage for category / landing pages. With `items` (the videos rendered on this page) it
 * also carries mainEntity ItemList -> /watch URLs, so Google sees which videos the list page holds.
 * `startPosition` keeps ListItem positions continuous across /halaman/N pages.
 */
export function collectionPageJsonLd(input: {
  name: string;
  url: string;
  description: string;
  items?: ReadonlyArray<{ id: string; title?: string | null }>;
  startPosition?: number;
  /** Page language (/ms, /kategori = id, /en). ItemList links stay on the same language. Default "id". */
  language?: PublicLanguage;
}) {
  const items = (input.items || []).filter((v) => v && typeof v.id === "string" && v.id).slice(0, 48);
  const start = Math.max(1, Math.floor(input.startPosition || 1));
  const language = input.language ?? "id";
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: input.name,
    url: input.url,
    description: input.description,
    inLanguage: language,
    isPartOf: { "@id": `${HOME_CANONICAL}#website` },
    publisher: { "@id": `${HOME_CANONICAL}#organization` },
    ...(items.length
      ? {
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: items.length,
            itemListElement: items.map((v, i) => ({
              "@type": "ListItem",
              position: start + i,
              url: SITE_ORIGIN + localizedPath(watchPath(v.id, v.title), language),
              ...(v.title ? { name: String(v.title).slice(0, 110) } : {}),
            })),
          },
        }
      : {}),
  };
}

/** Video cards from a catalog loader response (category / landing), or [] for anything else. */
export function loaderItems(loaderData: unknown): Array<{ id: string; title?: string | null }> {
  const ld = loaderData as { ok?: boolean; items?: unknown } | undefined;
  if (!ld || !ld.ok || !Array.isArray(ld.items)) return [];
  return (ld.items as Array<{ id?: unknown; title?: unknown }>)
    .filter((v) => v && typeof v.id === "string" && v.id)
    // Owner decision 2026-11-20: "Andini Permata" titles stay out of every SEO surface.
    .filter((v) => !/andini\s*permata/i.test(typeof v.title === "string" ? v.title : ""))
    .map((v) => ({
      id: v.id as string,
      // Card titles often end in " - koleksidrpinguin.com"; the list item name is just the video.
      title: typeof v.title === "string" ? v.title.replace(/\s*[-–|]\s*koleksidrpinguin\.com\s*$/i, "").trim() || null : null,
    }));
}

export const ABOUT_TITLE = `Tentang ${SITE_NAME} - Situs Resmi koleksidrpinguin.com`;
export const ABOUT_DESCRIPTION =
  "Tentang Koleksi Dr. Pinguin (Dr. Pinguin, M.S.B.): situs resmi koleksidrpinguin.com, katalog video dewasa 18+ yang dikurasi sendiri. Cara mengenali situs asli dan kontak.";

export function websiteJsonLd() {
  return { "@context": "https://schema.org", ...websiteNode() };
}

export function organizationJsonLd() {
  return { "@context": "https://schema.org", ...organizationNode() };
}

/** Satu blok JSON-LD beranda (WebSite + Organization). Hanya dipasang di beranda, bukan di root. */
export function homeJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [websiteNode(), organizationNode()],
  };
}

/**
 * SEO title for watch pages whose stored title says nothing to a searcher: bot placeholders
 * ("Koleksi Dr. Pinguin Bokep 18") and bare "videy"/"video N" names. Meaningful titles in
 * any script keep their original wording. The
 * visible H1/card title and the data files keep the stored title. Deterministic per video id, so
 * every page gets a stable, (practically) unique title. No minor-related words, ever.
 */
const WEAK_TITLE_RES = [
  /^(?:koleksi\s+)?dr\.?\s*pinguin(?:\s+bokep)?\s*#?\d*$/i,
  /^(?:drpinguin\s+)?videy(?:\s+koleksidrpinguin(?:\.com)?)?\s*#?\d*$/i,
  /^(?:video|vid|bokep|untitled|tanpa\s+judul)\s*#?\d*$/i,
  /^[\w-]{0,3}$/,
];

export function isWeakVideoTitle(raw?: string | null): boolean {
  const t = withoutDomainSuffix(cleanDisplayTitle(raw)).trim();
  if (!t || t === "Video") return true;
  return WEAK_TITLE_RES.some((re) => re.test(t)) || !/[\p{L}\p{N}]/u.test(t);
}

function generatedPhrases(category?: string | null): string[] {
  const key = (category || "").trim().toLowerCase();
  if (key === "videy") return ["Video Viral Videy Terbaru", "Bokep Videy Viral Terbaru", "Video Videy Indo Viral"];
  if (!key || key === "bokep" || key === "lainnya") {
    return ["Bokep Indo Viral Terbaru", "Video Bokep Indo Terbaru", "Bokep Indo Hot Viral", "Koleksi Bokep Indo Terbaru"];
  }
  const label = safeSeoLabel(category);
  return [`Bokep ${label} Terbaru`, `Video Bokep ${label} Viral`, `Bokep ${label} Indo Terbaru`];
}

export type GeneratedVideoSeo = { title: string; ogTitle: string; description: string };

export function generatedVideoSeo(item: { id?: string | null; title: string; category?: string | null }): GeneratedVideoSeo | null {
  if (!isWeakVideoTitle(item.title)) return null;
  const id = String(item.id || item.title || "");
  const phrases = generatedPhrases(item.category);
  const phrase = phrases[stablePick(`${id}|p`, phrases.length)]!;
  const n = 100 + stablePick(`${id}|n`, 9900);
  const ogTitle = `${phrase} #${n}`;
  const title = `${ogTitle} | ${SITE_NAME}`;
  const leads = [
    `Nonton ${phrase} #${n} gratis di HP, langsung putar tanpa daftar.`,
    `${phrase} #${n}: streaming lancar di HP maupun desktop, tanpa ribet.`,
    `Tonton ${phrase} #${n}, update koleksi tiap hari di ${SITE_NAME}.`,
  ];
  const closes = ["Khusus penonton 18+.", "Hanya untuk usia 18 tahun ke atas.", "Konten dewasa, 18+ saja."];
  const description = clipAtWord(
    `${leads[stablePick(`${id}|l`, leads.length)]} Pilihan terbaru dari ${SITE_NAME}. ${closes[stablePick(`${id}|c`, closes.length)]}`,
    158,
  );
  return { title, ogTitle, description };
}
