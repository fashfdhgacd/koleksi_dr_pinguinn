/**
 * Early play tap (Dec 2026): a tap on the watch-page player BEFORE the page's JavaScript has
 * hydrated used to do nothing at all. The poster and play button are in the server HTML right away,
 * but our popunder tap layer (tap-popunder.tsx) only exists after hydration. Measured on the live
 * site with a Pixel 7 profile: about 0.4 s on a fast line, 4.9-5.4 s on a slow mobile line
 * (4x-6x CPU, ~1.6 Mbps). A visitor who taps in that window got no popunder and no video, and
 * either tapped again or left.
 *
 * EARLY_TAP_SCRIPT is a tiny inline script in the watch page <head>. Until the layer says it is
 * ready, it only REMEMBERS the last click inside the player wrapper ([data-kdp-pop]) with its time and
 * video id (no network, no storage, no window.open). It does not touch the player iframe.
 * When the layer mounts, takeEarlyTap() hands that tap over once; the layer then opens the same
 * popunder chain (TrafficStars -> ExoClick -> Wynq, same per-video cap and revisit rule) only if the
 * browser still counts that tap as a user gesture (navigator.userActivation.isActive, ~5 s in
 * Chrome). Otherwise nothing opens and the next tap works as before. Still one popunder per tap.
 */

type EarlyTapState = { t: number; id: string; ready: boolean };
type EarlyWindow = Window & { __kdpET?: EarlyTapState };

/** An early tap older than this is ignored (Chrome's user activation lasts ~5 s). */
export const EARLY_TAP_MAX_MS = 5_000;

/**
 * Inline script text for the watch page <head>. Plain ES5, no user data inside (the video id is
 * read from the DOM attribute), so it is safe to inline as-is.
 */
export const EARLY_TAP_SCRIPT =
  '(function(){var w=window;if(w.__kdpET)return;var s=w.__kdpET={t:0,id:"",ready:false};' +
  'document.addEventListener("click",function(e){if(s.ready)return;var n=e.target;' +
  'var el=n&&n.closest?n.closest("[data-kdp-pop]"):null;if(!el)return;' +
  's.t=Date.now();s.id=el.getAttribute("data-kdp-pop")||"";e.preventDefault();e.stopPropagation();},true);})();';

/** Same check as age-gate.tsx: before the 18+ consent the gate covers the page, so no popunder. */
function hasAgeConsent(): boolean {
  try {
    if (window.localStorage.getItem("dp_age_ok") === "1") return true;
  } catch {
    /* ignore */
  }
  try {
    return document.cookie.split(";").some((c) => c.trim().startsWith("dp_age_ok="));
  } catch {
    return false;
  }
}

/**
 * Called once when the watch-page tap layer mounts: from now on the layer handles taps itself.
 * Returns true when an early tap on THIS video happened recently enough and the browser still
 * treats it as a user gesture, so a popunder may be opened now. Always clears the stored tap.
 */
export function takeEarlyTap(videoId: string, now = Date.now()): boolean {
  if (typeof window === "undefined" || !videoId) return false;
  const s = (window as EarlyWindow).__kdpET;
  if (!s) return false;
  s.ready = true;
  const hit = s.id === videoId && s.t > 0 && now - s.t >= 0 && now - s.t < EARLY_TAP_MAX_MS;
  s.t = 0;
  s.id = "";
  if (!hit || !hasAgeConsent()) return false;
  const ua = (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
  return Boolean(ua && ua.isActive === true);
}
