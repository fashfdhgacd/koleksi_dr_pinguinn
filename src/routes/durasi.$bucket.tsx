import { createFileRoute, notFound } from "@tanstack/react-router";
import { SeoHubPage } from "@/components/video/seo-hub-page";
import { findDurationHubByMsSlug } from "@/lib/catalog/seo-hubs-meta";
import { decodePublicPath } from "@/lib/public-locale";
import { jsonLdString } from "@/lib/json-ld";
import { DEFAULT_OG, HOME_CANONICAL, SITE_NAME, SITE_ORIGIN, breadcrumbJsonLd, collectionPageJsonLd, loaderItems } from "@/lib/seo";

export const Route = createFileRoute("/durasi/$bucket")({
  beforeLoad: ({ params, location }) => {
    const meta = findDurationHubByMsSlug(params.bucket);
    if (!meta) throw notFound();
    return { hubLanguage: decodePublicPath(location.publicHref.split(/[?#]/)[0]).language, meta };
  },
  loader: async ({ params }) => {
    const meta = findDurationHubByMsSlug(params.bucket);
    if (!meta) throw notFound();
    return (await import("@/lib/catalog/seo-hubs")).queryDurationHub(meta.key);
  },
  head: ({ params, loaderData, match }) => {
    const meta = findDurationHubByMsSlug(params.bucket);
    if (!meta) return { meta: [{ name: "robots", content: "noindex,follow" }] };
    const lang = match.context.hubLanguage === "id" ? "id" : "ms";
    const copy = meta.copy[lang];
    const url = `${SITE_ORIGIN}${meta.msPath}`;
    const enUrl = `${SITE_ORIGIN}${meta.enPath}`;
    return {
      meta: [
        { title: copy.title },
        { name: "description", content: copy.description },
        { property: "og:title", content: copy.title },
        { property: "og:description", content: copy.description },
        { property: "og:url", content: url },
        { property: "og:type", content: "website" },
        { property: "og:image", content: DEFAULT_OG },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "robots", content: "index,follow,max-image-preview:large" },
        { name: "rating", content: "adult" },
      ],
      links: [
        { rel: "canonical", href: url },
        { rel: "alternate", hrefLang: "ms", href: url },
        { rel: "alternate", hrefLang: "en", href: enUrl },
        { rel: "alternate", hrefLang: "x-default", href: url },
      ],
      scripts: [
        {
          type: "application/ld+json",
          children: jsonLdString(collectionPageJsonLd({ name: copy.h1, url, description: copy.description, items: loaderItems(loaderData), language: lang })),
        },
        {
          type: "application/ld+json",
          children: jsonLdString(breadcrumbJsonLd([{ name: SITE_NAME, url: HOME_CANONICAL }, { name: copy.h1, url }])),
        },
      ],
    };
  },
  component: function DurasiHubComponent() {
    const data = Route.useLoaderData();
    const { meta, hubLanguage } = Route.useRouteContext();
    const lang = hubLanguage === "id" ? "id" : "ms";
    const copy = meta.copy[lang];
    return <SeoHubPage language={lang} h1={copy.h1} intro={copy.intro} items={data.items} total={data.total} activePath={meta.msPath} />;
  },
});
