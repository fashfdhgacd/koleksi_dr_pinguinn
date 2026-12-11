import { isPlaceholderVideyTitle } from "./catalog/thin-videy.ts";

/**
 * Keyword slugs for watch URLs: /watch/<id>/<slug>. The id stays the first path segment, so every
 * lookup (catalog, D1 analytics, popunder memory, edge cache rules, owner panel) keeps keying on the
 * id alone; the slug is cosmetic and always derived from the current title (no storage).
 *
 * Videos without a real title (bot placeholder Videy titles, noindex since PR #374) or whose title
 * has no Latin letters keep the bare /watch/<id> URL. Any other spelling of the slug (or none) 301s
 * to the canonical one (server/middleware/watch-placeholder.ts), so renames never break links.
 */
const MAX_SLUG = 64;
// Site branding the titles carry (same idea as cleanDisplayTitle / structuredVideoName in seo.ts).
const BRAND_TAIL = /[\s\-\u2013\u2014|:\u00b7,]*\b(?:www\.)?(?:koleksi\s*)?dr\.?\s*pinguin(?:\.com)?\.?\s*$/i;
const BRAND_BRACKET = /\s*[([]\s*(?:koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]/gi;
const MSB_TAIL = /\s*[-|\u2013\u2014,]\s*M\.?S\.?B\.?\s*$/i;
const STOP = new Set([
  "a", "an", "the", "of", "and", "or", "to", "in", "on", "at", "for", "with", "by", "is", "are",
  "dan", "yang", "di", "ke", "dari", "atau", "nya", "com", "www", "https", "http",
]);

export function slugifyTitle(title: string | null | undefined): string {
  let t = String(title || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  t = t.replace(/_+/g, " ").replace(BRAND_BRACKET, " ");
  for (let i = 0; i < 3; i++) t = t.replace(BRAND_TAIL, "").replace(MSB_TAIL, "");
  const words = t
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/['\u2019\u2018`]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const kept = words.filter((w) => !STOP.has(w));
  const list = kept.length ? kept : words.filter((w) => w !== "com" && w !== "www");
  let out = "";
  for (const w of list) {
    const next = out ? out + "-" + w : w;
    if (next.length > MAX_SLUG) {
      if (!out) out = w.slice(0, MAX_SLUG);
      break;
    }
    out = next;
  }
  // A slug made only of digits says nothing (and could look like an id); skip it.
  return /[a-z]/.test(out) ? out : "";
}

/** Canonical slug for a video title, or "" when the video keeps the bare /watch/<id> URL. */
export function watchSlug(title: string | null | undefined): string {
  if (isPlaceholderVideyTitle(title)) return "";
  return slugifyTitle(title);
}

/** Canonical internal watch path: /watch/<id>/<slug> or /watch/<id>. */
export function watchPath(id: string, title?: string | null): string {
  const slug = watchSlug(title);
  const base = "/watch/" + encodeURIComponent(String(id));
  return slug ? base + "/" + slug : base;
}

/** Router Link props for a watch page (slugged route when the title gives a slug). */
export function watchLink(id: string, title?: string | null): { to: "/watch/$id"; params: { id: string } } {
  const slug = watchSlug(title);
  return (slug ? { to: "/watch/$id/$slug", params: { id: String(id), slug } } : { to: "/watch/$id", params: { id: String(id) } }) as {
    to: "/watch/$id";
    params: { id: string };
  };
}

/** /watch/<id>[/<slug>] (optionally /ms or /en prefixed) → { id, slug } or null. */
export function parseWatchPath(path: string): { id: string; slug: string | null } | null {
  const m = /^(?:\/(?:ms|en))?\/watch\/([A-Za-z0-9_-]{3,64})(?:\/([^/?#]*))?\/?(?:[?#].*)?$/.exec(String(path || ""));
  if (!m) return null;
  return { id: m[1], slug: m[2] === undefined ? null : m[2] };
}
