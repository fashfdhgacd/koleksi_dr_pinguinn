/**
 * Shared content rules for Antrean Videy (collector + API + tests).
 *  - Drop gay / male-male / trans-fetish posts (text, hashtags, handle, display name).
 *  - Lemmy: only NSFW communities or NSFW posts; drop news/general.
 *  - Nostr: require a videy link plus an adult signal; drop news/general.
 * No I/O here. Author blocklists may be passed in (config seed + D1).
 */
import { sourceGroup } from "./config.js";

/** Known posters of gay content, from real queue review (7 Dec 2026). */
export const BLOCKED_AUTHORS = {
  bsky: ["mrincognito85.bsky.social", "domtopatl.bsky.social"],
  nostr: [],
};

const GAY_PHRASES = [
  "sesama jenis",
  "cowok sama cowok",
  "cowok-cowok",
  "sesama lelaki",
  "sesama pria",
  "laki sama laki",
  "pria dengan pria",
  "male male",
  "men only",
  "onlyfans boy",
  "boy pussy",
  "top daddy",
  "daddy top",
  "dom top",
  "gay bear",
  "bokep gay",
  "gay bokep",
  "gay indo",
  "gayindonesia",
  "bareback only",
  "bareback top",
  "top daddy",
];

const GAY_WORD_RE = new RegExp(
  String.raw`(?:^|[^\p{L}\p{N}])(?:` +
    [
      "gay",
      "gays",
      "gaybokep",
      "bokepgay",
      "gayindo",
      "homo",
      "homosexual",
      "homosexuals",
      "homoseksual",
      "homoseks",
      "twink",
      "twinks",
      "femboy",
      "femboys",
      "shemale",
      "shemales",
      "ladyboy",
      "ladyboys",
      "tranny",
      "trannies",
      "tgirl",
      "t-girl",
      "transgender",
      "sissy",
      "sissies",
      "yaoi",
      "bara",
      "lgbt",
      "lgbtq",
      "lgbtqia",
      "domtop",
      "topbot",
      "top-bot",
      "boypussy",
      "ottergay",
      "trans",
    ].join("|") +
    String.raw`)(?:$|[^\p{L}\p{N}])`,
  "iu",
);

const GAY_HANDLE_RE = /gay|twink|homo|ladyboy|shemale|femboy|sissy|domtop|boytoy|onlyfansboy|barebacktop/i;

const NEWS_RE =
  /\beuropol\b|\breuters\b|\bbreaking news\b|\bnews article\b|\bassociated press\b|\bwikipedia\b|\bclimate change\b|\belection results\b|\bscientists?\b|\bstudy finds\b|\bconversing on censorship\b|\brecorded conversation\b|\bpolice predict/i;

const ADULT_RE =
  /\bbokep\b|\bporno?\b|\bnsfw\b|\bxxx\b|\bsex(?:y|ual)?\b|\bsange\b|\bngentot\b|\bmemek\b|\bcolmek\b|\bmesum\b|\bhijab\b|\bjilbab\b|\btante\b|\b18\s*\+|\bonlyfans\b|\bopenbo\b|\btoket\b|\bcewek\b|\bwanita\b|\bamateur\b|\bmallu\b|\bblowjob\b|\bdoggy\b|\bcreampie\b|\bviral indo\b|\bngocok\b|\bhot (?:girl|wife|mms)\b/i;

const FALLBACK_TITLE_RE = /^Bokep Videy Indo \d{4}$/i;

function norm(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

/** Stored queue titles like "Bokep Videy Indo 0123" are not real captions. */
function realText(s) {
  const t = norm(s);
  return FALLBACK_TITLE_RE.test(t) ? "" : t;
}

function blobOf(item) {
  const tags = Array.isArray(item.tags) ? item.tags.join(" ") : String(item.tags || "");
  return [
    item.text,
    item.title,
    item.caption,
    item.handle,
    item.displayName,
    item.channel,
    tags,
  ].map(realText).join(" ");
}

/** Author key from a stored channel string ("bsky/alice.bsky.social", "nostr/c2b42231"). */
export function authorFromChannel(channel) {
  const s = String(channel || "");
  const i = s.indexOf("/");
  return i >= 0 ? s.slice(i + 1).toLowerCase() : s.toLowerCase();
}

export function gayHit(text) {
  const s = norm(text);
  if (!s) return "";
  const lower = s.toLowerCase();
  for (const p of GAY_PHRASES) if (lower.includes(p)) return p;
  const m = s.match(GAY_WORD_RE);
  if (m) return m[0].trim();
  return "";
}

export function handleLooksGay(handle, displayName = "") {
  const h = String(handle || "");
  const d = String(displayName || "");
  if (GAY_HANDLE_RE.test(h) || GAY_HANDLE_RE.test(d.replace(/\s+/g, ""))) return true;
  return Boolean(gayHit(`${h} ${d}`));
}

/**
 * @param {string} source
 * @param {string} author
 * @param {Record<string, string[]>} [extra] extra blocklists from D1
 */
export function isBlockedAuthor(source, author, extra = {}) {
  const src = String(source || "");
  const a = String(author || "").toLowerCase();
  if (!a) return false;
  const seed = BLOCKED_AUTHORS[src] || [];
  const more = extra[src] || [];
  return [...seed, ...more].some((x) => authorMatch(String(x), a));
}

function authorMatch(stored, author) {
  const s = String(stored || "").toLowerCase();
  const a = String(author || "").toLowerCase();
  if (!s || !a) return false;
  if (a === s) return true;
  // Nostr channels store an 8-char prefix of a 64-char hex pubkey.
  if (/^[0-9a-f]+$/.test(s) && /^[0-9a-f]+$/.test(a)) return a.startsWith(s) || s.startsWith(a);
  return false;
}

export function isNewsOrNonPorn(text) {
  return NEWS_RE.test(norm(text));
}

export function hasAdultSignal(text, opts = {}) {
  if (opts.nsfw === true) return true;
  const tags = Array.isArray(opts.tags) ? opts.tags.join(" ") : String(opts.tags || "");
  if (/(?:^|[^\p{L}\p{N}])(?:nsfw|porn|porno|xxx|adult|bokep)(?:$|[^\p{L}\p{N}])/iu.test(tags)) return true;
  return ADULT_RE.test(realText(`${text} ${tags}`));
}

/**
 * Why this item should not enter (or stay in) the review queue. Empty string = keep.
 * @param {{source?: string, channel?: string, author?: string, handle?: string, displayName?: string, text?: string, title?: string, caption?: string, tags?: string[], nsfw?: boolean, blockedAuthors?: Record<string, string[]>}} item
 */
export function dropReason(item = {}) {
  const src = item.source || sourceGroup(item.channel) || "";
  const author = String(item.author || item.handle || authorFromChannel(item.channel) || "").toLowerCase();
  const text = blobOf(item);
  if (isBlockedAuthor(src, author, item.blockedAuthors || {})) return "gay-author";
  if (handleLooksGay(item.handle || author, item.displayName || "")) return "gay-author";
  const hit = gayHit(text);
  if (hit) return `gay:${hit}`;
  if (src === "lemmy") {
    if (item.nsfw !== true) return "not-nsfw";
    if (isNewsOrNonPorn(text)) return "news";
  }
  if (src === "nostr") {
    if (isNewsOrNonPorn(text)) return "news";
    if (!hasAdultSignal(text, item)) return "not-adult";
  }
  return "";
}

/** Per-source group for reports ("bsky", "lemmy", "nostr", ...). */
export function dropSourceOf(channel) {
  return sourceGroup(channel) || "other";
}
