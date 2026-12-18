import { SEO_KEEP_VIDEY } from "./seo-keep-videy.ts";

/**
 * Thin Videy watch pages. Scaled, near-identical Videy clips are a scaled-content signal for Google
 * (Dec 2026 Spam Update, 8-9 Dec). A thin Videy page stays 100% playable, clickable and listed for
 * visitors, but is noindex,follow and left out of every sitemap (/, /en, /ms watch sitemaps all come from
 * the same entry list), IndexNow and the auto-posters, until the owner gives it a real description.
 *
 * Never thin (always indexable):
 *  - ids in seo-keep-videy.ts (Search Console: >=1 click or >=5 impressions, 10 Sep-8 Dec 2026);
 *  - Videy pages with an owner-written description (/pemilik "Edit").
 *
 * Thin (Videy, not kept, no owner description):
 *  1. bot placeholder title ("Koleksi Videy #0123", "Bokep Videy Indo 0786", old rotating upload titles);
 *  2. empty title, or a title that is just a link / file name ("cdn.videy.co/AbC.mp4");
 *  3. auto-collected by Antrean Videy (added on/after ANTREAN_VIDEY_START) with no owner-edited title or
 *     description: scraped social-feed caption only;
 *  4. a title with fewer than MIN_CAPTION_WORDS real words once the generic "Koleksi Videy" / "Bokep Videy
 *     Indo" prefix is removed (ultra-thin generic title).
 * An owner-edited title (/pemilik) lifts rules 3 and 4, never rules 1 and 2.
 */
const PLACEHOLDER_RE =
  /^(?:Koleksi Videy #?\d+|Bokep Videy Indo \d+|(?:Video Viral Videy Indo Terbaru|Link Videy Viral Hari Ini|Bokep Videy Indo Viral|Videy Viral Terbaru|Video Videy Indo Lagi Rame|Link Videy Bokep Indo) \d+)$/i;

/** First day Antrean Videy (bot collector + /pemilik review tab, PR #342) could add clips. */
export const ANTREAN_VIDEY_START = "2026-12-06";
const ANTREAN_VIDEY_START_MS = Date.parse(`${ANTREAN_VIDEY_START}T00:00:00+07:00`);
/** Fewer real words than this after the generic prefix = ultra-thin generic title. */
export const MIN_CAPTION_WORDS = 4;

const GENERIC_PREFIX_RE =
  /^(?:Koleksi Videy|Bokep Videy Indo(?: Viral)?|Video Viral Videy Indo Terbaru|Link Videy Viral Hari Ini|Videy Viral Terbaru|Video Videy Indo Lagi Rame|Link Videy Bokep Indo|Video Videy|Link Videy|Videy)\b[\s#:-]*/i;
const URLISH_RE = /(?:https?:\/\/|www\.|(?:^|[\s/])(?:cdn\.)?videy\.co\b|\.(?:mp4|webm|mov|m4v)(?:\s|$|\?))/i;

const KEEP = new Set<string>(SEO_KEEP_VIDEY);

function stripBrand(title: string | null | undefined): string {
  return String(title || "").replace(/\s*[-\u2013|]\s*koleksidrpinguin\.com\s*$/i, "").trim();
}

export function isPlaceholderVideyTitle(title: string | null | undefined): boolean {
  return PLACEHOLDER_RE.test(stripBrand(title));
}

/** Empty, or only a link / file name. */
export function isUrlishVideyTitle(title: string | null | undefined): boolean {
  const t = stripBrand(title);
  return !t || URLISH_RE.test(t);
}

/** Real words left in a Videy title after the generic prefix and numbers are removed. */
export function videyCaptionWords(title: string | null | undefined): number {
  const rest = stripBrand(title).replace(GENERIC_PREFIX_RE, "");
  return rest.split(/[^\p{L}\p{N}]+/u).filter((w) => /\p{L}/u.test(w)).length;
}

/** True when the clip was added on/after the day Antrean Videy started (createdAt / date: ISO, yyyy-mm-dd or epoch). */
export function isAutoCollectedVideyDate(raw: string | number | null | undefined): boolean {
  if (raw == null || raw === "") return false;
  let ms: number;
  if (typeof raw === "number") ms = raw < 1e12 ? raw * 1000 : raw;
  else {
    const s = raw.trim();
    ms = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T12:00:00+07:00`) : Date.parse(s);
  }
  return Number.isFinite(ms) && ms >= ANTREAN_VIDEY_START_MS;
}

/** Caption words that do not describe the video (generic feed filler and link leftovers). */
const FILLER_WORDS = new Set(
  (
    "new update updates updated content contents video videos vid vids link links here watch full fullnya nonton " +
    "klik click more lanjut cek check today tonight morning afternoon evening night good everyone sample post posted " +
    "follow like share subscribe join grub grup group tele telegram channel dm pm bio profile akun account daily " +
    "collection koleksi 18 porn adult slut nsfw xxx hd viral terbaru bokep videy indo the a an and or of to for in on " +
    "is my me you your this that with from by at it its all only free"
  ).split(/\s+/),
);

/** Link leftovers the title sanitizer can miss (mirror hosts, "?id", "v id", bare file names). */
const LINK_LEFTOVER_RE =
  /(?:\.(?:mp4|mov|webm)\b|\bv\s+id\b|\bid\s*[:=]|videy\.ec|videil|doodestream|slicedrv|blogspot|pages\.dev|\bcdn[-.]|\.(?:com|net|xyz|web|site)\b)/i;

const SCHOOL_CUE_RE = /(?:\b(?:school|sekolah|seragam|siswa|siswi|pelajar|smp|sma|smk|bocil|bocah)\b|制服|学生)/iu;

/** Words that describe the video, after removing generic prefixes, numbers, filler and link leftovers. */
export function videyDescriptiveWords(title: string | null | undefined): number {
  const rest = stripBrand(title).replace(GENERIC_PREFIX_RE, "");
  return rest
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => /\p{L}{2,}/u.test(w) && !FILLER_WORDS.has(w.toLowerCase()) && !/\d/.test(w) && !(/[A-Z]/.test(w) && /[a-z]/.test(w) && w.length >= 7))
    .length;
}

/** A real, descriptive title: not a placeholder/link, no link leftovers, >= 3 describing words. */
export function isDescriptiveVideyTitle(title: string | null | undefined): boolean {
  if (isPlaceholderVideyTitle(title) || isUrlishVideyTitle(title)) return false;
  if (LINK_LEFTOVER_RE.test(stripBrand(title))) return false;
  // School cues (incl. Japanese 制服 "school uniform") stay out of Google even when the minor filter cleared them.
  if (SCHOOL_CUE_RE.test(stripBrand(title))) return false;
  return videyDescriptiveWords(title) >= 3;
}

export type ThinVideyInput = {
  id: string;
  title?: string | null;
  videy: boolean;
  /** Owner-written description (/pemilik "Edit"). */
  description?: string | null;
  /** The owner edited the title in /pemilik or overrides.json (not a scraped caption). */
  ownerTitle?: boolean;
  /** createdAt ?? date of the catalog item. */
  collectedAt?: string | number | null;
};

export function isThinVideyPage(input: ThinVideyInput): boolean {
  if (!input.videy || KEEP.has(input.id)) return false;
  if (typeof input.description === "string" && input.description.trim()) return false;
  if (isPlaceholderVideyTitle(input.title) || isUrlishVideyTitle(input.title)) return true;
  if (input.ownerTitle) return false;
  // 19 Dec 2026 (Doni): approved Antrean Videy clips WITH a real descriptive title may be indexed
  // (they carry the direct cdn.videy.co mp4 as video:content_loc). Auto-collected clips whose caption
  // is generic ("New Update"), link leftovers, or too short stay thin/noindex, like numbered titles.
  if (isAutoCollectedVideyDate(input.collectedAt)) return !isDescriptiveVideyTitle(input.title);
  return videyCaptionWords(input.title) < MIN_CAPTION_WORDS;
}

/** isThinVideyPage for a raw catalog item (sitemap entries and the watch page use the same call). */
export function isThinVideyItem(
  item: { id: string; title?: unknown; ownerDescription?: unknown; ownerTitle?: unknown; createdAt?: unknown; date?: unknown },
  videy: boolean,
): boolean {
  const at = item.createdAt ?? item.date;
  return isThinVideyPage({
    id: item.id,
    videy,
    title: typeof item.title === "string" ? item.title : "",
    description: typeof item.ownerDescription === "string" ? item.ownerDescription : "",
    ownerTitle: item.ownerTitle === true,
    collectedAt: typeof at === "string" || typeof at === "number" ? at : null,
  });
}
