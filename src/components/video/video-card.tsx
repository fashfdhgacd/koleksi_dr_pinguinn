import { useState } from "react";
import { watchLink } from "@/lib/watch-slug";
import { usePublicLanguage, usePublicText } from "@/lib/public-ui";
import { thumbnailAlt } from "@/lib/thumb-alt";
import { cleanDisplayTitle } from "@/lib/seo";
import { Link } from "@tanstack/react-router";
import { Clock, Eye, Heart, Play } from "lucide-react";
import type { VideoCard as VideoCardType } from "@/lib/catalog/types";
import { rememberCatalog } from "@/lib/catalog/last-catalog";
import { useSiteLikes } from "@/lib/live-likes";
import { VideoThumb } from "./thumb";

function compactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k`;
  return String(n);
}

type VideoCardPreload = false | "intent" | "viewport";

export function VideoCard({
  video,
  eager = false,
  preload = false,
  catalog = false,
}: {
  video: VideoCardType;
  eager?: boolean;
  preload?: VideoCardPreload;
  catalog?: boolean;
}) {
  const [fallback, setFallback] = useState(false);
  const checkReview = video.isNew && (video.creator === "IndoAV" || video.creator === "UserBokep");
  const localText = usePublicText();
  const language = usePublicLanguage();
  // 0 is shown too (own-pageview sources start at 0); null = no count known.
  const views = typeof video.views === "number" && video.views >= 0 ? video.views : null;
  // Likes = source likes (folder stats) + our own D1 likes, 0 when none. Our likes start from the
  // 12-hour snapshot and switch to the live count (/api/likes-live, ~60 s) once the page has loaded.
  // Always shown, so every card has the same plain stats row (never a bare category label).
  const ours = useSiteLikes(video.id, video.siteLikes);
  const likes = Math.max(0, typeof video.likes === "number" ? video.likes : 0) + ours;
  const showDuration = Boolean(video.durationLabel && video.durationLabel !== "\u2014");

  return (
    <Link
      {...watchLink(video.id, video.title)}
      preload={preload}
      onClick={() => rememberCatalog()}
      className={`group block p-1 transition-colors duration-150 ease-out hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-1.5 ${catalog ? "rounded-none" : "rounded-xl"}`}
    >
      <div className={`relative overflow-hidden bg-surface-2 ${catalog ? "aspect-[16/10] rounded-none" : "aspect-video rounded-xl"}`}>
        <VideoThumb
          src={typeof video.thumbnail === "string" ? video.thumbnail : ""}
          alt={thumbnailAlt(video.title, language, { category: video.category, durationLabel: video.durationLabel })}
          videoId={video.id}
          key={video.id}
          onFallbackChange={checkReview ? setFallback : undefined}
          catalog={catalog}
          eager={eager}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/80 via-transparent to-transparent opacity-80" />
        {showDuration ? (
          // Duration on the thumbnail (bottom-right), easy to scan on phones before reading the stats row.
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums text-white"
          >
            {video.durationLabel}
          </span>
        ) : null}
        {video.isNew ? (
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground sm:text-[11px]">
            {localText("Baru")}{checkReview && fallback ? " (Pending Review)" : ""}
          </span>
        ) : null}
        <div className="pointer-events-none absolute inset-0 hidden items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100 sm:flex">
          <span className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Play className="size-4 fill-current" style={{ marginLeft: 2 }} />
          </span>
        </div>
      </div>
      <div className="px-1 pb-1 pt-2.5 sm:px-1.5 sm:pt-3">
        <h3 className="line-clamp-2 min-h-[2.75em] text-[13px] font-medium leading-snug text-foreground sm:text-[15px]">
          {cleanDisplayTitle(video.title)}
        </h3>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-muted sm:text-xs">
          {typeof video.periodViews === "number" && video.periodLabel ? (
            <span
              className="inline-flex items-center gap-1"
              aria-label={`${video.periodViews} ${localText("kali ditonton")} ${localText(video.periodLabel || "")}`}
            >
              <Eye className="size-3.5" aria-hidden="true" />
              {video.periodViews.toLocaleString("id-ID")} {localText("tayangan")} {video.periodLabel}
            </span>
          ) : views != null ? (
            <span className="inline-flex items-center gap-1" aria-label={`${views} ${localText("kali ditonton")}`}>
              <Eye className="size-3.5" aria-hidden="true" />
              {compactNumber(views)}
            </span>
          ) : null}
          {showDuration ? (
            <span className="inline-flex items-center gap-1" aria-label={localText("Durasi")}>
              <Clock className="size-3.5" aria-hidden="true" />
              {video.durationLabel}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1" aria-label={`${likes} ${localText("suka")}`}>
            <Heart className="size-3.5" aria-hidden="true" />
            {compactNumber(likes)}
          </span>
        </div>
      </div>
    </Link>
  );
}
