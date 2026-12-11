import { createFileRoute } from "@tanstack/react-router";

/**
 * Keyword-slug watch URL /watch/<id>/<slug>. Everything (loader, head, page) lives on the parent
 * /watch/$id route; this child only lets the slugged path match. A stale or missing slug is 301'd
 * to the canonical one by server/middleware/watch-placeholder.ts before the app renders.
 */
export const Route = createFileRoute("/watch/$id/$slug")({});
