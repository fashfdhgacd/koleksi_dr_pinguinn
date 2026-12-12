/**
 * Pure helpers for scripts/telegraph-post.mjs (tested in scripts/telegraph-post.test.mjs).
 * No network, no secrets.
 *
 * One Telegraph (telegra.ph) page per run: an English list of new public videos, text + links
 * only (never a video thumbnail; same caution as the Telegram channel). Titles pass the same
 * site + Bluesky blocklists (scripts/lib/bluesky-post-lib.mjs) and the English blocklist.
 */
import { baseTitle, blockReason, englishBlockReason } from "./bluesky-post-lib.mjs";
import { toEnglishTitle } from "./bluesky-english.mjs";
import { categoryLabel, enWatchUrl } from "./poster-common.mjs";

export const ORIGIN = "https://koleksidrpinguin.com";
export const AUTHOR_NAME = "Koleksi Dr. Pinguin";
export const AUTHOR_URL = `${ORIGIN}/en`;
/** Videos per page; a run with fewer than MIN_ITEMS new videos posts nothing. */
export const MAX_ITEMS = 12;
export const MIN_ITEMS = 4;
/** Only videos added in the last NEW_DAYS days (WIB dates). */
export const NEW_DAYS = 5;

export function watchUrl(id) {
  return enWatchUrl(id, { utm_source: "telegraph", utm_medium: "referral", utm_campaign: "organic" });
}

function durationText(sec) {
  const s = Math.round(Number(sec) || 0);
  if (s < 30) return "";
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
}

/** Ids already listed on an earlier page. */
export function postedIds(state) {
  return new Set((state?.pages || []).flatMap((p) => (Array.isArray(p.ids) ? p.ids.map(String) : [])));
}

/**
 * New videos for this page: newest first, added in the last NEW_DAYS days, live in the public
 * sitemap, never listed before (id or same title), passing every blocklist. Max MAX_ITEMS.
 */
export function pickItems(items, liveIds, state, now = Date.now()) {
  const seen = postedIds(state);
  const titles = new Set();
  const minDay = new Date(now + 7 * 3600_000 - NEW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const sorted = [...items].sort((a, b) =>
    String(b.updated_at || b.date || "").localeCompare(String(a.updated_at || a.date || "")),
  );
  const picked = [];
  const skipped = [];
  for (const it of sorted) {
    if (picked.length >= MAX_ITEMS) break;
    if (!it?.id || String(it.date || "") < minDay) continue;
    const id = String(it.id);
    if (seen.has(id)) continue;
    if (!liveIds.has(id)) {
      skipped.push([id, "tidak ada di sitemap live"]);
      continue;
    }
    // English when the word map covers the title, else the real (brand-stripped) title: generic
    // fallbacks like "Hot new upload" say nothing to a reader or a search engine.
    const english = toEnglishTitle(baseTitle(it.title), id);
    const en = english.fallback ? baseTitle(it.title) : english.title;
    const why = blockReason(it) || englishBlockReason(english.title) || (english.fallback ? "" : englishBlockReason(en));
    if (why) {
      skipped.push([id, why]);
      continue;
    }
    const key = baseTitle(it.title).toLowerCase();
    if (titles.has(key) || titles.has(en.toLowerCase())) continue;
    titles.add(key);
    titles.add(en.toLowerCase());
    picked.push({ id, title: en, duration: it.duration, label: categoryLabel(it) });
  }
  return { items: picked, skipped };
}

/** "4 December 2026" (WIB date). */
export function pageDate(now = new Date()) {
  const d = new Date(now.getTime() + 7 * 3600_000);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Telegraph createPage fields (title + Node[] content). */
export function buildPage(picked, now = new Date()) {
  const date = pageDate(now);
  // Group by category label (biggest group first): the page title and the section headings carry the
  // words people search for ("Malay", "Japanese JAV", ...).
  const groups = new Map();
  for (const it of picked) {
    const label = it.label || "Asian amateur";
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(it);
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const top = ordered.slice(0, 2).map(([l]) => l);
  const title = top.length ? `New Asian Amateur Videos: ${top.join(" & ")} – ${date}` : `New Asian Amateur Videos – ${date}`;
  const li = (it) => {
    const dur = durationText(it.duration);
    return { tag: "li", children: [{ tag: "a", attrs: { href: watchUrl(it.id) }, children: [it.title] }, ...(dur ? [` (${dur})`] : [])] };
  };
  const content = [
    { tag: "p", children: [`${picked.length} new free 18+ videos added to Koleksi Dr. Pinguin on ${date}. Indonesian, Malay and Asian clips, streaming in the browser, no sign-up. All performers are adults.`] },
    ...ordered.flatMap(([label, list]) => [
      ...(ordered.length > 1 ? [{ tag: "h4", children: [label] }] : []),
      { tag: "ol", children: list.map(li) },
    ]),
    { tag: "p", children: ["More videos, updated daily: ", { tag: "a", attrs: { href: `${ORIGIN}/en?utm_source=telegraph&utm_medium=referral&utm_campaign=organic` }, children: ["koleksidrpinguin.com"] }] },
  ];
  return { title, content };
}

/** True when the API error means stop (flood / ban), not a transient failure. */
export function isHardStop(error = "") {
  return /FLOOD|BANNED|ACCESS_TOKEN_INVALID|PAGE_SAVE_FAILED/i.test(String(error));
}
