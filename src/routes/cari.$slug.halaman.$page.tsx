import { createFileRoute, notFound, redirect, useNavigate } from "@tanstack/react-router";
import { cariHref, parseHalamanParam } from "@/lib/catalog/halaman";
import { findLanding, successorLandingSlug } from "@/lib/catalog/landing";
import { SITE_ORIGIN } from "@/lib/seo";
import { decodePublicPath, localizedPath } from "@/lib/public-locale";
import { CariExperience, landingHead, loadLanding } from "./cari.$slug";

/** /cari/<slug>/halaman/N */
export const Route = createFileRoute("/cari/$slug/halaman/$page")({
  beforeLoad: ({ params }) => {
    const page = params.page === "1" ? 1 : parseHalamanParam(params.page);
    const successor = successorLandingSlug(params.slug);
    if (successor) {
      throw redirect({ href: `${SITE_ORIGIN}${cariHref(successor, page || 1)}`, statusCode: 301 });
    }
    if (!findLanding(params.slug)) throw notFound();
    if (params.page === "1") {
      throw redirect({ href: `${SITE_ORIGIN}${cariHref(params.slug, 1)}`, statusCode: 301 });
    }
    if (!page) throw notFound();
  },
  loader: async ({ params, location }) => {
    const requested = parseHalamanParam(params.page) || 2;
    const data = await loadLanding(params.slug, requested);
    // Same overflow fix as the English/Malay collections: no 200 duplicates past the last page.
    const served = data && data.ok && "page" in data && typeof data.page === "number" ? data.page : requested;
    if (requested > served) {
      const language = decodePublicPath(location.publicHref.split(/[?#]/)[0]).language;
      throw redirect({ href: `${SITE_ORIGIN}${localizedPath(cariHref(params.slug, served), language)}`, statusCode: 301 });
    }
    return data;
  },
  head: ({ params, loaderData }) => landingHead(params.slug, parseHalamanParam(params.page) || 2, loaderData),
  component: CariHalaman,
});

function CariHalaman() {
  const { slug, page: raw } = Route.useParams();
  const page = parseHalamanParam(raw) || 2;
  const data = Route.useLoaderData();
  const navigate = useNavigate({ from: "/cari/$slug/halaman/$page" });
  return (
    <CariExperience
      slug={slug}
      data={data}
      onPage={(next) => {
        if (next <= 1) navigate({ to: "/cari/$slug", params: { slug } });
        else if (next !== page) navigate({ to: "/cari/$slug/halaman/$page", params: { slug, page: String(next) } });
      }}
    />
  );
}
