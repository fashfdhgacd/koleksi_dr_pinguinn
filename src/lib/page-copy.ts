import { type PublicLanguage } from "./public-locale.ts";
import { translate } from "./public-ui.ts";

const sections: Record<string, [string, string]> = {
  kategori: ["Kategori video", "Video categories"], cari: ["Carian popular", "Popular searches"],
  genre: ["Genre video", "Video genres"], tentang: ["Tentang kami", "About us"], kontak: ["Hubungi kami", "Contact us"],
  privasi: ["Dasar privasi", "Privacy policy"], syarat: ["Terma penggunaan", "Terms of use"],
  laporan: ["Laporan ketelusan", "Transparency report"], teman: ["Rakan laman", "Partner sites"],
  kirim: ["Hantar video", "Submit a video"], dmca: ["Hak cipta dan permohonan penurunan", "Copyright and removal requests"],
  "2257": ["Pernyataan 2257", "2257 statement"],
};

/** The route's own head description for a watch page that is not the generic not-found text. */
function routeWatchDescription(original?: string | null): string {
  const text = String(original || "").trim();
  return text && !/^Koleksi bokep Indo Dr\. Pinguin\. Konten 18\+\.?$/.test(text) ? text : "";
}

/**
 * Malay and English copy for the two hub pages (/kategori, /cari). Without it those pages fall back to
 * "<section> — information and links on <brand>". GSC 12 Nov–11 Dec 2026: /ms/kategori, /en/kategori
 * and /kategori had 100+ impressions from MY/SG/US with no keyword in the snippet. Mirrors the
 * Indonesian hub titles, which already list the real categories.
 */
const hubCopy: Record<string, Record<"ms" | "en", { label: string; description: string }>> = {
  kategori: {
    ms: { label: "Kategori Video Melayu, Indo, Videy, JAV & AI", description: "Semua kategori Koleksi Dr. Pinguin di satu halaman: video Melayu Malaysia, Videy Indo, bokep Indo viral, jilbab, JAV, AI dan lain-lain. Pilih kategori, lalu tonton di telefon." },
    en: { label: "Video Categories: Indo, Malay, Videy, JAV & AI", description: "All Koleksi Dr. Pinguin categories on one page: Malay and Malaysian videos, Videy Indo, viral Indonesian, hijab, JAV, AI drama and more. Pick a category and watch on your phone." },
  },
  cari: {
    ms: { label: "Carian Popular Video Indo & Melayu 18+", description: "Senarai carian popular di Koleksi Dr. Pinguin: videy indo, STW, amatur, jilbab, threesome dan lain-lain. Pilih topik, lalu tonton percuma di telefon tanpa log masuk." },
    en: { label: "Popular Searches: Videy Indo, Amateur & Hijab Videos", description: "Popular searches on Koleksi Dr. Pinguin: Videy Indo, STW, amateur, hijab, threesome and more. Pick a topic and watch free on your phone, no login." },
  },
};

export function pageCopy(path: string, language: PublicLanguage, originalTitle: string, query?: string | null, originalDescription?: string | null) {
  if (path.startsWith("/en/") && language !== "en") {
    const label = collectionHeading(path.split("/")[2], language, originalTitle.split(" | ")[0]);
    return { label, title: label + " | " + (originalTitle.split(" | ").at(-1) || label), description: collectionIntro(label, language, path.split("/")[2]) };
  }
  if (language === "id" || /^\/en(?:\/|$)/.test(path)) return null;
  const ms = language === "ms";
  const [, section, slug] = path.split("/");
  const brand = originalTitle.split(" | ").at(-1) || "";
  const original = originalTitle.split(" | ")[0];
  let label = sections[section]?.[ms ? 0 : 1] || (ms ? "Video terkini" : "Latest videos");
  let description = ms ? "Terokai koleksi video terkini untuk penonton berumur 18 tahun ke atas." : "Explore the latest videos for viewers aged 18 and over.";
  if (section === "watch" || section === "v") {
    label = original;
    // The watch route already builds a per-video description in the page language (category, runtime,
    // source). Keep it instead of the same boilerplate sentence on every watch page.
    description = routeWatchDescription(originalDescription) || (ms ? `Tonton “${original}”. Lihat maklumat video dan pilihan tontonan berkaitan. Khas untuk dewasa.` : `Watch “${original}”. View video details and related titles. Adults only.`);
  } else if (query) {
    label = ms ? `Hasil carian untuk “${query}”` : `Search results for “${query}”`;
    description = label + ".";
  } else if (["kategori","genre","cari"].includes(section) && slug) {
    label = collectionLabel(slug, language);
    description = collectionBlurb(label, language);
  } else if (!slug && hubCopy[section]?.[language as "ms" | "en"]) {
    ({ label, description } = hubCopy[section][language as "ms" | "en"]);
  } else if (sections[section]) {
    description = ms ? `${label} — maklumat dan pautan di ${brand}.` : `${label} — information and links on ${brand}.`;
  }
  const page = /\/halaman\/(\d+)$/.exec(path)?.[1];
  if (page) {
    label += ms ? ` – Halaman ${page}` : ` – Page ${page}`;
    const listing = section === "kategori" || section === "genre" || section === "cari" || section === "halaman" || path.startsWith("/en/");
    if (listing) return { label, title: `${label} | Koleksi Dr. Pinguin`, description };
  }
  return { label, title: brand && brand !== label ? label + " | " + brand : label, description };
}

/** Category blurb. A label that already starts with "Koleksi" is not prefixed again. */
export function collectionBlurb(label: string, language: PublicLanguage): string {
  if (language === "ms") {
    const name = /^koleksi\b/i.test(label) ? label : `koleksi ${label}`;
    return `Terokai ${name} dan pilih video untuk ditonton. Untuk penonton 18 tahun ke atas.`;
  }
  return `Browse the ${label} collection and choose a video to watch. For viewers aged 18 and over.`;
}

const EN_CATEGORY_LABELS: Record<string, string> = {
  "ai-plus": "AI Drama",
  "ai-indo": "Indonesian AI Drama",
  videy: "Videy Indo",
  malaysia: "Malay Viral",
  amatir: "Asian Amateur",
  colmek: "Solo Masturbation",
  viral: "Indonesian Viral",
  jav: "Japanese JAV",
  hentai: "Hentai",
  tante: "Mature",
  istri: "Wife",
  selingkuh: "Affair",
  ojol: "Ojol",
  kosan: "Boarding House",
  percakapan: "Conversation",
  "crot-dalam": "Creampie",
  cantik: "Pretty Asian",
  "kamar-mandi": "Bathroom",
  chindo: "Chinese-Indonesian",
  "paling-ditonton": "Most Viewed",
  "paling-disukai": "Most Liked",
  bokep: "Indonesian",
  lainnya: "More Indonesian",
};

export function collectionLabel(slug: string, language: PublicLanguage) {
  if (language === "en" && EN_CATEGORY_LABELS[slug]) return EN_CATEGORY_LABELS[slug];
  const key = slug.replace(/-/g, " ");
  return translate(language, key[0]?.toUpperCase() + key.slice(1));
}

const collectionNames: Record<string, [string, string]> = {
  "indo-viral": [
    "Video tular Indonesia",
    "Video viral Indonesia"
  ],
  "indo-western": [
    "Pasangan Indonesia dan Barat",
    "Pasangan Indonesia dan Barat"
  ],
  "indonesian-tiktok": [
    "Video Indonesia gaya TikTok",
    "Video Indonesia bergaya TikTok"
  ],
  "indonesian-outdoor": [
    "Rakaman luar Indonesia",
    "Video luar ruangan Indonesia"
  ],
  "indonesian-bathroom": [
    "Video bilik mandi Indonesia",
    "Video kamar mandi Indonesia"
  ],
  "indonesian-couple": [
    "Pasangan Indonesia",
    "Pasangan Indonesia"
  ],
  "indonesian-ex": [
    "Bekas pasangan Indonesia",
    "Mantan pasangan Indonesia"
  ],
  "indonesian-neighbor": [
    "Kisah jiran Indonesia",
    "Kisah tetangga Indonesia"
  ],
  "indonesian-office": [
    "Video pejabat Indonesia",
    "Video kantor Indonesia"
  ],
  "indonesian-famous": [
    "Gaya pempengaruh Indonesia",
    "Gaya kreator Indonesia"
  ],
  "malaysian-hijab": [
    "Wanita bertudung Malaysia",
    "Wanita berhijab Malaysia"
  ],
  "indonesian-softcore-films": [
    "Filem dewasa Indonesia",
    "Film dewasa Indonesia"
  ],
  "indonesian-dirty-talk": [
    "Video Indonesia dengan dialog dewasa",
    "Video Indonesia dengan percakapan dewasa"
  ],
  "asian-ai": [
    "Video AI Asia",
    "Video AI Asia"
  ],
  "chinese-ai-drama": [
    "Drama AI Cina",
    "Drama AI Tiongkok"
  ],
  "awek-rempit-melayu": [
    "Bokep Awek Rempit dan Malay Rempit",
    "Bokep Awek Rempit dan Malay Rempit"
  ]
};

/**
 * Hand-written Malay / Indonesian intros for collection pages whose visitors search in Malay
 * (GSC 90 d MY/SG: "bokep malay rempit", "tudung mesum", "bokep percakapan"). Other collections keep
 * the short generic intro. English pages use the hand-written intro in en-landing.ts.
 */
const collectionIntros: Record<string, [string, string]> = {
  "awek-rempit-melayu": [
    "Kalau anda cari bokep awek rempit atau bokep Malay rempit, video yang tajuknya menyebut rempit ada di depan senarai ini. Selepas itu ada awek Melayu lain dan couple Melayu, termasuk yang main dalam kereta. Semua yang dipaparkan ialah dewasa 18+."
    ,
    "Kalau kamu mencari bokep awek rempit atau bokep Malay rempit, video yang judulnya menyebut rempit ada di depan daftar ini. Setelah itu ada awek Melayu lain dan couple Melayu, termasuk yang main di dalam mobil. Semua yang tampil sudah dewasa 18+."
  ],
  "malaysian-hijab": [
    "Video Melayu tudung dan bertudung, daripada awek tudung yang melancap hingga rakaman pasangan dewasa. Senarai ini hanya memuatkan tajuk yang memang bertudung atau berhijab, disusun ikut jumlah tontonan. Semua yang dipaparkan ialah dewasa 18+."
    ,
    "Video Melayu bertudung dan berhijab, dari awek tudung yang bermasturbasi sampai rekaman pasangan dewasa. Daftar ini hanya berisi judul yang memang bertudung atau berhijab, diurutkan dari jumlah tayangan. Semua yang tampil sudah dewasa 18+."
  ],
  "indonesian-dirty-talk": [
    "Video dengan percakapan yang jelas: pasangan dewasa terus berbual dan bersuara sepanjang rakaman. Kalau anda suka mendengar suara dan cakap yang jelas, mulakan dari senarai ini yang disusun ikut jumlah tontonan. Semua yang dipaparkan ialah dewasa 18+."
    ,
    "Video dengan percakapan yang jelas: pasangan dewasa terus mengobrol dan bersuara sepanjang rekaman. Kalau kamu suka mendengar suara dan obrolan yang jelas, mulai dari daftar ini yang diurutkan dari jumlah tayangan. Semua yang tampil sudah dewasa 18+."
  ],
};

export function collectionHeading(slug: string, language: PublicLanguage, original: string) {
  if (language === "en") return original;
  return collectionNames[slug]?.[language === "ms" ? 0 : 1] ?? original;
}

export function collectionIntro(label: string, language: PublicLanguage, slug?: string) {
  if (slug && language !== "en" && collectionIntros[slug]) return collectionIntros[slug][language === "ms" ? 0 : 1];
  return language === "ms" ? `Terokai koleksi ${label}. Pilih tajuk untuk melihat butiran dan menonton. Khas untuk dewasa.` :
    language === "id" ? `Jelajahi koleksi ${label}. Pilih judul untuk melihat detail dan menonton. Khusus dewasa.` :
    `Browse the ${label} collection. Choose a title to see details and watch. Adults only.`;
}
