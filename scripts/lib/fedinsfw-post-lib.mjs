/**
 * Pure helpers for scripts/fedinsfw-post.mjs (tested in scripts/fedinsfw-post.test.mjs).
 * No network, no secrets.
 *
 * FediNSFW (PieFed) rules we follow: every post NSFW, no leaked / voyeur / non-consensual /
 * deepfake / minor-related content, no claiming content as our own. So only professional JAV
 * studio releases are ever picked: the item must be in the "jav" category AND its title must start
 * with a studio product code (e.g. "MIDA 649", "FSDSS-657"). The "jav" category also holds anime,
 * amateur and Indonesian/Malay clips, which the product-code check keeps out.
 */
import { baseTitle, blockReason as siteBlockReason } from "./bluesky-post-lib.mjs";
import { enWatchUrl, hashtagsFor } from "./poster-common.mjs";

export const ORIGIN = "https://koleksidrpinguin.com";
export const INSTANCE = "https://fedinsfw.app";
export const USERNAME_DEFAULT = "koleksidrpinguin";
/** Local fedinsfw.app communities, used in turn (one post per run). */
export const COMMUNITIES = ["porn", "nsfwhardcore"];
export const MAX_TITLE = 180;
export const TITLE_PREFIX = "[JAV] ";
export const TITLE_SUFFIX = " (via koleksidrpinguin.com)";
export const BODY_LINE = "18+ adult video, free to watch:";
/** Max random wait (ms) before logging in, so runs do not land on the exact cron second. */
export const MAX_JITTER_MS = 120_000;

/** Studio product code at the very start of the title: "MIDA 649", "FSDSS-657", "SAN 178". */
const CODE_RE = /^([A-Z][A-Z0-9]{1,6})[\s-]?(\d{2,5})\b/;

/**
 * Extra denylist on top of the site/Bluesky blocklist (which already blocks school, family, hijab,
 * leaks, AI, anime, "episode", etc.). Matched on the title and on category/tags.
 */
const DENY_RE = new RegExp(
  "(?:^|[^\\p{L}\\p{N}])(?:" +
    [
      "viral\\w*", "leak\\w*", "bocor\\w*", "kos(?:an|t)?", "kost\\w*", "hijab\\w*", "jilbab\\w*", "kerudung",
      "smp", "sma", "smk", "sekolah", "school\\w*", "student\\w*", "siswi?", "murid", "pelajar", "jk",
      "schoolgirl\\w*", "kyoushitsu", "classroom", "uniform", "seragam", "college", "kampus", "guru", "teacher", "sensei",
      "incest", "inses", "ibu\\w*", "anak\\w*", "adik\\w*", "kakak\\w*", "mama\\w*", "mother\\w*", "daughter\\w*",
      "sister\\w*", "brother\\w*", "father\\w*", "step\\w*", "tiri", "keponakan", "paman", "mertua", "ipar",
      "rape\\w*", "raped", "perkosa\\w*", "diperkosa", "paksa\\w*", "dipaksa", "forced", "chikan", "molest\\w*",
      "hidden", "spy", "cctv", "ngintip\\w*", "intip\\w*", "voyeur", "peeping", "candid", "hipnotis", "hypno\\w*",
      "saimin", "drugged", "dibius", "mabuk", "drunk", "sleeping", "asleep", "tidur\\w*", "pingsan",
      "ai", "deepfake", "fake", "videy", "motherless",
      "teen\\w*", "loli\\w*", "abg", "bocil", "minor", "underage", "virgin", "perawan",
      "kolpri\\w*", "kakek", "cabul", "budak", "putri", "korban", "victim\\w*", "\\w*hamil\\w*", "pregnan\\w*", "pe[il]acur\\w*", "lacur",
      "menolak", "ditolak", "terjebak", "jebak\\w*", "dijebak", "dikerjai", "dilecehkan", "pelecehan", "culik\\w*", "hutang", "utang",
      "pamanku", "paman\\w*", "bibi\\w*", "kakek\\w*", "nenek", "ponakan", "sepupu", "cousin\\w*", "aunt\\w*", "uncle\\w*", "grand\\w*",
      "sibling\\w*", "senior", "junior", "kouhai", "mungil\\w*", "tiny", "petite", "little", "small", "innocent", "girl\\w*", "boy\\w*",
      "kid\\w*", "child\\w*", "childhood", "playhood", "young\\w*", "tawan\\w*", "captive\\w*", "confine\\w*", "cohabit\\w*", "training",
      "stinky", "humiliat\\w*", "insult\\w*", "urinal", "toilet", "kuli", "runaway", "blackmail\\w*", "ancam\\w*", "peras\\w*",
      "menantu\\w*", "emak\\w*", "mak", "bunda", "ortu", "orang\\s+tua", "mom\\w*", "parent\\w*", "tutor\\w*", "minuman", "woke", "gal", "drink\\w*",
      "dipermalukan", "dihina", "disiksa", "siksa\\w*", "bondage", "slave\\w*",
      "amateur\\w*", "amatir\\w*", "homemade", "selfie", "sextape", "pov\\s+indo", "indo", "malay\\w*", "awek",
    ].join("|") +
    ")(?![\\p{L}\\p{N}])",
  "iu",
);

/** Catalog categories / tags that are never posted here. */
const DENY_TAGS = new Set([
  "viral", "bocor", "kosan", "jilbab", "hijab", "amatir", "abg", "smp", "sma", "sekolah", "ai", "ai-plus", "ai-gay",
  "videy", "hentai", "anime", "indo", "malaysia", "selingkuh-viral", "percakapan", "chindo", "live",
]);

/** The studio code of a title ("MIDA 649"), or "". */
export function javCode(title = "") {
  const m = baseTitle(title).match(CODE_RE);
  return m ? `${m[1].toUpperCase()} ${m[2]}` : "";
}

/** "" when the item may be posted on FediNSFW, else a short reason (logged only). */
export function fediBlockReason(item) {
  if (!item?.id) return "no id";
  if (String(item.category || "").toLowerCase() !== "jav") return "bukan kategori jav";
  const t = baseTitle(item.title);
  if (!javCode(t)) return "tanpa kode studio JAV";
  for (const tag of [item.category, ...(Array.isArray(item.tags) ? item.tags : [])]) {
    const k = String(tag || "").trim().toLowerCase();
    if (k !== "jav" && (DENY_TAGS.has(k) || DENY_RE.test(k))) return `tag ${k}`;
  }
  const m = t.match(DENY_RE);
  if (m) return `kata "${m[0].replace(/^[^\p{L}\p{N}]/u, "").toLowerCase()}"`;
  return siteBlockReason(item);
}

/**
 * Title for the post: "[JAV] <clean title> (via koleksidrpinguin.com)", at most MAX_TITLE chars.
 * The studio code is shown once ("MIDA 649 MIDA 649 ..." -> "MIDA 649 ..."); brand suffix removed.
 */
export function cleanTitle(item) {
  let t = baseTitle(item.title)
    .replace(/\[[^\]]*\]|【[^】]*】|<<[^>]*>>/g, " ")
    .replace(/[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]+/g, " ")
    .replace(/koleksi\s*dr\.?\s*pinguin(?:\.com)?/gi, "")
    .replace(/\bkoleksidrpinguin\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const m = t.match(CODE_RE);
  if (m) {
    const code = m[0];
    const rest = t.slice(code.length).trimStart();
    // The same code repeated right after itself.
    const dup = rest.match(CODE_RE);
    if (dup && `${dup[1]} ${dup[2]}`.toUpperCase() === `${m[1]} ${m[2]}`.toUpperCase()) {
      t = `${code} ${rest.slice(dup[0].length).trimStart()}`.trim();
    }
  }
  t = t.replace(/[\s–—-]+$/, "");
  const room = MAX_TITLE - TITLE_PREFIX.length - TITLE_SUFFIX.length;
  const chars = [...t];
  if (chars.length > room) {
    const cut = chars.slice(0, room - 1).join("");
    t = `${cut.replace(/\s+\S*$/, "") || cut}…`;
  }
  return `${TITLE_PREFIX}${t}${TITLE_SUFFIX}`;
}

/** Site watch URL for the post: /en/watch/<id> with FediNSFW UTM tags. Never a host embed URL. */
export function watchUrl(id) {
  return enWatchUrl(id, { utm_source: "fedinsfw", utm_medium: "social" });
}

/** Community for this run: alternate with the previous post (first run: the first one). */
export function nextCommunity(state) {
  const last = [...(state?.posted || [])].reverse().find((p) => COMMUNITIES.includes(p?.community));
  if (!last) return COMMUNITIES[0];
  return COMMUNITIES[(COMMUNITIES.indexOf(last.community) + 1) % COMMUNITIES.length];
}

/**
 * Next video: newest first, live in the public sitemap, never posted (same id or same title, in any
 * community), passing fediBlockReason.
 * @param {any[]} items catalog items
 * @param {Set<string>} liveIds ids in the live sitemap
 * @param {{posted?: {id: string, title?: string}[]}} state
 */
export function pickNext(items, liveIds, state) {
  const postedIds = new Set((state?.posted || []).map((p) => String(p.id)));
  const postedTitles = new Set(
    (state?.posted || []).map((p) => baseTitle(p.source_title || p.title || "").toLowerCase()).filter(Boolean),
  );
  const sorted = [...items].sort((a, b) =>
    String(b.updated_at || b.date || "").localeCompare(String(a.updated_at || a.date || "")),
  );
  const skipped = [];
  for (const it of sorted) {
    if (!it?.id) continue;
    const id = String(it.id);
    if (postedIds.has(id)) continue;
    if (String(it.category || "").toLowerCase() !== "jav") continue; // not even worth logging
    if (postedTitles.has(baseTitle(it.title).toLowerCase())) continue;
    if (!javCode(it.title)) continue; // anime / amateur / Indonesian clips in the jav category
    const why = fediBlockReason(it);
    if (why) {
      skipped.push([id, why]);
      continue;
    }
    if (!liveIds.has(id)) {
      skipped.push([id, "tidak ada di sitemap live"]);
      continue;
    }
    return { item: it, skipped };
  }
  return { item: null, skipped };
}

/** JSON body for POST /api/alpha/post (PieFed CreatePostRequest). */
export function buildPostBody(item, communityId) {
  const url = watchUrl(item.id);
  return {
    title: cleanTitle(item),
    community_id: communityId,
    url,
    body: `${BODY_LINE} ${url}\n\n${hashtagsFor(item, { base: ["nsfw", "asian"], max: 4 }).map((t) => `#${t}`).join(" ")}`,
    nsfw: true,
  };
}

/** True when an HTTP result / message means we must stop loudly (ban, suspension, rate limit, auth). */
export function isHardStop(status, message = "") {
  return [401, 403, 429].includes(Number(status)) || /banned|suspend|rate.?limit|not permitted|incorrect_login/i.test(String(message));
}
