/**
 * Client-side rolling counter of ExoClick popunder opens (Dec 13, 2026).
 *
 * ExoClick zone 6055468 has a server-side frequency cap of 3 popunders per 5 minutes per visitor. A
 * fourth open inside that window is wasted (ExoClick serves nothing), so the Videy chain
 * (ExoClick first, TrafficStars second) puts TrafficStars first once the visitor already opened
 * ExoClick EXO_CAP_MAX times in the last EXO_CAP_WINDOW_MS. TrafficStars then gets that tap.
 *
 * Pure helpers (no DOM) plus a tiny storage wrapper: timestamps live in localStorage and, if storage
 * is unavailable (private browsing, quota, blocked cookies), in memory for the life of the page.
 * Reads take whichever of the two holds more opens, so a broken or cleared storage never loses what this page recorded.
 * No network, no KV, no cookies: nothing is written server-side.
 */
export const EXO_CAP_MAX = 3;
export const EXO_CAP_WINDOW_MS = 5 * 60 * 1000;
export const EXO_CAP_KEY = "kdp_exo_v1";

/** Keeps timestamps inside the window (age < EXO_CAP_WINDOW_MS) and drops junk or clock-skewed future values. */
export function pruneExoOpens(list: readonly unknown[], now: number): number[] {
  const out: number[] = [];
  for (const t of list) {
    if (typeof t !== "number" || !Number.isFinite(t)) continue;
    if (t > now || now - t >= EXO_CAP_WINDOW_MS) continue;
    out.push(t);
  }
  out.sort((a, b) => a - b);
  // Only the newest EXO_CAP_MAX matter for the decision; a few extra are kept so a bug cannot grow the key.
  return out.slice(-(EXO_CAP_MAX * 2));
}

/** Parses the stored JSON; anything malformed is an empty list. */
export function parseExoOpens(raw: string | null, now: number): number[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? pruneExoOpens(v, now) : [];
  } catch {
    return [];
  }
}

/** True when ExoClick already opened EXO_CAP_MAX times (or more) inside the window. */
export function exoCapReached(list: readonly number[], now: number): boolean {
  return pruneExoOpens(list, now).length >= EXO_CAP_MAX;
}

let mem: number[] = [];

/** Tests only: forget the in-memory copy. */
export function resetExoCapMemory(): void {
  mem = [];
}

function readStored(now: number): number[] {
  try {
    return parseExoOpens(localStorage.getItem(EXO_CAP_KEY), now);
  } catch {
    return [];
  }
}

/** Live ExoClick open timestamps (storage or this page's memory, whichever has more). Never throws. */
export function readExoOpens(now: number): number[] {
  mem = pruneExoOpens(mem, now);
  const stored = readStored(now);
  // Both lists normally match (every write updates both). Storage is longer when another tab opened
  // ExoClick too; memory is longer when storage is broken or was cleared. Take the longer one.
  return stored.length >= mem.length ? stored : mem;
}

/** True when the next ExoClick open would be over ExoClick's 3 per 5 minutes cap. Never throws. */
export function exoCapReachedNow(now: number): boolean {
  return exoCapReached(readExoOpens(now), now);
}

/** Records one confirmed ExoClick open at `now` and prunes old timestamps. Never throws. */
export function recordExoOpen(now: number): void {
  const list = pruneExoOpens([...readExoOpens(now), now], now);
  mem = list;
  try {
    localStorage.setItem(EXO_CAP_KEY, JSON.stringify(list));
  } catch {
    /* in-memory only */
  }
}
