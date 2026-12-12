// TrafficStars direct-link popunder (spot 5210859) with an ExoClick direct-link popunder as FALLBACK,
// used only by player-tap paths:
// the one-shot tap layer over iframe players (tap-popunder.tsx) and the Videy player
// (ts-videy-popunder.tsx). Catalog, hero, category, pagination, and "Muat lagi"
// clicks never fire a popunder.
// In-video taps keep the per-video cap below: each of the last 50 videos keeps its own count for
// 24h (localStorage, src/lib/pop-memory.ts), so going back to an earlier video does not reset it.
// There is no daily cap: only the per-video allowance and the minimum gap apply. Blocked tabs consume no slot.
// Fallback: each entitled tap opens TrafficStars first. If that window.open comes back null or already
// closed (popup blocker / blocker extension that stubs window.open), the ExoClick link is opened right
// away in the SAME synchronous click handler (the user activation is still there because nothing opened).
// Never both: if TrafficStars confirmed open, Exo is not touched. The tap still counts as ONE pop (one
// slot in kdp_pop_v2), whichever brand opened. Confirmed open: window.open must return a non-null handle
// that is not closed, and `handle.closed` must still be false after a short confirm in the same click
// handler (some blockers return a Window and close it immediately). A failed confirm is treated as a
// block and the next fallback is tried in the same call, same as a null/already-closed open.
// LIMITATION: if a filter lets the empty tab stay open and then kills the request, or the network serves
// no ad, that tab still counts: that cannot be detected from this page (cross-origin), and opening a
// second tab later would be blocked anyway (no gesture left).
// Third fallback (Nov 30, 2026): if BOTH window.opens came back blocked, the same synchronous handler opens
// WYNQ_PATH, a tiny first-party page on our own domain (served by scripts/cf-worker-entry.mjs, see
// src/lib/wynq-pop-page.js) that asks Wynq for its popunder link (placement 0SBV6AS5BEK3V) and moves that
// tab there. No Wynq script ever runs on our pages (its site tag brought its own full-page click hijack
// popunder, removed in #277): nothing loads on page load, no listeners, no banners, no push. A first-party
// URL also gets past blockers that only stop known ad domains. Still ONE tab per entitled tap; a Wynq open
// uses the same kdp_pop_v2 slot and is logged as pop_w<n>. pop_block / pop_f1 / pop_f2 now mean all three
// failed.
// Counters: pop_fire / pop_ok / pop_block in player-log (once per video+event per session).
// Each open is also logged by its position for that video (pop_n1..pop_n6, one D1
// upsert per opened tab, same beacon as today), so /pemilik can compare ALL our opens with
// TrafficStars' paid impressions instead of only the first tab per video.
// First play taps: tap_e = this tap is entitled to a popunder attempt (the same tap that
// calls firePop when the video has not popped yet); tap_r = first play tap on a video
// already in kdp_pop_v2 at its cap (revisit, no pop). Videy taps #2–#5 are not new taps.
import { sendPlayerLog, type PlayerLogHost } from "@/lib/player-log-client";
import { parsePopMemory, popEntry, prunePopMemory, recordPop, type PopEntry } from "@/lib/pop-memory";

const DIRECT_LINK = "https://fozekikikiminu.com/api/v1/direct/587547ff73c844b39ab9f02d1285154b";
/** ExoClick direct-link popunder (main-site zone 6055468, site 1115596; satellites use their own zones). */
export const EXO_ZONE = "6055468";
const EXO_DIRECT_LINK = `https://s.pemsrv.com/v1/link.php?idzone=${EXO_ZONE}&type=8`;
/** First-party Wynq hand-off page (same path as WYNQ_POP_PATH in src/lib/wynq-pop-page.js). */
export const WYNQ_PATH = "/static/lk7.html";
const HOSTS = new Set(["IndoAV", "UserBokep", "Streamtape", "Putarin", "Videy", "Arsip"]);

/** Non-Videy player tap layer: one popunder on the first play tap, then the video loads. */
export const POP_MAX_OTHER = 1;
/** Minimum time between two Videy popunders on the SAME video (a newly opened video may pop at once). */
export const POP_MIN_GAP_MS = 5_000;
/** Videy popunder cap per video. Pop #1 on the
 * first play/start tap; pops #2 through #5 on later player-control taps (play/resume, seek,
 * speed) after this gap. */
export const POP_MAX_VIDEY = 5;
/** Per-video cap based on the player being used. The reporting label can come from a URL. */
export function popMaxFor(nativeVidey: boolean): number {
  return nativeVidey ? POP_MAX_VIDEY : POP_MAX_OTHER;
}

const KEY = "kdp_pop_v2";
let mem: PopEntry[] = [];

function readMemory(now: number): PopEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) return parsePopMemory(raw, now);
  } catch {
    /* fall back to memory */
  }
  return prunePopMemory(mem, now);
}

function writeMemory(list: PopEntry[]): void {
  mem = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* in-memory only */
  }
}

/** Time until another tap is eligible, or null if the video's allowance is exhausted. */
export function popWaitMs(videoId: string, max: number): number | null {
  if (typeof window === "undefined" || !videoId) return null;
  const now = Date.now();
  const e = popEntry(readMemory(now), videoId, now);
  if (!e) return 0;
  if (e.n >= max) return null;
  return Math.max(0, POP_MIN_GAP_MS - (now - e.at));
}

/** Checks the per-video allowance and the minimum gap. */
export function canPop(videoId: string, max: number): boolean {
  return popWaitMs(videoId, max) === 0;
}

/** True when this video can still get a popunder later (count not used up), ignoring the gap. */
export function popsLeft(videoId: string, max: number): boolean {
  if (typeof window === "undefined" || !videoId) return false;
  const now = Date.now();
  return (popEntry(readMemory(now), videoId, now)?.n ?? 0) < max;
}

export type PlayTapKind = "entitled" | "revisit" | "later";

/**
 * Classify (and log) a first play tap. "entitled" (tap_e) = this video has not popped yet, so
 * the tap may attempt a popunder. "revisit" (tap_r) = kdp_pop_v2 already used up this video's
 * cap, so no pop. "later" = Videy pops #2–#5 (count not used up, but this is not a new first
 * tap) — not logged. Once per video+event per session, same beacon path as the other counters.
 * Does not open a tab and does not change the cap.
 */
export function notePlayTap(videoId: string, max: number, host?: PlayerLogHost): PlayTapKind {
  if (typeof window === "undefined" || !videoId) return "later";
  const now = Date.now();
  const n = popEntry(readMemory(now), videoId, now)?.n ?? 0;
  if (n <= 0) {
    if (host) sendPlayerLog(videoId, host, "tap_e");
    return "entitled";
  }
  if (n >= max) {
    if (host) sendPlayerLog(videoId, host, "tap_r");
    return "revisit";
  }
  return "later";
}

export type PopResult = "ok" | "exo" | "wynq" | "block" | "skip";

// ---- TrafficStars is ALWAYS tried first (Dec 13, 2026) ----
// PR #372 (Dec 11) added a background HEAD reach probe and a 1.2 s "late close" check that put a
// brand on a 24 h kdp_pop_bad blacklist in the visitor's browser. It skipped TrafficStars for far too
// many visitors (TrafficStars popunder impressions fell from about 2,100/day to 935/day, Wynq jumped from
// 0.6% to 10.6% of opens) and double counted in /pemilik. Both are removed. The only reason a tap goes
// past TrafficStars is that its window.open itself failed synchronously (null / already closed / throws).
// Browsers poisoned by #372 still hold kdp_pop_bad: clearLegacyPopBad() deletes that key so they are
// back on TrafficStars at their next tap.
const LEGACY_BAD_KEY = "kdp_pop_bad";

/** Deletes the kdp_pop_bad key #372 wrote (localStorage, and sessionStorage in case). Never throws. */
export function clearLegacyPopBad(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LEGACY_BAD_KEY);
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.removeItem(LEGACY_BAD_KEY);
  } catch {
    /* ignore */
  }
}

/** True when a tab opened (TrafficStars "ok", the ExoClick fallback "exo" or the Wynq fallback "wynq"). */
export function popOpened(r: PopResult): boolean {
  return r === "ok" || r === "exo" || r === "wynq";
}

/** Real clock for the confirm window (tests freeze Date.now). */
function realNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/** Keep checking `closed` briefly, still inside the click handler so fallback keeps the gesture. */
const OPEN_CONFIRM_MS = 16;

/** True when the tab is still open after opener is cleared and a short confirm. */
function tabConfirmed(w: Window): boolean {
  try {
    w.opener = null; // the ad tab cannot reach back into this page
  } catch {
    /* ignore */
  }
  const start = realNow();
  for (;;) {
    if (w.closed) return false;
    if (realNow() - start >= OPEN_CONFIRM_MS) return true;
  }
}

/** window.open that reports a confirmed-open tab (null, already closed, or closed shortly after = blocked). */
function openTab(url: string): boolean {
  let w: Window | null = null;
  try {
    w = window.open(url, "_blank");
  } catch {
    return false;
  }
  if (!w || w.closed) return false;
  return tabConfirmed(w);
}

/**
 * Opens the popunder synchronously (call inside the click handler): TrafficStars first, only if that is
 * blocked the ExoClick link, and only if that is blocked too the Wynq hand-off page, all in the same call.
 * Returns "ok" (TrafficStars confirmed open), "exo" (ExoClick fallback confirmed open), "wynq" (Wynq fallback confirmed open);
 * each counts as this tap's one pop. "block" when none confirmed (not counted), "skip" when the cap says no.
 */
export function firePop(videoId: string, max: number, host?: PlayerLogHost): PopResult {
  if (!canPop(videoId, max)) return "skip";
  // Browsers poisoned by PR #372 (kdp_pop_bad) go back to TrafficStars right away.
  clearLegacyPopBad();
  // First entitled play tap (n == 0) logs tap_e. Videy later entitled taps (n > 0) do not.
  notePlayTap(videoId, max, host);
  // TrafficStars is always attempted first; the next brand is tried only when the previous window.open failed.
  let result: PopResult = "ok";
  if (!openTab(DIRECT_LINK)) {
    if (openTab(EXO_DIRECT_LINK)) result = "exo";
    else if (openTab(WYNQ_PATH)) result = "wynq";
    else return "block";
  }
  const now = Date.now();
  const list = recordPop(readMemory(now), videoId, now);
  writeMemory(list);
  const n = popEntry(list, videoId, now)?.n ?? 1;
  if (host && n >= 1 && n <= 6) {
    sendPlayerLog(videoId, host, `pop_n${n}` as "pop_n1" | "pop_n2" | "pop_n3" | "pop_n4" | "pop_n5" | "pop_n6");
    // Which brand opened it (same beacon path, only for the rare fallback): no row = TrafficStars.
    if (result === "exo") sendPlayerLog(videoId, host, `pop_x${n}` as "pop_x1" | "pop_x2" | "pop_x3" | "pop_x4" | "pop_x5" | "pop_x6");
    if (result === "wynq") sendPlayerLog(videoId, host, `pop_w${n}` as "pop_w1" | "pop_w2" | "pop_w3" | "pop_w4" | "pop_w5" | "pop_w6");
  }
  return result;
}

export function popHost(h: string): PlayerLogHost {
  return (HOSTS.has(h) ? h : "Lainnya") as PlayerLogHost;
}
