import { SEO_KEEP_VIDEY } from "./seo-keep-videy.ts";

/**
 * Videy watch pages that carry only a bot placeholder title ("Koleksi Videy #0123", "Bokep Videy Indo 0786",
 * or the old rotating upload titles like "Link Videy Viral Hari Ini 12") and no owner description have no
 * unique text: thousands of near-identical numbered pages are a scaled-content signal for Google. They stay
 * playable and listed for visitors, but are noindex,follow and left out of the sitemap (and so out of
 * IndexNow and the auto-posters) until the owner gives them a real title or description.
 *
 * seo-keep-videy.ts: numbered Videy ids that already earned Google traffic (Search Console, 10 Sep-8 Dec
 * 2026, at least 1 click or 5 impressions in any language). They stay indexable.
 */
const PLACEHOLDER_RE =
  /^(?:Koleksi Videy #?\d+|Bokep Videy Indo \d+|(?:Video Viral Videy Indo Terbaru|Link Videy Viral Hari Ini|Bokep Videy Indo Viral|Videy Viral Terbaru|Video Videy Indo Lagi Rame|Link Videy Bokep Indo) \d+)$/i;

const KEEP = new Set<string>(SEO_KEEP_VIDEY);

export function isPlaceholderVideyTitle(title: string | null | undefined): boolean {
  const t = String(title || "").replace(/\s*[-\u2013|]\s*koleksidrpinguin\.com\s*$/i, "").trim();
  return PLACEHOLDER_RE.test(t);
}

export function isThinVideyPage(input: { id: string; title?: string | null; videy: boolean; description?: string | null }): boolean {
  if (!input.videy || KEEP.has(input.id)) return false;
  if (typeof input.description === "string" && input.description.trim()) return false;
  return isPlaceholderVideyTitle(input.title);
}
