/**
 * Metadata and route helpers for programmatic Duration and Monthly Best-Of hubs (/ms & /en).
 * Pure module with zero runtime dependencies so tests, routes, and sitemap share one source of truth.
 */
export type DurationHubKey = "long" | "short";

export type DurationHubMeta = {
  key: DurationHubKey;
  msSlug: "panjang" | "ringkas";
  enSlug: "long-videos" | "short-clips";
  msPath: string;
  enPath: string;
  minSec: number;
  maxSec: number;
  copy: {
    ms: { title: string; h1: string; description: string; intro: string };
    id: { title: string; h1: string; description: string; intro: string };
    en: { title: string; h1: string; description: string; intro: string };
  };
};

export const DURATION_HUBS: Record<DurationHubKey, DurationHubMeta> = {
  long: {
    key: "long",
    msSlug: "panjang",
    enSlug: "long-videos",
    msPath: "/ms/durasi/panjang",
    enPath: "/en/duration/long-videos",
    minSec: 900, // >= 15 min
    maxSec: Number.POSITIVE_INFINITY,
    copy: {
      ms: {
        title: "Video Durasi Panjang 15+ Minit | Dr. Pinguin",
        h1: "Video Durasi Panjang (15+ Minit)",
        description: "Koleksi video dewasa Melayu, Indonesia dan Asia berdurasi panjang 15 minit ke atas. Strim terus tanpa daftar di koleksidrpinguin.com. 18+.",
        intro: "Pilihan rakaman penuh berdurasi 15 minit ke atas untuk tontonan santai yang lebih puas tanpa terpotong singkat. Dikemas kini secara automatik daripada katalog terkini.",
      },
      id: {
        title: "Video Durasi Panjang 15+ Menit | Dr. Pinguin",
        h1: "Video Durasi Panjang (15+ Menit)",
        description: "Kumpulan video dewasa Indo, Melayu, dan Asia berdurasi panjang 15 menit ke atas. Langsung putar di browser tanpa daftar. Khusus 18+.",
        intro: "Deretan rekaman berdurasi 15 menit ke atas bagi kamu yang mencari tontonan panjang dan utuh dalam satu halaman. Diperbarui otomatis mengikuti katalog terbaru.",
      },
      en: {
        title: "Long Full-Length Asian & Malay Videos (15+ Min) | Dr. Pinguin",
        h1: "Long Full-Length Videos (15+ Minutes)",
        description: "Watch full-length 15+ minute Malay, Indonesian, and Asian adult videos streaming free in your browser. Updated automatically. 18+ only.",
        intro: "Extended cuts running 15 minutes and longer, curated automatically from our highest-rated Malay, Indonesian, and Asian catalog uploads for an unhurried watch.",
      },
    },
  },
  short: {
    key: "short",
    msSlug: "ringkas",
    enSlug: "short-clips",
    msPath: "/ms/durasi/ringkas",
    enPath: "/en/duration/short-clips",
    minSec: 1,
    maxSec: 180, // <= 3 min
    copy: {
      ms: {
        title: "Klip Video Ringkas Bawah 3 Minit | Dr. Pinguin",
        h1: "Klip Ringkas (Bawah 3 Minit)",
        description: "Klip video dewasa Melayu, Indonesia dan Videy berdurasi ringkas bawah 3 minit. Terus main di telefon tanpa daftar. 18+.",
        intro: "Klip pendek bawah 3 minit yang padat dan terus kepada momen utama—sesuai untuk tontonan pantas dari skrin telefon.",
      },
      id: {
        title: "Klip Video Singkat Bawah 3 Menit | Dr. Pinguin",
        h1: "Klip Singkat (Bawah 3 Menit)",
        description: "Kumpulan klip video dewasa Indo, Melayu, dan Videy berdurasi singkat bawah 3 menit. Langsung putar di HP tanpa ribet. 18+.",
        intro: "Pilihan klip pendek bawah 3 menit yang langsung menuju adegan inti—praktis buat selingan cepat lewat browser HP.",
      },
      en: {
        title: "Short Malay & Asian Clips (Under 3 Min) | Dr. Pinguin",
        h1: "Short Clips (Under 3 Minutes)",
        description: "Quick under-3-minute Malay, Indonesian, and Asian adult clips ready to stream on mobile with no sign-up. Updated daily. 18+ only.",
        intro: "Punchy clips under three minutes that get straight to the highlight—ideal for quick mobile streaming with zero filler.",
      },
    },
  },
};

export function findDurationHubByMsSlug(slug: string): DurationHubMeta | null {
  const s = String(slug || "").trim().toLowerCase();
  if (s === "panjang") return DURATION_HUBS.long;
  if (s === "ringkas") return DURATION_HUBS.short;
  return null;
}

export function findDurationHubByEnSlug(slug: string): DurationHubMeta | null {
  const s = String(slug || "").trim().toLowerCase();
  if (s === "long-videos") return DURATION_HUBS.long;
  if (s === "short-clips") return DURATION_HUBS.short;
  return null;
}

/** Return [currentYYYYMM, prevYYYYMM] in Asia/Jakarta (UTC+7), rolling automatically on the 1st. */
export function rollingHubMonths(now = new Date()): [string, string] {
  const wib = new Date(now.getTime() + 7 * 3600_000);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth() + 1;
  const cur = `${y}-${String(m).padStart(2, "0")}`;
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const prev = `${py}-${String(pm).padStart(2, "0")}`;
  return [cur, prev];
}

export function isValidHubMonth(raw: string, now = new Date()): boolean {
  const s = String(raw || "").trim();
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 2025) return false;
  const [cur] = rollingHubMonths(now);
  const [cy, cm] = cur.split("-").map(Number);
  return year < cy! || (year === cy! && month <= cm!);
}

export function formatHubMonthLabel(ym: string, lang: "ms" | "id" | "en"): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym);
  if (!m) return ym;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15));
  const loc = lang === "en" ? "en-GB" : lang === "ms" ? "ms-MY" : "id-ID";
  try {
    return new Intl.DateTimeFormat(loc, { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
  } catch {
    return ym;
  }
}

export function monthlyHubCopy(ym: string, lang: "ms" | "id" | "en"): {
  title: string;
  h1: string;
  description: string;
  intro: string;
} {
  const label = formatHubMonthLabel(ym, lang);
  if (lang === "en") {
    return {
      title: `Top 50 Best Malay & Asian Videos – ${label} | Dr. Pinguin`,
      h1: `Top 50 Best Videos – ${label}`,
      description: `Top 50 most-watched Malay, Indonesian, and Asian adult videos for ${label}. Updated automatically on koleksidrpinguin.com. 18+ only.`,
      intro: `Our automatically ranked Top 50 most-watched picks for ${label}, spanning Malay, Indonesian, JAV, and AI Drama uploads ready to stream in your browser.`,
    };
  }
  if (lang === "ms") {
    return {
      title: `Top 50 Video Terbaik ${label} | Dr. Pinguin`,
      h1: `Top 50 Video Terbaik – ${label}`,
      description: `Senarai Top 50 video dewasa Melayu, Indonesia dan Asia paling banyak ditonton bagi ${label}. Dikemas kini secara automatik. 18+.`,
      intro: `Himpuannya disusun secara automatik mengikut tontonan tertinggi bagi ${label}, merangkumi pilihan Melayu, Indonesia, Videy, JAV dan AI Drama.`,
    };
  }
  return {
    title: `Top 50 Video Terbaik ${label} | Dr. Pinguin`,
    h1: `Top 50 Video Terbaik – ${label}`,
    description: `Daftar Top 50 video dewasa Indo, Melayu, dan Asia paling banyak ditonton selama ${label}. Diperbarui otomatis di koleksidrpinguin.com. 18+.`,
    intro: `Peringkat otomatis 50 video paling ramai ditonton pada ${label}, mencakup koleksi Indo, Melayu, Videy, JAV, dan AI Drama yang siap putar langsung.`,
  };
}
