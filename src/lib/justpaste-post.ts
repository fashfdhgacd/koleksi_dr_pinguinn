/**
 * Justpaste.it post builder for the /pemilik panel.
 * Pure helpers: no network, no KV, no secrets. Used IDs are stored in the browser (localStorage).
 *
 * Links use the same UTM naming already recorded in owner analytics:
 * utm_source=justpaste&utm_medium=paste&utm_campaign=organic
 */

export const SITE_ORIGIN = "https://koleksidrpinguin.com";
export const JUSTPASTE_ORIGIN = "https://justpaste.it/";
export const USED_STORAGE_KEY = "drp-justpaste-used-ids";
export const COUNTS = [50, 100, 150] as const;
export const DEFAULT_COUNT = 100;
/** Newest-first catalog window fetched for one post (enough to skip earlier batches). */
export const POOL_LIMIT = 2000;
export const USED_IDS_CAP = 5000;

export type JustpasteItem = { id: string; title: string };

export type JustpasteCopy = {
  title: string;
  heading: string;
  intro: string;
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

export function copyVariations(count: number, date: string): JustpasteCopy[] {
  const n = Math.max(0, Math.floor(count));
  return [
    {
      title: `${n} Video Terbaru Koleksi Dr. Pinguin`,
      heading: `${n} video terbaru di Koleksi Dr. Pinguin`,
      intro: "Daftar video baru yang bisa diputar langsung di HP. Semua pemain dewasa, 18+.",
    },
    {
      title: `Update Koleksi Dr. Pinguin: ${n} Video Baru`,
      heading: `Update video ${date}`,
      intro: "Kumpulan judul terbaru dari katalog Koleksi Dr. Pinguin. Klik gambar atau judul untuk menonton.",
    },
    {
      title: `Bokep Indo, Videy, dan JAV Terbaru — Koleksi Dr. Pinguin`,
      heading: "Koleksi baru: Indo, Videy, dan JAV",
      intro: "Berikut video yang baru masuk ke situs. Diputar di browser, tanpa daftar akun. Khusus dewasa 18+.",
    },
    {
      title: `Koleksi Baru ${date}: ${n} Video di Koleksi Dr. Pinguin`,
      heading: `${n} judul baru, ${date}`,
      intro: "Pilih judul di bawah ini untuk menonton di Koleksi Dr. Pinguin. Konten ini untuk dewasa 18 tahun ke atas.",
    },
    {
      title: `${n} Judul Baru di Koleksi Dr. Pinguin`,
      heading: `Katalog terbaru Koleksi Dr. Pinguin`,
      intro: "Video-video ini baru ditambahkan ke katalog dan bisa dibuka langsung. Khusus pengunjung dewasa.",
    },
    {
      title: `Tonton ${n} Video Terbaru di Koleksi Dr. Pinguin`,
      heading: `Tonton ${n} video terbaru`,
      intro: "Satu halaman, banyak judul baru. Gambar menaut ke halaman tonton di koleksidrpinguin.com. 18+.",
    },
    {
      title: `Katalog Terbaru Koleksi Dr. Pinguin (${date})`,
      heading: `Yang baru masuk, ${date}`,
      intro: "Daftar singkat video yang baru tersedia di situs. Klik untuk memutar di HP atau komputer.",
    },
    {
      title: `Video Baru Hari Ini di Koleksi Dr. Pinguin`,
      heading: "Video baru di Koleksi Dr. Pinguin",
      intro: `${n} judul dari katalog, siap ditonton di situs. Semua pemain adalah dewasa, 18+.`,
    },
  ];
}

export function pickCopy(count: number, index: number, date: string): JustpasteCopy {
  const list = copyVariations(count, date);
  const i = ((index % list.length) + list.length) % list.length;
  return list[i];
}

export function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function itemBlock(item: JustpasteItem): string {
  const href = escapeHtml(justpasteWatchUrl(item.id));
  const src = escapeHtml(justpasteThumbUrl(item.id));
  const title = escapeHtml(item.title || item.id);
  return [
    `<p>`,
    `<a href="${href}"><img src="${src}" alt="${title}" width="320" style="max-width:100%;height:auto;border:0;display:block"></a>`,
    `<br>`,
    `<a href="${href}">${title}</a>`,
    `</p>`,
  ].join("");
}

/** Clean, self-contained HTML fragment for pasting into justpaste's HTML field. No scripts. */
export function buildPostHtml(items: JustpasteItem[], copy: JustpasteCopy): string {
  const heading = escapeHtml(copy.heading);
  const intro = escapeHtml(copy.intro);
  const home = escapeHtml(justpasteHomeUrl());
  const blocks = items.map(itemBlock).join("\n");
  return [
    `<h2>${heading}</h2>`,
    `<p>${intro}</p>`,
    blocks,
    `<p>Lihat koleksi lengkap di <a href="${home}">koleksidrpinguin.com</a>.</p>`,
  ].join("\n");
}

export function buildPostPlain(items: JustpasteItem[], copy: JustpasteCopy): string {
  const lines = [
    copy.title,
    "",
    copy.heading,
    copy.intro,
    "",
    ...items.flatMap((it) => [it.title, justpasteWatchUrl(it.id), ""]),
    `Lihat koleksi lengkap di ${justpasteHomeUrl()}`,
  ];
  return lines.join("\n").trim() + "\n";
}

export function parseUsedIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { ids?: unknown }).ids)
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
    items.push({ id, title: String(it.title || id) });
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

export function htmlLooksSafe(html: string): boolean {
  return !/<\/?script\b|javascript:|on\w+\s*=|<iframe\b|<object\b|<embed\b/i.test(html);
}
