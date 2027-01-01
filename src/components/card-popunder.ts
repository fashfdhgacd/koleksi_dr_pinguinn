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
// First play tap, alternating (Dec 18, 2026, Doni): on the FIRST entitled play tap of a video (this video has
// no pop yet in kdp_pop_v2), every player, native Videy included, alternates which brand is tried first:
// TrafficStars first, then ExoClick 6055468 first, then TrafficStars first, and so on. The turn is kept per
// browser in localStorage kdp_pop_alt_v1 (in-memory fallback) and moves on only when that first tap actually
// opened a tab, so a fully blocked tap keeps its turn and the retry uses the same order. A fresh browser
// starts with TrafficStars. If ExoClick is capped and the turn is ExoClick, TrafficStars goes first instead.
// Later Videy control taps (pops #2-#5, same video already popped) keep the Dec 13, 2026 chain: ExoClick
// 6055468 first, TrafficStars second, unless ExoClick is capped (then TrafficStars first). They never move
// the alternation. Before Dec 18 the first tap was by player: Videy ExoClick first, other players TrafficStars.
// Wynq was removed completely
// (its old third-fallback hand-off page is gone). pop_block / pop_f1 / pop_f2
// mean both brands failed; a failed tap consumes no slot, so the next tap is entitled again.
// ExoClick frequency cap (Dec 13, 2026): zone 6055468 serves at most 3 popunders per 5 minutes per visitor, so a
// 4th ExoClick open inside that window earns nothing. src/lib/exo-cap.ts keeps a rolling list of this browser's
// confirmed ExoClick opens (localStorage kdp_exo_v1, in-memory fallback). Every confirmed ExoClick open is
// recorded, whether it was #1 on Videy or the #2 fallback on a non-Videy video. A Videy tap made while that
// list already holds 3 opens from the last 5 minutes puts TrafficStars first instead (non-Videy videos already
// start with TrafficStars). Blocked taps record nothing. No network, no KV, no new env vars.
// Counters: pop_fire / pop_ok / pop_block in player-log (once per video+event per session).
// Each open is also logged by its position for that video (pop_n1..pop_n6, one D1
// upsert per opened tab, same beacon as today), so /pemilik can compare ALL our opens with
// TrafficStars' paid impressions instead of only the first tab per video.
// First play taps: tap_e = this tap is entitled to a popunder attempt (the same tap that
// calls firePop when the video has not popped yet); tap_r = first play tap on a video
// already in kdp_pop_v2 at its cap (revisit, no pop). Videy taps #2–#5 are not new taps.
import { sendPlayerLog, type PlayerLogHost } from "@/lib/player-log-client";
import { exoCapReachedNow, recordExoOpen } from "@/lib/exo-cap";
import {
  parsePopMemory,
  popEntry,
  prunePopMemory,
  recordPop,
  type PopEntry,
} from "@/lib/pop-memory";

const DIRECT_LINK = "https://fozekikikiminu.com/api/v1/direct/587547ff73c844b39ab9f02d1285154b";
/** ExoClick direct-link popunder (main-site zone 6055468, site 1115596; satellites use their own zones). */
export const EXO_ZONE = "6055468";
const EXO_DIRECT_LINK = `https://s.pemsrv.com/v1/link.php?idzone=${EXO_ZONE}&type=8`;
/** Adsterra direct link (third network since Jan 2, 2027, in HilltopAds' old slot; link changed Jan 2, 2027 02:20 WIB from full-measure.org/4/3e4463... to this one, Doni). */
export const ADSTERRA_DIRECT_LINK = "https://apiguinee.org/4/0e86771e9b0ceea6ea0b0df4c848f77f";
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

/** "ok" = TrafficStars opened, "exo" = ExoClick opened, "ads" = Adsterra opened (Jan 2, 2027). "hta" (HilltopAds,
 * Dec 27, 2026) and "wynq" (Wynq, removed Dec 13, 2026) are legacy and never returned. */
export type PopResult = "ok" | "exo" | "ads" | "hta" | "wynq" | "block" | "skip";

/**
 * Player kind. Since Dec 18, 2026 the first play tap of a video alternates for both kinds; the kind only
 * decides later taps: "videy" = later native Videy control taps (ExoClick 6055468 first, TrafficStars
 * second); "main" = other players (they pop only on the first play tap).
 */
export type PopChain = "videy" | "main";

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

// ---- 3-network rotation: TrafficStars -> ExoClick -> Adsterra (Jan 2, 2027, Doni: Adsterra replaces HilltopAds as
// the third network, so turns go ts -> exo -> ads -> ts; the other brands stay as same-tap fallbacks).
// Before: 2-network rotation TrafficStars -> ExoClick (Dec 29, 2026, Doni: TrafficStars always opens the rotation;
// Dec 27 order was ExoClick -> TrafficStars; HilltopAds 7787401 removed) ----
// Every entitled tap (first play taps AND later Videy control taps #2-#5) starts from this browser's turn,
// kept in localStorage kdp_pop_alt_v1 (in-memory fallback): turn ts -> [ts, exo], exo -> [exo, ts].
// The brands are tried synchronously in that order and the first confirmed-open tab wins (ONE popunder per
// tap). When a tab opened, the turn moves to the brand after the scheduled turn (exo -> ts -> exo), not after
// whichever brand ended up opening. A fully blocked tap keeps its turn. A fresh browser starts at TrafficStars
// (Dec 29, 2026): ExoClick only pays for a few opens per 5 minutes per visitor, so the first tap goes to TrafficStars.
// Old values: Dec 18 "ts" / "exo" keep their meaning; a stored 3-network "hta" (HilltopAds turn) is treated
// as ExoClick. While ExoClick is capped (3 opens in the last 5 minutes) ExoClick is left out of the order, so a
// tap is never spent on an ExoClick open that earns nothing. No daily cap.
const ALT_KEY = "kdp_pop_alt_v1";
/** Brand whose turn it is to go first on the next entitled tap. */
export type AltBrand = "exo" | "ts" | "ads";
export const POP_ROTATION: readonly AltBrand[] = ["ts", "exo", "ads"];
let ROTATION: readonly AltBrand[] = POP_ROTATION;
let altMem: AltBrand | null = null;

/** Tests only: run the rotation with another brand list (the 2-network suites use ["ts", "exo"]). */
export function setPopRotationForTests(r: readonly AltBrand[] | null): void {
  ROTATION = r ?? POP_ROTATION;
}

/** Tests only: forget the in-memory rotation turn. */
export function resetPopAltMemory(): void {
  altMem = null;
}

/** Stored turn -> brand. "hta" (HilltopAds turn from the 3-network rotation) = ExoClick. */
function storedTurn(v: unknown): AltBrand | null {
  if (v === "exo" || v === "hta") return "exo";
  if (v === "ts") return "ts";
  if (v === "ads") return "ads";
  return null;
}

/** Brand that goes first on the next entitled tap in this browser. Fresh browser: TrafficStars. Never throws. */
export function nextFirstPlayBrand(): AltBrand {
  if (typeof window === "undefined") return "ts";
  try {
    const raw = localStorage.getItem(ALT_KEY);
    const turn = storedTurn(raw);
    if (turn) return turn;
    // Readable: a stored turn is the truth (shared by all tabs). Nothing stored (fresh, cleared, junk, or writes
    // failing) = what this page remembers, else TrafficStars.
    return altMem ?? "ts";
  } catch {
    return altMem ?? "ts";
  }
}

/** A tap opened its tab: hand the next entitled tap to the brand after the scheduled turn. Never throws. */
function advanceTurn(current: AltBrand): void {
  const next = ROTATION[(ROTATION.indexOf(current) + 1) % ROTATION.length];
  altMem = next;
  try {
    localStorage.setItem(ALT_KEY, next);
  } catch {
    /* in-memory only */
  }
}

const BRAND_LINK: Record<AltBrand, string> = { exo: EXO_DIRECT_LINK, ts: DIRECT_LINK, ads: ADSTERRA_DIRECT_LINK };
const BRAND_RESULT: Record<AltBrand, PopResult> = { exo: "exo", ts: "ok", ads: "ads" };

/** Candidate order for a tap: the 3 brands starting at the turn; ExoClick dropped while it is capped. */
export function popOrder(turn: AltBrand, exoCapped: boolean): AltBrand[] {
  const i = Math.max(0, ROTATION.indexOf(turn));
  const order = ROTATION.map((_, k) => ROTATION[(i + k) % ROTATION.length]);
  return exoCapped ? order.filter((b) => b !== "exo") : order;
}

/** True when a tab opened (TrafficStars "ok", ExoClick "exo", Adsterra "ads"; legacy "hta" / "wynq" still count as opened). */
export function popOpened(r: PopResult): boolean {
  return r === "ok" || r === "exo" || r === "ads" || r === "hta" || r === "wynq";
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
 * Opens the popunder synchronously (call inside the click handler).
 * First play tap of a video (no pop yet for it), every player: the brand alternates per browser
 * (nextFirstPlayBrand): TrafficStars first with ExoClick 6055468 as fallback, next first play tap ExoClick
 * 6055468 first with TrafficStars as fallback, and so on (Dec 18, 2026).
 * Later Videy control taps, chain "videy": ExoClick 6055468 first, TrafficStars only if that window.open failed.
 * Whenever ExoClick would go first but this browser already opened ExoClick 3 times in the last 5 minutes
 * (ExoClick's own cap), TrafficStars goes first instead.
 * Wynq is gone (Dec 13, 2026): never opened. Both in the same call; ONE tab per entitled tap.
 * Returns "ok" (TrafficStars confirmed open) or "exo" (ExoClick confirmed open); "block" when neither
 * confirmed (NOT counted: recordPop is not called, so the next tap is entitled again), "skip" when the cap says no.
 */
export function firePop(
  videoId: string,
  max: number,
  host?: PlayerLogHost,
  _chain: PopChain = "main",
): PopResult {
  if (!canPop(videoId, max)) return "skip";
  // Browsers poisoned by PR #372 (kdp_pop_bad): drop the stale key.
  clearLegacyPopBad();
  // First entitled play tap (n == 0) logs tap_e. Videy later entitled taps (n > 0) do not.
  notePlayTap(videoId, max, host);
  // Dec 27, 2026: every entitled tap (first play and later Videy taps) follows the 3-network rotation.
  const turn = nextFirstPlayBrand();
  const order = popOrder(turn, exoCapReachedNow(Date.now()));
  let result: PopResult | null = null;
  for (const brand of order) {
    if (openTab(BRAND_LINK[brand])) {
      result = BRAND_RESULT[brand];
      break; // ONE popunder per entitled tap
    }
  }
  if (!result) return "block"; // all failed: no slot used, turn not advanced
  const now = Date.now();
  advanceTurn(turn);
  if (result === "exo") recordExoOpen(now);
  const list = recordPop(readMemory(now), videoId, now);
  writeMemory(list);
  const n = popEntry(list, videoId, now)?.n ?? 1;
  if (host && n >= 1 && n <= 6) {
    sendPlayerLog(
      videoId,
      host,
      `pop_n${n}` as "pop_n1" | "pop_n2" | "pop_n3" | "pop_n4" | "pop_n5" | "pop_n6",
    );
    // Which brand opened it: pop_x = ExoClick, pop_h = the third-network slot (HilltopAds on Dec 27, 2026 only,
    // Adsterra since Jan 2, 2027); no row = TrafficStars.
    if (result === "ads")
      sendPlayerLog(
        videoId,
        host,
        `pop_h${n}` as "pop_h1" | "pop_h2" | "pop_h3" | "pop_h4" | "pop_h5" | "pop_h6",
      );
    if (result === "exo")
      sendPlayerLog(
        videoId,
        host,
        `pop_x${n}` as "pop_x1" | "pop_x2" | "pop_x3" | "pop_x4" | "pop_x5" | "pop_x6",
      );
  }
  return result;
}

export function popHost(h: string): PlayerLogHost {
  return (HOSTS.has(h) ? h : "Lainnya") as PlayerLogHost;
}
