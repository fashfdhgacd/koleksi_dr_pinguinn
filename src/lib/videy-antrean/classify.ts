/**
 * Caption -> queue verdict for Antrean Videy, using the EXISTING upload filters (no new word lists):
 *  - blocked: hard minor / child terms (minor-lock.js, title-guard reject list, moderation "locked:"
 *    or detector-minor). Never queued, never shown to the owner, remembered as "blocked".
 *  - flagged: anything the upload path would hold or warn about (review-pending, school words,
 *    non-consent / sleeping / drunk, title-hold terms). Queued with a yellow note; never pre-ticked.
 * Title: cleaned caption with the site's usual cleanup (branding removed, ABG/teen -> 18+).
 */
import { cleanTitle, detectCategory } from "@/lib/bot/parse.js";
import { adultAgeWording } from "@/lib/bot/title-brand.js";
import { uploadModeration } from "@/lib/catalog/moderation.js";
import { lockedMinorReason } from "@/lib/catalog/minor-lock.js";
import { uploadRejectReason, uploadWarnReason } from "@/lib/bot/title-guard.js";
import { explainTerm, titleHold } from "@/lib/bot/title-hold.js";
import { isUsableTitle } from "@/lib/videy-antrean/core.js";
import { hasLinkText, stripTitleLinks } from "@/lib/videy-antrean/title-links.js";

export type Verdict = { title: string; blocked: boolean; flagged: boolean; reason: string; category: string };

const CATEGORY_LABEL: Record<string, string> = { lainnya: "videy", amatir: "videy", umum: "videy", bokep: "videy" };

function hardOk(t: string): boolean {
  return !uploadRejectReason(t) && !lockedMinorReason(t);
}

export function classifyCaption(caption: string, opts: { useTitle?: boolean } = {}): Verdict {
  const raw = String(caption || "").trim();
  // Filters run on the ORIGINAL caption words (before ABG -> 18+), so nothing is hidden by the rewrite.
  const reject = raw ? uploadRejectReason(raw) : "";
  const locked = raw ? lockedMinorReason(raw) : "";
  const mod = raw ? (uploadModeration(raw, { category: "videy" }) as { hide: string; review: string }) : { hide: "", review: "" };
  if (reject || locked || mod.hide.startsWith("locked:") || mod.hide === "detector-minor") {
    return { title: "", blocked: true, flagged: true, reason: reject || locked || mod.hide, category: "videy" };
  }
  const warn = raw ? uploadWarnReason(raw, "videy") : "";
  const hold = raw ? titleHold(raw, hardOk) : null;
  const reasonText = mod.review || (mod.hide ? mod.hide.replace(/^review-pending:\s*/, "") : "") || warn || (hold ? `${hold.term}${explainTerm(hold.term) ? ` (${explainTerm(hold.term)})` : ""}` : "");
  // Link text (bare mirror links like "videil.com?id ZfzokPbk1", "New + Video Link") never becomes a title.
  const noLinks = raw && opts.useTitle !== false ? stripTitleLinks(raw) : "";
  let title = noLinks ? adultAgeWording(cleanTitle(noLinks)) : "";
  if (title) title = stripTitleLinks(title);
  if (!isUsableTitle(title) || title === "Video" || hasLinkText(title)) title = "";
  const cat = title ? String(detectCategory(title) || "videy") : "videy";
  return { title, blocked: false, flagged: Boolean(reasonText), reason: reasonText, category: CATEGORY_LABEL[cat] || cat };
}
