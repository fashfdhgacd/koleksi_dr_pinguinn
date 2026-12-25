/**
 * Human-sounding watch synopses (ID / MS / EN), from the 18 approved templates.
 *
 * One template per video, chosen deterministically from a stable hash of the video id, among the
 * templates whose placeholders are really available for that video:
 *   #1-2 need a real duration; #3 needs a real duration AND a real date;
 *   #4-5 work without duration/date; #6 needs a real date (no duration).
 * Nothing is invented: a missing duration or date simply removes the templates that need it.
 * Plain text only (no links), so synopses never carry /cari/ links.
 *
 * Pure module (no imports) so the offline generator (scripts/generate-synopses.mjs) and the
 * watch page runtime share exactly the same text.
 */
export type SynopsisLanguage = "id" | "ms" | "en";

export const HUMAN_SYNOPSIS_TEMPLATES: Record<SynopsisLanguage, readonly string[]> = {
  id: [
    "“{title}” hadir di kategori {category} dengan durasi {duration}. Langsung putar di sini kalau lagi cari tontonan tanpa ribet.",
    "Berjalan selama {duration}, “{title}” masuk jajaran koleksi {category}. Tinggal klik play buat langsung nonton dari HP.",
    "Dirilis di arsip pada {date}, “{title}” siap ditonton di kategori {category} dengan durasi {duration}.",
    "Masuk di rak {category}, “{title}” bisa langsung kamu tonton di sini. Praktis dan nyaman dibuka dari layar HP.",
    "Lagi pengin lihat koleksi {category}? “{title}” sudah tersedia di halaman ini dan siap diputar kapan saja.",
    "Salah satu pilihan di kategori {category}, “{title}” ditambahkan ke katalog pada {date}. Tinggal tekan putar untuk mulai menonton.",
  ],
  ms: [
    "“{title}” tersenarai dalam kategori {category} dengan tempoh tontonan {duration}. Terus tekan main untuk tonton dengan selesa di telefon.",
    "Dengan durasi {duration}, “{title}” menjadi antara pilihan dalam koleksi {category}. Sedia dimainkan terus di halaman ini.",
    "Dimuat naik ke arkib pada {date}, “{title}” hadir dalam kategori {category} sepanjang {duration}.",
    "Kalau sedang cari koleksi {category}, “{title}” sudah sedia untuk ditonton di sini. Ringkas, terus main tanpa banyak langkah.",
    "Tersimpan dalam bahagian {category}, “{title}” boleh dimainkan bila-bila masa terus dari skrin telefon anda.",
    "Antara tontonan dalam kategori {category}, “{title}” mula tersenarai pada {date}. Klik main sahaja untuk bermula.",
  ],
  en: [
    "“{title}” runs {duration} in the {category} section. Hit play to stream it right from your phone.",
    "Clocking in at {duration}, “{title}” is queued up under {category}. No extra steps, just tap and watch.",
    "Added on {date}, “{title}” brings {duration} of {category} footage ready to stream on this page.",
    "Filed under {category}, “{title}” is ready to play right here. Quick to load and easy to watch on mobile.",
    "In the mood for {category}? “{title}” is up now and plays straight from this page.",
    "One of the picks in {category}, “{title}” joined the catalog on {date}. Tap play whenever you're ready.",
  ],
};

/** FNV-1a 32-bit, stable across runs and runtimes. */
export function synopsisHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 0-based indexes of templates usable with the available facts. */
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

export type HumanSynopsisInput = {
  id: string;
  title: string;
  category?: string | null;
  duration?: number | null;
  date?: string | number | null;
};

/**
 * Human synopsis for one video in one language, or "" when title or category is missing
 * (every template names both).
 */
export function humanSynopsis(input: HumanSynopsisInput, language: SynopsisLanguage): string {
  const title = String(input.title || "")
    .replace(/\s+/g, " ")
    .trim();
  const category = String(input.category || "")
    .replace(/\s+/g, " ")
    .trim();
  const id = String(input.id || "").trim();
  if (!title || !category || !id) return "";
  const lang: SynopsisLanguage = language === "ms" || language === "en" ? language : "id";
  const duration = synopsisDuration(input.duration, lang);
  const date = synopsisDate(input.date, lang);
  const index = synopsisTemplateIndex(id, Boolean(duration), Boolean(date));
  const text = HUMAN_SYNOPSIS_TEMPLATES[lang][index]!.replaceAll("{title}", () => title)
    .replaceAll("{category}", () => category)
    .replaceAll("{duration}", () => duration)
    .replaceAll("{date}", () => date);
  return /\{(?:title|category|duration|date)\}/.test(text) ? "" : text;
}

/**
 * Category name used inside a synopsis. Brand-style labels ("drpinguin videy",
 * "Koleksi Dr. Pinguin Bokep") become the plain names the SEO copy already uses.
 */
export function synopsisCategoryLabel(label?: string | null): string {
  const t = String(label || "")
    .replace(/\s+/g, " ")
    .trim();
  const key = t.toLowerCase();
  if (key === "videy" || key === "drpinguin videy") return "Videy";
  if (!key || key === "bokep" || key === "lainnya" || key === "indo" || /pinguin|penguin/i.test(t))
    return "Indo";
  return t;
}
