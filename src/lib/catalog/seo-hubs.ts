/**
 * In-memory catalog queries for Duration & Monthly Best-Of SEO hubs.
 * Uses WeakMap memoization over loadItems() — zero KV writes, zero per-visit cost.
 */
import { excludedFromOverview } from "./overview-exclusions";
import { isSeoBlockedId } from "./seo-block";
import { isMinorContentTitle } from "./minor-detector.js";
import { hasBannedWord } from "./landing";
import { loadItems } from "./local-cache";
import { toCard, type RawItem } from "./local-shared";
import { publicationDate } from "./publication-date.js";
import type { VideoCard } from "./types";
import { DURATION_HUBS, type DurationHubKey } from "./seo-hubs-meta";

const BANNED_RE = /andini[\W_]*permata/gi;
const HUB_LIMIT = 50;
const MIN_FALLBACK = 12;

type CleanRow = {
  card: VideoCard;
  duration: number;
  month: string;
  views: number;
  order: number;
};

const cleanMemo = new WeakMap<object, CleanRow[]>();

function getCleanRows(items: RawItem[], posters: Record<string, string>, videyNo: Map<string, number>): CleanRow[] {
  const hit = cleanMemo.get(items);
  if (hit) return hit;
  const rows: CleanRow[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const id = String(item.id || "");
    if (!id || isSeoBlockedId(id)) continue;
    const title = String(item.title || "");
    if (!title || BANNED_RE.test(title) || hasBannedWord(title) || excludedFromOverview(id, title) || isMinorContentTitle(title)) {
      continue;
    }
    const card = toCard(item, posters, videyNo);
    const dur = typeof card.duration === "number" && Number.isFinite(card.duration) && card.duration > 0 ? card.duration : 0;
    const rawItem = item as Record<string, unknown>;
    const iso = publicationDate(rawItem.uploadDate ?? rawItem.uploaded ?? rawItem.date ?? rawItem.createdAt ?? rawItem.addedAt) || "";
    const month = /^\d{4}-\d{2}/.test(iso) ? iso.slice(0, 7) : "";
    rows.push({
      card,
      duration: dur,
      month,
      views: typeof card.views === "number" && Number.isFinite(card.views) ? card.views : 0,
      order: i,
    });
  }
  cleanMemo.set(items, rows);
  return rows;
}

export type HubQueryResult = {
  ok: true;
  type: "landing";
  items: VideoCard[];
  total: number;
};

export async function queryDurationHub(key: DurationHubKey): Promise<HubQueryResult> {
  const meta = DURATION_HUBS[key];
  const cache = await loadItems();
  const rows = getCleanRows(cache.items, cache.posters, cache.videyNo);
  let matched = rows.filter((r) => r.duration >= meta.minSec && r.duration <= meta.maxSec);
  // Graceful fallback so the hub is never thin/empty even if duration metadata is sparse.
  if (matched.length < MIN_FALLBACK) {
    const withDur = rows.filter((r) => r.duration > 0);
    matched = withDur
      .slice()
      .sort((a, b) => (key === "long" ? b.duration - a.duration : a.duration - b.duration) || b.views - a.views)
      .slice(0, HUB_LIMIT);
  } else {
    matched = matched.slice().sort((a, b) => b.views - a.views || b.duration - a.duration || a.order - b.order);
  }
  const picked = matched.slice(0, HUB_LIMIT).map((r) => r.card);
  return { ok: true, type: "landing", items: picked, total: matched.length };
}

export async function queryMonthlyHub(ym: string): Promise<HubQueryResult> {
  const cache = await loadItems();
  const rows = getCleanRows(cache.items, cache.posters, cache.videyNo);
  const exact = rows
    .filter((r) => r.month === ym)
    .sort((a, b) => b.views - a.views || a.order - b.order);

  if (exact.length >= MIN_FALLBACK) {
    return { ok: true, type: "landing", items: exact.slice(0, HUB_LIMIT).map((r) => r.card), total: exact.length };
  }

  // Graceful top-up with most-watched catalog videos so a new month on the 1st is never thin.
  const seen = new Set(exact.map((r) => r.card.id));
  const filler = rows
    .filter((r) => !seen.has(r.card.id))
    .sort((a, b) => b.views - a.views || a.order - b.order)
    .slice(0, Math.max(0, HUB_LIMIT - exact.length));
  const combined = [...exact, ...filler].slice(0, HUB_LIMIT).map((r) => r.card);
  return { ok: true, type: "landing", items: combined, total: combined.length };
}
