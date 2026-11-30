import { usePublicHref, usePublicText } from "@/lib/public-ui";
import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/legal-page";
import { jsonLdString } from "@/lib/json-ld";
import { DEFAULT_OG, HOME_CANONICAL, SITE_NAME, SITE_ORIGIN, breadcrumbJsonLd } from "@/lib/seo";

const URL_TEMAN = `${SITE_ORIGIN}/teman`;
const TITLE = `Situs Teman & Direktori | ${SITE_NAME}`;
const DESCRIPTION =
  "Daftar situs teman dan direktori situs dewasa yang mencantumkan Koleksi Dr. Pinguin (koleksidrpinguin.com). Khusus 18+.";

/** Reciprocal links for adult-site directories that list koleksidrpinguin.com. */
export const TEMAN_LINKS = [
  {
    name: "Videy Hub (videyy.icu)",
    href: "https://videyy.icu/",
    note: "Situs saudara: semua video Videy viral dan terbaru, update tiap hari.",
  },
  {
    name: "Videqsss (videqsss.icu)",
    href: "https://videqsss.icu/",
    note: "Situs saudara: bokep Indo dari IndoAV dan UserBokep terbaru.",
  },
  {
    name: "Porn Whitelist: Indonesian Porn Sites",
    href: "https://pornwhitelist.com/indonesian-porn-sites/",
    note: "Direktori situs bokep Indonesia yang sudah dicek.",
  },
  {
    name: "The Porn List: Indonesian",
    href: "https://thepornlist.net/indonesian/",
    note: "Kumpulan situs video Indonesia.",
  },
  {
    name: "Niche Porn Sites",
    href: "https://nichepornsites.com/category/amateur/",
    note: "Direktori situs dewasa berdasarkan niche, termasuk kategori amatir.",
  },
  {
    name: "Listed on TheNinjaRank 18+",
    href: "https://theninjarank.com/adult/",
    note: "Direktori yang meninjau dan meranking situs dewasa 18+.",
  },
  {
    name: "AdultList",
    href: "https://adultlist.net/",
    note: "Direktori situs dewasa, termasuk kategori amatir dan Asia.",
  },
  {
    name: "Porn Free Sites",
    href: "https://pornfreesites.com/",
    note: "Direktori kumpulan situs bokep gratis.",
  },
  {
    name: "Big List of Porn",
    href: "https://biglistofporn.com/",
    note: "Daftar besar situs dewasa.",
  },
  {
    name: "Five Star Porn Sites",
    href: "https://fivestarpornsites.com/",
    note: "Direktori situs dewasa yang sudah mencantumkan koleksidrpinguin.com.",
  },
] as const;

export const Route = createFileRoute("/teman")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:url", content: URL_TEMAN },
      { property: "og:type", content: "website" },
      { property: "og:image", content: DEFAULT_OG },
      { name: "robots", content: "index,follow" },
    ],
    links: [{ rel: "canonical", href: URL_TEMAN }],
    scripts: [
      {
        type: "application/ld+json",
        children: jsonLdString(
          breadcrumbJsonLd([
            { name: SITE_NAME, url: HOME_CANONICAL },
            { name: "Situs Teman", url: URL_TEMAN },
          ]),
        ),
      },
    ],
  }),
  component: Page,
});

function Page() {
  const publicHref = usePublicHref();
  const localText = usePublicText();
  return (
    <LegalPage title={localText("Situs Teman & Direktori")}>
      <p>
        {localText("Situs saudara dan direktori di bawah ini terhubung dengan")} <strong>koleksidrpinguin.com</strong>{localText(". Semuanya khusus untuk pengunjung 18+.")}
      </p>
      <ul className="space-y-3">
        {TEMAN_LINKS.map((l) => (
          <li key={l.href} className="border border-white/15 p-3">
            <a className="font-semibold text-teal-400 underline-offset-2 hover:underline" href={publicHref(l.href)} target="_blank" rel="noopener">
              {l.name}
            </a>
            <p className="text-xs text-white/65">{l.note}</p>
          </li>
        ))}
      </ul>
      <p>
        {localText("Punya situs dewasa dan mau tukar link? Hubungi kami lewat halaman")}{" "}
        <a className="underline" href={publicHref("/kontak")}>
          {localText("Kontak")}
        </a>
        .
      </p>
    </LegalPage>
  );
}
