import { cleanDisplayTitle, editorialWatchDescription, manualDescription, numberedVideyDescription, withoutDomainSuffix } from "@/lib/seo";
import type { VideoDetail } from "@/lib/catalog/types";
import type { PublicLanguage } from "@/lib/public-locale";
import { findCategory } from "@/lib/catalog/categories";
import { humanSynopsis } from "@/lib/synopses/human-synopsis";
import { watchSynopsisCategory } from "@/lib/synopses/watch-synopsis";

/** Old generated synopsis shapes that must never be shown again. */
const OLD_SYNOPSIS_RE = /dalam koleksi|in the .{0,40}collection|\bteen-18\b|\bcollege-18\b/i;

export function watchSummary(item: VideoDetail, language: PublicLanguage, translate: (text: string) => string): string {
  // Owner-written text (/pemilik) always wins. Owner text is Indonesian: shown on id/ms, never on
  // English pages (same rule as publicWatchDescription in seo.ts).
  const owner = language === "en" ? "" : manualDescription(item);
  if (owner) return owner;
  // Human synopsis from the 18 approved templates (ID / MS / EN), picked by a stable hash of the
  // video id. Computed from the page's own facts, so every watch page gets it right away and in
  // its own language (the stored shard is only a fallback).
  // The category is always a public label: internal slugs ("teen-18") and labels the description
  // safety filter would reject become "Dewasa" / "Adult". The generated text itself is shown even
  // when the video title contains a word that filter flags: the title is already the visible H1,
  // and dropping the template here only brought back the old "Tonton ... dalam koleksi <slug>" line.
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
  if (human) return human;
  // Offline unique synopsis (public/synopses shard), attached by the watch loader when present.
  const synopsis = (item.synopsis || "").trim();
  if (synopsis && !OLD_SYNOPSIS_RE.test(synopsis)) return synopsis;
  const authored = (language === "en" ? "" : editorialWatchDescription(item)) || numberedVideyDescription(item, language);
  if (authored) return authored;

  // Last resort (no usable title): short neutral line, never the internal category slug.
  const title = cleanDisplayTitle(withoutDomainSuffix(item.title));
  const neutral =
    language === "en"
      ? (title ? `“${title}” is ready to play right here.` : "This video is ready to play right here.")
      : language === "ms"
        ? (title ? `“${title}” sedia untuk ditonton di sini.` : "Video ini sedia untuk ditonton di sini.")
        : (title ? `“${title}” siap diputar di halaman ini.` : "Video ini siap diputar di halaman ini.");
  return item.episodes && item.episodes.length > 1
    ? neutral + " " + translate("Pilih episode lain dari daftar seri di halaman ini.")
    : neutral;
}
