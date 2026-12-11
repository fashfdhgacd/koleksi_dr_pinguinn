// StripCash Asian live-cam links. Plain anchors only: no script, no env, no KV.
// Query strings are stored verbatim. Do not rebuild or re-encode them.
import { createElement, type ReactNode } from "react";
import { isOwnerAdminPath } from "./owner-admin-path.ts";
import type { PublicLanguage } from "./public-locale.ts";

export const STRIPCASH_REL = "sponsored noopener noreferrer";

export const STRIPCASH_HREF = {
  nav: "https://go.whitetrafsa.com/api/goToTheTag?campaignId=nav&sourceId=koleksidrpinguin&tag=girls%2Fasian&userId=1051bdf877c29fa0559c7efad74a5b0aabbdd2febab6f0662f8975254f39330b",
  watch:
    "https://go.whitetrafsa.com/api/goToTheTag?campaignId=watch&sourceId=koleksidrpinguin&tag=girls%2Fasian&userId=1051bdf877c29fa0559c7efad74a5b0aabbdd2febab6f0662f8975254f39330b",
} as const;

export const STRIPCASH_NAV_LABEL = "Live Cam";

const WATCH_COPY: Record<PublicLanguage, { title: string; label: string }> = {
  id: { title: "Live Cam Asia", label: "Siaran langsung" },
  ms: { title: "Live Cam Asia", label: "Siaran langsung" },
  en: { title: "Asian Live Cams", label: "Live broadcasts" },
};

export function stripcashWatchCopy(language: PublicLanguage) {
  return WATCH_COPY[language];
}

/** Public pages only. /pemilik, /admin, /login, and /api stay clear. */
export function stripcashOnPublicPage(path: string | undefined | null): boolean {
  return !isOwnerAdminPath(path);
}

function liveDot() {
  return createElement("span", {
    className: "size-1.5 shrink-0 rounded-full bg-[#6fbf8a]",
    "aria-hidden": "true",
  });
}

/** The nav anchor itself. Renders nothing on owner, admin, login, and API paths. */
export function LiveCamNavAnchor({
  path,
  className,
}: {
  path: string;
  className?: string;
}): ReactNode {
  if (!stripcashOnPublicPage(path)) return null;
  return createElement(
    "a",
    {
      href: STRIPCASH_HREF.nav,
      target: "_blank",
      rel: STRIPCASH_REL,
      className: [
        "inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-muted hover:text-foreground",
        className,
      ]
        .filter(Boolean)
        .join(" "),
    },
    liveDot(),
    STRIPCASH_NAV_LABEL,
  );
}

/** Sticky public header link. Renders nothing on owner, admin, login, and API paths. */
export function LiveCamNavLink({
  path,
  className,
}: {
  path: string;
  className?: string;
}): ReactNode {
  const anchor = LiveCamNavAnchor({ path });
  if (!anchor) return null;
  return createElement(
    "nav",
    {
      "aria-label": STRIPCASH_NAV_LABEL,
      className: ["shrink-0", className].filter(Boolean).join(" "),
    },
    anchor,
  );
}

/**
 * Compact watch-page link. Caller must place it outside the player iframe and
 * outside the play-tap popunder layer (`data-kdp-pop` / PopTapLayer).
 */
export function LiveCamWatchCard({
  path,
  language,
}: {
  path: string;
  language: PublicLanguage;
}): ReactNode {
  if (!stripcashOnPublicPage(path)) return null;
  const copy = stripcashWatchCopy(language);
  return createElement(
    "a",
    {
      href: STRIPCASH_HREF.watch,
      target: "_blank",
      rel: STRIPCASH_REL,
      className:
        "inline-flex min-h-10 max-w-full items-center gap-2 border border-border px-3 py-1.5 text-sm text-foreground/85 transition-colors hover:border-white/30 hover:text-foreground",
    },
    liveDot(),
    createElement("span", { className: "font-medium" }, copy.title),
    createElement("span", { className: "text-muted", "aria-hidden": "true" }, "·"),
    createElement("span", { className: "text-xs text-muted" }, copy.label),
  );
}
