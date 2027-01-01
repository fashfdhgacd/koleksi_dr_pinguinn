import { DEFAULT_PAGE_SIZE } from "./types";
import { popularIds, tagOptions, titleTags } from "./title-tags";
import { isIndoAiTitle } from "./title-text";
import { hasEpisodeMarker } from "./series";
import { findCategory } from "./categories";
import type { PagedVideos } from "./types";
import {
  type RawItem,
  type CatalogCache,
  CACHE_MS,
  STALE_MS,
  BOT_FEEDS,
  asList,
  asPosterMap,
  fetchJson,
  withIds,
  isIndoAv,
  isUserBokep,
  isPutarin,
  isUsable,
  isVidey,
  isDrpAiEpisode,
  isDrpBokep,
  mainCatalog,
  slugOf,
  thumbOf,
  toCard,
  videyNoThumbHideAt,
} from "./local-shared";
import localCatalog from "./videos.json";
import streamtapeBatch from "./streamtape.json";
import streamtapeBatchSep25 from "./streamtape-batch-20260925.json";
import putarinBatch from "./putarin.json";
import folderBatch20261007 from "./folder-batch-20261007.json";
import videoStats from "./video-stats.json";
import itemOverrides from "./overrides.json";
import { softenMinorTerms } from "./minor-title-guard";
import { HIDDEN_IDS as HIDDEN_ID_REASONS, RESTORED_TITLES, minorContentReason } from "./hidden-ids.js";
import blockFile from "./catalog-blocklist.json";
import { blockedIdSet, isBlockedId, withoutBlocked } from "./catalog-block.js";
import { isGoneVideo } from "./dead-ids";
import { isLockedMinorId, lockedMinorReason, schoolReason } from "./minor-lock.js";
import { releaseBlock, releasedIds } from "../owner-verification.js";
import { reviewPendingReason } from "./review-pending.js";
import { effectiveHidden } from "../owner-decisions.js";
import { ownerTitleReleases } from "./moderation.js";
import postersMap from "./posters.json";
import javPosters from "./jav-posters.json";
// Telegram bot uploads (IndoAV/Streamtape/Putarin) land in these feeds; bundle so every batch stays live.
// Chunked bot feeds (contract: src/lib/catalog/chunk-contract.js). Every chunk is bundled and
// ordered by its -index.json; scripts/check-catalog.mjs fails the build if one goes missing.
const latestVideos: unknown[] = mergeChunks(
  import.meta.glob<unknown>("../../../data/videos-latest*.json", { eager: true, import: "default" }),
  latestVideosIndex,
  "videos-latest",
);
const latestPutarin: unknown[] = mergeChunks(
  import.meta.glob<unknown>("../../../data/putarin-latest*.json", { eager: true, import: "default" }),
  latestPutarinIndex,
  "putarin-latest",
);
import { mergeChunks } from "@/lib/catalog/chunk-contract.js";
import latestVideosIndex from "../../../data/videos-latest-index.json";
import luluRemovedRedirects from "./lulu-removed-redirects.json";
import latestPutarinIndex from "../../../data/putarin-latest-index.json";
import latestPosters from "../../../data/latest-posters.json";
// Owner's Byse / DoodStream / LuluStream library (/kategori/bokep), one-off import 2026-10-19.
import drpBokepBatch from "../../../data/drp-bokep.json";
// Real titles/posters found for videos whose stored title is generic ("Koleksi Dr. Pinguin Bokep N",
// titleAuto). Written by the /pemilik sweep (set-auto-meta) and the one-off Byse restore 2026-10-29.
import autoMetaFile from "../../../data/auto-meta.json";
import { isGenericTitle } from "./generic-title.js";
// Frozen copy of the old repo's live feed (koleksi_dr_pinguin data/putarin.json, last change Oct 7 2026),
// bundled so no request ever fetches it from raw.githubusercontent.com again (see BOT_FEEDS).
import putarinFeedSnapshot from "./putarin-feed-20261007.json";
import { restoreBuild, serializeBuild } from "./build-snapshot";
import { decodeHints, possibleCopies, suggestedSlugs, type CatalogHints } from "./catalog-hints";
import { keepAlive, readCatalogHints, readSnapshot, snapshotKey, writeSnapshot } from "./build-snapshot-store";
import {
  applyManualMerges,
  borrowedPosters,
  borrowedTitles,
  emptyMultiServer,
  mergeServers,
  multiServerFrom,
  type MultiServer,
} from "./multi-server";

// Re-bind mutable cache/inflight via shared module namespace
import { runtime } from "./local-shared";

function sourcePriority(item: RawItem): number {
  // Kategori/pencarian: IndoAV di atas Userbokep, lalu sumber lain
  if (isIndoAv(item)) return 100;
  if (isUserBokep(item)) return 50;
  return 0;
}

/**
 * Upload time in ms. Bot records carry ISO strings (`date: "2026-10-24"`, `updated_at`), which
 * Number() turned into NaN, so new Puterin uploads never sorted to the top of their category.
 */
function timeKey(it: RawItem): number {
  const extra = it as RawItem & { updated_at?: unknown; created_at?: unknown };
  for (const v of [it.createdAt, extra.created_at, extra.updated_at, it.date]) {
    if (v == null || v === "") continue;
    const n = typeof v === "number" ? v : /^\d+$/.test(String(v)) ? Number(v) : Date.parse(String(v));
    if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
  }
  return 0;
}

/** sourceFirst=false: pure newest-first (category pages), so a fresh upload from any source leads. */
export function sortByNewest(items: RawItem[], sourceFirst = true): RawItem[] {
  const keyed = items.map((it) => ({ it, p: sourceFirst ? sourcePriority(it) : 0, t: timeKey(it) }));
  keyed.sort((a, b) => b.p - a.p || b.t - a.t);
  return keyed.map((k) => k.it);
}

function hasPosterLink(it: RawItem): boolean {
  return /^https:\/\//i.test(String(it.poster || "")) || /^https:\/\//i.test(String(it.thumbnail || ""));
}

/**
 * Like uniqById (first copy of an id wins), but when the winning copy only has a generic title
 * (bot fallback "Koleksi Dr. Pinguin Bokep N" / titleAuto) or no poster, a later copy of the same id
 * fills them in. Example: Byse videos re-sent to the bot on 2026-10-29 shadowed the drp-bokep import
 * that already had the real title and poster. A real title is never replaced; a hidden flag on any
 * copy is kept (never publishes more). Videy is left as it is. One pass over a Map, no I/O.
 */
export function mergeById(items: RawItem[]): RawItem[] {
  const at = new Map<string, number>();
  const out: RawItem[] = [];
  for (const it of items) {
    if (!it?.id) continue;
    const idx = at.get(it.id);
    if (idx === undefined) {
      at.set(it.id, out.length);
      out.push(it);
      continue;
    }
    const kept = out[idx];
    if (isVidey(kept)) continue;
    let next = kept;
    if (isGenericTitle(kept.title, kept) && !isGenericTitle(it.title, it)) {
      const { titleAuto: _auto, ...rest } = next as RawItem & { titleAuto?: unknown };
      next = { ...rest, title: it.title } as RawItem;
    }
    if (!hasPosterLink(next) && hasPosterLink(it)) {
      next = { ...next, ...(it.poster ? { poster: it.poster } : {}), ...(it.thumbnail ? { thumbnail: it.thumbnail } : {}) };
    }
    const dup = it as { hidden?: unknown; hidden_reason?: unknown };
    if (dup.hidden === true && (next as { hidden?: unknown }).hidden !== true) {
      next = { ...next, hidden: true, hidden_reason: dup.hidden_reason || "bot-flag" } as RawItem;
    }
    if (next !== kept) out[idx] = next;
  }
  return out;
}

export function uniqById(items: RawItem[]): RawItem[] {
  const seen = new Set<string>();
  const out: RawItem[] = [];
  for (const it of items) {
    if (!it?.id || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out;
}

export function buildVideyNo(items: RawItem[]): Map<string, number> {
  const m = new Map<string, number>();
  let n = 0;
  for (const it of items) {
    if (isVidey(it) && !m.has(it.id)) m.set(it.id, ++n);
  }
  return m;
}

const STATS = videoStats as unknown as Record<string, [number, number, number]>;

/** hidden: reason string (e.g. "source-gone") hides the item without deleting it; Unhide can restore it. */
type ItemOverride = { title?: string; category?: string; poster?: string; hidden?: string };
const OVERRIDES = itemOverrides as Record<string, ItemOverride>;
/**
 * data/auto-meta.json: id -> { title?, poster?, src?, hidden?, none? }. Applied only on top of a
 * generic stored title / missing poster (never over a real one). `hidden` = the found title carries a
 * minor/school theme: kept unpublished. `none` = the platform gave nothing (sweep skips it next time).
 */
type AutoMeta = { title?: string; poster?: string; src?: string; hidden?: string; none?: string };
const AUTO_META = autoMetaFile as Record<string, AutoMeta>;
/** Owner edits from /pemilik (KV owner:edit:v1, owner-edit-store.ts), applied on top of OVERRIDES. */
type OwnerEditLite = { title?: string; category?: string; extra?: string[]; description?: string };
let EDITS: Record<string, OwnerEditLite> = {};
let editsKey = "";
/** Owner manual merges / splits (same KV blob, owner-edit-store.ts), applied by buildIndexes. */
export type ManualMergesLite = { merges: string[][]; splits: string[] };
let MERGES: ManualMergesLite = { merges: [], splits: [] };
let mergesKey = "";
/** Ids the owner marked false positive (owner-verification.js): keyword lock lifted, never a hard minor claim. */
let RELEASED = new Set<string>();

function overrideTitle(id: string): string {
  return String(EDITS[id]?.title || OVERRIDES[id]?.title || "");
}

/** Real source titles for stored "***" titles that only masked "tocil" (see hidden-ids.js). */
const RESTORED = RESTORED_TITLES as Record<string, string>;

/**
 * Hidden (not deleted) items: reviewed list (hidden-ids.js), records the bot flagged
 * with `hidden: true`, and any title the shared minor-content detector matches (checked on
 * the raw title, before display renaming). They are dropped from every index, so they never
 * show up in listings, categories, search, related videos, sitemap or /watch.
 *
 * Hidden is the default. The only way back is the owner's explicit "Unhide" in /pemilik, which
 * writes the id to a server-side override list (KV "owner:unhide:v1", see unhide-store.ts).
 * That list is re-read every UNHIDE_TTL_MS and the indexes are rebuilt when it changes.
 */
const HIDDEN_REASONS = HIDDEN_ID_REASONS as Record<string, string>;

/**
 * Title -> detector result, per isolate. Both detectors are pure functions of the title, and each
 * title is checked several times per index build (locked check + hidden reason), so this halves the
 * cold-start build and makes later rebuilds (owner Unhide/Edit) almost free.
 */
const minorMemo = new Map<string, string>();
const lockedMemo = new Map<string, string>();
const MEMO_MAX = 50_000;
function minorReasonMemo(title: string): string {
  let r = minorMemo.get(title);
  if (r === undefined) {
    r = schoolReason(title); // hidden-ids rules + owner 18yo uniform exception (minor-lock.js)
    if (minorMemo.size > MEMO_MAX) minorMemo.clear();
    minorMemo.set(title, r);
  }
  return r;
}
function lockedReasonMemo(title: string): string {
  let r = lockedMemo.get(title);
  if (r === undefined) {
    r = lockedMinorReason(title);
    if (lockedMemo.size > MEMO_MAX) lockedMemo.clear();
    lockedMemo.set(title, r);
  }
  return r;
}
const HIDDEN_IDS = new Set<string>(Object.keys(HIDDEN_REASONS));

/**
 * Removed from the catalog (owner "Keluarkan dari katalog"). The repo file is the bundled
 * baseline; KV ids are merged in by syncUnhidden (a read). Unhide cannot bring one back.
 */
const FILE_BLOCKED = blockedIdSet(blockFile);
let KV_BLOCKED = new Set<string>();
function recomputeBlocked(): Set<string> {
  if (!KV_BLOCKED.size) return FILE_BLOCKED;
  const out = new Set(FILE_BLOCKED);
  for (const id of KV_BLOCKED) {
    out.add(id);
    out.add(id.toLowerCase());
  }
  return out;
}
let BLOCKED = recomputeBlocked();
/** Owner "Biarkan tayang" on the flag review queue. Beats an automatic minor/school flag. */
let REVIEW_KEPT = new Set<string>();

/** Cache plus the raw (pre-filter, pre-override) item list, so hidden items can be restored. */
type BuiltCache = CatalogCache & {
  raw?: RawItem[];
  hiddenIds?: Set<string>;
  unhideKey?: string;
  /** Videy items without a frame, past VIDEY_NO_THUMB_HIDE_HOURS: off lists, /watch still opens (noindex). */
  videyNoThumbIds?: Set<string>;
  /** Next time a frameless Videy item crosses the limit (0 = none pending); loadItemsRaw rebuilds then. */
  videyNoThumbNextAt?: number;
  /** Multi-server groups (multi-server.ts): merged-away copies are out of byId and every list. */
  multi?: MultiServer;
};

let lastHiddenIds = new Set<string>();
let UNHIDDEN = new Set<string>();
/** Owner "Sembunyikan" from the Player error card (KV owner:hide:v1, owner-hide-store.ts). Wins over Unhide. */
let OWNER_HIDDEN = new Set<string>();
let unhideKey = "";
let unhideCheckedAt = 0;
/** When this isolate's current list read started (0 = none running). A timestamp, never a shared promise. */
let unhideReadAt = 0;
const UNHIDE_TTL_MS = 30_000;
/** A list read older than this is treated as lost (its request was canceled) and a new one may start. */
const UNHIDE_READ_STALE_MS = 15_000;

/** Owner-edited title that passes both detectors: it replaces the stored title for title-based rules. */
function hasCleanEdit(id: string): boolean {
  const t = EDITS[id]?.title;
  return Boolean(t) && !minorReasonMemo(String(t)) && !lockedReasonMemo(String(t));
}

/**
 * Owner rule 2026-10-26 used to publish a "detector-review" hold whose title said 18yo/18+.
 * Owner decision 2026-11-02 (REVIEW_PENDING): a title's own age claim is not verification, so such
 * a hold stays withheld until the owner approves it in /pemilik. Kept as a named no-op for callers.
 */
function adultReviewOnly(_it: RawItem): boolean {
  return false;
}

const pendingMemo = new Map<string, string>();
/**
 * REVIEW_PENDING (review-pending.js): age unconfirmed, withheld. The owner's title (EDITS, else
 * overrides.json) wins over the stored one, so a clean owner edit releases it on the next build;
 * the strict set (Andini Permata, anime/hentai) needs the owner's Tayangkan with proof (Unhide).
 */
function reviewPendingMemo(it: RawItem): string {
  const titles = [it.title, RESTORED[it.id], AUTO_META[it.id]?.title].map((t) => String(t || "")).filter(Boolean);
  const ownerTitle = overrideTitle(it.id);
  const category = String(EDITS[it.id]?.category || OVERRIDES[it.id]?.category || it.category || "");
  const key = `${it.id}\u0000${category}\u0000${ownerTitle}\u0000${titles.join("\u0000")}`;
  let r = pendingMemo.get(key);
  if (r === undefined) {
    r = reviewPendingReason(it.id, titles, { ownerTitle, category });
    if (pendingMemo.size > MEMO_MAX) pendingMemo.clear();
    pendingMemo.set(key, r);
  }
  return r;
}

/** Why an item is hidden by default ("" = not hidden). Ignores owner Unhide overrides. */
export function hiddenReasonRaw(it: RawItem): string {
  if (AUTO_META[it.id]?.hidden) return String(AUTO_META[it.id].hidden);
  // REVIEW_PENDING is judged on the owner's title when there is one (owner rule 2026-11-02).
  const pending = reviewPendingMemo(it);
  if (pending) return pending;
  if (hasCleanEdit(it.id)) {
    // The owner's clean title wins over an automatic upload hold (review-pending / title-rename /
    // detector-review): before this, the stored bot flag kept the video hidden after every edit.
    const rec = it as { hidden?: unknown; hidden_reason?: unknown };
    const editCategory = String(EDITS[it.id]?.category || OVERRIDES[it.id]?.category || it.category || "");
    const released = ownerTitleReleases(String(rec.hidden_reason || ""), String(EDITS[it.id]?.title || ""), editCategory);
    if (rec.hidden === true && !adultReviewOnly(it) && !released) {
      return String(rec.hidden_reason || "bot-flag");
    }
    return String(OVERRIDES[it.id]?.hidden || "");
  }
  const listed = HIDDEN_REASONS[it.id];
  if (listed) return listed;
  const auto = AUTO_META[it.id];
  if (auto?.hidden) return String(auto.hidden);
  if (auto?.title && !isVidey(it)) {
    const t = String(auto.title);
    const r = minorReasonMemo(t) || lockedReasonMemo(t);
    if (r) return r;
  }
  const rec = it as { hidden?: unknown; hidden_reason?: unknown };
  if (rec.hidden === true && !adultReviewOnly(it)) return String(rec.hidden_reason || "bot-flag");
  const ovHidden = OVERRIDES[it.id]?.hidden;
  if (ovHidden) return String(ovHidden);
  // Reviewed real title (owner edit, overrides.json, or "***" restored to "Tocil ..." via
  // RESTORED_TITLES) is checked instead of a masked stored title. An owner edit that is itself
  // flagged is checked as well as the stored title (a clean edit is handled above).
  const title = String(overrideTitle(it.id) || RESTORED[it.id] || it.title || "");
  const edited = EDITS[it.id]?.title ? String(OVERRIDES[it.id]?.title || RESTORED[it.id] || it.title || "") : "";
  return (
    minorReasonMemo(title) ||
    lockedReasonMemo(title) ||
    (edited ? minorReasonMemo(edited) || lockedReasonMemo(edited) : "")
  );
}

/** Clear school/minor theme (minor-lock.js): hidden even when the owner pressed Unhide. */
export function isLockedMinor(it: RawItem): boolean {
  if (isLockedMinorId(it.id)) return true;
  if (RELEASED.has(it.id)) {
    const current = String(EDITS[it.id]?.title || OVERRIDES[it.id]?.title || RESTORED[it.id] || it.title || "");
    if (!releaseBlock(current)) return false;
  }
  if (hasCleanEdit(it.id)) return false;
  if (EDITS[it.id]?.title && lockedReasonMemo(String(EDITS[it.id]?.title)) !== "") return true;
  if (AUTO_META[it.id]?.title && lockedReasonMemo(String(AUTO_META[it.id].title)) !== "") return true;
  return lockedReasonMemo(String(OVERRIDES[it.id]?.title || RESTORED[it.id] || it.title || "")) !== "";
}

/**
 * Owner decisions win over automatic checks (owner-decisions.js): owner hide > hard minor lock >
 * Unhide (Tayangkan) > any automatic reason. An approved video is never hidden again by a re-run check.
 */
function isHiddenRaw(it: RawItem): boolean {
  if (isBlockedId(it?.id, BLOCKED)) return true;
  if (it?.id && REVIEW_KEPT.has(it.id)) return OWNER_HIDDEN.has(it.id);
  return effectiveHidden({
    ownerHidden: OWNER_HIDDEN.has(it.id),
    locked: () => isLockedMinor(it),
    unhidden: UNHIDDEN.has(it.id),
    reason: () => hiddenReasonRaw(it),
  });
}

function keyOf(ids: Iterable<string>): string {
  return [...ids].sort().join(",");
}

/** Unhide list + owner hide list (null = could not read it; keep the previous one). */
type HideLists = {
  unhidden: string[];
  ownerHidden: string[] | null;
  /** Owner edits (null = could not read them; keep the previous ones). */
  edits: Record<string, OwnerEditLite> | null;
  /** Owner merges (null = could not read them; keep the previous ones). */
  merges?: ManualMergesLite | null;
  /** Ids released from the keyword lock by the owner (undefined = keep the previous ones). */
  released?: string[];
  /** Catalog blocklist (null = could not read it; keep the previous one). */
  blocked?: string[] | null;
  /** Flag-review approvals (null = could not read them; keep the previous ones). */
  kept?: string[] | null;
};

async function fetchUnhiddenIds(): Promise<HideLists | null> {
  try {
    if (import.meta.env.SSR) {
      const mod = await import("./unhide-store");
      const state = await mod.readUnhideState();
      let ownerHidden: string[] | null = null;
      try {
        const hideMod = await import("./owner-hide-store");
        ownerHidden = Object.keys((await hideMod.readOwnerHideState()).ids);
      } catch {
        ownerHidden = null;
      }
      let edits: HideLists["edits"] = null;
      let merges: HideLists["merges"] = null;
      try {
        const editMod = await import("./owner-edit-store");
        const editState = await editMod.readOwnerEditState();
        edits = editState.ids;
        merges = { merges: editState.merges || [], splits: editState.splits || [] };
      } catch {
        edits = null;
      }
      let released: string[] | undefined;
      try {
        const rs = await import("../owner-review-store");
        released = releasedIds((await rs.readReviewState()).verification);
      } catch {
        released = undefined;
      }
      let blocked: string[] | null = null;
      try {
        const blockMod = await import("./catalog-block-store");
        blocked = Object.keys((await blockMod.readCatalogBlockState()).ids);
      } catch {
        blocked = null;
      }
      let kept: string[] | null = null;
      try {
        const flagMod = await import("./flag-review-store");
        kept = Object.keys((await flagMod.readFlagReviewState()).approved);
      } catch {
        kept = null;
      }
      return { unhidden: Object.keys(state.ids), ownerHidden, edits, merges, released, blocked, kept };
    }
    const res = await fetch("/api/hidden-ids");
    if (!res.ok) return null;
    const data = (await res.json()) as {
      unhidden?: unknown;
      ownerHidden?: unknown;
      edits?: unknown;
      released?: unknown;
      blocked?: unknown;
      kept?: unknown;
    };
    if (!Array.isArray(data?.unhidden)) return null;
    return {
      released: Array.isArray(data.released) ? data.released.map(String) : undefined,
      unhidden: data.unhidden.map(String),
      ownerHidden: Array.isArray(data.ownerHidden) ? data.ownerHidden.map(String) : null,
      edits:
        data.edits && typeof data.edits === "object" && !Array.isArray(data.edits)
          ? (data.edits as Record<string, OwnerEditLite>)
          : null,
      blocked: Array.isArray(data.blocked) ? data.blocked.map(String) : null,
      kept: Array.isArray(data.kept) ? data.kept.map(String) : null,
    };
  } catch {
    return null;
  }
}

/**
 * Applies a new Unhide list (and, when given, a new owner hide list); rebuilds the current indexes
 * when either changed. Callers that only know the Unhide list leave the owner hide list as it is.
 */
export function applyUnhidden(
  ids: Iterable<string>,
  ownerHidden?: Iterable<string> | null,
  edits?: Record<string, OwnerEditLite> | null,
  merges?: ManualMergesLite | null,
  released?: Iterable<string> | null,
  blocked?: Iterable<string> | null,
  kept?: Iterable<string> | null,
): void {
  const next = new Set<string>(ids);
  const nextReleased = released ? new Set<string>(released) : RELEASED;
  const nextHidden = ownerHidden ? new Set<string>(ownerHidden) : OWNER_HIDDEN;
  const nextEdits = edits || EDITS;
  const nextEditsKey = edits ? JSON.stringify(edits) : editsKey;
  const nextMerges = merges || MERGES;
  const nextMergesKey = merges ? (merges.merges.length || merges.splits.length ? JSON.stringify(merges) : "") : mergesKey;
  if (blocked) {
    KV_BLOCKED = new Set(blocked);
    BLOCKED = recomputeBlocked();
  }
  if (kept) REVIEW_KEPT = new Set(kept);
  const key =
    keyOf(next) +
    (nextHidden.size ? `|hide:${keyOf(nextHidden)}` : "") +
    (nextEditsKey ? `|edit:${nextEditsKey}` : "") +
    (nextMergesKey ? `|merge:${nextMergesKey}` : "") +
    (nextReleased.size ? `|rel:${keyOf(nextReleased)}` : "") +
    (BLOCKED.size ? `|block:${keyOf(BLOCKED)}` : "") +
    (REVIEW_KEPT.size ? `|keep:${keyOf(REVIEW_KEPT)}` : "");
  unhideCheckedAt = Date.now();
  if (key === unhideKey) return;
  UNHIDDEN = next;
  RELEASED = nextReleased;
  OWNER_HIDDEN = nextHidden;
  EDITS = nextEdits;
  editsKey = nextEditsKey;
  MERGES = nextMerges;
  mergesKey = nextMergesKey;
  unhideKey = key;
  const cur = runtime.cache as BuiltCache | null;
  // unhideKey first: a snapshot-restored cache assembles `raw` lazily, only when a rebuild needs it.
  if (cur && cur.unhideKey !== key && cur.raw) {
    runtime.cache = buildIndexes(cur.raw, cur.posters, cur.videyNo, cur.at);
    rememberBuild(runtime.cache as BuiltCache);
  }
}

/** Owner delete: apply the KV blocklist on this isolate and rebuild so /watch 302s to the homepage immediately. */
export function applyCatalogBlock(ids: Iterable<string>): void {
  applyUnhidden(UNHIDDEN, null, null, null, null, ids);
}

/** Owner approved a flagged video: this isolate shows it again immediately. */
export function applyFlagReviewKept(ids: Iterable<string>): void {
  applyUnhidden(UNHIDDEN, null, null, null, null, null, ids);
}

export function isCatalogBlocked(id: string): boolean {
  return isBlockedId(id, BLOCKED);
}

/**
 * Re-reads the owner lists (KV) at most every UNHIDE_TTL_MS per isolate.
 * A request never awaits a read started by another request: in Workers, when the request that
 * started an I/O promise is canceled (visitor closed the tab), that promise can stay pending, and
 * every later request awaiting it hangs with ~0 ms CPU until the client gives up (the pattern in the
 * Worker logs on /api/owner-tools, /api/data, /api/like, /api/player-log). So:
 *  - lists already applied once and a fresh read running elsewhere: keep the current lists (≤ TTL old);
 *  - otherwise (cold isolate, forced, or the running read looks lost): this request reads them itself.
 */
async function syncUnhidden(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - unhideCheckedAt < UNHIDE_TTL_MS) return;
  if (!force && unhideCheckedAt && unhideReadAt && now - unhideReadAt < UNHIDE_READ_STALE_MS) return;
  const startedAt = now;
  unhideReadAt = startedAt;
  try {
    // Middleware and SSR can both be cold on the same watch request.
    // Owner-forced refreshes always read the source directly.
    const lists = import.meta.env.SSR && !force
      ? await (await import("../../../server/lib/watch-request-reads")).readWatchListsOnce(fetchUnhiddenIds)
      : await fetchUnhiddenIds();
    if (lists) applyUnhidden(lists.unhidden, lists.ownerHidden, lists.edits, lists.merges, lists.released, lists.blocked, lists.kept);
    else unhideCheckedAt = Date.now(); // keep the previous list; retry after the TTL
  } finally {
    if (unhideReadAt === startedAt) unhideReadAt = 0;
  }
}

/**
 * Load-time only (stored/bot data is never rewritten):
 *  - folder stats (views, duration sec, likes)
 *  - manual overrides (src/lib/catalog/overrides.json: title / category / poster per id)
 *  - light title guard that strips minor-implying wording from display titles
 */
export function withStats(it: RawItem): RawItem {
  let out = it;
  const st = STATS[it.id];
  if (st) {
    const [views, dur, likes] = st;
    out = {
      ...out,
      views: typeof it.views === "number" ? it.views : views,
      likes: typeof it.likes === "number" ? it.likes : likes,
      duration: typeof it.duration === "number" && it.duration > 0 ? it.duration : dur || undefined,
    };
  }
  const restored = RESTORED[it.id];
  if (restored) out = { ...out, title: restored };
  const auto = AUTO_META[it.id];
  if (auto && !isVidey(it)) {
    if (auto.title && isGenericTitle(out.title, out)) {
      const { titleAuto: _auto, ...rest } = out as RawItem & { titleAuto?: unknown };
      out = { ...rest, title: auto.title } as RawItem;
    }
    if (auto.poster && !out.poster && !out.thumbnail) out = { ...out, poster: auto.poster };
  }
  const ov = OVERRIDES[it.id];
  if (ov) {
    out = {
      ...out,
      ...(ov.title ? { title: ov.title, ownerTitle: true } : {}),
      ...(ov.category ? { category: ov.category } : {}),
      ...(ov.poster && !out.poster ? { poster: ov.poster } : {}),
    };
  }
  const ed = EDITS[it.id];
  if (ed) {
    out = {
      ...out,
      ...(ed.title ? { title: ed.title, ownerTitle: true } : {}),
      ...(ed.category ? { category: ed.category, ownerCategory: ed.category } : {}),
      ...(ed.extra?.length ? { ownerExtraCategories: ed.extra } : {}),
      ...(ed.description ? { ownerDescription: ed.description } : {}),
    };
  }
  const title = typeof out.title === "string" ? out.title : "";
  const safe = title ? softenMinorTerms(title, findCategory(String(out.category || ""))?.label) : title;
  if (safe !== title) out = { ...out, title: safe };
  return out;
}

/**
 * Terbaru (homepage list, /api/data?type=latest) ordering, deterministic for pagination/SEO
 * (owner rule 2026-10-19):
 *  - page 1 (positions 1..36): IndoAV only
 *  - from page 2: every 4th card is UserBokep (newest first), the rest IndoAV = 27 IndoAV + 9
 *    UserBokep per 36; when one of the two runs out, the other continues.
 *  - ONLY IndoAV and its sister site UserBokep. Videy, Koleksi Dr. Pinguin Bokep (Byse / DoodStream /
 *    LuluStream), Puterin, Streamtape and every other source live only in their own categories.
 * Built once per catalog build (buildIndexes). Category pages keep their own ordering (listOrder).
 */
const TERBARU_FIRST_PAGE = DEFAULT_PAGE_SIZE;
const TERBARU_UB_EVERY = 4;
export function terbaruOrder(sorted: RawItem[]): RawItem[] {
  const indo: RawItem[] = [];
  const ub: RawItem[] = [];
  for (const it of sorted) {
    if (isVidey(it) || isDrpBokep(it) || isPutarin(it)) continue;
    if (isIndoAv(it)) indo.push(it);
    else if (isUserBokep(it)) ub.push(it);
  }
  const out: RawItem[] = indo.slice(0, TERBARU_FIRST_PAGE);
  let i = TERBARU_FIRST_PAGE;
  let u = 0;
  let slot = 0;
  while (u < ub.length && i < indo.length) {
    if (slot % TERBARU_UB_EVERY === TERBARU_UB_EVERY - 1) out.push(ub[u++]);
    else out.push(indo[i++]);
    slot++;
  }
  while (u < ub.length) out.push(ub[u++]);
  while (i < indo.length) out.push(indo[i++]);
  return out;
}

/**
 * Interleave two newest-first lists in a fixed pattern: `a` cards of `main`, then `b` of `side`,
 * repeating; when one runs out the other continues (`sideStops`: the side list only fills between
 * main cards and stops when main runs out). Each item appears once.
 */
function interleave(main: RawItem[], side: RawItem[], a: number, b: number, sideStops = false): RawItem[] {
  const out: RawItem[] = [];
  const seen = new Set<string>();
  const push = (it: RawItem) => {
    if (seen.has(it.id)) return false;
    seen.add(it.id);
    out.push(it);
    return true;
  };
  let m = 0;
  let s = 0;
  while (m < main.length) {
    for (let k = 0; k < a && m < main.length; ) if (push(main[m++])) k++;
    if (m >= main.length && sideStops) break;
    for (let k = 0; k < b && s < side.length; ) if (push(side[s++])) k++;
  }
  if (!sideStops) while (s < side.length) push(side[s++]);
  return out;
}

/**
 * Category page order (listCategory), built once per catalog build. bySlug keeps the plain
 * category membership (counts, related videos); only these slugs get a mixed page order:
 *  - bokep: owner's Byse / DoodStream / LuluStream videos (thumbnail first, logo-only after) with one
 *    IndoAV video (newest first, each once) after every 2 host videos: H, H, I.
 *  - jav: 2 IndoAV/UserBokep jav videos : 1 Puterin, newest first within each, then the rest.
 */
function categoryOrders(bySlug: Map<string, RawItem[]>, mainSorted: RawItem[]): Map<string, RawItem[]> {
  const out = new Map<string, RawItem[]>();
  const bokep = bySlug.get("bokep") || [];
  if (bokep.length) {
    const indo = mainSorted.filter((it) => isIndoAv(it) && !isVidey(it) && !isDrpBokep(it));
    out.set("bokep", interleave(bokep, indo, 2, 1, true));
  }
  const jav = bySlug.get("jav") || [];
  if (jav.length) {
    const put: RawItem[] = [];
    const other: RawItem[] = [];
    for (const it of jav) (isPutarin(it) ? put : other).push(it);
    out.set("jav", interleave(other, put, 2, 1));
  }
  return out;
}

function hasDataPoster(it: RawItem, posters: Record<string, string>): boolean {
  const p = String(it.poster || it.thumbnail || posters[it.id] || "").trim();
  return /^https?:\/\//i.test(p);
}

/** Stable split: items with a poster URL in data, then the rest. */
function postersFirst(list: RawItem[], posters: Record<string, string>): RawItem[] {
  const withPoster: RawItem[] = [];
  const without: RawItem[] = [];
  for (const it of list) (hasDataPoster(it, posters) ? withPoster : without).push(it);
  return [...withPoster, ...without];
}

export function buildIndexes(
  items: RawItem[],
  posters: Record<string, string>,
  videyNo: Map<string, number>,
  at: number,
  hints?: CatalogHints | null,
): BuiltCache {
  // Removed ids leave the raw list too, so owner search and a later Unhide cannot surface them.
  const raw = withoutBlocked(items, BLOCKED);
  const byId = new Map<string, RawItem>();
  const bySlug = new Map<string, RawItem[]>();
  const haystack: { item: RawItem; hay: string }[] = [];
  const hiddenIds = new Set<string>();
  items = raw
    .filter((it) => {
      if (!isHiddenRaw(it)) return true;
      hiddenIds.add(it.id);
      return false;
    })
    .map(withStats);
  lastHiddenIds = hiddenIds;
  // Frameless Videy items past the limit leave every list but stay in byId, so /watch still opens.
  const now = Date.now();
  const videyNoThumbIds = new Set<string>();
  let videyNoThumbNextAt = 0;
  for (const it of items) {
    byId.set(it.id, it);
    const hideAt = videyNoThumbHideAt(it, timeKey(it));
    if (!hideAt) continue;
    if (hideAt <= now) videyNoThumbIds.add(it.id);
    else if (!videyNoThumbNextAt || hideAt < videyNoThumbNextAt) videyNoThumbNextAt = hideAt;
  }
  if (videyNoThumbIds.size) items = items.filter((it) => !videyNoThumbIds.has(it.id));
  // Multi-server: copies of one video on other hosts fold into its main page (multi-server.ts).
  // Built from the published items only, so a hidden copy is never a server. Nothing is deleted.
  // Owner "Gabung jadi satu" / "Pisahkan" (MERGES) apply on top of the automatic groups.
  // Owner edits can change both aliases and category membership. The map belongs to this cold seed.
  if (hints) for (const id of Object.keys(EDITS)) hints.delete(id);
  const candidates = hints ? possibleCopies(items, hints) : items;
  const groups = applyManualMerges(items, mergeServers(candidates).groups, MERGES);
  const multi = multiServerFrom(items, groups);
  if (multi.mainOf.size) {
    // A main page with no poster of its own shows the best poster of its other copies.
    const borrowed = borrowedPosters(items, groups, (it) => thumbOf(it, posters));
    // A main page with a generic title (possible in a manual merge) shows a real title of a copy.
    const titles = borrowedTitles(items, groups);
    items = items
      .filter((it) => !multi.mainOf.has(it.id))
      .map((it) => {
        const poster = borrowed.get(it.id);
        const title = titles.get(it.id);
        if (!poster && !title) return it;
        const next = { ...it, ...(poster ? { poster } : {}), ...(title ? { title } : {}) };
        byId.set(it.id, next);
        return next;
      });
    for (const id of multi.mainOf.keys()) byId.delete(id);
  }
  const popular = popularIds(items);
  for (const it of items) {
    // Groups may have borrowed titles and always inherit categories from their current copies.
    const cached = hints && !multi.servers.has(it.id) ? suggestedSlugs(hints.get(it.id), popular.has(it.id)) : undefined;
    const slugs = cached ?? catalogSlugs(it, popular, multi);
    for (const slug of slugs) {
      const bucket = bySlug.get(slug);
      if (bucket) bucket.push(it);
      else bySlug.set(slug, [it]);
    }
    haystack.push({
      item: it,
      hay: `${(it.title || "").toLowerCase()} ${it.id.toLowerCase()}`,
    });
  }
  const core = mainCatalog(items);
  // Homepage = semua item (urut tanggal), tanpa batasi cuma IndoAV/UserBokep
  const mainSorted = sortByNewest(core);
  for (const [slug, list] of bySlug) {
    const sorted = sortByNewest(list, false);
    // /kategori/bokep: videos with a real poster in data first, logo-only ones after (stable, so the
    // newest-first order holds inside each group). A poster added to data/drp-bokep.json later moves
    // the video up on the next build. Other categories keep their order.
    bySlug.set(slug, slug === "bokep" ? postersFirst(sorted, posters) : sorted);
  }
  const terbaruSorted = terbaruOrder(mainSorted);
  const listOrder = categoryOrders(bySlug, mainSorted);
  return {
    at,
    items,
    posters,
    videyNo,
    byId,
    bySlug,
    mainSorted,
    terbaruSorted,
    listOrder,
    haystack,
    raw,
    hiddenIds,
    unhideKey,
    videyNoThumbIds,
    videyNoThumbNextAt,
    multi,
  };
}

/**
 * Every category a video is listed in: its primary category, every title tag (title-tags.ts) and
 * the owner-chosen extra categories (/pemilik > Edit). A multi-server main page also keeps the
 * categories of its merged-away copies, so merging copies never drops a video out of a category
 * one of its copies was in (e.g. a Jav copy merged into an Amatir main stays in /kategori/jav).
 */
export function catalogSlugs(it: RawItem, popular: ReadonlySet<string>, multi?: MultiServer): string[] {
  const slugs = ownSlugs(it, popular);
  for (const id of multi?.servers.get(it.id) || []) {
    const copy = id === it.id ? undefined : multi?.away.get(id);
    if (!copy) continue;
    for (const s of ownSlugs(copy as RawItem, popular)) if (!slugs.includes(s)) slugs.push(s);
  }
  return slugs;
}

function ownerAiDramaOverride(it: RawItem): "in" | "out" | null {
  const main = findCategory(typeof it.ownerCategory === "string" ? it.ownerCategory : "")?.slug;
  const extras = Array.isArray(it.ownerExtraCategories) ? it.ownerExtraCategories : [];
  const extraIn = extras.some((x) => {
    const slug = typeof x === "string" ? findCategory(x)?.slug : undefined;
    return slug === "ai-plus" || slug === "ai-indo";
  });
  if (main === "ai-plus" || main === "ai-indo" || extraIn) return "in";
  if (main) return "out";
  return null;
}

/** Stored category exactly "ai": the AI single-clip label (not the old Streamtape "ai-plus" default). */
function isStoredAi(raw: unknown): boolean {
  return typeof raw === "string" && raw.trim().toLowerCase() === "ai";
}

function ownSlugs(it: RawItem, popular: ReadonlySet<string>): string[] {
  // Multi-category (title-tags.ts): the video joins its primary category and every tag category.
  let slugs = titleTags(it.title, slugOf(it), tagOptions(it, popular));
  // Owner-chosen extra categories (/pemilik > Edit): the video also shows up in each of them.
  const extra = Array.isArray(it.ownerExtraCategories) ? (it.ownerExtraCategories as unknown[]) : [];
  for (const x of extra) {
    const cat = typeof x === "string" ? findCategory(x) : undefined;
    if (cat && !slugs.includes(cat.slug)) slugs.push(cat.slug);
  }
  // AI Drama: auto membership needs an episode marker. /pemilik can force a video in or out.
  const aiOv = ownerAiDramaOverride(it);
  if (aiOv === "in") {
    if (!slugs.includes("ai-plus")) slugs.push("ai-plus");
  } else if (aiOv === "out" || !(hasEpisodeMarker(it.title) || isDrpAiEpisode(it))) {
    slugs = slugs.filter((s) => s !== "ai-plus" && s !== "ai-indo");
  }
  // AI Drama Indo: AI videos with an Indonesian title also sit in /kategori/ai-indo (never AI GAY ones).
  // Besides AI Drama, this covers single AI clips ("Bokep indo … AI", stored category "ai") that have no
  // episode marker: since #237 (2026-11-22) they left AI Drama and with it this page, which fell to
  // 1 video and went noindex. They stay out of AI Drama; only the Indo AI page takes them back.
  const aiClip = /\bAI\b/.test(it.title || "") || isStoredAi(it.category) || isStoredAi(it.ownerCategory);
  if (
    (slugs.includes("ai-plus") || (aiClip && aiOv !== "out")) &&
    !slugs.includes("ai-gay") &&
    !slugs.includes("ai-indo") &&
    isIndoAiTitle(it.title)
  ) {
    slugs.push("ai-indo");
  }
  return slugs;
}

/** Multi-server lookup of a built catalog (empty for a cache built without it). */
export function multiServerOf(cache: CatalogCache): MultiServer {
  return (cache as BuiltCache).multi || EMPTY_MULTI;
}
const EMPTY_MULTI = emptyMultiServer();

/**
 * Main page id for a copy that was merged into another page (multi-server.ts), else null. Used by
 * server/middleware/watch-placeholder.ts for the 301 of old /watch/<id> URLs.
 */
export async function mergedMainOf(id: string): Promise<string | null> {
  const key = String(id || "").trim();
  if (!key) return null;
  const cache = await loadItemsRaw();
  const main = multiServerOf(cache).mainOf.get(key);
  if (main) return main;
  // Owner order 2026-12-20: LuluStream videos removed. An old LuluStream /watch URL whose video still
  // plays on another host (Byse, Vidara, DoodStream, ...) 301s to that surviving page.
  const moved = (luluRemovedRedirects as Record<string, string>)[key];
  if (moved) {
    const ms = multiServerOf(cache);
    // The surviving copy may itself be merged into another page (live owner merges differ from the
    // build-time grouping), so accept it when it is a main page or a merged-away server.
    if (cache.byId.has(moved) || ms.mainOf.has(moved) || ms.away.has(moved)) return ms.mainOf.get(moved) || moved;
  }
  return null;
}

/**
 * Poster borrowed from another copy (buildIndexes) for a multi-server main page, else "". Used by
 * /thumb/<id> after its own poster maps miss, so the borrowed poster is fetched and stored in R2
 * under the main id once. Only main pages of a group are looked at.
 */
export async function mergedPosterOf(id: string): Promise<string> {
  const key = String(id || "").trim();
  if (!key) return "";
  const cache = await loadItemsRaw();
  if (!multiServerOf(cache).servers.has(key)) return "";
  const poster = String(cache.byId.get(key)?.poster || "").trim();
  return /^https:\/\//i.test(poster) ? poster : "";
}

export function pageOf(pool: RawItem[], page: number, limit: number, posters: Record<string, string>, videyNo: Map<string, number>): PagedVideos {
  const visible = pool.filter((x) => !isGoneVideo(x.id));
  const p = Math.max(1, page);
  const start = (p - 1) * limit;
  const slice = visible.slice(start, start + limit);
  return {
    page: p,
    limit,
    total: visible.length,
    hasMore: start + limit < visible.length,
    items: slice.map((x) => toCard(x, posters, videyNo)),
  };
}

/** Poster map of the bundled data (the posters half of assembleLocal, no item work). */
function localPosters(): Record<string, string> {
  return {
    ...(postersMap as Record<string, string>),
    ...asPosterMap(javPosters),
    ...asPosterMap(latestPosters),
    ...asPosterMap(putarinFeedSnapshot),
  };
}

export function assembleLocal(): { items: RawItem[]; posters: Record<string, string> } {
  const local = withIds(asList(localCatalog)).filter(isUsable);
  const latest = withIds(asList(latestVideos)).filter(isUsable);
  const st = withIds(asList(streamtapeBatch)).filter(isUsable);
  const st2 = withIds(asList(streamtapeBatchSep25)).filter(isUsable);
  const pu = withIds(asList(putarinBatch)).filter(isUsable);
  const pl = withIds(asList(latestPutarin)).filter(isUsable);
  // Owner folder ingest (IndoAV/UserBokep /f/ folders). Placed last so existing entries always win.
  const fb = withIds(asList(folderBatch20261007)).filter(isUsable);
  const drp = withIds(asList(drpBokepBatch)).filter(isUsable);
  // First, like the live feed it replaces (remote items used to be merged in front of the bundle).
  const feed = withIds(asList(putarinFeedSnapshot)).filter(isUsable);
  const posters: Record<string, string> = localPosters();
  return { items: mergeById([...feed, ...latest, ...pl, ...st, ...st2, ...pu, ...local, ...fb, ...drp]), posters };
}

export async function refreshRemote(base: { items: RawItem[]; posters: Record<string, string> }): Promise<CatalogCache> {
  if (!BOT_FEEDS.length) return runtime.cache || buildIndexes(base.items, base.posters, buildVideyNo(base.items), Date.now());
  const posters = { ...base.posters };
  const remote: RawItem[] = [];
  const botResults = await Promise.all(BOT_FEEDS.map((url) => fetchJson(url)));
  for (const data of botResults) {
    remote.push(...withIds(asList(data)).filter(isUsable));
    Object.assign(posters, asPosterMap(data));
  }
  const items = mergeById([...remote, ...base.items]);
  const videyNo = buildVideyNo(items);
  return buildIndexes(items, posters, videyNo, Date.now());
}

export function seedLocalCache(): CatalogCache {
  const local = assembleLocal();
  return buildIndexes(local.items, local.posters, buildVideyNo(local.items), Date.now());
}

/**
 * Built catalog from a snapshot (build-snapshot.ts) made by this same deploy under the same owner
 * lists. Same indexes and item objects as buildIndexes would give; `raw` (the pre-filter list, only
 * read by owner tools and rebuilds) is assembled from the bundled data on first use.
 */
function cacheFromSnapshot(text: string, key: string): BuiltCache | null {
  const parts = restoreBuild(text);
  if (!parts) return null;
  const cache: BuiltCache = { ...parts, posters: localPosters(), unhideKey: key };
  let raw: RawItem[] | undefined;
  Object.defineProperty(cache, "raw", {
    enumerable: true,
    configurable: true,
    get: () => (raw ??= withoutBlocked(assembleLocal().items, BLOCKED)),
    set: (v: RawItem[] | undefined) => {
      raw = v;
    },
  });
  lastHiddenIds = parts.hiddenIds;
  return cache;
}

/** Saves a fresh build as this data centre's snapshot, after the response (waitUntil; best effort). */
function rememberBuild(cache: BuiltCache): void {
  if (BOT_FEEDS.length) return; // live feeds change between builds: never snapshot those
  const listKey = cache.unhideKey ?? "";
  const job = (async () => {
    const key = await snapshotKey(listKey);
    if (!key || runtime.cache !== cache) return;
    const text = serializeBuild(cache);
    if (text) await writeSnapshot(key, text);
  })().catch(() => {});
  keepAlive(job);
}

/**
 * Cold isolate: read this data centre's snapshot for the current deploy + owner lists, else build
 * using optional build-time hints and save the build for the next cold isolate.
 * Each request does its own snapshot read (Cache API, no billing) instead of awaiting one shared
 * promise: a shared read whose request was canceled never settles and hung every cold request
 * behind it. The CPU work stays once per isolate: whoever finishes first sets runtime.cache
 * (synchronously, both bundled copies share it) and the others return that cache.
 */
async function coldSeed(): Promise<CatalogCache> {
  if (BOT_FEEDS.length) return seedLocalCache();
  const listKey = unhideKey;
  const key = await snapshotKey(listKey);
  if (runtime.cache) return runtime.cache;
  if (key) {
    const text = await readSnapshot(key);
    if (runtime.cache) return runtime.cache;
    if (text && listKey === unhideKey) {
      const cache = cacheFromSnapshot(text, listKey);
      if (cache) return (runtime.cache ??= cache);
    }
  }
  if (runtime.cache) return runtime.cache;
  const asset = await readCatalogHints();
  if (runtime.cache) return runtime.cache;
  const local = assembleLocal();
  const hints = asset ? await decodeHints(local.items, asset.text, asset.digest) : null;
  if (runtime.cache) return runtime.cache;
  const built = buildIndexes(local.items, local.posters, buildVideyNo(local.items), Date.now(), hints);
  runtime.cache = built;
  rememberBuild(built);
  return built;
}

export function kickRemoteRefresh(base: { items: RawItem[]; posters: Record<string, string> }): void {
  if (runtime.inflight) return;
  runtime.inflight = refreshRemote(base)
    .then((next) => {
      runtime.cache = next;
      return next;
    })
    .catch(() => runtime.cache as CatalogCache)
    .finally(() => {
      runtime.inflight = null;
    });
}

/** Refresh base: the raw list (hidden items included) so an Unhide can always restore them. */
function baseOf(cache: CatalogCache): { items: RawItem[]; posters: Record<string, string> } {
  return { items: (cache as BuiltCache).raw || cache.items, posters: cache.posters };
}

export async function loadItemsRaw(): Promise<CatalogCache> {
  await syncUnhidden();
  const cache = (await loadItemsInner()) as BuiltCache;
  // A refresh that started before the latest Unhide change: rebuild with the current list.
  // Or a frameless Videy item just crossed VIDEY_NO_THUMB_HIDE_HOURS (CPU only, at most once per item).
  const due = Boolean(cache.videyNoThumbNextAt && Date.now() >= cache.videyNoThumbNextAt);
  // The cache is shared with the other bundled copy of this module (local-shared.ts runtime). If it was
  // built under a newer owner list than this copy has seen, re-read the lists (KV read only) before
  // deciding to rebuild, so the two copies never rebuild back and forth over a stale key.
  // Checked without touching cache.raw: on a snapshot-restored cache that getter assembles the whole
  // bundled list (expensive), which a restore below makes unnecessary.
  const hasRaw = () => Object.prototype.hasOwnProperty.call(cache, "raw");
  if (cache.unhideKey !== unhideKey && !due && hasRaw()) await syncUnhidden(true);
  if ((cache.unhideKey !== unhideKey || due) && hasRaw()) {
    // Owner lists changed (hide / unhide / edit): every warm isolate used to rebuild here (~2 s CPU
    // each, Jan 1 2027 profile). The first isolate anywhere that rebuilds saves a snapshot under the
    // new list key (global KV, build-snapshot-store.ts); the others restore it (~0.05-0.3 s).
    if (!due && !BOT_FEEDS.length) {
      const listKey = unhideKey;
      const key = await snapshotKey(listKey).catch(() => null);
      const text = key ? await readSnapshot(key) : null;
      if (runtime.cache !== cache) return runtime.cache as CatalogCache;
      if (text && listKey === unhideKey) {
        const restored = cacheFromSnapshot(text, listKey);
        if (restored) {
          runtime.cache = restored;
          return restored;
        }
      }
    }
    if (!cache.raw) return cache;
    const next = buildIndexes(cache.raw, cache.posters, cache.videyNo, cache.at);
    if (runtime.cache === cache) {
      runtime.cache = next;
      rememberBuild(next);
    }
    return next;
  }
  return cache;
}

/**
 * The catalog is built ONCE per isolate from the bundled data (every upload lands through a GitHub
 * commit + deploy, so new videos arrive with the new deploy, not through a fetch). It is rebuilt only
 * when the owner's Unhide / hide / edit lists change (syncUnhidden, every 30 s from KV). Live feeds
 * (BOT_FEEDS, empty now) are still merged in every CACHE_MS if any are ever added again.
 */
async function loadItemsInner(): Promise<CatalogCache> {
  if (!runtime.cache) {
    const seeded = await coldSeed();
    runtime.cache ??= seeded;
  }
  if (!BOT_FEEDS.length) return runtime.cache;
  const now = Date.now();
  if (now - runtime.cache.at < CACHE_MS) return runtime.cache;
  if (now - runtime.cache.at < STALE_MS || runtime.cache.items.filter(isPutarin).length >= 200) {
    kickRemoteRefresh(baseOf(runtime.cache));
    return runtime.cache;
  }
  try {
    if (runtime.inflight) runtime.cache = await runtime.inflight;
    else runtime.cache = await refreshRemote(baseOf(runtime.cache));
  } catch {
    kickRemoteRefresh(baseOf(runtime.cache));
  }
  return runtime.cache;
}

/** Fitur 'Tidak publish' / hidden review DINONAKTIFKAN â€” selalu return set kosong. */
export async function getUnpublished(): Promise<Set<string>> {
  return new Set();
}

/** Videy item left off lists for a missing frame (/watch stays 200 with noindex). */
export async function isVideyNoThumbHidden(id: string): Promise<boolean> {
  const key = String(id || "").trim();
  if (!key) return false;
  const cache = (await loadItemsRaw()) as BuiltCache;
  return Boolean(cache.videyNoThumbIds?.has(key));
}

/** Owner list: frameless Videy items hidden right now, newest first. */
export async function listVideyNoThumbHidden(): Promise<RawItem[]> {
  const cache = (await loadItemsRaw()) as BuiltCache;
  const ids = cache.videyNoThumbIds;
  if (!ids?.size) return [];
  return sortByNewest([...ids].map((id) => cache.byId.get(id)).filter((it): it is RawItem => Boolean(it)), false);
}

/** Raw bundled items by id, only for publicIdBeforeBuild (dropped once the catalog is built). */
let rawById: Map<string, RawItem> | null = null;

/**
 * Cheap id check for beacon-style endpoints (/api/like, /api/player-log) on a fresh isolate, so a
 * like count or a player error report no longer builds the whole catalog (~1-2 s CPU) just to
 * validate one id. Same answer as `getDetail(id)` succeeding: the id is in the bundled catalog,
 * passes the same isHiddenRaw rules as buildIndexes (owner hide / lock / Unhide / edits, read from
 * KV first exactly like loadItemsRaw) and is not in HIDDEN_IDS unless unhidden (isPublicHidden).
 * Returns null once the catalog is built (or while live feeds exist): callers then use getDetail.
 */
export async function publicIdBeforeBuild(id: string): Promise<boolean | null> {
  if (runtime.cache || runtime.inflight || BOT_FEEDS.length) {
    rawById = null;
    return null;
  }
  await syncUnhidden();
  if (runtime.cache || runtime.inflight) {
    rawById = null;
    return null;
  }
  const key = String(id || "").trim();
  if (!key) return false;
  if (isBlockedId(key, BLOCKED)) return false;
  if (REVIEW_KEPT.has(key) && !OWNER_HIDDEN.has(key)) return true;
  // A saved build for this deploy + owner lists (global KV since Jan 1, 2027) is cheaper than
  // assembling the whole bundled list just for one id: restore it and let the caller use getDetail.
  if (!rawById) {
    const listKey = unhideKey;
    const snapKey = await snapshotKey(listKey).catch(() => null);
    const text = snapKey ? await readSnapshot(snapKey) : null;
    if (runtime.cache) return null;
    if (text && listKey === unhideKey) {
      const restored = cacheFromSnapshot(text, listKey);
      if (restored) {
        runtime.cache ??= restored;
        return null;
      }
    }
  }
  if (!rawById) {
    rawById = new Map<string, RawItem>();
    for (const it of assembleLocal().items) rawById.set(it.id, it);
  }
  const it = rawById.get(key);
  if (!it || isHiddenRaw(it)) return false;
  if (OWNER_HIDDEN.has(key)) return false;
  if (UNHIDDEN.has(key)) return true;
  return !HIDDEN_IDS.has(key);
}

/** True for hidden ids (minor/school-themed, owner hide, catalog block); middleware 302s to the homepage with noindex. */
export async function isPublicHidden(id: string): Promise<boolean> {
  const key = String(id || "").trim();
  if (!key) return false;
  const cache = (await loadItemsRaw()) as BuiltCache;
  // Removed from the catalog: middleware 302s to the homepage (noindex) even after Unhide.
  if (isBlockedId(key, BLOCKED)) return true;
  if (OWNER_HIDDEN.has(key)) return true;
  if (REVIEW_KEPT.has(key)) return false;
  // Built with isHiddenRaw: already honours Unhide, except for locked clear minor themes.
  if ((cache.hiddenIds || lastHiddenIds).has(key)) return true;
  if (UNHIDDEN.has(key)) return false;
  return HIDDEN_IDS.has(key);
}

export type HiddenCandidate = { item: RawItem; reason: string; unhidden: boolean; unhiddenAt: number };

/**
 * Owner-only (call from owner-auth endpoints): every item hidden by default, with its reason and
 * whether the owner has restored it. Always re-reads the Unhide list first.
 */
export async function listHiddenCandidates(unhideAt: Record<string, number> = {}): Promise<HiddenCandidate[]> {
  await syncUnhidden(true);
  const cache = (await loadItemsRaw()) as BuiltCache;
  const out: HiddenCandidate[] = [];
  const seen = new Set<string>();
  for (const it of cache.raw || cache.items) {
    if (!it?.id || seen.has(it.id)) continue;
    seen.add(it.id);
    // Same sources as isHiddenRaw, so this list always matches the "Tersembunyi" count.
    const ownerHidden = OWNER_HIDDEN.has(it.id);
    const locked = !ownerHidden && isLockedMinor(it);
    const reason = hiddenReasonRaw(it) || (ownerHidden ? "owner-hide" : locked ? "minor-lock" : "");
    if (!reason) continue;
    const forced = ownerHidden || locked;
    out.push({
      item: it,
      reason,
      unhidden: !forced && UNHIDDEN.has(it.id),
      unhiddenAt: unhideAt[it.id] || 0,
    });
  }
  return out;
}

/** Katalog publik = semua item (tanpa filter minor / Tidak publish). */
export async function loadItems(): Promise<CatalogCache> {
  return loadItemsRaw();
}

