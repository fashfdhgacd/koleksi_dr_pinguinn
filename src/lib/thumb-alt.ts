import type { PublicLanguage } from "./public-locale";

/**
 * Localised, descriptive thumbnail alt text for video cards (Google Image / Video search).
 * The video title stays intact; only a short language cue is added, plus the runtime when known.
 */
export function thumbnailAlt(
  title: string | null | undefined,
  language: PublicLanguage,
  opts: { category?: string | null; durationLabel?: string | null } = {},
): string {
  // Same cleanup as structuredVideoName (seo.ts pulls in "@/" aliases that node --test cannot load).
  const name = String(title || "")
    .replace(/\s*[-–|]\s*koleksidrpinguin\.com\s*$/i, "")
    .replace(/\s*[([]\s*(?:koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*[-–|]\s*koleksidrpinguin\.com\s*$/i, "")
    .trim();
  const tudung = /\b(?:tudung|bertudung)\b/i.test(name);
  const dur = opts.durationLabel && opts.durationLabel !== "\u2014" ? opts.durationLabel : "";
  if (language === "en") {
    const hijab = tudung || /\b(?:hijab|jilbab)\b/i.test(name) ? "Malay hijab " : "";
    return `${hijab}Video thumbnail: ${name}${dur ? `, ${dur}` : ""}`;
  }
  if (language === "ms") {
    return `Gambar kecil video${tudung ? " tudung" : ""}: ${name}${dur ? `, ${dur}` : ""}`;
  }
  return `Thumbnail video${tudung ? " hijab" : ""}: ${name}${dur ? `, ${dur}` : ""}`;
}
