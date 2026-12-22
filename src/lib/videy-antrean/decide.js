/**
 * Pure rules for Antrean Videy (no I/O). Used by the collector, the /pemilik API, and tests.
 */
import { fallbackTitle, fallbackTitleNumber, isUsableTitle } from "./core.js";
import { cleanAntreanTitle } from "./title-links.js";

/** Client and server approve at most this many items per HTTP call so a Worker request stays short. */
export const APPROVE_CHUNK = 25;
export const REVIEW_SIZES = [50, 100, 250, 500];

/** @param {unknown} title */
export function isFallbackTitle(title) {
  return Boolean(fallbackTitleNumber(title));
}

/**
 * True when the text is a real caption/title, not empty, not the raw id, not the numbered fallback.
 * @param {unknown} title
 * @param {unknown} [id]
 */
export function isRealCaption(title, id = "") {
  const t = String(title || "").trim();
  if (!t || isFallbackTitle(t)) return false;
  if (id && t.toLowerCase() === String(id).toLowerCase()) return false;
  return isUsableTitle(t);
}

/**
 * A later post can supply a title only for the exact same, case-sensitive media ID.
 * @param {{id: string, caption?: string, useCaption?: boolean}} first
 * @param {{id: string, caption?: string, useCaption?: boolean}} later
 */
export function preferCaptionedPost(first, later) {
  return first.id === later.id &&
    later.useCaption !== false && isRealCaption(later.caption, later.id) &&
    (first.useCaption === false || !isRealCaption(first.caption, first.id));
}

/**
 * Checkpoint only the contiguous posts with no links left to handle.
 * An initial read starts just before its first fresh post so a full batch can revisit it.
 * @template {{post: number}} Post
 * @param {{fresh: Post[], back: Post[], oldestStart?: number}} read
 * @param {(post: Post) => boolean} hasPendingLink
 * @param {number} previousNewest
 */
export function telegramCursors(read, hasPendingLink, previousNewest) {
  let newest = previousNewest || Math.max(0, (read.fresh[0]?.post ?? 1) - 1);
  for (const post of read.fresh) {
    if (hasPendingLink(post)) break;
    newest = post.post;
  }
  let oldest = read.oldestStart || 0;
  for (const post of read.back) {
    if (hasPendingLink(post)) break;
    oldest = post.post;
  }
  return { newest, oldest };
}

/**
 * Title shown on a card or history row. Never the raw Videy id — that stays a grey subtitle.
 * @param {unknown} title
 * @param {unknown} id
 * @param {number} [num]
 */
export function displayTitle(title, id, num = 0) {
  // Old stored titles may still carry link text; show them cleaned (or the numbered fallback).
  const t = cleanAntreanTitle(String(title || "").trim(), num);
  if (isRealCaption(t, id)) return t;
  return fallbackTitle(num || 0);
}

/**
 * A Cloudflare Worker fetch of cdn.videy.co is not trusted to declare a file dead
 * (the CDN often blocks or 404s Range requests from Workers while browsers can play the file).
 * @param {"alive" | "dead" | "unknown" | string} state
 * @returns {"alive" | "unverified"}
 */
export function workerHint(state) {
  return state === "alive" ? "alive" : "unverified";
}

/**
 * When an item may be marked Mati and dropped from the queue.
 * Browser onerror / a successful panel frame decode is authoritative for "alive".
 * A Worker check alone is never enough. The GitHub Actions collector may mark dead only when
 * BOTH its HTTP check and the ffmpeg frame fail (two independent checks from the same run).
 *
 * @param {{browser?: "ok" | "fail" | "" | null, worker?: string, collectorHttp?: "alive" | "dead" | "unknown" | "", ffmpeg?: "ok" | "fail" | ""}} ev
 */
export function shouldMarkMati(ev = {}) {
  if (ev.browser === "ok") return false;
  if (ev.browser === "fail") return true;
  if (ev.collectorHttp === "dead" && ev.ffmpeg === "fail") return true;
  return false;
}

/**
 * What approve should do for one id, so a retry or double-click cannot create a duplicate.
 * @param {{inQueue: boolean, seenStatus?: string, inCatalog: boolean}} s
 * @returns {"upload" | "exists" | "republish" | "rejected" | "missing"}
 */
export function approveDecision(s) {
  if (s.inCatalog) return "exists";
  if (s.seenStatus === "rejected") return "rejected";
  if (s.inQueue) return "upload";
  if (s.seenStatus === "approved") return "republish";
  return "missing";
}

/**
 * Split a list into chunks of `size` (default APPROVE_CHUNK).
 * @template T
 * @param {T[]} items
 * @param {number} [size]
 * @returns {T[][]}
 */
export function chunkItems(items, size = APPROVE_CHUNK) {
  const n = Math.max(1, Math.floor(Number(size) || APPROVE_CHUNK));
  const list = Array.isArray(items) ? items : [];
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

/** Share of the daily cap and of each run's allowance that gay-tagged items may take. */
export const GAY_SHARE = 0.1;

/** @param {unknown} limit */
export function gayAllowance(limit) {
  return Math.max(0, Math.floor(Math.max(0, Number(limit) || 0) * GAY_SHARE));
}

/**
 * Fill a run's allowance with real-caption items first (all sources), then caption-less ones.
 * Within each tier, first fill each source up to its daily share, then spread leftover slots
 * evenly (round-robin, starting at the rotated order) across every source that still has unused items.
 * Gay-tagged items are held back and may take at most ~10% of the run (and of the day's cap).
 *
 * @param {{id: string, caption?: string, title?: string, source: string, gay?: boolean}[]} items
 * @param {{allowance: number, budget: Record<string, number>, order: string[], ceilingLeft?: Record<string, number>, gayRun?: number, gayLeft?: number}} caps
 * @returns {{id: string, caption?: string, title?: string, source: string, gay?: boolean}[]}
 */
export function pickForQuota(items, caps) {
  const allowance = Math.max(0, Math.floor(Number(caps.allowance) || 0));
  const list = Array.isArray(items) ? items : [];
  const gayItems = list.filter((i) => i.gay === true);
  if (!gayItems.length) return pickBalanced(list, caps);
  const normal = list.filter((i) => i.gay !== true);
  const runCap = caps.gayRun != null ? Math.max(0, Math.floor(Number(caps.gayRun))) : gayAllowance(allowance);
  const dayLeft = caps.gayLeft != null ? Math.max(0, Math.floor(Number(caps.gayLeft))) : runCap;
  const reserve = Math.min(runCap, dayLeft, gayItems.length, allowance);
  const normalOut = pickBalanced(normal, { ...caps, allowance: Math.max(0, allowance - reserve) });
  const gayOut = pickBalanced(gayItems, { ...caps, allowance: Math.min(reserve, Math.max(0, allowance - normalOut.length)) });
  // Gay is reduced, not blocked: when non-gay videos cannot fill the run, spare slots go to gay items.
  const spare = Math.max(0, allowance - normalOut.length - gayOut.length);
  if (spare > 0 && gayOut.length < gayItems.length) {
    const takenIds = new Set(gayOut.map((i) => String(i.id || "").toLowerCase()));
    const rest = gayItems.filter((i) => !takenIds.has(String(i.id || "").toLowerCase()));
    gayOut.push(...pickBalanced(rest, { ...caps, allowance: spare, ceilingLeft: undefined }));
  }
  return [...normalOut, ...gayOut];
}

/**
 * @param {{id: string, caption?: string, title?: string, source: string, gay?: boolean}[]} items
 * @param {{allowance: number, budget: Record<string, number>, order: string[], ceilingLeft?: Record<string, number>}} caps
 */
function pickBalanced(items, caps) {
  const allowance = Math.max(0, Math.floor(Number(caps.allowance) || 0));
  const budget = { ...(caps.budget || {}) };
  /** @type {Record<string, number>} */
  const taken = {};
  const order = Array.isArray(caps.order) && caps.order.length ? caps.order : [...new Set(items.map((i) => i.source))];
  /** @type {Map<string, typeof items>} */
  const bySource = new Map();
  for (const s of order) bySource.set(s, []);
  for (const it of items) {
    const s = it.source || "";
    if (!bySource.has(s)) bySource.set(s, []);
    (bySource.get(s) || []).push(it);
  }
  /** @type {typeof items} */
  const out = [];
  const seen = new Set();
  /** @param {boolean} wantCaption */
  function takeTier(wantCaption) {
    for (const s of bySource.keys()) {
      for (const it of bySource.get(s) || []) {
        if (out.length >= allowance) return;
        const id = String(it.id || "").toLowerCase();
        if (!id || seen.has(id)) continue;
        if (isRealCaption(it.caption || it.title, it.id) !== wantCaption) continue;
        const room = Math.max(0, Math.floor(Number(budget[s]) || 0) - (taken[s] || 0));
        // Caption-first may still use leftover budget from another source's unused share
        // only after this tier has walked every source; for now stay within the source cap
        // in the first walk, then a leftover pass below.
        if (room <= 0) continue;
        seen.add(id);
        taken[s] = (taken[s] || 0) + 1;
        out.push(it);
      }
    }
  }
  /** Next unused item from one source in this caption tier, if the ceiling still has room. */
  /** @param {string} s @param {boolean} wantCaption */
  function nextFrom(s, wantCaption) {
    if (caps.ceilingLeft && s in caps.ceilingLeft && (taken[s] || 0) >= Math.max(0, caps.ceilingLeft[s])) return null;
    for (const it of bySource.get(s) || []) {
      const id = String(it.id || "").toLowerCase();
      if (!id || seen.has(id)) continue;
      if (isRealCaption(it.caption || it.title, it.id) !== wantCaption) continue;
      return it;
    }
    return null;
  }

  /**
   * Leftover slots after each source's daily share: one item per source per pass, across every
   * source that still has unused live items (and is under the daily ceiling). The walk starts at
   * the already-rotated `order`, so the first source changes each run. Never dump the rest into
   * whichever source happens to be first.
   * @param {boolean} wantCaption
   */
  function leftover(wantCaption) {
    while (out.length < allowance) {
      let any = false;
      for (const s of bySource.keys()) {
        if (out.length >= allowance) break;
        const it = nextFrom(s, wantCaption);
        if (!it) continue;
        const id = String(it.id || "").toLowerCase();
        seen.add(id);
        taken[s] = (taken[s] || 0) + 1;
        out.push(it);
        any = true;
      }
      if (!any) break;
    }
  }
  /** Finish the run when leftover stopped on the ceiling and no other source has items. */
  /** @param {boolean} wantCaption */
  function fillRemaining(wantCaption) {
    while (out.length < allowance) {
      let any = false;
      for (const s of bySource.keys()) {
        if (out.length >= allowance) break;
        for (const it of bySource.get(s) || []) {
          const id = String(it.id || "").toLowerCase();
          if (!id || seen.has(id)) continue;
          if (isRealCaption(it.caption || it.title, it.id) !== wantCaption) continue;
          seen.add(id);
          taken[s] = (taken[s] || 0) + 1;
          out.push(it);
          any = true;
          break;
        }
      }
      if (!any) break;
    }
  }
  takeTier(true);
  leftover(true);
  takeTier(false);
  leftover(false);
  // If the run is still short, only over-ceiling sources still have links. Fill the
  // remaining allowance from them (round-robin, captioned first) so the daily cap
  // is not left unused. The ceiling already guided the earlier passes.
  fillRemaining(true);
  fillRemaining(false);
  return out;
}

/**
 * Indonesian per-item reason for the owner panel. Keep it short and plain.
 * @param {"ok" | "exists" | "mati" | "retry" | "gagal" | "rejected" | "missing" | string} status
 * @param {string} [text]
 */
export function approveReasonId(status, text = "") {
  if (text && (status === "gagal" || status === "retry")) return text;
  switch (status) {
    case "ok":
      return "Masuk katalog";
    case "exists":
      return "Sudah ada di katalog";
    case "mati":
      return "Mati";
    case "retry":
      return "Belum bisa dipastikan, coba lagi";
    case "rejected":
      return "Sudah ditolak";
    case "missing":
      return "Tidak ada di antrean";
    default:
      return text || "Gagal, coba lagi";
  }
}
