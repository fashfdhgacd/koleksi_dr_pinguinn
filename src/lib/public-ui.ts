import { useRouterState } from "@tanstack/react-router";
import { englishCariRedirect } from "./catalog/en-landing.ts";
import { decodePublicPath, localizedPath, type PublicLanguage } from "./public-locale.ts";
import messages from "./public-messages.json" with { type: "json" };

const dictionary: Record<string, string[]> = messages;
export function translate(language: PublicLanguage, original: string, english?: string) {
  if (language === "id") return original;
  return language === "ms" ? (dictionary[original]?.[0] ?? original)
    : (english ?? dictionary[original]?.[1] ?? original);
}

export function usePublicLanguage() {
  return useRouterState({ select: s => decodePublicPath(s.location.publicHref.split(/[?#]/)[0]).language });
}

export function usePublicText() {
  const language = usePublicLanguage();
  return (original: string, english?: string) => translate(language, original, english);
}

/**
 * Public URL of an internal path. English /cari links go straight to the page that
 * /en/cari/<slug> would 301 to, so English pages do not link through redirects.
 */
export function publicHrefFor(href: string, language: PublicLanguage): string {
  const out = localizedPath(href, language);
  if (language !== "en" || !out.startsWith("/en/cari")) return out;
  const cut = out.search(/[?#]/);
  return englishCariRedirect(cut === -1 ? out : out.slice(0, cut), cut === -1 ? "" : out.slice(cut)) ?? out;
}

export function usePublicHref() {
  const language = usePublicLanguage();
  return (href: string) => publicHrefFor(href, language);
}
