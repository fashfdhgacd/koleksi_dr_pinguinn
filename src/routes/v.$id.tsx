import { createFileRoute, redirect } from "@tanstack/react-router";
import { SITE_ORIGIN } from "@/lib/seo";
import { queryCatalog } from "@/lib/catalog/service";
import { watchPath } from "@/lib/watch-slug";
import { decodePublicPath, localizedPath } from "@/lib/public-locale";

/**
 * Old /v/<id> links. Full page loads are already 301'd straight to the canonical slugged watch URL
 * by server/middleware/watch-placeholder.ts; this is the fallback (e.g. client navigation) and does
 * the same: one hop to /watch/<id>/<slug>, keeping the /ms or /en prefix.
 */
export const Route = createFileRoute("/v/$id")({
  beforeLoad: async ({ params, location }) => {
    const raw = (params.id || "").trim();
    let target = `/watch/${encodeURIComponent(raw)}`;
    try {
      const res = await queryCatalog({ type: "detail", id: raw });
      if (res.ok && res.type === "detail") target = watchPath(res.item.id, res.item.title);
    } catch {
      /* catalog unavailable: bare /watch/<id>, which 301s on to the slugged URL */
    }
    const language = decodePublicPath(location.publicHref.split(/[?#]/)[0]).language;
    throw redirect({
      href: `${SITE_ORIGIN}${localizedPath(target, language)}`,
      statusCode: 301,
    });
  },
});
