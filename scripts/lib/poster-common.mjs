/**
 * Shared helpers for the auto-posters (Bluesky, Nostr, Telegraph, MyVidster, FediNSFW).
 * Pure: no network, no secrets. Tested in scripts/poster-common.test.mjs.
 */
import { watchPathOf } from "./watch-slugs.mjs";

export const ORIGIN = "https://koleksidrpinguin.com";

/**
 * Bot placeholder Videy titles ("Koleksi Videy #0123", "Bokep Videy Indo 0786", old rotating upload
 * titles). Same pattern as src/lib/catalog/thin-videy.ts (PLACEHOLDER_RE); the test keeps them in
 * sync. Those pages are noindex and out of the sitemap, and a post titled "Koleksi Videy #2900"
 * says nothing to anyone, so posters never promote them (not even the SEO_KEEP_VIDEY ids).
 */
export const PLACEHOLDER_VIDEY_RE =
  /^(?:Koleksi Videy #?\d+|Bokep Videy Indo \d+|(?:Video Viral Videy Indo Terbaru|Link Videy Viral Hari Ini|Bokep Videy Indo Viral|Videy Viral Terbaru|Video Videy Indo Lagi Rame|Link Videy Bokep Indo) \d+)$/i;

export function isPlaceholderTitle(title) {
  const t = String(title || "").replace(/\s*[-\u2013|]\s*koleksidrpinguin\.com\s*$/i, "").trim();
  return PLACEHOLDER_VIDEY_RE.test(t);
}

/**
 * English-language watch URL for foreign platforms: /en/watch/<id>/<slug> (slug known from the live
 * sitemap, else bare /en/watch/<id>, which the site 301s to the canonical slug).
 * @param {string} id
 * @param {Record<string,string>} [utm] query params (utm_source, ...); none = clean URL
 */
export function enWatchUrl(id, utm) {
  const q = utm && Object.keys(utm).length ? `?${new URLSearchParams(utm)}` : "";
  return `${ORIGIN}/en${watchPathOf(id)}${q}`;
}

/**
 * English discovery wording per catalog category: a plain label for post copy and lowercase
 * hashtags (people search these on Bluesky, Nostr, Mastodon-style networks and MyVidster).
 */
const CATEGORIES = {
  jav: { label: "Japanese JAV", tags: ["jav", "japanese"] },
  hentai: { label: "Hentai", tags: ["hentai", "anime"] },
  malaysia: { label: "Malay amateur", tags: ["malay", "melayu"] },
  chindo: { label: "Chinese Indonesian", tags: ["asian", "chinese"] },
  barat: { label: "Western", tags: ["western", "amateur"] },
  tante: { label: "Indonesian MILF", tags: ["milf", "indonesian"] },
  jilbab: { label: "Hijab", tags: ["hijab", "indonesian"] },
  istri: { label: "Indonesian wife", tags: ["wife", "indonesian"] },
  amatir: { label: "Asian amateur", tags: ["amateur", "asian"] },
  viral: { label: "Indonesian amateur", tags: ["indonesian", "amateur"] },
  videy: { label: "Indonesian amateur", tags: ["indonesian", "amateur"] },
  bokep: { label: "Indonesian", tags: ["indonesian", "asian"] },
  threesome: { label: "Threesome", tags: ["threesome", "asian"] },
  gangbang: { label: "Gangbang", tags: ["gangbang", "asian"] },
  anal: { label: "Anal", tags: ["anal", "asian"] },
  sepong: { label: "Blowjob", tags: ["blowjob", "asian"] },
  tobrut: { label: "Busty", tags: ["busty", "asian"] },
  colmek: { label: "Solo", tags: ["solo", "asian"] },
  lesbian: { label: "Lesbian", tags: ["lesbian", "asian"] },
  kantor: { label: "Office", tags: ["office", "asian"] },
  hotel: { label: "Hotel", tags: ["hotel", "asian"] },
  outdoor: { label: "Outdoor", tags: ["outdoor", "asian"] },
  kacamata: { label: "Glasses", tags: ["glasses", "asian"] },
  cantik: { label: "Pretty Asian", tags: ["asian", "babe"] },
  doggy: { label: "Doggy style", tags: ["doggystyle", "asian"] },
  kompilasi: { label: "Compilation", tags: ["compilation", "asian"] },
};
const DEFAULT_CATEGORY = { label: "Asian amateur", tags: ["asian", "amateur"] };

/** Malay (not Indonesian) wording: the "bokep" bucket holds a lot of Malaysian clips (MXDrop imports). */
const MALAY_TITLE_RE = /(?:^|[^\p{L}\p{N}])(?:awek|awk|mly|melayu|malay\w*|tudung|uitm|amoi|lucah|cikgu|isteri|pepek|konek)(?![\p{L}\p{N}])/iu;

function categoryOf(item) {
  const c = String(item?.category || "").toLowerCase().trim();
  if (c !== "jav" && c !== "hentai" && MALAY_TITLE_RE.test(String(item?.title || ""))) return CATEGORIES.malaysia;
  return CATEGORIES[c] || DEFAULT_CATEGORY;
}

/** "Japanese JAV", "Malay", ... (never empty). */
export function categoryLabel(item) {
  return categoryOf(item).label;
}

/** Lowercase hashtag words (no #) for an item: category words first, then `base`, at most `max`, unique. */
export function hashtagsFor(item, { base = [], max = 3 } = {}) {
  const out = [];
  for (const t of [...base.slice(0, 1), ...categoryOf(item).tags, ...base.slice(1)]) {
    if (/^[a-z0-9]{2,24}$/.test(t) && !out.includes(t)) out.push(t);
  }
  return out.slice(0, max);
}
