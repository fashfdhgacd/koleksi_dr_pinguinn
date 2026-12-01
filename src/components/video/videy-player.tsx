import { useCallback, useEffect, useRef, useState } from "react";
import type { VideoDetail } from "@/lib/catalog/types";
import { sendPlayerLog } from "@/lib/player-log-client";
import { popTap } from "@/components/ts-videy-popunder";
import { PopTapLayer } from "@/components/tap-popunder";

/**
 * Videy player: the cdn mp4 plays straight from Videy in a native <video> (no crossorigin, so
 * nothing passes through our Worker). Playback starts on the play tap; there is no pre-roll.
 *
 * Fullscreen (native video button): a landscape video locks the screen to landscape where the
 * browser allows it, and unlocks on exit.
 *
 * TrafficStars popunder (ts-videy-popunder.tsx): the first poster/start tap opens the direct link and
 * does not start playback (the next tap plays). During playback, a one-shot PopTapLayer re-arms
 * after POP_MIN_GAP_MS (5s) so later player-control taps (play/resume, seek, speed) can add pops
 * up to POP_MAX_VIDEY (5) per video. After 2 blocked opens the tap is allowed to play so ad-blocker
 * visitors are never stuck.
 *
 * Kesehatan player (/pemilik): the same /api/player-log beacons as the other hosts, once per video
 * per session (src/lib/player-log-client.ts), host "Videy":
 *  start2  the poster tap
 *  fail2   the <video> reports an error before the first frame, or the visitor leaves 20-60 s after
 *          the tap without a first frame
 *  slow2   the first frame came only after 20 s, or the visitor stayed 60 s+ without one
 * Same 20 s / 60 s rule as the iframe hosts in player.tsx. An error after the video already played
 * (e.g. a network drop mid-video) is not counted as a failed start.
 */

/** Ms without a first frame before a play counts as slow (same as player.tsx SLOW_HINT_MS). */
const SLOW_MS = 20000;
/** Visitor stayed this long without a first frame: slow, not failed (player.tsx STAYED_MS). */
const STAYED_MS = 60000;

function videyFileOf(item: VideoDetail): string {
  const urls = [item.video_url, ...item.qualities.map((q) => q.url)].filter((u): u is string => Boolean(u));
  const direct = urls.find((u) => /^https:\/\/cdn\d*\.videy\.co\/[A-Za-z0-9]+\.(mp4|mov)$/i.test(u));
  if (direct) return direct.replace(/^https:\/\/cdn\d*\./i, "https://cdn.");
  // Videy mirror file (cdn2.aceimg.com/<id>.mp4): played exactly as stored.
  const mirror = urls.find((u) => /^https:\/\/cdn\d*\.aceimg\.com\/[A-Za-z0-9]+\.mp4$/i.test(u));
  if (mirror) return mirror;
  return `https://cdn.videy.co/${encodeURIComponent(item.id)}.mp4`;
}

type OrientationLock = ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void };

function fullscreenEl(): Element | null {
  const d = document as Document & { webkitFullscreenElement?: Element | null };
  return d.fullscreenElement || d.webkitFullscreenElement || null;
}

function fsRequest(el: HTMLElement): void {
  const r = el.requestFullscreen || (el as HTMLElement & { webkitRequestFullscreen?: () => void }).webkitRequestFullscreen;
  void r?.call(el);
}

function fsExit(): void {
  const d = document as Document & { webkitExitFullscreen?: () => void };
  const f = document.exitFullscreen || d.webkitExitFullscreen;
  void f?.call(document);
}

type Phase = "idle" | "main";

/** Film position saved to localStorage at most this often, so a reloaded tab — or a visit days
 * later — resumes there. localStorage (not sessionStorage) so the position survives tab/browser
 * restarts; still per-browser, never sent anywhere. */
const RESUME_SAVE_MS = 5000;
const resumeKey = (id: string) => `kdp:videy-t:${id}`;

function readResume(id: string): number {
  try {
    const t = Number(localStorage.getItem(resumeKey(id)));
    return Number.isFinite(t) && t > 3 ? t : 0;
  } catch {
    return 0;
  }
}

function fmtResume(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

export function VideyPlayer({ item }: { item: VideoDetail }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const file = videyFileOf(item);
  const poster = item.thumbnail || undefined;
  // This play's log state: tap time, first frame seen, already settled (slow2/fail2 sent).
  const track = useRef({ startedAt: 0, alive: false, settled: false });
  const [resumeNote, setResumeNote] = useState<string | null>(null);

  const settle = useCallback(
    (event: "slow2" | "fail2") => {
      const t = track.current;
      if (!t.startedAt || t.settled) return;
      t.settled = true;
      sendPlayerLog(item.id, "Videy", event);
    },
    [item.id],
  );

  // New video (SPA navigation, e.g. Tonton juga): the old video is stopped and unloaded,
  // back to the poster.
  useEffect(() => {
    setPhase("idle");
    setResumeNote(null);
    track.current = { startedAt: 0, alive: false, settled: false };
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.removeAttribute("src");
      v.controls = false;
      v.muted = false;
      v.load();
    }
  }, [item.id]);

  // Landscape lock while fullscreen (wrapper or native video button), unlock on exit.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let locked = false;
    const orient = () => (typeof screen !== "undefined" ? (screen.orientation as OrientationLock | undefined) : undefined);
    const lock = () => {
      const o = orient();
      if (!o?.lock || locked) return;
      if (!(v.videoWidth > v.videoHeight)) return;
      locked = true;
      o.lock("landscape").catch(() => {
        locked = false;
      });
    };
    const unlock = () => {
      if (!locked) return;
      locked = false;
      try {
        orient()?.unlock?.();
      } catch {
        /* not supported */
      }
    };
    const onChange = () => {
      const el = fullscreenEl();
      if (el && (el === wrapRef.current || el === v || wrapRef.current?.contains(el))) {
        if (v.videoWidth) lock();
        else v.addEventListener("loadedmetadata", lock, { once: true });
      } else unlock();
    };
    // Metadata arriving while already fullscreen: check the size again.
    const onMeta = () => {
      if (!fullscreenEl()) return;
      if (v.videoWidth > v.videoHeight) lock();
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    v.addEventListener("webkitbeginfullscreen", lock);
    v.addEventListener("webkitendfullscreen", unlock);
    v.addEventListener("loadedmetadata", onMeta);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      v.removeEventListener("webkitbeginfullscreen", lock);
      v.removeEventListener("webkitendfullscreen", unlock);
      v.removeEventListener("loadedmetadata", onMeta);
      unlock();
    };
  }, []);

  // Kesehatan player: first frame / error before it / leaving without one (see the header).
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onAlive = () => {
      const t = track.current;
      if (!t.startedAt || t.alive) return;
      t.alive = true;
      if (Date.now() - t.startedAt >= SLOW_MS) settle("slow2");
    };
    const onError = () => {
      const t = track.current;
      // Only this play's file (unloading on a video change also raises "error"), before any frame.
      if (!t.startedAt || t.alive || !v.error || !v.getAttribute("src")) return;
      settle("fail2");
    };
    const onLeave = () => {
      const t = track.current;
      if (!t.startedAt || t.alive || t.settled) return;
      const elapsed = Date.now() - t.startedAt;
      if (elapsed < SLOW_MS) return;
      settle(elapsed >= STAYED_MS ? "slow2" : "fail2");
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onLeave();
    };
    v.addEventListener("playing", onAlive);
    v.addEventListener("timeupdate", onAlive);
    v.addEventListener("error", onError);
    window.addEventListener("pagehide", onLeave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      v.removeEventListener("playing", onAlive);
      v.removeEventListener("timeupdate", onAlive);
      v.removeEventListener("error", onError);
      window.removeEventListener("pagehide", onLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      onLeave(); // SPA navigation to another video
    };
  }, [item.id, settle]);

  /** Starts the film in the <video> after the play tap (and after any popunder on that tap). */
  const playFilm = useCallback(() => {
    track.current = { startedAt: Date.now(), alive: false, settled: false };
    sendPlayerLog(item.id, "Videy", "start2");
    setPhase("main");
    const v = videoRef.current;
    if (!v) return;
    v.muted = false;
    v.src = file;
    v.controls = true;
    // Tab reloaded or revisited later: resume where it was, and say so once.
    const resume = readResume(item.id);
    if (resume) {
      v.addEventListener(
        "loadedmetadata",
        () => {
          if (v.getAttribute("src") !== file || resume >= (v.duration || Infinity) - 3) return;
          v.currentTime = resume;
          setResumeNote(`Melanjutkan dari ${fmtResume(resume)}`);
          window.setTimeout(() => setResumeNote(null), 2600);
        },
        { once: true },
      );
    }
    void v.play().catch(() => undefined);
  }, [file, item.id]);

  // Film playing: remember the position (localStorage, at most every 5 s; client only).
  useEffect(() => {
    if (phase !== "main") return;
    const v = videoRef.current;
    if (!v) return;
    let last = 0;
    const save = () => {
      if (v.getAttribute("src") !== file || !(v.currentTime > 0)) return;
      const now = Date.now();
      if (now - last < RESUME_SAVE_MS) return;
      last = now;
      try {
        localStorage.setItem(resumeKey(item.id), String(Math.floor(v.currentTime)));
      } catch {
        /* ignore */
      }
    };
    const flush = () => {
      last = 0;
      save();
    };
    v.addEventListener("timeupdate", save);
    v.addEventListener("pause", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      v.removeEventListener("timeupdate", save);
      v.removeEventListener("pause", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [phase, file, item.id]);

  // Keyboard shortcuts while the film plays (desktop): Space/K play-pause, ←/→ seek ±5 s,
  // ↑/↓ volume, M mute, F fullscreen. Ignored while typing, and when the
  // event target is the <video> itself (native controls already handle those keys there).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase !== "main") return;
      const t = e.target as HTMLElement | null;
      if (!t || t === videoRef.current) return;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable) return;
      const v = videoRef.current;
      if (!v) return;
      const k = e.key;
      if (k === " " || k === "k" || k === "K") {
        e.preventDefault();
        void (v.paused ? v.play().catch(() => {}) : v.pause());
      } else if (k === "ArrowLeft") {
        e.preventDefault();
        v.currentTime = Math.max(0, v.currentTime - 5);
      } else if (k === "ArrowRight") {
        e.preventDefault();
        v.currentTime = Math.min(v.duration || Infinity, v.currentTime + 5);
      } else if (k === "ArrowUp") {
        e.preventDefault();
        v.volume = Math.min(1, v.volume + 0.05);
        v.muted = false;
      } else if (k === "ArrowDown") {
        e.preventDefault();
        v.volume = Math.max(0, v.volume - 0.05);
      } else if (k === "m" || k === "M") {
        e.preventDefault();
        v.muted = !v.muted;
      } else if (k === "f" || k === "F") {
        e.preventDefault();
        const el = fullscreenEl();
        if (el) fsExit();
        else if (wrapRef.current) fsRequest(wrapRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  const start = useCallback(() => {
    if (phase !== "idle") return;
    // First tap is used for the popunder or a blocked retry; the next tap, or a tap after
    // 2 blocks, plays. Later control taps (play/resume, seek, speed) go through PopTapLayer
    // (cap 5/video, 5s gap).
    if (popTap(item.id)) return;
    playFilm();
  }, [phase, item.id, playFilm]);

  return (
    <div
      ref={wrapRef}
      onContextMenu={(e) => e.preventDefault()}
      className="relative aspect-video max-h-[min(70vh,720px)] w-full overflow-hidden bg-black sm:mx-auto sm:rounded-xl [&:fullscreen]:max-h-none [&:fullscreen]:rounded-none"
    >
      <video
        ref={videoRef}
        className="size-full bg-black object-contain [-webkit-touch-callout:none]"
        playsInline
        preload="none"
        poster={poster}
        controls={phase === "main"}
        controlsList="nodownload"
      >
        <source src={file} />
      </video>
      {phase === "main" ? (
        // Re-armed popunder layer during playback (cap 5/video, 5s gap); intercepts later control taps, then removes itself.
        <PopTapLayer
          videoId={item.id}
          host="Videy"
          mediaRef={videoRef}
          onPass={() => {
            const v = videoRef.current;
            if (v) void (v.paused ? v.play().catch(() => {}) : v.pause());
          }}
        />
      ) : null}
      {phase === "idle" ? (
        <button
          type="button"
          onClick={start}
          aria-label={`Putar ${item.title}`}
          className="absolute inset-0 flex items-center justify-center bg-black/30"
        >
          <span className="flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground sm:size-16">
            <svg viewBox="0 0 24 24" className="ml-0.5 size-6 fill-current" aria-hidden="true">
              <polygon points="6 3 20 12 6 21 6 3" />
            </svg>
          </span>
        </button>
      ) : null}
      {phase === "main" && resumeNote ? (
        <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-md bg-black/75 px-3 py-1.5 text-xs text-white">
          {resumeNote}
        </div>
      ) : null}
    </div>
  );
}
