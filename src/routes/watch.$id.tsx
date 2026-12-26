import { curatedSeoTitle } from "@/lib/catalog/video-descriptions";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { findCategory } from "@/lib/catalog/categories";
import { BREADCRUMB_HOME, watchBreadcrumbCategorySlug, watchCategoryCrumbLabel } from "@/lib/catalog/breadcrumb-labels";
import { isVideyItem, videyFileOf } from "@/lib/catalog/embed";
import { queryCatalog } from "@/lib/catalog/service";
import { jsonLdString } from "@/lib/json-ld";
import {
  DEFAULT_OG,
  OG_SITE_NAME,
  SITE_ORIGIN,
  categoryKeywords,
  cleanDisplayTitle,
  generatedVideoSeo,
  publicWatchDescription,
  videoJsonLd,
  structuredVideoName,
  videoSeoTitle,
  seoVideoThumbnail,
} from "@/lib/seo";
import { decodePublicPath, localizedPath } from "@/lib/public-locale";
import { pickServer } from "@/lib/watch/server-source";
import { isGoneVideo } from "@/lib/catalog/dead-ids";
import { WatchPage } from "@/lib/watch/watch-page";
import { EARLY_TAP_SCRIPT } from "@/lib/early-play-tap";
import { watchPath } from "@/lib/watch-slug";
import { loadSynopsis } from "@/lib/synopses/synopsis-store";
import { humanSynopsis } from "@/lib/synopses/human-synopsis";
import { watchSynopsisCategory } from "@/lib/synopses/watch-synopsis";
import { durationLabelOf, storedDuration } from "@/lib/catalog/duration-store";
import { isSafeManualDescription, manualDescription, localizedWatchTitle, finalizeWatchTitle, toSeoTitleCase, watchMetaDescription, withoutDomainSuffix } from "@/lib/seo";
import type { PublicLanguage } from "@/lib/public-locale";

/** MIME type for og:image:type from the image URL's extension (default jpeg). */
function ogImageType(url: string): string {
  // Share cards always use a same-origin JPEG (/og/<id>.jpg or the brand /og-v2.jpg).
  if (/\/og\//i.test(url) || /og-v2\.jpg/i.test(url) || /brand-poster/i.test(url)) return "image/jpeg";
  const ext = /\.(webp|png|gif|jpe?g)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase();
  if (ext === "webp") return "image/webp";
  if (ext === "png") return "image/png";
  if (ext === "gif") return "image/gif";
  return "image/jpeg";
}

/** BreadcrumbList (Beranda > Kategori > Video) so Google can show the path in the result. */
function watchBreadcrumb(
  category: string | null | undefined,
  title: string,
  url: string,
  language: PublicLanguage,
  videy = false,
) {
  const slug = watchBreadcrumbCategorySlug(category, videy);
  // Every crumb stays on the page's own language (/ms, /id, /en/home; /ms/kategori, /en/kategori).
  const crumbs: Array<{ name: string; url: string }> = [
    { name: BREADCRUMB_HOME[language], url: SITE_ORIGIN + localizedPath("/", language) },
  ];
  // Same label as the visible breadcrumb on the watch page (see watchCategoryCrumbLabel).
  if (slug) {
    crumbs.push({
      name: watchCategoryCrumbLabel(slug, category, language),
      url: SITE_ORIGIN + localizedPath(`/kategori/${slug}`, language),
    });
  }
  crumbs.push({ name: title, url });
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: c.url })),
  };
}

export type WatchSearch = {
  /** Multi-server: id of the server (host copy) to play; absent = the page's default server. */
  s?: string;
};

export const Route = createFileRoute("/watch/$id")({
  validateSearch: (search: Record<string, unknown>): WatchSearch => ({
    s: typeof search.s === "string" && /^[A-Za-z0-9_-]{3,64}$/.test(search.s) ? search.s : undefined,
  }),
  beforeLoad: ({ location }) => ({ watchLanguage: decodePublicPath(location.publicHref.split(/[?#]/)[0]).language }),
  loader: async ({ params, context }) => {
    const id = (params.id || "").trim();
    if (!id) return { ok: false as const, error: "ID kosong", code: "bad_request" as const };
    const res = await queryCatalog({ type: "detail", id });
    // ID tidak dikenal, video tersembunyi (minor/sekolah) atau 'Tidak publish' → 404 sungguhan
    // (+ noindex, lihat head di bawah dan server/middleware/cache-headers.ts). Error lain (sumber
    // sedang gangguan) tetap tampil sebagai halaman error biasa, bukan 404.
    if (!res.ok && res.code === "not_found") throw notFound();
    // Multi-server: this id was merged into another page → its main page, playing this copy
    // (?s=), so the player's "coba server lain" link to a merged copy plays that copy. Full page
    // loads get a clean 301 earlier (server/middleware/watch-placeholder.ts).
    if (res.ok && res.type === "detail" && res.item.id !== id) {
      throw redirect({
        to: "/watch/$id",
        params: { id: res.item.id },
        search: { s: id },
        statusCode: 301,
        replace: true,
      });
    }
    if (res.ok && res.type === "detail" && !res.item.noindex) {
      let item = res.item;
      // Real duration measured from host metadata (public/durations.json via ASSETS), only when
      // the catalog itself has none. Existing durations are never overwritten.
      if (!(typeof item.duration === "number" && item.duration > 0)) {
        const measured = await storedDuration(item.id);
        if (measured) item = { ...item, duration: measured, durationLabel: durationLabelOf(measured) };
      }
      // Offline unique synopsis (public/synopses shard via ASSETS). Owner-written text keeps
      // priority; English pages only use an English synopsis (Indonesian ones are not shown there).
      const language = context.watchLanguage;
      const owner = manualDescription(item);
      if (!owner) {
        // Same human synopsis the visible paragraph uses (watchSummary), so the meta description
        // hook and VideoObject description match the page. Stored shard only as a fallback.
        const human = humanSynopsis(
          {
            id: item.id,
            title: cleanDisplayTitle(withoutDomainSuffix(item.title)),
            category: watchSynopsisCategory(findCategory(item.category)?.label || item.category, language),
            duration: item.duration,
            date: item.uploadDate,
            source: item.creator,
          },
          language,
        );
        // Runtime human synopsis is kept even when the title repeats a word the description filter
        // flags (that word is already the visible H1). Stored shards stay filtered.
        const stored = human ? "" : await loadSynopsis(item.id, language);
        const synopsis = human || (stored && isSafeManualDescription(stored) ? stored : "");
        if (synopsis) item = { ...item, synopsis };
      }
      return item === res.item ? res : { ...res, item };
    }
    return res;
  },
  head: ({ loaderData, match }) => {
    const ok = loaderData && loaderData.ok === true && loaderData.type === "detail";
    const item = ok ? loaderData.item : null;
    // Placeholder titles get a search-friendly generated title (head only; H1 unchanged).
    const gen = item ? generatedVideoSeo(item) : null;
    const curatedTitle = item ? curatedSeoTitle(item.id) : "";
    const rawTitle = curatedTitle
      ? curatedTitle
      : gen
      ? gen.title
      : item
        ? videoSeoTitle(item.title, item.category, item.duration)
        : "Video tidak ditemukan | Dr. Pinguin";
    const title = finalizeWatchTitle(localizedWatchTitle(rawTitle, match.context.watchLanguage, item?.category), match.context.watchLanguage);
    const ogTitle = gen ? gen.ogTitle : item ? toSeoTitleCase(cleanDisplayTitle(item.title)) : title;
    const synopsis = item && !item.noindex ? (item.synopsis || "").trim() : "";
    const description = item
      ? watchMetaDescription(
          {
            id: item.id,
            title: cleanDisplayTitle(item.title),
            category: item.category,
            duration: item.duration,
            quality: item.quality,
            description: item.description,
            creator: item.creator,
            year: item.year,
          },
          synopsis,
          match.context.watchLanguage,
        )
      : "Koleksi bokep Indo Dr. Pinguin. Konten 18+.";
    const image = item ? seoVideoThumbnail(item.id, item.thumbnail) : DEFAULT_OG;
    // Canonical keyword-slug URL (/watch/<id>/<slug>; bare /watch/<id> for placeholder titles).
    const canonicalPath = item ? watchPath(item.id, item.title) : "/";
    const url = item ? SITE_ORIGIN + canonicalPath : SITE_ORIGIN;
    const pageUrl = item ? SITE_ORIGIN + localizedPath(canonicalPath, match.context.watchLanguage) : url;
    const useVideyPlayer = item && isVideyItem(item);
    const server = item && !useVideyPlayer ? pickServer(item, match.search.s) : null;
    let mediaUrl: string | null = null;
    if (item && !isGoneVideo(server?.id ?? item.id)) {
      mediaUrl = useVideyPlayer
        ? videyFileOf(item)
        : (server?.url || item.video_url || item.qualities?.[0]?.url || "").trim() || null;
    }
    const mediaExtension = mediaUrl?.match(/\.(mp4|m4v|webm|mov)(?:$|[?#])/i)?.[1]?.toLowerCase();
    const contentUrl = mediaExtension ? mediaUrl : null;
    const videoType = mediaExtension === "webm" ? "video/webm"
      : mediaExtension === "mov" ? "video/quicktime"
      : mediaExtension ? "video/mp4" : "text/html";
    const videoMetas = mediaUrl && /^https?:\/\//i.test(mediaUrl) ? [
      { property: "og:video", content: mediaUrl },
      ...(/^https:\/\//i.test(mediaUrl) ? [{ property: "og:video:secure_url", content: mediaUrl }] : []),
      { property: "og:video:type", content: videoType },
      { property: "og:video:image", content: image },
    ] : [];
    const jsonLd = item && mediaUrl && !item.noindex
      ? videoJsonLd({
          id: item.id,
          pageUrl,
          title: structuredVideoName(item.title),
          description: synopsis || description,
          thumbnail: item.thumbnail,
          category: item.category,
          embedUrl: contentUrl ? null : mediaUrl,
          contentUrl,
          durationSec: item.duration,
          language: match.context.watchLanguage,
          views: item.views,
          uploadDate: item.uploadDate,
        })
      : null;

    return {
      meta: [
        { title },
        { name: "description", content: description },
        {
          name: "keywords",
          content: item
            ? `${categoryKeywords(item.category)}, ${item.title}, dr pinguin`
            : "bokep indo, dr pinguin, 18+",
        },
        { property: "og:type", content: "video.other" },
        { property: "og:site_name", content: OG_SITE_NAME },
        { property: "og:title", content: ogTitle },
        { property: "og:description", content: description },
        { property: "og:url", content: url },
        { property: "og:image", content: image },
        { property: "og:image:secure_url", content: image },
        // Label the real format: IndoAV posters are .webp (a jpeg label makes some previews skip them).
        { property: "og:image:type", content: ogImageType(image) },
        { property: "og:image:width", content: "1280" },
        { property: "og:image:height", content: "720" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: ogTitle },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: image },
        { name: "twitter:image:alt", content: OG_SITE_NAME },
        { name: "robots", content: item && !item.noindex ? "index,follow,max-image-preview:large,max-video-preview:120" : "noindex,follow" },
        { name: "rating", content: "adult" },
        ...videoMetas,
      ],
      links: [{ rel: "canonical", href: url }],
      scripts: item
        ? [
            ...(jsonLd ? [{ type: "application/ld+json", children: jsonLdString(jsonLd) }] : []),
            {
              type: "application/ld+json",
              children: jsonLdString(watchBreadcrumb(item.category, structuredVideoName(item.title), pageUrl, match.context.watchLanguage, isVideyItem(item))),
            },
            // Remembers a player tap made before hydration (early-play-tap.ts); no data inside.
            { children: EARLY_TAP_SCRIPT },
          ]
        : [],
    };
  },
  component: WatchPage,
});
