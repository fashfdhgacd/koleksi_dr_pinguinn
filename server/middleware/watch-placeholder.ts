import { decodePublicPath, localizedPath } from "../../src/lib/public-locale.ts";
/**
 * Hidden / blocked / rejected ids (minor/school, owner hide, catalog block) fall through
 * so /watch can serve a real 404 + noindex (not a 302 to the homepage).
 * Leaked router templates (/watch/$id, /kategori/$slug, /en/$slug, …) also fall through
 * to the app 404 page.
 * Trailing slash (mis. /kategori/) → satu kali 301 ke versi tanpa slash.
 * Multi-server: id salinan yang digabung ke halaman utama yang masih publik (multi-server.ts) → 301
 * ke /watch/<utama>. Kalau halaman utamanya juga tersembunyi, /watch merender 404.
 */
import { isPublicHidden, mergedMainOf } from "../../src/lib/catalog/local-cache";
import { queryCatalog } from "../../src/lib/catalog/service";
import { watchSlug } from "../../src/lib/watch-slug.ts";
import {
  WATCH_ID_RE,
  WATCH_SLUG_RE,
  decideWatchPlaceholder,
  decisionResponse,
  type WatchIdInfo,
} from "../lib/watch-placeholder-decide";

import { withWatchRequestReads } from "../lib/watch-request-reads";

interface WatchPlaceholderEvent {
  url: URL;
  req: { method: string; headers: Headers };
}

export default async function watchPlaceholderMiddleware(
  event: WatchPlaceholderEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  const { path } = decodePublicPath(event.url.pathname);
  if ((WATCH_ID_RE.test(path) || WATCH_SLUG_RE.test(path)) && (event.req.method === "GET" || event.req.method === "HEAD")) {
    return withWatchRequestReads(() => handlePlaceholder(event, next));
  }
  return handlePlaceholder(event, next);
}

async function handlePlaceholder(
  event: WatchPlaceholderEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  let malformed = false;
  try {
    decodeURIComponent(event.url.pathname);
  } catch {
    malformed = true;
  }
  if (malformed) {
    return new Response("Bad Request", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex" },
    });
  }

  const { path, language } = decodePublicPath(event.url.pathname);
  const method = event.req.method;
  let info: WatchIdInfo | null = null;
  const m = path.match(WATCH_SLUG_RE) || path.match(WATCH_ID_RE);
  if (m) {
    try {
      const id = m[1];
      const main = method === "GET" || method === "HEAD" ? await mergedMainOf(id) : null;
      const target = main && main !== id ? main : id;
      info = { targetHidden: await isPublicHidden(target), main };
      // Keyword slug of the public page (same title the page head uses). Unknown id → no slug,
      // so the page renders its own 404.
      if (!info.targetHidden && path.startsWith("/watch/") && (method === "GET" || method === "HEAD")) {
        const res = await queryCatalog({ type: "detail", id: target });
        if (res.ok && res.type === "detail" && res.item.id === target) info.slug = watchSlug(res.item.title);
      }
    } catch {
      /* catalog unavailable: let the page decide */
    }
  }

  const decision = decideWatchPlaceholder(path, method, event.url.search, info);
  const response = decisionResponse(decision);
  if (!response) return next();
  const location = response.headers.get("location");
  if (location) {
    const target = new URL(location, event.url);
    target.pathname = localizedPath(target.pathname, language);
    response.headers.set("location", target.href);
  }
  return response;
}
