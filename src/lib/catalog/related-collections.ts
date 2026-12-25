/**
 * "Koleksi terkait" chips on category pages (foreign SEO, 2026-12-25).
 *
 * Only collections whose /ms and /id URLs are self-canonical (/ms/collections/<slug>) are listed:
 * collections paired with an Indonesian /cari landing canonicalise back to /cari, so linking them
 * from MS/ID pages would send crawl equity to /cari. Hrefs are internal /en/<slug> paths; callers
 * localise them with languageFamily so each language links to its own version.
 *
 * Kept free of heavy imports so node --test can load it directly.
 */
import { findEnLanding } from "./en-landing.ts";

export const SELF_CANONICAL_COLLECTIONS = [
  "indo-viral",
  "indo-western",
  "indonesian-tiktok",
  "indonesian-outdoor",
  "indonesian-bathroom",
  "indonesian-couple",
  "indonesian-ex",
  "indonesian-neighbor",
  "indonesian-office",
  "indonesian-famous",
  "malaysian-hijab",
  "indonesian-softcore-films",
  "indonesian-dirty-talk",
  "awek-rempit-melayu",
] as const;

const RELATED_COLLECTIONS: Record<string, string[]> = {
  malaysia: ["awek-rempit-melayu", "malaysian-hijab", "indonesian-dirty-talk", "indonesian-couple", "indo-viral"],
  jilbab: ["malaysian-hijab", "awek-rempit-melayu", "indonesian-dirty-talk", "indonesian-couple", "indo-viral"],
  percakapan: ["indonesian-dirty-talk", "awek-rempit-melayu", "malaysian-hijab", "indonesian-couple", "indonesian-softcore-films"],
  "kelas-bintang": ["indonesian-softcore-films", "indonesian-dirty-talk", "indonesian-couple", "malaysian-hijab"],
  amatir: ["indonesian-couple", "awek-rempit-melayu", "indonesian-outdoor", "indonesian-bathroom", "indonesian-neighbor", "indo-viral"],
  viral: ["indo-viral", "awek-rempit-melayu", "indonesian-tiktok", "indonesian-famous", "malaysian-hijab"],
  "ai-plus": ["indonesian-dirty-talk", "indonesian-softcore-films", "indo-viral", "indonesian-couple"],
  chindo: ["indonesian-couple", "indonesian-dirty-talk", "indo-viral", "indonesian-office"],
  outdoor: ["indonesian-outdoor", "indonesian-couple", "awek-rempit-melayu", "indo-viral"],
  "kamar-mandi": ["indonesian-bathroom", "indonesian-couple", "malaysian-hijab", "awek-rempit-melayu"],
  tetangga: ["indonesian-neighbor", "indonesian-couple", "indonesian-ex", "indonesian-office"],
  kantor: ["indonesian-office", "indonesian-couple", "indonesian-neighbor", "indonesian-ex"],
  mantan: ["indonesian-ex", "indonesian-couple", "indonesian-neighbor", "indonesian-office"],
  selebgram: ["indonesian-famous", "indo-viral", "indonesian-tiktok", "indonesian-couple"],
  tiktok: ["indonesian-tiktok", "indo-viral", "indonesian-famous", "awek-rempit-melayu"],
  barat: ["indo-western", "indonesian-couple", "indonesian-outdoor", "indo-viral"],
  selingkuh: ["indonesian-ex", "indonesian-neighbor", "indonesian-couple", "indonesian-office"],
  istri: ["indonesian-couple", "indonesian-ex", "indonesian-neighbor", "indonesian-dirty-talk"],
};

export type RelatedCollection = { slug: string; href: string };

/** Up to 6 self-canonical collections related to a category, or [] when the category has none. */
export function relatedCollections(categorySlug: string | undefined | null): RelatedCollection[] {
  const list = RELATED_COLLECTIONS[String(categorySlug || "").toLowerCase()] || [];
  const self = new Set<string>(SELF_CANONICAL_COLLECTIONS);
  return list
    .filter((slug) => self.has(slug) && findEnLanding(slug))
    .slice(0, 6)
    .map((slug) => ({ slug, href: `/en/${slug}` }));
}

/**
 * Watch-page link that used to point at the Indonesian /cari/<landing> keyword page.
 * Returns the internal href of a self-canonical collection for that category when one exists,
 * otherwise the bare category page (/kategori/<slug>, canonical in every language).
 */
const WATCH_COLLECTION: Record<string, string> = {
  malaysia: "awek-rempit-melayu",
  jilbab: "malaysian-hijab",
  percakapan: "indonesian-dirty-talk",
  "kelas-bintang": "indonesian-softcore-films",
  viral: "indo-viral",
  outdoor: "indonesian-outdoor",
  "kamar-mandi": "indonesian-bathroom",
  tetangga: "indonesian-neighbor",
  kantor: "indonesian-office",
  mantan: "indonesian-ex",
  selebgram: "indonesian-famous",
  tiktok: "indonesian-tiktok",
  barat: "indo-western",
};

export function watchHubHref(categorySlug: string | undefined | null): string | null {
  const slug = String(categorySlug || "").toLowerCase();
  if (!slug) return null;
  const collection = WATCH_COLLECTION[slug];
  if (collection && findEnLanding(collection)) return `/en/${collection}`;
  return null;
}
