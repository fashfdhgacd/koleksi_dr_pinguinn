import { createFileRoute, notFound } from "@tanstack/react-router";
import { SeoHubPage } from "@/components/video/seo-hub-page";
import { isValidHubMonth, monthlyHubCopy } from "@/lib/catalog/seo-hubs-meta";
import { decodePublicPath } from "@/lib/public-locale";
import { jsonLdString } from "@/lib/json-ld";
import { DEFAULT_OG, HOME_CANONICAL, SITE_NAME, SITE_ORIGIN, breadcrumbJsonLd, collectionPageJsonLd, loaderItems } from "@/lib/seo";

export const Route = createFileRoute("/terbaik/$month")({
  beforeLoad: ({ params, location }) => {
    if (!isValidHubMonth(params.month)) throw notFound();
    return { hubLanguage: decodePublicPath(location.publicHref.split(/[?#]/)[0]).language };
  },
  loader: async ({ params }) => {
    if (!isValidHubMonth(params.month)) throw notFound();
    return (await import("@/lib/catalog/seo-hubs")).queryMonthlyHub(params.month);
  },
  head: ({ params, loaderData, match }) => {
    if (!isValidHubMonth(params.month)) return { meta: [{ name: "robots", content: "noindex,follow" }] };
    const lang = match.context.hubLanguage === "id" ? "id" : "ms";
    const copy = monthlyHubCopy(params.month, lang);
    const url = `${SITE_ORIGIN}/ms/terbaik/${params.month}`;
    const enUrl = `${SITE_ORIGIN}/en/best/${params.month}`;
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
  component: function TerbaikHubComponent() {
    const data = Route.useLoaderData();
    const { month } = Route.useParams();
    const { hubLanguage } = Route.useRouteContext();
    const lang = hubLanguage === "id" ? "id" : "ms";
    const copy = monthlyHubCopy(month, lang);
    return <SeoHubPage language={lang} h1={copy.h1} intro={copy.intro} items={data.items} total={data.total} activePath={`/ms/terbaik/${month}`} />;
  },
});
