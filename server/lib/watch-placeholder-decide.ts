/**
 * Pure routing decisions for /watch/<id>, /v/<id>, and leaked router templates.
 * Hidden, blocked, or rejected videos are never resurrected: the watch page
 * already 404s them (queryCatalog returns not_found). Merged ids 301 to the
 * public /watch page. Leaked /watch/$id and /kategori/$slug templates also
 * fall through so the app can serve a clean 404 + noindex, not a 302 to home.
 */
export const SITE_ORIGIN = "https://koleksidrpinguin.com";

export const WATCH_ID_RE = /^\/(?:watch|v)\/([A-Za-z0-9_-]{3,64})\/?$/;
/** /watch/<id> or the keyword-slug form /watch/<id>/<slug> (src/lib/watch-slug.ts). */
export const WATCH_SLUG_RE = /^\/watch\/([A-Za-z0-9_-]{3,64})\/([^/]+)$/;

const GONE_CACHE = "public, max-age=3600";

export type WatchIdInfo = {
  /** True when the public target (merged main if any, else this id) is hidden or blocked. */
  targetHidden: boolean;
  /** Merged main id when this id is a copy; null if not merged or not looked up. */
  main: string | null;
  /**
   * Canonical keyword slug of the public target ("" = bare /watch/<id>); undefined when unknown
   * (catalog miss: the page decides, e.g. 404).
   */
  slug?: string;
};

function watchTarget(id: string, slug: string | undefined): string {
  const base = `${SITE_ORIGIN}/watch/${encodeURIComponent(id)}`;
  return slug ? `${base}/${slug}` : base;
}

export type Decision =
  | { type: "next" }
  | { type: "redirect"; status: 301 | 302; location: string; robots?: string; cacheControl?: string };

export function decideWatchPlaceholder(
  pathname: string,
  method: string,
  search = "",
  info?: WatchIdInfo | null,
): Decision {
  if (
    pathname.length > 1 &&
    pathname.endsWith("/") &&
    !pathname.startsWith("/api/") &&
    (method === "GET" || method === "HEAD")
  ) {
    const clean = pathname.replace(/\/+$/, "") || "/";
    return { type: "redirect", status: 301, location: `${SITE_ORIGIN}${clean}${search}` };
  }
  const slugged = pathname.match(WATCH_SLUG_RE);
  const m = slugged || pathname.match(WATCH_ID_RE);
  if (m && info) {
    const id = m[1];
    const isWatch = pathname.startsWith("/watch/");
    const main = info.main && info.main !== id ? info.main : null;
    // Hidden / blocked / rejected: let /watch render its 404 + noindex page.
    // A 302 to the homepage is a soft-404 and keeps the URL in GSC's error list.
    if (info.targetHidden) {
      return { type: "next" };
    }
    if (main) {
      return {
        type: "redirect",
        status: 301,
        location: watchTarget(main, info.slug),
        cacheControl: GONE_CACHE,
      };
    }
    // Old /v/<id> links (share front door, old links) → straight to the canonical watch URL
    // (slugged when the title gives a slug), in one hop. The locale prefix is kept by the middleware.
    if (!isWatch && pathname.startsWith("/v/") && typeof info.slug === "string") {
      return {
        type: "redirect",
        status: 301,
        location: watchTarget(id, info.slug) + search,
      };
    }
    // Old bare /watch/<id> links and stale slugs (title renamed) → the canonical slugged URL.
    if (isWatch && typeof info.slug === "string") {
      const asked = slugged ? slugged[2] : "";
      if (asked !== info.slug) {
        return { type: "redirect", status: 301, location: watchTarget(id, info.slug) + search };
      }
    }
  }
  return { type: "next" };
}

export function decisionResponse(decision: Decision): Response | null {
  if (decision.type !== "redirect") return null;
  const headers: Record<string, string> = { location: decision.location };
  if (decision.robots) headers["x-robots-tag"] = decision.robots;
  if (decision.cacheControl) headers["cache-control"] = decision.cacheControl;
  return new Response(null, { status: decision.status, headers });
}

