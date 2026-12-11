/**
 * Keyword-slug watch URLs for the auto-posters. The live sitemap lists every watch page at its
 * canonical URL (/watch/<id>/<slug>, or /watch/<id> for placeholder titles; src/lib/watch-slug.ts),
 * so posters remember the slug per id while reading it and link the canonical URL directly
 * (no 301 hop for visitors or crawlers).
 */
const SLUGS = new Map();

/** Sitemap <loc> of a watch page: [1] = id, [2] = slug (optional). */
export const WATCH_LOC_RE = /<loc>https:\/\/koleksidrpinguin\.com\/watch\/([^<?#/]+)(?:\/([a-z0-9-]+))?<\/loc>/g;

export function rememberSlug(id, slug) {
  if (id && slug && /^[a-z0-9-]+$/.test(slug)) SLUGS.set(String(id), slug);
}

/** Read every watch <loc> of a sitemap chunk: remembers slugs, returns the decoded ids. */
export function watchIdsFromSitemap(xml) {
  const ids = [];
  for (const m of String(xml || "").matchAll(WATCH_LOC_RE)) {
    let id = m[1];
    try {
      id = decodeURIComponent(id);
    } catch {
      /* keep raw */
    }
    rememberSlug(id, m[2]);
    ids.push(id);
  }
  return ids;
}

/** /watch/<id>/<slug> when the slug is known, else /watch/<id>. */
export function watchPathOf(id) {
  const base = `/watch/${encodeURIComponent(String(id))}`;
  const slug = SLUGS.get(String(id));
  return slug ? `${base}/${slug}` : base;
}

export function clearSlugs() {
  SLUGS.clear();
}
