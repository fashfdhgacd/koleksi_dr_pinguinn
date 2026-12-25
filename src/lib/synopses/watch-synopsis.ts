import { isSafeManualDescription } from "@/lib/seo";
import { synopsisCategoryLabel, type SynopsisLanguage } from "./human-synopsis";

/**
 * Public category name for a runtime watch synopsis.
 * Internal slugs ("teen-18", "college-18") and labels the description safety filter rejects
 * (for example "Teen (18+)") become the neutral public label "Dewasa" / "Adult".
 */
export function watchSynopsisCategory(label: string | null | undefined, language: SynopsisLanguage): string {
  const raw = String(label || "").replace(/\s+/g, " ").trim();
  const neutral = language === "en" ? "Adult" : "Dewasa";
  if (!raw) return language === "en" ? "Indonesian" : "Indo";
  const mapped = synopsisCategoryLabel(raw);
  const slugLike = /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(mapped) || /^(teen-18|college-18|abg)$/i.test(raw);
  if (slugLike || !isSafeManualDescription(mapped) || /\bteen\b/i.test(mapped)) return neutral;
  return mapped;
}
