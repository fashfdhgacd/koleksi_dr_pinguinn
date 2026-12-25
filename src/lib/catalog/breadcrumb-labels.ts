import { localizedPath, type PublicLanguage } from "../public-locale.ts";
import { collectionLabel } from "../page-copy.ts";
import { findCategory } from "./categories.ts";
import { categorySlugFor } from "./category-seo.ts";

/** Home crumb label, same word the visible watch breadcrumb shows in each language. */
export const BREADCRUMB_HOME: Record<PublicLanguage, string> = { ms: "Laman utama", id: "Beranda", en: "Home" };

/** Public home URL of each language. "/" itself 301s to /ms, so the Indonesian home is /id. */
export const LANGUAGE_HOME_PATH: Record<PublicLanguage, string> = { ms: "/ms", id: "/id", en: "/en/home" };

const CATEGORIES_LABEL: Record<PublicLanguage, string> = { ms: "Kategori", id: "Kategori", en: "Categories" };

export function categoriesCrumbLabel(language: PublicLanguage): string {
  return CATEGORIES_LABEL[language];
}

export function pageCrumbLabel(page: number, language: PublicLanguage): string {
  return language === "en" ? `Page ${page}` : `Halaman ${page}`;
}

/**
 * Category name for the watch breadcrumb (visible nav and BreadcrumbList JSON-LD use this same
 * function, so the structured data matches what visitors see).
 * The stored Videy label is the internal "drpinguin videy"; the public name is "Videy".
 */
export function watchCategoryCrumbLabel(
  slug: string | undefined,
  rawCategory: string | null | undefined,
  language: PublicLanguage,
): string {
  // Internal slugs whose names read like school content are shown with the same neutral public
  // label the synopsis uses ("Dewasa" / "Adult"). URLs (/kategori/teen-18) stay unchanged.
  if (isNeutralAdultCategory(slug, rawCategory)) return language === "en" ? "Adult" : "Dewasa";
  if (slug === "videy") return language === "en" ? "Videy Indo" : "Videy";
  if (slug && (language === "ms" || language === "en")) return collectionLabel(slug, language);
  const label = (slug && findCategory(slug)?.label) || String(rawCategory || "").trim();
  // "bokep" carries the brand as its label; a breadcrumb only needs the category word.
  if (slug === "bokep") return "Bokep";
  return label;
}

const NEUTRAL_ADULT_CATEGORY_RE = /^(teen-18|college-18|abg|mahasiswi|teen[ -]?\(?18\+?\)?|college[ -]?\(?18\+?\)?)$/i;

/** True for the teen-18 / college-18 categories (and their legacy abg / mahasiswi names). */
export function isNeutralAdultCategory(slug: string | undefined, rawCategory?: string | null): boolean {
  return [slug, rawCategory].some((v) => NEUTRAL_ADULT_CATEGORY_RE.test(String(v || "").trim()));
}

/**
 * Visible category name on the watch page (badge under the title, "Kategori …" link, "Lainnya di …",
 * category chips): the breadcrumb label, except a raw internal slug is never shown as-is.
 */
export function watchCategoryDisplayLabel(
  category: string | null | undefined,
  language: PublicLanguage,
  slug: string | undefined = categorySlugFor(category),
): string {
  const label = watchCategoryCrumbLabel(slug, category, language);
  if (isNeutralAdultCategory(undefined, label)) return language === "en" ? "Adult" : "Dewasa";
  return label;
}

/** Category slug the watch breadcrumb links to (Videy items always point at /kategori/videy). */
export function watchBreadcrumbCategorySlug(category: string | null | undefined, videy: boolean): string | undefined {
  if (videy) return "videy";
  return categorySlugFor(category);
}

const ORIGIN = "https://koleksidrpinguin.com";

/**
 * BreadcrumbList items for a category listing, on the page's own language and with absolute
 * canonical URLs: Home > Categories > Category [> Page N].
 * `categoryPath` is the internal path (/kategori/<slug> or /kategori/<slug>?periode=...).
 */
export function categoryBreadcrumbItems(input: {
  language: PublicLanguage;
  name: string;
  categoryPath: string;
  page?: number;
  pagePath?: string;
}): Array<{ name: string; url: string }> {
  const { language } = input;
  const items = [
    { name: BREADCRUMB_HOME[language], url: ORIGIN + LANGUAGE_HOME_PATH[language] },
    { name: categoriesCrumbLabel(language), url: ORIGIN + localizedPath("/kategori", language) },
    { name: input.name, url: ORIGIN + localizedPath(input.categoryPath, language) },
  ];
  if (input.page && input.page > 1 && input.pagePath) {
    items.push({ name: pageCrumbLabel(input.page, language), url: ORIGIN + localizedPath(input.pagePath, language) });
  }
  return items;
}
