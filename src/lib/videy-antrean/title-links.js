/**
 * Link-text removal for Antrean Videy titles (all sources: Bluesky, Telegram, Lemmy, Nostr, Mastodon,
 * seed, ...). Bluesky link posts write bare mirror links without a scheme, e.g.
 * "New + Video Link videil.com?id ZfzokPbk1 videil.com?id TSynBco91", and that text became the title.
 * Imports only core.js, so the collector (GitHub Actions), the Worker and plain node scripts share it.
 */
import { fallbackTitle, fallbackTitleNumber, isUsableTitle } from "./core.js";

const TLDS =
  "com|net|org|co|io|me|dev|app|id|xyz|icu|biz|info|to|cc|tv|ly|link|site|online|live|pw|ws|top|club|fun|space|store|pro|vip|one|pics|video|porn|xxx|ru|uk|us|in|my|ph|blog|page";

/** Bare "domain.tld" (optionally with path / query), not preceded by a letter, digit or dot. */
const BARE_DOMAIN = new RegExp(
  String.raw`(?<![\p{L}\p{N}.@])(?:www\.)?(?:[\p{L}\p{N}-]+\.)+(?:${TLDS})\b(?:[/?#][^\s]*)?`,
  "giu",
);

const LINK_PATTERNS = [
  // Dots shown as spaces ("cdn videl co.blogspot.com?id X").
  /\bcdn\s+videl\s+co\.blogspot\.com\b(?:\s*\?\s*id\s*=?\s*[A-Za-z0-9_-]*)?/gi,
  /\bhttps?:\/\/[^\s<>"']+/gi, // with scheme
  /\bwww\.[^\s<>"']+/gi,
  // "videil.com?id XXXX", "videyaku.pages.dev ?id XXXX", "videycomp.blogspot.com ?id=XXXX"
  /(?<![\p{L}\p{N}.])(?:[\p{L}\p{N}-]+\s*\.\s*)+[\p{L}]{2,}\s*\?\s*id\s*=?\s*[A-Za-z0-9_-]*/giu,
  // "videil.com XXXX.mp4", "cdn.videy.co/XXXX.mp4", "doodestream.com d XXXX", "videy.doodestream.com XXXX"
  /(?<![\p{L}\p{N}.])(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?:\s*\/\s*[^\s]*)?(?:\s+d)?\s+[A-Za-z0-9]{8}[12](?:\.(?:mp4|mov))?\b/giu,
  BARE_DOMAIN,
  /\b(?:t\.me|telegram\.me)\/\S*/gi,
  /@[A-Za-z0-9_]{2,}/g,
  /#[^\s#]*\.[^\s#]*/g, // hashtags made of links (#videil.com)
  /\b[A-Za-z0-9]{8}[12]\.(?:mp4|mov)\b/gi, // stray file names
  /\?\s*id\b\s*=?\s*[A-Za-z0-9_-]*/gi, // stray "?id XXXX"
];

const PHRASES = [
  /\bnew\s*\+/gi,
  /\bvid[eo]o?\s*links?\b\s*:?/gi, // "Video Link", "Vido Link"
  /\blinks?\s*:/gi,
  /\bfull\s+videos?\b\s*:?/gi,
];

const BRAND_END = /\s*-\s*koleksidrpinguin\.com\s*$/i;

/** True when a title carries link text (used to decide whether stored titles need rewriting). */
/** @param {unknown} raw */
export function hasLinkText(raw) {
  const s = String(raw || "").replace(BRAND_END, "");
  if (/https?:\/\/|www\.|\?\s*id\b|videil|videy\.co|doodestream|blogspot|t\.me\//i.test(s)) return true;
  return new RegExp(BARE_DOMAIN.source, "iu").test(s.replace(/koleksi_?dr_?pinguin(?:\.|\s+|_)(?:com|site)/gi, " "));
}

/**
 * Remove links, link ids, @handles, link hashtags, link phrases and leftover punctuation.
 * Returns the cleaned text (may be ""), never a fallback. A trailing " - koleksidrpinguin.com"
 * brand suffix (published catalog titles) is kept.
 * @param {unknown} raw @returns {string}
 */
export function stripTitleLinks(raw) {
  const original = String(raw || "").trim();
  // Titles without link text are returned untouched (no punctuation / spacing changes).
  if (!hasLinkText(original)) return original;
  let s = original.normalize("NFKC");
  const brand = BRAND_END.test(s);
  if (brand) s = s.replace(BRAND_END, "");
  for (let pass = 0; pass < 2; pass++) for (const re of LINK_PATTERNS) s = s.replace(re, " ");
  // Videy ids left standing alone (mixed case + digits, 9 chars ending in 1 or 2).
  s = s.replace(
    /(?<![\p{L}\p{N}])(?=[A-Za-z0-9]{9}(?![\p{L}\p{N}]))(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]{8}[12](?![\p{L}\p{N}])/gu,
    " ",
  );
  for (const re of PHRASES) s = s.replace(re, " ");
  s = s
    .replace(/https?:?\/?\/?/gi, " ")
    .replace(/[?=]+\s*/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;!?])/g, "$1")
    .replace(/^[\s\-–—.,:;!?+/|&()#*"'`~]+|[\s\-–—.,:;/|&(#*"'`~]+$/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!/\p{L}{2,}/u.test(s)) s = "";
  return brand && s ? `${s} - koleksidrpinguin.com` : s;
}


/**
 * Queue / history title: link text removed; when nothing usable is left, the item's numbered
 * fallback title ("Koleksi Videy #4240"). Numbered fallback titles are returned unchanged.
 * @param {unknown} title @param {number} [num] @returns {string}
 */
export function cleanAntreanTitle(title, num = 0) {
  const t = String(title || "").trim();
  if (!t || fallbackTitleNumber(t)) return t;
  const s = stripTitleLinks(t);
  if (s === t) return t;
  if (!isUsableTitle(s) || hasLinkText(s)) return fallbackTitle(num || 0);
  return s;
}

/**
 * Published catalog title (may end with " - koleksidrpinguin.com"): link text removed; when nothing
 * usable is left, "Koleksi Videy #<num>" (plus the brand suffix when the original had it).
 * @param {unknown} title @param {number} [num] @returns {string}
 */
export function cleanPublishedTitle(title, num = 0) {
  const t = String(title || "").trim();
  const s = stripTitleLinks(t);
  if (s === t) return t;
  const brand = BRAND_END.test(t);
  const base = s.replace(BRAND_END, "");
  if (base && isUsableTitle(base) && !hasLinkText(base)) return s;
  const fb = fallbackTitle(num || 0);
  return brand ? `${fb} - koleksidrpinguin.com` : fb;
}
