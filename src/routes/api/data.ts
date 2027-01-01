import { createFileRoute } from "@tanstack/react-router";
import { queryCatalog } from "@/lib/catalog/service";

function statusFor(code: string | undefined, ok: boolean): number {
  if (ok) return 200;
  if (code === "bad_request") return 400;
  if (code === "not_found") return 404;
  return 502;
}

function cacheControl(ok: boolean, type: string | null): string {
  if (!ok) return "private, no-store";
  if (type === "search") {
    // Edge 10 min like the other catalog JSON (was 60 s): new uploads arrive with a deploy, which
    // starts a new edge cache key anyway (scripts/cf-worker-entry.mjs), so this only saves re-renders.
    return "public, max-age=60, s-maxage=600, stale-while-revalidate=3600";
  }
  if (type === "detail" || type === "related") {
    // Edge 1 h (Jan 1, 2027, CPU cost; was 10 min): a miss here costs 400-900 ms CPU on a cold isolate.
    // Owner edits/hides purge the detail + related JSON (purgeKeys in scripts/cf-worker-entry.mjs).
    return "public, max-age=120, s-maxage=3600, stale-while-revalidate=86400";
  }
  if (type === "categories") {
    // Browser 5 min (was 1 h): the browser copy outlives a deploy, and a stale list drew /kategori
    // without covers after client navigation. The edge copy is per deploy, so 1 day there is safe.
    return "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800";
  }
  // home / latest / featured / category — browser 2 menit, edge 10 menit
  return "public, max-age=120, s-maxage=600, stale-while-revalidate=3600";
}

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const type = url.searchParams.get("type");
  const result = await queryCatalog({
    type,
    page: url.searchParams.get("page"),
    limit: url.searchParams.get("limit"),
    category: url.searchParams.get("category"),
    q: url.searchParams.get("q"),
    id: url.searchParams.get("id"),
  });
  const ok = result.ok;
  const code = ok ? undefined : result.code;
  return Response.json(result, {
    status: statusFor(code, ok),
    headers: {
      "cache-control": cacheControl(ok, type),
    },
  });
}

export const Route = createFileRoute("/api/data")({
  server: {
    handlers: {
      GET: async ({ request }) => handle(request),
    },
  },
});
