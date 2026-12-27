// Removed from all public pages on Dec 27, 2026 (Doni): __root.tsx no longer mounts TsInPagePush, so this SDK is not loaded.
// TrafficStars In-Page Push (spot 5211537) for public pages.
// The play-tap popunder (card-popunder.ts) is a direct-link window.open, not this SDK,
// so the two do not share a loader and cannot double-insert a TrafficStars script.
// The corner video-slider format is intentionally not loaded.
import { isOwnerAdminPath } from "@/lib/owner-admin-path";

export const TS_INPAGE_SDK = "https://cdn.fozekikikiminu.com/sdk/v1/inpage.push.js";
/** TrafficStars In-Page Push spot 5211537. */
export const TS_INPAGE_SPOT = "f532e86d503d497eb8263a5eecf81c82";
/** requestIdleCallback timeout so a busy main thread still starts the ad. */
export const TS_INPAGE_IDLE_TIMEOUT_MS = 4_000;

const AGE_COOKIE = "dp_age_ok=";
const AGE_KEY = "dp_age_ok";

const STARTED = "__kdpInPagePush";

type TsWindow = Window & {
  __kdpInPagePush?: boolean;
  TsInPagePush?: (opts: Record<string, unknown>) => void;
};

export function shouldLoadInPagePush(path: string | undefined | null): boolean {
  return !isOwnerAdminPath(path);
}

export function hasAgeConsent(): boolean {
  if (typeof document === "undefined") return false;
  if (document.cookie.split(";").some((c) => c.trim().startsWith(AGE_COOKIE))) return true;
  try {
    return window.localStorage.getItem(AGE_KEY) === "1";
  } catch {
    return false;
  }
}

function loadSdk(onLoad: () => void) {
  const existing = document.querySelector(`script[src="${TS_INPAGE_SDK}"]`) as HTMLScriptElement | null;
  if (existing) {
    if ((window as TsWindow).TsInPagePush) onLoad();
    else existing.addEventListener("load", onLoad, { once: true });
    return;
  }
  const s = document.createElement("script");
  s.src = TS_INPAGE_SDK;
  s.async = true;
  s.onload = onLoad;
  document.body.appendChild(s);
}

/** Idempotent: injects the In-Page Push SDK once per full page load and starts the widget. */
export function startInPagePush() {
  const w = window as TsWindow;
  if (w[STARTED]) return;
  w[STARTED] = true;
  loadSdk(() => {
    try {
      w.TsInPagePush?.({ spot: TS_INPAGE_SPOT, verticalPosition: "top" });
    } catch {
      /* ad error never breaks the page */
    }
  });
}

export function whenIdle(cb: () => void): () => void {
  let cancelled = false;
  let idleId: number | undefined;
  let timeoutId: number | undefined;
  const run = () => {
    if (cancelled) return;
    cancelled = true;
    cb();
  };
  const schedule = () => {
    if (cancelled) return;
    if (typeof requestIdleCallback === "function") {
      idleId = requestIdleCallback(run, { timeout: TS_INPAGE_IDLE_TIMEOUT_MS });
    } else {
      timeoutId = window.setTimeout(run, 1_500);
    }
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    cancelled = true;
    if (idleId !== undefined && typeof cancelIdleCallback === "function") cancelIdleCallback(idleId);
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  };
}

/**
 * After the page is idle, start In-Page Push on a public path once the age gate is accepted.
 * Never starts from a user gesture, so it cannot race the play-tap popunder.
 * Returns a cleanup that cancels a pending start (does not unload an already-started SDK).
 */
export function scheduleInPagePush(path: string | undefined | null): () => void {
  if (typeof window === "undefined") return () => {};
  if (!shouldLoadInPagePush(path)) return () => {};
  if ((window as TsWindow)[STARTED]) return () => {};

  let stopIdle: (() => void) | undefined;
  let interval: number | undefined;

  const tryStart = () => {
    if (!shouldLoadInPagePush(window.location.pathname)) return;
    if (!hasAgeConsent()) return;
    if (interval !== undefined) {
      window.clearInterval(interval);
      interval = undefined;
    }
    stopIdle?.();
    stopIdle = undefined;
    startInPagePush();
  };

  const armIdle = () => {
    stopIdle?.();
    stopIdle = whenIdle(tryStart);
  };

  if (hasAgeConsent()) {
    armIdle();
  } else {
    interval = window.setInterval(() => {
      if (!hasAgeConsent()) return;
      if (interval !== undefined) {
        window.clearInterval(interval);
        interval = undefined;
      }
      armIdle();
    }, 400);
  }

  return () => {
    stopIdle?.();
    if (interval !== undefined) window.clearInterval(interval);
  };
}
