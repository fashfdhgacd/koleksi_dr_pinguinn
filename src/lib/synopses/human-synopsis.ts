/**
 * Natural, human-sounding 1-paragraph watch synopses (ID / MS / EN).
 *
 * Every video gets a unique, casual 3-4 sentence paragraph (~45-75 words) built
 * deterministically from its real facts (title, category, duration, upload date,
 * optional tags/source) using independent FNV-1a hash salts for opening, middle
 * context, topical/pacing nuance, and closing note.
 *
 * Rules:
 * - Never invents facts: missing duration or date simply picks phrasing that fits.
 * - Plain text only (no HTML, no links, no /cari/ paths).
 * - Hard-filters banned names (e.g. "Andini Permata").
 * - Pure module (no imports) so offline scripts and Worker SSR share exact text.
 */
export type SynopsisLanguage = "id" | "ms" | "en";

const BANNED_NAME_RE = /andini[\W_]*permata/gi;

function sanitizeText(raw: unknown): string {
  return String(raw || "")
    .replace(BANNED_NAME_RE, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Legacy export kept for compatibility with existing callers/tests. */
export const HUMAN_SYNOPSIS_TEMPLATES: Record<SynopsisLanguage, readonly string[]> = {
  id: [
    "“{title}” hadir di rak {category} dengan durasi {duration}.",
    "Berjalan selama {duration}, “{title}” menjadi salah satu tontonan di kategori {category}.",
    "Masuk arsip pada {date}, “{title}” melengkapi deretan {category} sepanjang {duration}.",
    "Di sudut koleksi {category}, “{title}” menawarkan sajian yang langsung bisa dinikmati.",
    "Kalau sedang menjelajahi kategori {category}, “{title}” layak masuk daftar putar kamu.",
    "Ditambahkan ke katalog pada {date}, “{title}” meramaikan pilihan di rak {category}.",
  ],
  ms: [
    "“{title}” hadir di bahagian {category} dengan tempoh {duration}.",
    "Berlangsung selama {duration}, “{title}” menjadi antara pilihan menarik di kategori {category}.",
    "Mula tersenarai pada {date}, “{title}” melengkapkan arkib {category} sepanjang {duration}.",
    "Di ruangan {category}, “{title}” menawarkan tontonan santai yang sedia dimainkan.",
    "Kalau sedang mencari pilihan di kategori {category}, “{title}” antara yang sesuai dicuba.",
    "Dimuat naik ke katalog pada {date}, “{title}” menambah warna pada koleksi {category}.",
  ],
  en: [
    "“{title}” lands in the {category} section with a {duration} runtime.",
    "Running {duration}, “{title}” stands out among the recent picks under {category}.",
    "Added to the archive on {date}, “{title}” brings {duration} of {category} footage.",
    "Tucked inside the {category} shelf, “{title}” is ready whenever you want a straightforward watch.",
    "If you are browsing {category} tonight, “{title}” is an easy pick to cue up next.",
    "Joining the catalog on {date}, “{title}” rounds out the current {category} lineup.",
  ],
};

/** FNV-1a 32-bit, stable across runs and runtimes. */
export function synopsisHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

function pick<T>(seed: string, list: readonly T[]): T {
  let h = synopsisHash(seed);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return list[(h >>> 0) % list.length]!;
}

/** 0-based indexes of legacy templates usable with the available facts. */
export function eligibleSynopsisTemplates(hasDuration: boolean, hasDate: boolean): number[] {
  const out: number[] = [];
  if (hasDuration) out.push(0, 1);
  if (hasDuration && hasDate) out.push(2);
  out.push(3, 4);
  if (hasDate) out.push(5);
  return out;
}

export function synopsisTemplateIndex(id: string, hasDuration: boolean, hasDate: boolean): number {
  const eligible = eligibleSynopsisTemplates(hasDuration, hasDate);
  return eligible[synopsisHash(String(id) + "|synopsis") % eligible.length]!;
}

const UNITS: Record<SynopsisLanguage, [string, string, string]> = {
  id: ["jam", "menit", "detik"],
  ms: ["jam", "minit", "saat"],
  en: ["hour", "minute", "second"],
};

/** Spoken duration ("13 menit 10 detik", "13 minit 10 saat", "13 minutes 10 seconds"), "" if not real. */
export function synopsisDuration(seconds: unknown, language: SynopsisLanguage): string {
  const total = typeof seconds === "number" ? Math.floor(seconds) : NaN;
  if (!Number.isFinite(total) || total <= 0) return "";
  const parts = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const units = UNITS[language];
  return parts
    .map((n, i) => (n ? n + " " + units[i] + (language === "en" && n !== 1 ? "s" : "") : ""))
    .filter(Boolean)
    .join(" ");
}

function toMs(raw: unknown): number | undefined {
  if (raw == null || raw === "") return undefined;
  let ms: number;
  if (typeof raw === "number") ms = raw < 1e12 ? raw * 1000 : raw;
  else if (typeof raw === "string") {
    const s = raw.trim();
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      ms = n < 1e12 ? n * 1000 : n;
    } else if (/^\d{4}-\d\d-\d\d$/.test(s)) ms = Date.parse(s + "T00:00:00Z");
    else ms = Date.parse(s);
  } else return undefined;
  if (!Number.isFinite(ms) || ms <= 0 || ms > Date.now() + 86400000) return undefined;
  return ms;
}

const DATE_LOCALE: Record<SynopsisLanguage, string> = { id: "id-ID", ms: "ms-MY", en: "en-GB" };

/** Long date in the page language ("20 Oktober 2026", "20 October 2026"), "" if no real date. */
export function synopsisDate(raw: unknown, language: SynopsisLanguage): string {
  const ms = toMs(raw);
  if (ms === undefined) return "";
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE[language], {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Asia/Jakarta",
    }).format(new Date(ms));
  } catch {
    return "";
  }
}

type DurationBucket = "short" | "mid" | "long" | "extended" | "unknown";

function durationBucket(seconds: unknown): DurationBucket {
  const n = typeof seconds === "number" ? Math.floor(seconds) : NaN;
  if (!Number.isFinite(n) || n <= 0) return "unknown";
  if (n < 180) return "short";
  if (n < 720) return "mid";
  if (n < 1800) return "long";
  return "extended";
}

const GENERIC_WORDS = new Set([
  "koleksi", "collection", "collections", "videy", "bokep", "bokepnya", "indo", "indonesia", "indonesian",
  "video", "videos", "vidio", "clip", "clips", "klip", "vid", "vids",
  "arsip", "archive", "katalog", "catalog", "dr", "pinguin", "penguin", "koleksidrpinguin", "com", "www",
  "link", "links", "viral", "terbaru", "terkini", "baru", "hari", "ini", "lagi", "rame", "ramai",
  "update", "updates", "harian", "daily", "new", "content", "nomor", "nomer", "no", "number",
  "part", "full", "hd", "mp4", "download", "nonton", "streaming", "online", "gratis",
]);

function stripTitleNoise(title: string): string {
  return sanitizeText(title)
    .replace(/\s*[-–—|·:]?\s*(?:https?:\/\/)?(?:www\.)?koleksidrpinguin\.(?:com|site)\/?\s*$/i, "")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True for numbered / placeholder titles that say nothing about the clip itself, e.g.
 * "Koleksi Videy #6072", "Bokep Videy Indo 99", "Video 1234", "Clip #12", "new update",
 * or a bare id. Titles with real descriptive words (even next to "Episode 3") are false.
 */
export function isGenericCatalogTitle(title: string): boolean {
  const t = stripTitleNoise(title).toLowerCase();
  if (!t) return true;
  if (/^[\s#\d.\-–—()[\]]+$/.test(t)) return true;
  // Bare upload ids such as "dY1pTIPu1" or "vid_8f3k2": one token mixing letters and digits.
  if (!/\s/.test(t) && /^[a-z0-9_-]{6,20}$/.test(t) && /\d/.test(t) && /[a-z]/.test(t) && !/^[a-z]{2,6}-?\d{2,5}$/.test(t))
    return true;
  // Titles written in another script (Chinese, Japanese, ...) are descriptive even without Latin words.
  if (/[^\u0000-\u024f\s\d\p{P}\p{S}]/u.test(t)) return false;
  const words = t
    .replace(/\bvid\d+\b/g, " ")
    .replace(/[\d#]+/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return true;
  // "Video pmIcj0KFq1ph": placeholder word plus a bare upload id.
  const idLike = (w: string) =>
    w.length >= 6 && /\d/.test(w) && /[a-z]/i.test(w) && !/^[a-z]{2,6}-?\d{2,5}$/i.test(w);
  const rawWords = t.split(/\s+/);
  if (rawWords.some(idLike) && rawWords.every((w) => idLike(w) || GENERIC_WORDS.has(w.replace(/[^a-z]/g, "")))) return true;
  return words.every((w) => GENERIC_WORDS.has(w));
}

/** Archive number inside a generic title ("Koleksi Videy #6072" -> "6072"), "" if none. */
function catalogNumber(title: string): string {
  const t = stripTitleNoise(title);
  const m = t.match(/#\s*(\d{1,6})/) || t.match(/(?:^|\s)(\d{1,6})(?!.*\d)/);
  return m ? m[1]! : "";
}

type Ctx = {
  title: string;
  category: string;
  duration: string;
  date: string;
  bucket: DurationBucket;
  num: string;
};

type Line = (c: Ctx) => string;

const GENERIC_OPEN: Record<SynopsisLanguage, readonly Line[]> = {
  id: [
    (c) =>
      c.num
        ? "Klip " + c.category + " nomor " + c.num + " ini masuk di update harian tanpa judul panjang, tapi langsung bisa diputar begitu halaman dibuka."
        : "Klip " + c.category + " ini masuk di update harian tanpa judul panjang, tapi langsung bisa diputar begitu halaman dibuka.",
    (c) =>
      c.num
        ? "Ini salah satu unggahan " + c.category + " yang judulnya cuma nomor arsip, yaitu " + c.num + ", jadi nggak ada keterangan panjang soal isinya."
        : "Ini salah satu unggahan " + c.category + " yang judulnya cuma penanda arsip, jadi nggak ada keterangan panjang soal isinya.",
    (c) =>
      c.num
        ? "Halaman ini buat klip " + c.category + " nomor " + c.num + " dari arsip harian."
        : "Halaman ini buat salah satu klip " + c.category + " dari arsip harian.",
    (c) =>
      c.num
        ? c.category + " nomor " + c.num + " ini namanya dibuat otomatis waktu diunggah, jadi judulnya memang cuma nomor."
        : "Unggahan " + c.category + " ini namanya dibuat otomatis waktu diunggah, jadi judulnya memang cuma penanda.",
    (c) =>
      c.num
        ? "Buat yang lagi buka-buka arsip " + c.category + ", ini klip nomor " + c.num + " yang bisa langsung ditonton di halaman ini."
        : "Buat yang lagi buka-buka arsip " + c.category + ", ini salah satu klip yang bisa langsung ditonton di halaman ini.",
  ],
  ms: [
    (c) =>
      c.num
        ? "Klip " + c.category + " nombor " + c.num + " ini masuk dalam kemas kini harian tanpa tajuk panjang, tetapi boleh dimainkan terus sebaik sahaja halaman dibuka."
        : "Klip " + c.category + " ini masuk dalam kemas kini harian tanpa tajuk panjang, tetapi boleh dimainkan terus sebaik sahaja halaman dibuka.",
    (c) =>
      c.num
        ? "Ini antara muat naik " + c.category + " yang tajuknya cuma nombor arkib, iaitu " + c.num + ", jadi tiada keterangan panjang tentang isinya."
        : "Ini antara muat naik " + c.category + " yang tajuknya cuma penanda arkib, jadi tiada keterangan panjang tentang isinya.",
    (c) =>
      c.num
        ? "Halaman ini untuk klip " + c.category + " nombor " + c.num + " daripada arkib harian."
        : "Halaman ini untuk salah satu klip " + c.category + " daripada arkib harian.",
    (c) =>
      c.num
        ? c.category + " nombor " + c.num + " ini diberi nama secara automatik semasa dimuat naik, jadi tajuknya memang cuma nombor."
        : "Muat naik " + c.category + " ini diberi nama secara automatik, jadi tajuknya memang cuma penanda.",
    (c) =>
      c.num
        ? "Untuk yang sedang membuka arkib " + c.category + ", ini klip nombor " + c.num + " yang boleh terus ditonton di halaman ini."
        : "Untuk yang sedang membuka arkib " + c.category + ", ini salah satu klip yang boleh terus ditonton di halaman ini.",
  ],
  en: [
    (c) =>
      c.num
        ? "This " + c.category + " clip, number " + c.num + ", went up in the daily update without a long title, but it plays as soon as the page opens."
        : "This " + c.category + " clip went up in the daily update without a long title, but it plays as soon as the page opens.",
    (c) =>
      c.num
        ? "This is one of the " + c.category + " uploads whose title is just an archive number, " + c.num + ", so there is no long description of what is in it."
        : "This is one of the " + c.category + " uploads whose title is just an archive label, so there is no long description of what is in it.",
    (c) =>
      c.num
        ? "This page is for " + c.category + " clip number " + c.num + " from the daily archive."
        : "This page is for one of the " + c.category + " clips from the daily archive.",
    (c) =>
      c.num
        ? c.category + " number " + c.num + " got its name automatically when it was uploaded, so the title is only a number."
        : "This " + c.category + " upload got its name automatically, so the title is only a label.",
    (c) =>
      c.num
        ? "If you are going through the " + c.category + " archive, this is clip number " + c.num + ", and you can watch it right here."
        : "If you are going through the " + c.category + " archive, this is one of the clips, and you can watch it right here.",
  ],
};

const TITLE_OPEN: Record<SynopsisLanguage, readonly Line[]> = {
  id: [
    (c) => "“" + c.title + "” ada di kategori " + c.category + " dan bisa langsung diputar dari halaman ini.",
    (c) => "Kalau kamu buka “" + c.title + "”, videonya sudah siap ditonton di kategori " + c.category + ".",
    (c) => "Video ini judulnya “" + c.title + "”, masuk kategori " + c.category + ".",
    (c) => "Di kategori " + c.category + " ada “" + c.title + "”, dan videonya bisa kamu putar langsung di sini.",
    (c) => "Buat yang nyari “" + c.title + "”, videonya ada di halaman ini, di kategori " + c.category + ".",
    (c) => "“" + c.title + "” salah satu video di kategori " + c.category + " yang bisa ditonton langsung tanpa pindah halaman.",
  ],
  ms: [
    (c) => "“" + c.title + "” ada dalam kategori " + c.category + " dan boleh dimainkan terus dari halaman ini.",
    (c) => "Kalau anda buka “" + c.title + "”, videonya sudah sedia ditonton dalam kategori " + c.category + ".",
    (c) => "Video ini bertajuk “" + c.title + "”, dalam kategori " + c.category + ".",
    (c) => "Dalam kategori " + c.category + " ada “" + c.title + "”, dan videonya boleh dimainkan terus di sini.",
    (c) => "Untuk yang mencari “" + c.title + "”, videonya ada di halaman ini, dalam kategori " + c.category + ".",
    (c) => "“" + c.title + "” antara video dalam kategori " + c.category + " yang boleh ditonton terus tanpa tukar halaman.",
  ],
  en: [
    (c) => "“" + c.title + "” is in the " + c.category + " category and plays right on this page.",
    (c) => "If you opened “" + c.title + "”, the video is ready to watch here under " + c.category + ".",
    (c) => "This video is titled “" + c.title + "” and sits in the " + c.category + " category.",
    (c) => "The " + c.category + " category has “" + c.title + "”, and you can play it right here.",
    (c) => "If you were looking for “" + c.title + "”, it is on this page, in the " + c.category + " category.",
    (c) => "“" + c.title + "” is one of the " + c.category + " videos you can watch here without leaving the page.",
  ],
};

const DETAIL: Record<SynopsisLanguage, Record<DurationBucket, readonly Line[]>> = {
  id: {
    short: [
      (c) => "Durasinya singkat, " + c.duration + ", jadi pas buat ditonton sebentar.",
      (c) => "Videonya pendek, sekitar " + c.duration + ", cocok kalau cuma punya waktu sebentar.",
    ],
    mid: [
      (c) => "Durasinya " + c.duration + ", masih enak ditonton sampai selesai sekali duduk.",
      (c) => "Panjangnya " + c.duration + ", nggak terlalu pendek dan nggak terlalu panjang.",
    ],
    long: [
      (c) => "Durasinya cukup panjang, " + c.duration + ", jadi lebih pas kalau lagi ada waktu.",
      (c) => "Panjang videonya " + c.duration + ", lumayan buat ditonton santai.",
    ],
    extended: [
      (c) => "Ini video panjang, durasinya " + c.duration + ".",
      (c) => "Durasinya panjang, " + c.duration + ", cocok kalau mau nonton yang lebih lama.",
    ],
    unknown: [
      (c) => (c.date ? "Video ini masuk katalog pada " + c.date + "." : "Videonya ada di kategori " + c.category + " bersama unggahan lain yang sejenis."),
      (c) => (c.date ? "Tanggal unggahnya " + c.date + "." : "Kalau mau lihat yang mirip, kategori " + c.category + " masih punya banyak pilihan lain."),
    ],
  },
  ms: {
    short: [
      (c) => "Tempohnya singkat, " + c.duration + ", jadi sesuai untuk ditonton sekejap.",
      (c) => "Videonya pendek, sekitar " + c.duration + ", sesuai kalau hanya ada masa sedikit.",
    ],
    mid: [
      (c) => "Tempohnya " + c.duration + ", masih selesa ditonton sampai habis dalam satu sesi.",
      (c) => "Panjangnya " + c.duration + ", tidak terlalu pendek dan tidak terlalu panjang.",
    ],
    long: [
      (c) => "Tempohnya agak panjang, " + c.duration + ", jadi lebih sesuai kalau ada masa lapang.",
      (c) => "Panjang videonya " + c.duration + ", sesuai untuk ditonton dengan santai.",
    ],
    extended: [
      (c) => "Ini video panjang, tempohnya " + c.duration + ".",
      (c) => "Tempohnya panjang, " + c.duration + ", sesuai kalau mahu tontonan yang lebih lama.",
    ],
    unknown: [
      (c) => (c.date ? "Video ini masuk katalog pada " + c.date + "." : "Videonya ada dalam kategori " + c.category + " bersama muat naik lain yang sejenis."),
      (c) => (c.date ? "Tarikh muat naiknya " + c.date + "." : "Kalau mahu lihat yang serupa, kategori " + c.category + " masih ada banyak pilihan lain."),
    ],
  },
  en: {
    short: [
      (c) => "It is a short one, " + c.duration + ", so it works if you only have a few minutes.",
      (c) => "The clip is short, about " + c.duration + ", which is handy when you do not have much time.",
    ],
    mid: [
      (c) => "It runs " + c.duration + ", a length that is easy to watch through in one sitting.",
      (c) => "The length is " + c.duration + ", not too short and not too long.",
    ],
    long: [
      (c) => "It is fairly long, " + c.duration + ", so it suits a moment when you have some time.",
      (c) => "The video runs " + c.duration + ", enough for a relaxed watch.",
    ],
    extended: [
      (c) => "This is a long video, " + c.duration + " in total.",
      (c) => "It runs long, " + c.duration + ", if you want something to stay with for a while.",
    ],
    unknown: [
      (c) => (c.date ? "It was added to the catalog on " + c.date + "." : "It sits in the " + c.category + " category with other similar uploads."),
      (c) => (c.date ? "The upload date is " + c.date + "." : "If you want something similar, the " + c.category + " category still has plenty of other picks."),
    ],
  },
};

const PLAY: Record<SynopsisLanguage, readonly Line[]> = {
  id: [
    () => "Bisa diputar langsung di HP atau komputer, tanpa daftar dan tanpa download.",
    () => "Putar saja di browser HP atau laptop, tidak perlu login dulu.",
    () => "Langsung jalan di halaman ini, baik dari HP maupun komputer, tanpa unduh file.",
    () => "Cocok buat yang lagi cari tontonan dari HP tanpa ribet daftar atau download dulu.",
  ],
  ms: [
    () => "Boleh dimainkan terus di telefon atau komputer, tanpa daftar dan tanpa muat turun.",
    () => "Mainkan sahaja dalam pelayar telefon atau komputer riba, tidak perlu log masuk dahulu.",
    () => "Terus berjalan di halaman ini, sama ada dari telefon atau komputer, tanpa muat turun fail.",
    () => "Sesuai untuk yang mencari tontonan dari telefon tanpa perlu daftar atau muat turun dahulu.",
  ],
  en: [
    () => "It plays right away on a phone or a computer, with no sign-up and no download.",
    () => "Just press play in your phone or laptop browser, no login needed.",
    () => "It runs on this page, on mobile or desktop, without downloading a file.",
    () => "Handy if you want to watch from your phone without signing up or downloading anything first.",
  ],
};

const RELATED: Record<SynopsisLanguage, readonly Line[]> = {
  id: [
    (c) => "Kalau sudah selesai dan masih mau lanjut, di bawah masih ada video " + c.category + " lainnya.",
    (c) => "Di bawah pemutar ada video lain dari kategori " + c.category + " kalau mau lanjut.",
    (c) => "Masih mau nonton lagi? Di bawah ada unggahan " + c.category + " lain.",
    (c) => "Setelah selesai, kamu bisa lanjut ke video " + c.category + " lain yang ada di bawah.",
  ],
  ms: [
    (c) => "Kalau sudah habis dan masih mahu sambung, di bawah masih ada video " + c.category + " yang lain.",
    (c) => "Di bawah pemain video ada video lain dari kategori " + c.category + " kalau mahu sambung.",
    (c) => "Masih mahu menonton lagi? Di bawah ada muat naik " + c.category + " yang lain.",
    (c) => "Selepas habis, anda boleh sambung ke video " + c.category + " lain yang ada di bawah.",
  ],
  en: [
    (c) => "When it ends and you want to keep going, there are more " + c.category + " videos below.",
    (c) => "Other videos from the " + c.category + " category are listed under the player if you want to continue.",
    (c) => "Want to watch more? There are other " + c.category + " uploads below.",
    (c) => "After it finishes, you can move on to another " + c.category + " video listed below.",
  ],
};

const FILL: Record<SynopsisLanguage, readonly Line[]> = {
  id: [
    () => "Halaman ini khusus untuk penonton dewasa 18 tahun ke atas.",
    (c) => "Semua video di kategori " + c.category + " di sini khusus untuk penonton 18+.",
  ],
  ms: [
    () => "Halaman ini khas untuk penonton dewasa 18 tahun ke atas.",
    (c) => "Semua video dalam kategori " + c.category + " di sini khas untuk penonton 18+.",
  ],
  en: [
    () => "This page is only for adult viewers aged 18 and over.",
    (c) => "Everything in the " + c.category + " category here is for viewers 18 and over.",
  ],
};

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export type HumanSynopsisInput = {
  id: string;
  title: string;
  category?: string | null;
  duration?: number | null;
  date?: string | number | null;
  tags?: readonly string[] | null;
  source?: string | null;
};

/**
 * Casual 1-paragraph admin-style synopsis (~45-75 words, 3-4 sentences) for one video
 * in one language, or "" when title, category, or id is missing.
 * Numbered/placeholder titles get honest archive wording instead of claims about the title.
 */
export function humanSynopsis(input: HumanSynopsisInput, language: SynopsisLanguage): string {
  const title = stripTitleNoise(sanitizeText(input.title));
  const category = sanitizeText(input.category);
  const id = String(input.id || "").trim();
  if (!title || !category || !id) return "";
  const lang: SynopsisLanguage = language === "ms" || language === "en" ? language : "id";
  const duration = synopsisDuration(input.duration, lang);
  const date = synopsisDate(input.date, lang);
  const bucket = durationBucket(input.duration);
  const generic = isGenericCatalogTitle(title);
  const ctx: Ctx = { title, category, duration, date, bucket, num: generic ? catalogNumber(title) : "" };

  const open = pick("open|" + lang + "|" + id, generic ? GENERIC_OPEN[lang] : TITLE_OPEN[lang])(ctx);
  const detail = pick("detail|" + lang + "|" + id, DETAIL[lang][bucket])(ctx);
  const play = pick("play|" + lang + "|" + id, PLAY[lang])(ctx);
  const related = pick("rel|" + lang + "|" + id, RELATED[lang])(ctx);

  // Vary sentence order a bit, but always start by saying which video this is.
  const order = synopsisHash("order|" + lang + "|" + id) % 3;
  const middle = order === 1 ? [play, detail] : [detail, play];
  const parts = order === 2 ? [open, ...middle.slice(0, 1), related, middle[1]!] : [open, ...middle, related];

  let text = sanitizeText(parts.join(" "));
  if (words(text) < 45) {
    const fill = pick("fill|" + lang + "|" + id, FILL[lang])(ctx);
    if (!text.includes(fill)) text = sanitizeText(text + " " + fill);
  }
  return /\{(?:title|category|duration|date)\}/.test(text) ? "" : text;
}

/**
 * Category name used inside a synopsis. Brand-style labels ("drpinguin videy",
 * "Koleksi Dr. Pinguin Bokep") become the plain names the SEO copy already uses.
 */
export function synopsisCategoryLabel(label?: string | null): string {
  const t = sanitizeText(label);
  const key = t.toLowerCase();
  if (key === "videy" || key === "drpinguin videy") return "Videy";
  if (!key || key === "bokep" || key === "lainnya" || key === "indo" || /pinguin|penguin/i.test(t))
    return "Indo";
  return t;
}
