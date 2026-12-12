// One-shot popunder tap layer for the watch page (same pattern as the hosts' own players: the first
// tap opens an ad tab, the next tap reaches the player). A transparent layer sits over the player
// while the cap (card-popunder.ts: per-video count + POP_MIN_GAP_MS; no daily cap) allows a pop.
// Non-Videy hosts: one pop on the first play tap, then the layer stays off.
// Videy: pop #1 is the poster/start tap (ts-videy-popunder.tsx); this layer re-arms for pops #2
// through #5 on later control taps (play/resume, seek, speed) after the 5s gap.
// Its tap fires our popunder and the layer removes itself, so the next tap goes to the player /
// iframe (whose own ad then runs on its own tap, never in the same tap as ours).
// Videy re-arms when the gap expires, even while the video is paused. A timer only updates the
// layer's eligibility. The popunder itself opens synchronously in the user's tap handler.
// Not used for ads: it never covers an ad unit, only the video player.
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  canPop,
  firePop,
  notePlayTap,
  popHost,
  popMaxFor,
  popOpened,
  popsLeft,
  popWaitMs,
  POP_MIN_GAP_MS,
  clearLegacyPopBad,
} from "@/components/card-popunder";
import { sendPlayerLog } from "@/lib/player-log-client";
import { takeEarlyTap } from "@/lib/early-play-tap";

const MAX_FAILS = 2;

export function PopTapLayer({
  videoId,
  host,
  nativeVidey = false,
  onPass,
  mediaRef,
  earlyTap = false,
}: {
  videoId: string;
  host: string;
  /** Repeat popunders are enabled only by the native Videy player. */
  nativeVidey?: boolean;
  /** Called when the layer gives up the tap (blocked twice), e.g. to toggle play on our own player. */
  onPass?: () => void;
  /** Our own <video> (Videy): its play/pause/timeupdate events also re-arm the layer. */
  mediaRef?: RefObject<HTMLVideoElement | null>;
  /** Watch-page iframe players only: take over a tap made before hydration (early-play-tap.ts). */
  earlyTap?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const [fails, setFails] = useState(0);
  const max = popMaxFor(nativeVidey);
  const lh = popHost(host === "Videy" && !nativeVidey ? "Lainnya" : host);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const checkArmedRef = useRef<(() => void) | null>(null);

  // One popunder attempt for one tap (the layer's own tap, or an early tap handed over on mount).
  const failsRef = useRef(0);
  const tryPop = () => {
    sendPlayerLog(videoId, lh, "pop_fire");
    // Native Videy player: ExoClick first. Every other player: TrafficStars first.
    const r = firePop(videoId, max, lh, nativeVidey ? "videy" : "main");
    if (popOpened(r)) {
      sendPlayerLog(videoId, lh, "pop_ok");
      setArmed(false);
      if (nativeVidey) checkArmedRef.current?.();
      return;
    }
    // "skip" = a cap was hit between arming and the tap (per-video cap or gap) —
    // not a blocker, so it must not burn a fail or log pop_block.
    if (r === "skip") {
      setArmed(false);
      return;
    }
    // Neither TrafficStars nor the ExoClick fallback opened.
    sendPlayerLog(videoId, lh, "pop_block");
    const n = failsRef.current + 1;
    failsRef.current = n;
    if (n <= 2) sendPlayerLog(videoId, lh, n === 1 ? "pop_f1" : "pop_f2");
    setFails(n);
    if (n >= MAX_FAILS) onPass?.();
  };

  // Revisit first-play observer: only if this video was already at its cap when the layer
  // mounted (a later pop on this same page must not be counted as a revisit). Capture-only,
  // no preventDefault / stopPropagation, so the same-origin play button still gets the tap
  // and no popunder opens.
  useEffect(() => {
    if (popsLeft(videoId, max)) return;
    const root = anchorRef.current?.parentElement;
    if (!root) return;
    const onFirst = (e: Event) => {
      if ("button" in e && (e as PointerEvent).button !== 0) return;
      notePlayTap(videoId, max, lh);
    };
    root.addEventListener("pointerdown", onFirst, { capture: true, once: true });
    return () => root.removeEventListener("pointerdown", onFirst, { capture: true });
  }, [videoId, max, lh]);

  // Browsers poisoned by PR #372 (kdp_pop_bad) are cleaned on mount, TrafficStars is tried first again.
  useEffect(() => {
    clearLegacyPopBad();
  }, []);

  // A tap on the player before hydration (early-play-tap.ts): if the browser still counts it as a
  // user gesture and this video may pop, it gets its popunder now. Mount only, once per page.
  useEffect(() => {
    if (!earlyTap) return;
    if (takeEarlyTap(videoId) && canPop(videoId, max)) tryPop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      const wait = popWaitMs(videoId, max);
      setArmed(wait === 0);
      if (!nativeVidey) return;
      if (wait === null || wait === 0) {
        window.clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined) {
        timer = window.setTimeout(() => {
          timer = undefined;
          check();
        }, Math.min(wait, POP_MIN_GAP_MS));
      }
    };
    checkArmedRef.current = check;
    check();
    const vis = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("focus", check);
    window.addEventListener("blur", check);
    window.addEventListener("scroll", check, { passive: true });
    const media = mediaRef?.current ?? null;
    const mediaEvents = ["timeupdate", "pause", "play", "seeking", "seeked", "ratechange"] as const;
    for (const e of mediaEvents) media?.addEventListener(e, check);
    return () => {
      checkArmedRef.current = null;
      window.clearTimeout(timer);
      for (const e of mediaEvents) media?.removeEventListener(e, check);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("focus", check);
      window.removeEventListener("blur", check);
      window.removeEventListener("scroll", check);
    };
  }, [videoId, mediaRef, max, nativeVidey]);

  return (
    <>
      <span ref={anchorRef} hidden aria-hidden="true" />
      {!armed || fails >= MAX_FAILS ? null : (
    <button
      type="button"
      // Pointer-only monetization layer: its tap opens an ad tab, not playback.
      // An invisible focusable control would be an a11y violation and a misleading
      // name ("Putar video"), so it stays out of the tab order and AT tree —
      // mouse/touch popunders are unaffected.
      aria-hidden="true"
      tabIndex={-1}
      className="absolute inset-0 z-10 cursor-pointer bg-transparent"
      onClick={() => {
        if (!canPop(videoId, max)) {
          setArmed(false);
          if (nativeVidey) checkArmedRef.current?.();
          onPass?.();
          return;
        }
        tryPop();
      }}
    />
      )}
    </>
  );
}
