import { useEffect } from "react";
import { useRouterState } from "@tanstack/react-router";
import { scheduleInPagePush } from "@/lib/ts-inpage-push";

/**
 * TrafficStars In-Page Push on all public pages (catalog and watch, every host).
 * Removed from the site on Dec 27, 2026 (Doni): no longer mounted in __root.tsx, so the SDK is not loaded.
 * Skips /pemilik, /api, /admin, and /login. Loads lazily once per page load, after idle.
 */
export function TsInPagePush() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => scheduleInPagePush(pathname), [pathname]);
  return null;
}
