/**
 * Justpaste.it post builder for the /pemilik panel.
 * Pure helpers: no network, no KV, no secrets. Used IDs are stored in the browser (localStorage).
 *
 * Links use the same UTM naming already recorded in owner analytics:
 * utm_source=justpaste&utm_medium=paste&utm_campaign=organic
 *
 * Justpaste guest/registered notes allow 40 images (Premium: 100). After the cap,
 * Justpaste stores src="!https://..." which browsers cannot load. We emit images
 * only for the first IMAGE_CAP videos, safely under that limit.
 */

export const SITE_ORIGIN = "https://koleksidrpinguin.com";
export const JUSTPASTE_ORIGIN = "https://justpaste.it/";
export const USED_STORAGE_KEY = "drp-justpaste-used-ids";
export const COUNTS = [50, 100, 150] as const;
export const DEFAULT_COUNT = 100;
/** Newest-first catalog window fetched for one post (enough to skip earlier batches). */
export const POOL_LIMIT = 2000;
export const USED_IDS_CAP = 5000;
/** Official free/registered cap on justpaste.it (Premium is 100). */
export const JUSTPASTE_IMAGE_LIMIT = 40;
/** Leave a little headroom under the official cap. */
export const IMAGE_CAP = 36;

export type JustpasteItem = { id: string; title: string; category?: string };

export type JustpasteCopy = {
  title: string;
  heading: string;
  intro: string;
  closing: string;
  thumbHeading: string;
  restHeading: string;
};

export function justpasteWatchUrl(id: string): string {
  const q = new URLSearchParams({
    utm_source: "justpaste",
    utm_medium: "paste",
    utm_campaign: "organic",
  });
  return `${SITE_ORIGIN}/watch/${encodeURIComponent(id)}?${q}`;
}

export function justpasteThumbUrl(id: string): string {
  return `${SITE_ORIGIN}/thumb/${encodeURIComponent(id)}`;
}

export function justpasteHomeUrl(): string {
  const q = new URLSearchParams({
    utm_source: "justpaste",
    utm_medium: "paste",
    utm_campaign: "organic",
  });
  return `${SITE_ORIGIN}/?${q}`;
}

/** "5 Desember 2026" in WIB, regardless of the machine timezone. */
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

/** Drop site-name suffixes so list items read as video titles, not watermarks. */
export function cleanTitle(value: string): string {
  let t = String(value || "").trim();
  t = t.replace(/\s*[-–—]\s*koleksidrpinguin\.com\s*$/i, "");
  t = t.replace(/\s*\((?:koleksi|collection)\s+dr\.?\s*pinguin[^)]*\)\s*$/i, "");
  t = t.replace(/\s*\(koleksi pencolikiawan\)\s*$/i, "");
  t = t.replace(/\s{2,}/g, " ").trim();
  return t || String(value || "").trim();
}

/** Titles used in hooks should not spotlight school/minor wording, even if a catalog row has it. */
const HOOK_SKIP = /\b(bocil|underage|\bsmp\b|anak\s+sd|anak\s+smp)\b/i;

export function hookTitles(items: JustpasteItem[], want = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const title = cleanTitle(it.title || "");
    const key = title.toLowerCase();
    if (!title || title.length < 8 || seen.has(key) || HOOK_SKIP.test(title)) continue;
    seen.add(key);
    out.push(title.length > 72 ? `${title.slice(0, 69).trim()}…` : title);
    if (out.length >= want) break;
  }
  while (out.length < want) out.push("judul baru");
  return out;
}

export function hookCategories(items: JustpasteItem[], want = 2): string[] {
  const counts = new Map<string, number>();
  for (const it of items) {
    const c = String(it.category || "").trim();
    if (!c) continue;
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, want)
    .map(([name]) => name);
}

type FillCtx = {
  n: string;
  date: string;
  title1: string;
  title2: string;
  title3: string;
  cat1: string;
  cat2: string;
};

function fill(template: string, ctx: FillCtx): string {
  return template.replace(/\{(n|date|title1|title2|title3|cat1|cat2)\}/g, (_, key: keyof FillCtx) => ctx[key]);
}

function mod(index: number, len: number): number {
  if (len <= 0) return 0;
  return ((index % len) + len) % len;
}

const TITLE_PATTERNS = [
  "Kumpulan {n} Bokep Indo Terbaru {date}",
  "Bokep Indo Viral dan JAV: {n} Judul Baru di Koleksi Dr. Pinguin",
  "Nonton {title1} dan {n} Bokep Lainnya",
  "Update {date}: {n} Bokep Indo, Videy, dan JAV",
  "{n} Bokep Terbaru Koleksi Dr. Pinguin — {title1}",
  "Bokep Indo Full: dari {title1} sampai {title2}",
  "Yang Baru di Koleksi Dr. Pinguin, {date} ({n} video)",
  "Kumpulan Bokep {cat1} dan {cat2} Terbaru {date}",
  "{n} Video Bokep Siap Ditonton di Koleksi Dr. Pinguin",
  "Terbaru {date}: Bokep Indo {title1}",
  "Bokep Viral Hari Ini: {title1} plus {n} Judul Lain",
  "Koleksi Dr. Pinguin Update {date} — {n} Bokep Indo & JAV",
  "Nonton Bokep Indo Terbaru: {title1}",
  "{n} Judul Bokep Indo, JAV, dan Viral di Satu Halaman",
  "Baru Masuk: {title1}, {title2}, dan kawanannya",
  "Kumpulan Bokep Indo {date} di Koleksi Dr. Pinguin",
  "Dari {title1} ke {title2}: {n} Bokep di Koleksi Dr. Pinguin",
  "Bokep {cat1} Terbaru plus JAV dan Indo Viral",
  "Cari Bokep Indo? Ini {n} Judul Baru {date}",
  "Koleksi Dr. Pinguin: {n} Bokep untuk Nonton di HP",
  "Update Katalog {date} — {title1} dan {n} Video Lain",
  "Bokep Indo, Malaysia, dan JAV Terbaru ({n} video)",
  "Pilihan {date}: {title1} di Koleksi Dr. Pinguin",
  "Satu Halaman, {n} Bokep Terbaru Koleksi Dr. Pinguin",
];

const HEADING_PATTERNS = [
  "{n} bokep terbaru di Koleksi Dr. Pinguin",
  "Update {date}: {n} video baru",
  "Kumpulan bokep Indo, JAV, dan viral",
  "Yang baru masuk {date}",
  "Nonton {n} judul terbaru",
  "Katalog baru Koleksi Dr. Pinguin",
  "Bokep {cat1} dan {cat2}, baru diunggah",
  "{title1} dan judul lain hari ini",
  "Koleksi terbaru {date}",
  "{n} video siap ditonton di HP",
  "Daftar bokep baru Koleksi Dr. Pinguin",
  "Update katalog: {n} judul",
];

const INTRO_PATTERNS = [
  "Ada {n} judul baru di Koleksi Dr. Pinguin, termasuk {title1} dan {title2}. Klik gambar atau judul untuk nonton langsung di HP. Khusus dewasa 18+.",
  "Yang baru masuk hari ini mulai dari {title1}. Total {n} video, diputar di browser tanpa daftar akun. 18+.",
  "Kumpulan bokep {cat1} dan {cat2} yang baru ditambahkan {date}. Ada {title1}, plus puluhan judul lain. Khusus dewasa 18+.",
  "Cari bokep Indo terbaru? Ini {n} judul dari katalog Koleksi Dr. Pinguin. Pembuka yang menarik: {title1}. 18+.",
  "Daftar ini isinya {n} video siap ditonton, dari {title1} sampai {title2}. Semua pemain dewasa. 18+.",
  "Update {date} di Koleksi Dr. Pinguin: {n} bokep Indo, JAV, dan viral. Klik judulnya, langsung putar. 18+.",
  "Baru masuk {title1} dan {title2}. Di bawah ini {n} judul lengkap, sebagian dengan gambar. Khusus dewasa 18+.",
  "Satu halaman untuk nonton bokep terbaru dari Koleksi Dr. Pinguin. Ada {n} video, termasuk {title1}. 18+.",
  "Kalau mau yang baru, mulai dari {title1}. Lanjutannya {n} judul, diurutkan dari yang paling baru. 18+.",
  "Katalog {date} sudah ditambah. Di sini {n} bokep {cat1}, Indo, dan JAV, siap dibuka di HP. 18+.",
  "Kumpulan singkat {n} judul terbaru. Yang paling baru: {title1}. Tidak perlu daftar akun. Khusus dewasa 18+.",
  "Dari hijab, tante, sampai JAV: {n} video baru di Koleksi Dr. Pinguin. Contohnya {title1} dan {title2}. 18+.",
  "Ini update {date}. Ada {title1}, {title2}, dan puluhan judul lain. Klik untuk nonton di situs. 18+.",
  "Bokep Indo viral dan judul baru lain, total {n} video. Diputar di koleksidrpinguin.com. Khusus dewasa 18+.",
  "Sambil scroll, pilih yang mau ditonton. Ada {n} judul, pembukanya {title1}. Semua untuk dewasa 18+.",
  "Koleksi Dr. Pinguin menambah {n} video, antara lain {title1}. Gambar hanya di bagian atas, sisanya judul dan tautan. 18+.",
  "Mau nonton bokep {cat1} terbaru? Mulai dari sini: {title1}. Total {n} judul di halaman ini. 18+.",
  "Bukan daftar lama yang diulang: ini {n} judul terbaru {date}, termasuk {title2}. Klik, langsung buka player. 18+.",
  "Halaman ini merangkum {n} bokep yang baru masuk katalog. Ada {title1} dan {title3}. Khusus dewasa 18+.",
  "Untuk yang cari update harian: {n} video baru, diputar di HP maupun komputer. Pembuka: {title1}. 18+.",
  "Kumpulan {date} ini berat di {cat1}. Judul yang menonjol: {title1} dan {title2}. Total {n} video, 18+.",
  "Langsung ke intinya: {title1}, lalu {n} judul lain dari Koleksi Dr. Pinguin. Semua pemain dewasa.",
];

const CLOSING_PATTERNS = [
  "Masih banyak judul lain di koleksidrpinguin.com. Katalognya ditambah setiap hari. Khusus dewasa 18+.",
  "Kalau daftar ini kurang, buka situs utamanya. Update masuk hampir setiap hari. 18+.",
  "Klik judul di atas untuk nonton. Koleksi lengkapnya ada di koleksidrpinguin.com. 18+.",
  "Simpan halaman ini kalau mau kembali nanti, atau cek situs untuk judul yang lebih baru. 18+.",
  "Semua tautan mengarah ke Koleksi Dr. Pinguin, diputar di browser. Khusus pengunjung dewasa.",
  "Itu {n} judul untuk sekarang. Besok biasanya ada yang baru lagi di situs yang sama. 18+.",
  "Tidak perlu aplikasi tambahan: buka tautannya, tonton di HP. Situs resmi Koleksi Dr. Pinguin. 18+.",
  "Cari judul lain lewat situs utamanya. Halaman ini hanya cuplikan terbaru. Khusus dewasa 18+.",
  "Kalau ada yang rusak atau tidak muncul, coba judul berikutnya. Katalog utamanya di koleksidrpinguin.com.",
  "Terima kasih sudah mampir. Lanjut nonton di koleksidrpinguin.com, khusus dewasa 18+.",
  "Bagian atas pakai gambar, bawahnya judul saja biar muat. Situsnya tetap koleksidrpinguin.com. 18+.",
  "Ini daftar resmi Koleksi Dr. Pinguin, bukan salinan acak. Nonton langsung di situsnya. 18+.",
];

const THUMB_HEADINGS = [
  "{thumbCount} video dengan gambar",
  "Cuplikan dengan gambar",
  "Bagian 1 — ada gambarnya",
  "Yang paling baru, lengkap dengan gambar",
  "Mulai dari sini (dengan thumbnail)",
  "Cuplikan {thumbCount} judul teratas",
];

const REST_HEADINGS = [
  "Lanjutan: {restCount} judul lagi",
  "Bagian 2 — judul dan tautan",
  "Masih ada {restCount} video berikutnya",
  "Lanjutan daftar (tanpa gambar)",
  "Judul lainnya, klik untuk nonton",
  "Sisa koleksi di halaman ini",
];

export function copyContext(items: JustpasteItem[], count: number, date: string): FillCtx {
  const [title1, title2, title3] = hookTitles(items, 3);
  const cats = hookCategories(items, 2);
  return {
    n: String(Math.max(0, Math.floor(count))),
    date,
    title1,
    title2,
    title3,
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
  const thumbCount = Math.min(IMAGE_CAP, Math.max(0, items.length || n));
  const restCount = Math.max(0, (items.length || n) - thumbCount);
  const v = opts.variation;
  const filled = {
    ...ctx,
    thumbCount: String(thumbCount),
    restCount: String(restCount),
  };
  const fillMore = (t: string) =>
    fill(t, ctx).replace(/\{thumbCount\}/g, filled.thumbCount).replace(/\{restCount\}/g, filled.restCount);
  // Same variation index on every pool so Buat ulang (v+1) always changes
  // title and intro together, with no wrap collision between nearby clicks.
  return {
    title: fillMore(TITLE_PATTERNS[mod(v, TITLE_PATTERNS.length)]),
    heading: fillMore(HEADING_PATTERNS[mod(v, HEADING_PATTERNS.length)]),
    intro: fillMore(INTRO_PATTERNS[mod(v, INTRO_PATTERNS.length)]),
    closing: fillMore(CLOSING_PATTERNS[mod(v, CLOSING_PATTERNS.length)]),
    thumbHeading: fillMore(THUMB_HEADINGS[mod(v, THUMB_HEADINGS.length)]),
    restHeading: fillMore(REST_HEADINGS[mod(v, REST_HEADINGS.length)]),
  };
}

/** Exported for tests that assert pool size and uniqueness. */
export function copyPoolSizes(): { titles: number; headings: number; intros: number; closings: number } {
  return {
    titles: TITLE_PATTERNS.length,
    headings: HEADING_PATTERNS.length,
    intros: INTRO_PATTERNS.length,
    closings: CLOSING_PATTERNS.length,
  };
}

function itemHtml(item: JustpasteItem, index: number, withImage: boolean): string {
  const href = escapeHtml(justpasteWatchUrl(item.id));
  const title = escapeHtml(cleanTitle(item.title || item.id));
  const num = `${index}. `;
  if (!withImage) {
    return `<p>${num}<a href="${href}">${title}</a></p>`;
  }
  const src = escapeHtml(justpasteThumbUrl(item.id));
  return [
    `<p>${num}<a href="${href}"><img src="${src}" alt="${title}" width="320" style="max-width:100%;height:auto;border:0;display:block"></a>`,
    `<br>`,
    `<a href="${href}">${title}</a></p>`,
  ].join("");
}

/** Clean, self-contained HTML fragment for pasting into justpaste's HTML field. No scripts. */
export function buildPostHtml(items: JustpasteItem[], copy: JustpasteCopy): string {
  const heading = escapeHtml(copy.heading);
  const intro = escapeHtml(copy.intro);
  const closing = escapeHtml(copy.closing);
  const home = escapeHtml(justpasteHomeUrl());
  const thumbCount = Math.min(IMAGE_CAP, items.length);
  const rest = items.slice(thumbCount);
  const parts = [`<h2>${heading}</h2>`, `<p>${intro}</p>`];
  if (thumbCount) {
    parts.push(`<h3>${escapeHtml(copy.thumbHeading)}</h3>`);
    for (let i = 0; i < thumbCount; i++) parts.push(itemHtml(items[i], i + 1, true));
  }
  if (rest.length) {
    parts.push(`<h3>${escapeHtml(copy.restHeading)}</h3>`);
    for (let i = 0; i < rest.length; i++) parts.push(itemHtml(rest[i], thumbCount + i + 1, false));
  }
  parts.push(`<p>${closing}</p>`);
  parts.push(`<p>Lihat koleksi lengkap di <a href="${home}">koleksidrpinguin.com</a>.</p>`);
  return parts.join("\n");
}

export function buildPostPlain(items: JustpasteItem[], copy: JustpasteCopy): string {
  const thumbCount = Math.min(IMAGE_CAP, items.length);
  const lines = [copy.title, "", copy.heading, copy.intro, "", copy.thumbHeading, ""];
  items.forEach((it, i) => {
    if (i === thumbCount) {
      lines.push("", copy.restHeading, "");
    }
    lines.push(`${i + 1}. ${cleanTitle(it.title || it.id)}`, justpasteWatchUrl(it.id), "");
  });
  lines.push(copy.closing, "", `Lihat koleksi lengkap di ${justpasteHomeUrl()}`);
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

/**
 * Newest-first catalog, optionally skipping IDs already used in earlier posts.
 * After unused titles in the window run out, leftover is 0 (caller can reset the used list).
 */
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
  return !/<\/?script\b|javascript:|on\w+\s*=|<iframe\b|<object\b|<embed\b/i.test(html);
}
