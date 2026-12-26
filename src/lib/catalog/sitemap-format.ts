/**
 * Pure formatters for watch video sitemaps and image sitemaps.
 *
 * Key SEO invariants:
 * - Each video emits <video:video> ONCE on its primary foreign-target URL (/ms/watch/... or /en/watch/...),
 *   never duplicated 3x across /, /ms, and /en.
 * - All 3 language variants are linked via <xhtml:link rel="alternate" hreflang="..."/>.
 * - <video:title> uses clean Title Case; <video:description> is localized to the primary URL language.
 * - Every watch URL carries localized <image:image> tags for Yandex Images & Googlebot-Image.
 * - "Andini Permata" is hard-filtered out of every title/caption/description.
 */
import { humanSynopsis, synopsisCategoryLabel, type SynopsisLanguage } from "../synopses/human-synopsis.ts";
import { formatVideoSitemapXml, sitemapVideoLocs, videoSitemapTags } from "./video-sitemap-tags.ts";
import { watchPath } from "../watch-slug.ts";
import { thumbnailAlt } from "../thumb-alt.ts";

const BANNED_RE = /andini[\W_]*permata/gi;

const EN_PRIMARY_CATS = new Set([
  "jav",
  "hentai",
  "bule",
  "ai-plus",
  "ai-drama",
  "barat",
  "western",
  "japan",
  "japanese",
  "anime",
]);

export function escapeXml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cleanText(s: string): string {
  return String(s || "")
    .replace(BANNED_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Clean Title Case for sitemap <video:title> and <image:title>. */
export function sitemapTitleCase(raw: string): string {
  const base = cleanText(raw)
    .replace(/\s*[-–|]\s*koleksidrpinguin\.com\s*$/i, "")
    .replace(/\s*[([]\s*(?:koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!base) return "Video";
  const small = new Set(["di", "ke", "dari", "dan", "yang", "atau", "untuk", "dengan", "pada", "of", "in", "on", "to", "for", "and", "the", "a", "an", "at", "by"]);
  return base
    .split(" ")
    .map((word, idx) => {
      if (!word) return word;
      // Keep uppercase codes like JAV, HD, WOT, SSIS-842, AI intact.
      if (/^[A-Z0-9]{2,}(?:-[A-Z0-9]+)*$/.test(word)) return word;
      const low = word.toLowerCase();
      if (idx > 0 && small.has(low)) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    })
    .join(" ");
}

/** Choose the single primary foreign-target locale for <video:video> emission. */
export function primaryVideoLocale(category?: string | null): "ms" | "en" {
  const slug = String(category || "").trim().toLowerCase();
  if (EN_PRIMARY_CATS.has(slug)) return "en";
  return "ms";
}

export type SitemapWatchItem = {
  id: string;
  title?: string | null;
  category?: string | null;
  duration?: number | null;
  description?: string | null;
  source?: string | null;
  thumbnail?: string | null;
  direct?: string | null;
  embed?: string | null;
  published?: string | null;
  lastmod?: string | null;
  views?: number | null;
};

function localizedImageBlock(
  thumb: string,
  title: string,
  category: string,
  lang: SynopsisLanguage,
  duration?: number | null,
): string {
  const durLabel =
    typeof duration === "number" && Number.isFinite(duration) && duration > 0
      ? `${Math.floor(duration / 60)}m ${Math.floor(duration % 60)}s`
      : null;
  const caption = cleanText(thumbnailAlt(title, lang, { category, durationLabel: durLabel }));
  const imgTitle =
    lang === "en"
      ? cleanText(`${title} – ${category} Video Thumbnail`)
      : lang === "ms"
        ? cleanText(`${title} – Gambar Video ${category}`)
        : cleanText(`${title} – Thumbnail Video ${category}`);
  return [
    `    <image:image>`,
    `      <image:loc>${escapeXml(thumb)}</image:loc>`,
    `      <image:title>${escapeXml(imgTitle.slice(0, 140))}</image:title>`,
    `      <image:caption>${escapeXml(caption.slice(0, 220))}</image:caption>`,
    `    </image:image>`,
  ].join("\n");
}

function hreflangLinks(urls: { ms: string; id: string; en: string }): string {
  return [
    `    <xhtml:link rel="alternate" hreflang="ms" href="${escapeXml(urls.ms)}" />`,
    `    <xhtml:link rel="alternate" hreflang="id" href="${escapeXml(urls.id)}" />`,
    `    <xhtml:link rel="alternate" hreflang="en" href="${escapeXml(urls.en)}" />`,
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(urls.ms)}" />`,
  ].join("\n");
}

/**
 * Format 3 localized <url> entries (/ms, /, /en) for one watch item:
 * - All 3 share <xhtml:link rel="alternate" hreflang=.../> and localized <image:image>.
 * - ONLY the primary foreign-target locale (/ms or /en) carries <video:video>, eliminating 3x duplication.
 */
export function formatWatchUrlEntries(
  item: SitemapWatchItem,
  origin: string,
  thumbUrl: string,
): string[] {
  const title = sitemapTitleCase(item.title || "");
  const basePath = watchPath(item.id, title);
  const urls = {
    ms: `${origin}/ms${basePath}`,
    id: `${origin}${basePath}`,
    en: `${origin}/en${basePath}`,
  };
  const catLabel = sitemapTitleCase(synopsisCategoryLabel(item.category));
  const primary = primaryVideoLocale(item.category);
  const { contentLoc, playerLoc } = sitemapVideoLocs({ direct: item.direct, embed: item.embed });
  const desc =
    humanSynopsis(
      {
        id: item.id,
        title,
        category: catLabel,
        duration: item.duration,
        date: item.published || item.lastmod,
      },
      primary,
    ) ||
    (primary === "en"
      ? `Watch ${title} in the ${catLabel} section. Adult 18+ catalog.`
      : `Tonton ${title} dalam kategori ${catLabel}. Katalog dewasa 18+.`);

  const videoXml = formatVideoSitemapXml({
    title,
    description: cleanText(desc),
    thumbnail: thumbUrl,
    contentLoc,
    playerLoc,
    duration: item.duration,
    published: item.published,
    views: item.views,
    tags: videoSitemapTags({ category: item.category, title }),
  });

  const alternates = hreflangLinks(urls);
  const locales: readonly SynopsisLanguage[] = ["ms", "id", "en"];

  return locales.map((lang) => {
    const parts = [
      `  <url>`,
      `    <loc>${escapeXml(urls[lang])}</loc>`,
    ];
    if (item.lastmod) parts.push(`    <lastmod>${escapeXml(item.lastmod)}</lastmod>`);
    parts.push(`    <changefreq>weekly</changefreq>`);
    parts.push(`    <priority>${lang === primary ? "0.7" : "0.6"}</priority>`);
    parts.push(alternates);
    parts.push(localizedImageBlock(thumbUrl, title, catLabel, lang, item.duration));
    if (lang === primary && videoXml) {
      parts.push(videoXml);
    }
    parts.push(`  </url>`);
    return parts.join("\n");
  });
}

/**
 * Format a dedicated /sitemap-images.xml urlset for Yandex Images & Googlebot-Image.
 * Each video emits one entry on its primary foreign-target URL with localized <image:image>.
 */
export function formatImageSitemapXml(
  items: readonly SitemapWatchItem[],
  origin: string,
  resolveThumb: (item: SitemapWatchItem) => string,
): string {
  const rows = items.map((item) => {
    const primary = primaryVideoLocale(item.category);
    const title = sitemapTitleCase(item.title || "");
    const basePath = watchPath(item.id, title);
    const loc = `${origin}/${primary}${basePath}`;
    const catLabel = sitemapTitleCase(synopsisCategoryLabel(item.category));
    const thumb = resolveThumb(item);
    const parts = [
      `  <url>`,
      `    <loc>${escapeXml(loc)}</loc>`,
    ];
    if (item.lastmod) parts.push(`    <lastmod>${escapeXml(item.lastmod)}</lastmod>`);
    parts.push(localizedImageBlock(thumb, title, catLabel, primary, item.duration));
    parts.push(`  </url>`);
    return parts.join("\n");
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${rows.join("\n")}\n</urlset>\n`;
}
