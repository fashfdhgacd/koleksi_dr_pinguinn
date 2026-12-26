/**
 * Pure helpers for Antrean Videy (no imports with "@/" so the GitHub Actions collector and the
 * Worker share them). Telegram web-preview parsing, Videy id extraction, caption -> title cleanup.
 */

/** Videy file ids as the catalog stores them: 9 chars, last is 1 (mp4) or 2 (mov). */
export const VIDEY_ID_RE = /^[A-Za-z0-9]{8}[12]$/;

/** @param {unknown} id */
export function isVideyId(id) {
  return VIDEY_ID_RE.test(String(id || ""));
}

/** cdn.videy.co file URL for an id (same rule as the site: ...2 = .mov, else .mp4). */
/** @param {string} id */
export function videyFileUrl(id) {
  const s = String(id || "");
  return `https://cdn.videy.co/${s}.${s.endsWith("2") ? "mov" : "mp4"}`;
}

/** Canonical watch URL (same as kiriman-videy / upload parser). */
/** @param {string} id */
export function videyWatchUrl(id) {
  return `https://videy.co/v/?id=${id}`;
}

/** Mirror hosts serving /<id>.mp4 and hosts that wrap a Videy id in ?id= (e.g. a blogspot page). */
const MIRROR_FILE_HOSTS = new Set(["videil.com", "cdn.videil.com", "cdn.slicedrv.com"]);
/** Mirrors that put the Videy id in the path without a file extension. */
const MIRROR_PATH_HOSTS = new Set(["videy.doodestream.com"]);
const MIRROR_D_PATH_HOSTS = new Set(["doodestream.com"]);
const MIRROR_QUERY_HOSTS = new Set(["videycomp.blogspot.com", "videil.com", "cdn.videil.com", "videt.biz.id", "videyaku.pages.dev", "cdn-videl-co.blogspot.com", "v-dey.pages.dev"]);

/**
 * Videy id from one link, or "". Accepts videy.co watch links (?id=), cdn*.videy.co files, and
 * wrapper hosts whose first path segment is the Videy id. Original casing kept (ids are case-sensitive).
 */
/** @param {unknown} raw @param {string[]} [wrapperHosts] @returns {string} */
export function videyIdFromUrl(raw, wrapperHosts = []) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    return "";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "";
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  let id = "";
  if (host === "videy.co") id = u.searchParams.get("id") || "";
  else if (/^cdn\d*\.videy\.co$/.test(host)) id = (u.pathname.match(/^\/([A-Za-z0-9]{9})\.(?:mp4|mov)$/i) || [])[1] || "";
  else if (wrapperHosts.map((h) => String(h).toLowerCase()).includes(host)) id = (u.pathname.match(/^\/([A-Za-z0-9]{9})\/?$/) || [])[1] || "";
  // Public mirrors seen in posts (Dec 2026): same Videy file id, only the host differs. The id is still
  // verified against cdn.videy.co before anything is queued, so a mirror with other ids just yields nothing.
  else if (MIRROR_FILE_HOSTS.has(host)) id = (u.pathname.match(/^\/([A-Za-z0-9]{9})\.(?:mp4|mov)$/i) || [])[1] || "";
  else if (MIRROR_PATH_HOSTS.has(host)) id = (u.pathname.match(/^\/([A-Za-z0-9]{9})\/?$/) || [])[1] || "";
  else if (MIRROR_D_PATH_HOSTS.has(host)) id = (u.pathname.match(/^\/d\/([A-Za-z0-9]{9})\/?$/) || [])[1] || "";
  if (!id && MIRROR_QUERY_HOSTS.has(host)) id = u.searchParams.get("id") || (u.search.match(/^\?id-([A-Za-z0-9]{9})(?:$|&)/i) || [])[1] || "";
  return isVideyId(id) ? id : "";
}

/** @type {Record<string, string>} */
const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
/** @param {string} s */
function unescapeHtml(s) {
  return String(s || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16));
    if (k.startsWith("#")) return String.fromCodePoint(parseInt(k.slice(1), 10));
    return ENTITY[k] ?? m;
  });
}

/** Message HTML -> plain text where every link is written out as its full href (on its own token). */
/** @param {string} html */
export function messageText(html) {
  let s = String(html || "");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<a\b[^>]*href="([^"]*)"[^>]*>[\s\S]*?<\/a>/gi, (_, href) => ` ${unescapeHtml(href)} `);
  s = s.replace(/<[^>]+>/g, " ");
  return unescapeHtml(s);
}

/**
 * Posts from one https://t.me/s/<channel> page: [{ channel, post, at, text }], oldest first.
 * `post` is the numeric message id, `at` epoch ms (0 if unknown), `text` from messageText().
 */
/** @param {string} html @returns {{channel: string, post: number, at: number, text: string}[]} */
export function parseTelegramPage(html) {
  const out = [];
  const parts = String(html || "").split('<div class="tgme_widget_message_wrap');
  for (const part of parts.slice(1)) {
    const ref = part.match(/data-post="([A-Za-z0-9_]+)\/(\d+)"/);
    if (!ref) continue;
    const time = part.match(/<time[^>]*datetime="([^"]+)"/);
    const body = part.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const linkPreview = [...part.matchAll(/<a class="tgme_widget_message_link_preview" href="([^"]+)"/g)].map((m) => ` ${unescapeHtml(m[1])} `).join("");
    const at = time ? Date.parse(time[1]) : 0;
    out.push({
      channel: ref[1],
      post: Number(ref[2]),
      at: Number.isFinite(at) ? at : 0,
      text: (body ? messageText(body[1]) : "") + linkPreview,
    });
  }
  out.sort((a, b) => a.post - b.post);
  return out;
}

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

/**
 * Videy links in one post with the caption that belongs to each: the text right before a link (since
 * the previous link) is its own title; a post with exactly one Videy link may use the whole caption.
 * Returns [{ id, caption }], unique ids, post order.
 */
/** @param {string} text @param {string[]} [wrapperHosts] @returns {{id: string, caption: string}[]} */
export function linksWithCaptions(text, wrapperHosts = []) {
  const s = String(text || "");
  const pieces = [];
  let last = 0;
  for (const m of s.matchAll(URL_RE)) {
    const url = m[0].replace(/[),.;!]+$/g, "");
    pieces.push({ before: s.slice(last, m.index), url });
    last = m.index + m[0].length;
  }
  const found = [];
  const seen = new Set();
  for (const p of pieces) {
    const id = videyIdFromUrl(p.url, wrapperHosts);
    if (!id) continue;
    if (seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    found.push({ id, own: p.before });
  }
  if (found.length === 1) {
    const whole = s.replace(URL_RE, " ");
    return [{ id: found[0].id, caption: cleanCaption(found[0].own) || cleanCaption(whole) }];
  }
  return found.map((f) => ({ id: f.id, caption: cleanCaption(f.own) }));
}

/** Promo / channel-chrome lines that are never a video title. */
const PROMO_LINE =
  /\b(join|gabung|subscribe|follow|backup|vip|admin|dm\b|chat ke|order|bayar|tarif|open (?:bo|vcs|member)|klik|download|unduh|sawer|donasi|saweria|trakteer|promo|diskon|link (?:mati|lain|full)|full video|nonton (?:di|full)|channel|grup|group|update di|cek bio|wa\.me|whatsapp|shopee|tokopedia|lazada|terabox|bit\.ly|s\.id|tinyurl)\b/i;

/**
 * Caption -> plain title text: NFKC (fancy bold letters -> ABC), no links, no @handles, no emojis or
 * symbols, no promo lines, "#tag" -> "tag", collapsed spaces, max 100 chars. "" when nothing usable.
 */
/** @param {unknown} raw @returns {string} */
export function cleanCaption(raw) {
  let s = String(raw || "").normalize("NFKC");
  s = s.replace(URL_RE, " ");
  s = s.replace(/\b(?:https?:\/\/)?(?:cdn2?\.)?videy\.co\/\S*/gi, " ");
  s = s.replace(/\b(?:t\.me|telegram\.me)\/\S+/gi, " ");
  const lines = s
    .split(/\n+/)
    .map((line) =>
      line
        .replace(/@[A-Za-z0-9_]{3,}/g, " ")
        .replace(/#([\p{L}\p{N}_]+)/gu, "$1")
        .replace(/[^\p{L}\p{N}\s.,'&()\-+!?:]/gu, " ")
        .replace(/[|:]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line && !PROMO_LINE.test(line));
  s = lines.join(" ").replace(/\s+/g, " ").replace(/^[\s\-.,:!?]+|[\s\-,:]+$/g, "").trim();
  if (!isUsableTitle(s)) return "";
  return s.length > 100 ? s.slice(0, 100).replace(/\s+\S*$/, "").trim() : s;
}

/** At least 2 words with letters and 6 letters in total. */
/** @param {string} s */
export function isUsableTitle(s) {
  const t = String(s || "");
  const letters = (t.match(/\p{L}/gu) || []).length;
  const words = t.split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length;
  return letters >= 6 && words >= 2;
}

/** Collection number from a current or legacy fallback title. @param {unknown} title */
export function fallbackTitleNumber(title) {
  return /^(?:Koleksi Videy #?|Bokep Videy Indo )(\d+)$/i.exec(String(title || "").trim())?.[1] || "";
}

/** Fallback title when a link has no usable caption. */
/** @param {number} n */
export function fallbackTitle(n) {
  return `Koleksi Videy #${String(Math.max(0, Math.floor(Number(n) || 0)) % 10000).padStart(4, "0")}`;
}

/** Start (epoch ms) of the TrafficStars / UTC day that contains `ms` (= 07.00 WIB). */
export function utcDayStart(ms = Date.now()) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}


/** OlahragaVideKu (and similar) now wrap a 7-char page id: https://videq-l.ink/v/?id=XXXXXXX.
 * The real Videy file id is only on https://videq-l.ink/player.php?id=XXXXXXX as cdnN.videy.co/<id>.mp4.
 */
const VIDEQ_WRAPPER_RE = /https?:\/\/(?:www\.)?videq-l\.ink\/v\/?\?id=([A-Za-z0-9]{7})\b/gi;

/** @param {unknown} text @returns {string[]} */
export function videqWrapperIds(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || "").matchAll(VIDEQ_WRAPPER_RE)) {
    const id = m[1];
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Videy file id embedded in a videq-l.ink player page, or "". */
/** @param {unknown} html @returns {string} */
export function videyIdFromVideqPlayer(html) {
  const m = String(html || "").match(/cdn\d*\.videy\.co\\?\/([A-Za-z0-9]{9})\.(?:mp4|mov)/i);
  const id = m ? m[1] : "";
  return isVideyId(id) ? id : "";
}
