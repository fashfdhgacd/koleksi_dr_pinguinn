/**
 * Topic tags and optional fields for Google video sitemap <video:video> entries.
 * Only uses real catalog data (category, title tokens, views, duration, publication date).
 * Never invents counts or dates; omit a field when the source is missing.
 */
import { findCategory } from "./categories.ts";

export const MAX_VIDEO_TAGS = 10;
const TAG_MAX_LEN = 50;

const STOP = new Set([
  "di",
  "ke",
  "dari",
  "dan",
  "yang",
  "ini",
  "itu",
  "atau",
  "untuk",
  "dengan",
  "pada",
  "ada",
  "tidak",
  "sudah",
  "lagi",
  "juga",
  "saja",
  "pun",
  "si",
  "sang",
  "para",
  "karena",
  "kalau",
  "tapi",
  "akan",
  "bisa",
  "pakai",
  "pake",
  "jadi",
  "adalah",
  "oleh",
  "sebagai",
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "to",
  "for",
  "with",
  "at",
  "as",
  "is",
  "and",
  "or",
  "vs",
  "via",
  "by",
  "from",
  "into",
  "over",
  "under",
  "off",
  "out",
  "up",
  "down",
  "video",
  "videos",
  "link",
  "links",
  "official",
  "http",
  "https",
  "www",
  "com",
  "watch",
  "full",
  "hd",
  "1080",
  "1080p",
  "720",
  "720p",
  "xxx",
  "porn",
  "bokep",
  "mp4",
  "streaming",
  "stream",
  "nonton",
  "tonton",
  "gratis",
  "free",
  "nya",
  "lah",
  "kah",
  "dong",
  "sih",
  "deh",
  "kok",
  "yah",
  "ya",
  "banget",
  "bgt",
  "sangat",
  "sekali",
  "emang",
  "memang",
]);

const BRAND_RE = /pinguin|koleksidrpinguin|(^|\s)koleksi(\s|$)/i;

/** Strip brand/domain suffixes for tagging (same idea as seo.ts cleanDisplayTitle / withoutDomainSuffix). */
function titleForTags(raw?: string | null): string {
  let t = String(raw || "")
    .replace(/_+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  t = t.replace(/\s*[-–—|·:]?\s*(?:https?:\/\/)?(?:www\.)?koleksidrpinguin\.(?:com|site)\/?\s*$/i, "");
  t = t.replace(/\s*[([]\s*(koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]\s*$/gi, "");
  for (let i = 0; i < 3; i++) {
    t = t.replace(/[\s\-–—|:·,]*\b(koleksi\s+)?dr\.?\s*pinguin\.?\s*$/gi, "");
    t = t.replace(/\s*[-|–—,]\s*M\.?S\.?B\.?\s*$/gi, "");
  }
  return t.replace(/[\s\-–—|:·,]+$/g, "").trim();
}

export function videoSitemapTags(input: { category?: string | null; title?: string | null }): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();

  const add = (raw: string) => {
    const t = String(raw || "")
      .replace(/\s+/g, " ")
      .trim();
    if (!t || t.length > TAG_MAX_LEN) return;
    const key = t.toLowerCase();
    if (seen.has(key) || key === "lainnya") return;
    if (BRAND_RE.test(t)) return;
    seen.add(key);
    tags.push(t);
  };

  const slug = String(input.category || "").trim();
  if (slug && slug.toLowerCase() !== "lainnya") {
    const info = findCategory(slug);
    const label = info?.label?.trim() || "";
    const exact = info && info.slug === slug.toLowerCase();
    if (exact && label && !BRAND_RE.test(label) && label.length <= TAG_MAX_LEN) add(label);
    else add(slug);
  }

  const title = titleForTags(input.title);
  const codeRe = /\b([A-Za-z]{2,6})\s*[- ]?\s*(\d{2,5})\b/g;
  for (const m of title.matchAll(codeRe)) {
    if (tags.length >= MAX_VIDEO_TAGS) break;
    add(`${m[1].toUpperCase()} ${m[2]}`);
  }

  for (const w of title.replace(/[_/]+/g, " ").split(/[^A-Za-z0-9]+/)) {
    if (tags.length >= MAX_VIDEO_TAGS) break;
    if (!w) continue;
    const low = w.toLowerCase();
    if (STOP.has(low)) continue;
    if (low.length < 3 && low !== "ai") continue;
    if (/^\d+$/.test(w)) continue;
    add(w);
  }

  return tags.slice(0, MAX_VIDEO_TAGS);
}


const VIDEO_FILE_RE = /\.(mp4|webm|mov|m4v)($|\?)/i;

/**
 * Pick sitemap video URLs that actually appear on our watch page.
 * A direct file (Videy mp4) is content_loc only — item.embed is often videy.co/v/?id= which
 * we do not embed. Iframe hosts (IndoAV, Puterin, …) stay as player_loc.
 */
export function sitemapVideoLocs(input: { direct?: string | null; embed?: string | null }): {
  contentLoc?: string;
  playerLoc?: string;
} {
  const direct = String(input.direct || "").trim();
  const embed = String(input.embed || "").trim();
  const contentLoc = [direct, embed].find((u) => u && VIDEO_FILE_RE.test(u));
  if (contentLoc) return { contentLoc };
  if (embed && !VIDEO_FILE_RE.test(embed)) return { playerLoc: embed };
  return {};
}

export function formatVideoSitemapXml(fields: {
  title: string;
  description: string;
  thumbnail: string;
  contentLoc?: string;
  playerLoc?: string;
  duration?: number | null;
  published?: string | null;
  views?: number | null;
  tags: string[];
}): string {
  if (!fields.contentLoc && !fields.playerLoc) return "";
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  const parts = [
    `    <video:video>`,
    `      <video:thumbnail_loc>${esc(fields.thumbnail)}</video:thumbnail_loc>`,
    `      <video:title>${esc(fields.title.slice(0, 100))}</video:title>`,
    `      <video:description>${esc(fields.description.slice(0, 2048))}</video:description>`,
  ];
  if (fields.contentLoc) parts.push(`      <video:content_loc>${esc(fields.contentLoc)}</video:content_loc>`);
  if (fields.playerLoc) parts.push(`      <video:player_loc>${esc(fields.playerLoc)}</video:player_loc>`);
  const duration = fields.duration;
  if (typeof duration === "number" && Number.isFinite(duration) && duration > 0 && duration <= 28800) {
    parts.push(`      <video:duration>${Math.round(duration)}</video:duration>`);
  }
  if (fields.published) parts.push(`      <video:publication_date>${esc(fields.published)}</video:publication_date>`);
  const views = fields.views;
  if (typeof views === "number" && Number.isFinite(views) && views > 0) {
    parts.push(`      <video:view_count>${Math.round(views)}</video:view_count>`);
  }
  parts.push(`      <video:family_friendly>no</video:family_friendly>`);
  for (const tag of fields.tags.slice(0, MAX_VIDEO_TAGS)) {
    if (tag) parts.push(`      <video:tag>${esc(tag)}</video:tag>`);
  }
  parts.push(`      <video:live>no</video:live>`, `    </video:video>`);
  return parts.join("\n");
}
