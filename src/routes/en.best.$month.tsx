import { createFileRoute, notFound } from "@tanstack/react-router";
import { SeoHubPage } from "@/components/video/seo-hub-page";
import { isValidHubMonth, monthlyHubCopy } from "@/lib/catalog/seo-hubs-meta";
import { jsonLdString } from "@/lib/json-ld";
import { DEFAULT_OG, HOME_CANONICAL, SITE_NAME, SITE_ORIGIN, breadcrumbJsonLd, collectionPageJsonLd, loaderItems } from "@/lib/seo";

export const Route = createFileRoute("/en/best/$month")({
  beforeLoad: ({ params }) => {
    if (!isValidHubMonth(params.month)) throw notFound();
  },
  loader: async ({ params }) => {
    if (!isValidHubMonth(params.month)) throw notFound();
    return (await import("@/lib/catalog/seo-hubs")).queryMonthlyHub(params.month);
  },
  head: ({ params, loaderData }) => {
    if (!isValidHubMonth(params.month)) return { meta: [{ name: "robots", content: "noindex,follow" }] };
    const copy = monthlyHubCopy(params.month, "en");
    const url = `${SITE_ORIGIN}/en/best/${params.month}`;
    const msUrl = `${SITE_ORIGIN}/ms/terbaik/${params.month}`;
    return {
      meta: [
        { title: copy.title },
        { name: "description", content: copy.description },
        { property: "og:title", content: copy.title },
        { property: "og:description", content: copy.description },
        { property: "og:url", content: url },
        { property: "og:type", content: "website" },
        { property: "og:locale", content: "en" },
        { property: "og:image", content: DEFAULT_OG },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "robots", content: "index,follow,max-image-preview:large" },
        { name: "rating", content: "adult" },
      ],
      links: [
        { rel: "canonical", href: url },
        { rel: "alternate", hrefLang: "en", href: url },
        { rel: "alternate", hrefLang: "ms", href: msUrl },
        { rel: "alternate", hrefLang: "x-default", href: msUrl },
      ],
      scripts: [
        {
          type: "application/ld+json",
          children: jsonLdString(collectionPageJsonLd({ name: copy.h1, url, description: copy.description, items: loaderItems(loaderData), language: "en" })),
        },
        {
          type: "application/ld+json",
          children: jsonLdString(breadcrumbJsonLd([{ name: SITE_NAME, url: HOME_CANONICAL }, { name: "English", url: `${SITE_ORIGIN}/en` }, { name: copy.h1, url }])),
        },
      ],
    };
  },
  component: function EnBestHubComponent() {
    const data = Route.useLoaderData();
    const { month } = Route.useParams();
    const copy = monthlyHubCopy(month, "en");
    return <SeoHubPage language="en" h1={copy.h1} intro={copy.intro} items={data.items} total={data.total} activePath={`/en/best/${month}`} />;
  },
});
