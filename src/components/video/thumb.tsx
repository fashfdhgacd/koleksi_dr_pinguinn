import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { isPosterWarm, markPosterWarm } from "@/lib/poster-warm";

export const BRAND_POSTER = "/brand-poster-v2.jpg";
// 6x5 pixel-art penguin card shown (uncropped) when a video has no usable thumbnail.
export const FALLBACK_POSTER = "/brand-poster-6x5.jpg";

const FALLBACK_CLASS = "media-thumb size-full object-contain bg-[#0e0d12]";
const PLACEHOLDER_STYLE = {
  backgroundColor: "#0e0d12",
  backgroundImage: `url(${FALLBACK_POSTER})`,
  backgroundPosition: "center",
  backgroundRepeat: "no-repeat",
  backgroundSize: "contain",
} as const;

/**
 * Posters straight from the R2 bucket `posters` (custom domain, no Worker): same key the /thumb route
 * stores them under (posters/typed/<id>). Oct 2026 cost cut: ~23 of ~28 Worker requests per page were
 * /thumb/<id>. A poster not in R2 yet (404) falls back to /thumb/<id>, which fetches and stores it.
 */
const R2_POSTERS = "https://img.koleksidrpinguin.com/posters/typed/";

function r2PosterUrl(id: string): string {
  const key = id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return key ? `${R2_POSTERS}${key}` : "";
}

/**
 * Video id for VideoThumbs rendered without a videoId prop (the watch-page player poster): with it
 * they use the same R2 poster -> /thumb/<id> -> source chain as the catalog cards, so a host whose
 * image CDN is down (e.g. img.lulucdn.com 521) still shows the real poster instead of the penguin.
 */
export const PosterIdContext = createContext("");

function isVideoSrc(src: string): boolean {
  if (!src || typeof src !== "string") return false;
  return /\.(mp4|mov|webm)(\?|$)/i.test(src) || /cdn\.videy\.co\//i.test(src);
}

function isPosterSrc(src: string): boolean {
  return src === BRAND_POSTER || src === FALLBACK_POSTER;
}

function dmmCoverFromTitle(title = ""): string {
  const m = String(title).match(/\b([A-Z]{2,8})-(\d{3,5})\b/i);
  if (!m) return "";
  const code = `${m[1].toLowerCase()}${String(Number(m[2])).padStart(5, "0")}`;
  return `https://pics.dmm.co.jp/digital/video/${code}/${code}pl.jpg`;
}

export function VideoThumb({
  src,
  alt,
  videoId = "",
  eager = false,
  className,
  onUnavailable,
  onFallbackChange,
  catalog = false,
}: {
  src: string;
  alt: string;
  videoId?: string;
  eager?: boolean;
  catalog?: boolean;
  className?: string;
  onUnavailable?: () => void;
  onFallbackChange?: (fallback: boolean) => void;
}) {
  const ctxId = useContext(PosterIdContext);
  const posterId = videoId || ctxId;
  const srcStr = typeof src === "string" ? src : "";
  const dmm = dmmCoverFromTitle(alt);
  const real = srcStr && !isPosterSrc(srcStr) && !isVideoSrc(srcStr) && !srcStr.startsWith("data:") ? srcStr : "";
  // No .jpg suffix: old /thumb/{id}.jpg responses are cached as the brand penguin (immutable).
  // Our own static files (e.g. /videy-thumbs/{id}.jpg) are used as they are.
  const local = posterId && real && /^https?:\/\//i.test(real) ? `/thumb/${posterId}` : "";
  // R2 first also when the card has no poster link yet (new IndoAV/UserBokep uploads): /pemilik
  // "Isi poster" and the daily thumb-health repair store the image in R2 right away, so the card
  // shows it without waiting for the poster map commit + deploy. A 404 there goes straight on to
  // the DMM cover / penguin (no /thumb Worker request when there is no source link).
  const r2 = posterId && (local || !real) ? r2PosterUrl(posterId) : "";
  const first = r2 || local || real || dmm || FALLBACK_POSTER;
  const [current, setCurrent] = useState(first);
  const [step, setStep] = useState(0);
  const [portraitSource, setPortraitSource] = useState("");
  const portrait = catalog && !isPosterSrc(current) && portraitSource === current;
  const measurePoster = useCallback((img: HTMLImageElement) => {
    if (catalog) setPortraitSource(img.naturalHeight > img.naturalWidth ? current : "");
  }, [catalog, current]);
  const imgRef = useRef<HTMLImageElement | null>(null);
  // Poster-warm state lives in localStorage, so it differs between the SSR pass
  // (always cold -> lazy) and the hydration pass (warm -> eager): React reports a
  // hydration mismatch and keeps the server attribute anyway. Resolve it after
  // mount so both passes agree; the post-mount update still lands before lazy
  // images near the viewport start fetching.
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    setWarm(isPosterWarm(current));
  }, [current]);

  useEffect(() => {
    setCurrent(first);
    setStep(0);
  }, [first]);

  useEffect(() => {
    if (step > 3) onUnavailable?.();
  }, [step, onUnavailable]);

  useEffect(() => {
    onFallbackChange?.(isPosterSrc(current) || step > 3);
  }, [current, step, onFallbackChange]);

  const handleError = useCallback(() => {
    // Not in R2 yet: the Worker route fetches the source poster (and stores it for next time).
    if (r2 && current === r2 && local) {
      setCurrent(local);
      return;
    }
    if (step === 0 && real && current !== real) {
      setStep(1);
      setCurrent(real);
      return;
    }
    if (step < 2 && dmm && current !== dmm) {
      setStep(2);
      setCurrent(dmm);
      return;
    }
    if (!isPosterSrc(current)) {
      setStep(3);
      setCurrent(FALLBACK_POSTER);
      return;
    }
    setStep(4);
  }, [step, real, dmm, current, r2, local]);

  // An image that failed before hydration never reaches React's onError, so mobile
  // browsers keep showing the broken-image icon. Check once mounted and on every src change.
  useEffect(() => {
    const img = imgRef.current;
    if (!img?.complete) return;
    if (img.naturalWidth === 0) handleError();
    else measurePoster(img);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, measurePoster]);

  if (!current || step > 3) {
    return (
      <img
        src={FALLBACK_POSTER}
        alt={alt}
        title={alt}
        width={320}
        height={catalog ? 200 : 180}
        loading="lazy"
        decoding="async"
        className={cn(FALLBACK_CLASS, className)}
      />
    );
  }

  const poster = isPosterSrc(current);
  // Penguin painted under the image while it loads (slow /thumb resolve, stalled host, blocked
  // domain): a card is never an empty box; the real poster covers it as soon as it arrives.
  const placeholder = catalog || poster ? undefined : PLACEHOLDER_STYLE;

  const foreground = (
    <img
      ref={imgRef}
      src={poster ? FALLBACK_POSTER : current}
      alt={alt}
      title={alt}
      width={320}
      height={catalog ? 200 : 180}
      loading={eager || warm ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={eager ? "high" : "low"}
      className={cn(poster ? FALLBACK_CLASS : "media-thumb size-full object-cover", portrait && "relative object-contain object-center", className)}
      style={placeholder}
      onError={handleError}
      onLoad={(e) => {
        const img = e.currentTarget;
        // /thumb/<id> without a real poster redirects to the brand poster: draw it as the neat
        // centered fallback (object-contain on the dark card), not cropped like a photo.
        if (!isPosterSrc(current) && /\/brand-poster[^/]*\.jpg(?:\?|$)/.test(img.currentSrc || "")) {
          setStep(3);
          setCurrent(FALLBACK_POSTER);
          return;
        }
        if (img.naturalWidth > 2) {
          measurePoster(img);
          markPosterWarm(current);
        } else if (!isPosterSrc(current)) {
          setStep(3);
          setCurrent(FALLBACK_POSTER);
        } else {
          setStep(4);
        }
      }}
    />
  );

  return (
    <>
      {portrait && (
        <img
          src={current}
          alt=""
          aria-hidden="true"
          loading={eager || warm ? "eager" : "lazy"}
          decoding="async"
          className="pointer-events-none absolute inset-0 size-full scale-110 object-cover blur-xl opacity-60"
        />
      )}
      {foreground}
    </>
  );
}
