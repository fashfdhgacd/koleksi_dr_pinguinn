/**
 * RSS 2.0 + Media RSS feeds:
 * - /rss.xml (Indonesian), /ms/rss.xml (Malay), /en/rss.xml (English)
 * - /kategori/<slug>/rss.xml, /ms/kategori/<slug>/rss.xml, /en/kategori/<slug>/rss.xml
 * 50 video terbaru dengan tanggal terbit asli + link balik ke halaman tonton.
 * Dibangun dari katalog in-memory, di-cache per colo (Cache API) 1 jam: tanpa KV/D1, tanpa timer.
 */
import { listSitemapWatchEntries } from "../../src/lib/catalog/sitemap-entries";
import { findCategory } from "../../src/lib/catalog/categories";
import { watchPath } from "../../src/lib/watch-slug.ts";
import { SITE_NAME, SITE_ORIGIN, cleanDisplayTitle, publicWatchDescription, seoVideoThumbnail } from "../../src/lib/seo";
import { humanSynopsis, synopsisCategoryLabel, type SynopsisLanguage } from "../../src/lib/synopses/human-synopsis";
import { rfc822, rssPubMs } from "../../src/lib/catalog/rss-pubdate.js";

interface RssEvent {
  url: URL;
  req: { method: string; headers: Headers };
}

const FEED_SIZE = 50;
const CACHE_CONTROL = "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400";
const BANNED_RE = /andini[\W_]*permata/gi;

function esc(s: string): string {
  return String(s || "")
    .replace(BANNED_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type RssTarget = {
  lang: SynopsisLanguage;
  categorySlug: string | null;
  categoryLabel: string | null;
  selfPath: string;
};

export function parseRssRoute(pathname: string): RssTarget | "redirect-root" | null {
  if (pathname === "/feed.xml" || pathname === "/feed") return "redirect-root";
  if (pathname === "/rss.xml") return { lang: "id", categorySlug: null, categoryLabel: null, selfPath: "/rss.xml" };
  if (pathname === "/ms/rss.xml") return { lang: "ms", categorySlug: null, categoryLabel: null, selfPath: "/ms/rss.xml" };
  if (pathname === "/en/rss.xml") return { lang: "en", categorySlug: null, categoryLabel: null, selfPath: "/en/rss.xml" };
  const catMatch = /^\/(?:(ms|en)\/)?kategori\/([a-z0-9-]+)\/rss\.xml$/.exec(pathname);
  if (catMatch) {
    const lang: SynopsisLanguage = catMatch[1] === "ms" ? "ms" : catMatch[1] === "en" ? "en" : "id";
    const slug = catMatch[2]!;
    const cat = findCategory(slug);
    if (!cat) return null;
    return { lang, categorySlug: cat.slug, categoryLabel: cat.label, selfPath: pathname };
  }
  return null;
}

function channelCopy(target: RssTarget): { title: string; description: string; link: string; sourceLabel: string } {
  const prefix = target.lang === "id" ? "" : "/" + target.lang;
  const link = target.categorySlug
    ? `${SITE_ORIGIN}${prefix}/kategori/${encodeURIComponent(target.categorySlug)}`
    : `${SITE_ORIGIN}${prefix || "/"}`;
  if (target.lang === "en") {
    const scope = target.categoryLabel ? `${target.categoryLabel} Videos` : "Latest Videos";
    return {
      title: `${SITE_NAME} - ${scope}`,
      description: `${scope} from ${SITE_NAME} (koleksidrpinguin.com). Adult 18+ catalog.`,
      link,
      sourceLabel: "Watch here",
    };
  }
  if (target.lang === "ms") {
    const scope = target.categoryLabel ? `Video ${target.categoryLabel}` : "Video Terbaru";
    return {
      title: `${SITE_NAME} - ${scope}`,
      description: `${scope} dari ${SITE_NAME}, laman rasmi koleksidrpinguin.com. Kandungan 18+.`,
      link,
      sourceLabel: "Tonton di sini",
    };
  }
  const scope = target.categoryLabel ? `Video ${target.categoryLabel}` : "Video Terbaru";
  return {
    title: `${SITE_NAME} - ${scope}`,
    description: `${scope} dari ${SITE_NAME}, situs resmi koleksidrpinguin.com. Konten 18+.`,
    link,
    sourceLabel: "Sumber asli",
  };
}

async function buildRss(target: RssTarget): Promise<string> {
  const now = Date.now();
  const prefix = target.lang === "id" ? "" : "/" + target.lang;
  const all = await listSitemapWatchEntries();
  const filtered = target.categorySlug
    ? all.filter((e) => (e.category || "").toLowerCase() === target.categorySlug)
    : all;
  const entries = filtered
    .map((e) => ({ e, ms: rssPubMs(e, now) }))
    .filter((x) => x.ms !== undefined || x.e.lastmod)
    .sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0) || a.e.id.localeCompare(b.e.id))
    .slice(0, FEED_SIZE);

  const ch = channelCopy(target);
  const items = entries.map(({ e, ms }) => {
    const link = SITE_ORIGIN + prefix + watchPath(e.id, e.title);
    const title = cleanDisplayTitle(e.title || "") || "Video";
    const catLabel = synopsisCategoryLabel(e.category);
    const desc =
      humanSynopsis(
        { id: e.id, title, category: catLabel, duration: e.duration, date: e.published || e.lastmod },
        target.lang,
      ) ||
      publicWatchDescription(
        {
          id: e.id,
          title,
          category: e.category || null,
          duration: e.duration ?? null,
          description: e.description || null,
          creator: e.source || null,
          source: e.source || null,
        },
        0,
        target.lang,
      );
    const thumb = seoVideoThumbnail(e.id, e.thumbnail);
    const date = rfc822(ms);
    const media = [
      `      <media:thumbnail url="${esc(thumb)}"/>`,
      `      <media:content url="${esc(link)}" type="text/html" medium="video" isDefault="true"/>`,
    ];
    return [
      "    <item>",
      `      <title>${esc(title)}</title>`,
      `      <link>${esc(link)}</link>`,
      `      <guid isPermaLink="true">${esc(link)}</guid>`,
      date ? `      <pubDate>${date}</pubDate>` : "",
      `      <description>${esc(`${desc} ${ch.sourceLabel}: ${link}`)}</description>`,
      `      <enclosure url="${esc(thumb)}" type="image/jpeg" length="0"/>`,
      ...media,
      "    </item>",
    ]
      .filter(Boolean)
      .join("\n");
  });
  const last = rfc822(entries[0]?.ms) || new Date().toUTCString();
  const selfUrl = SITE_ORIGIN + target.selfPath;
  const langTag = target.lang === "id" ? "<language>id</language>" : `<language>${target.lang}</language>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>${esc(ch.title)}</title>
    <link>${esc(ch.link)}</link>
    <atom:link href="${esc(selfUrl)}" rel="self" type="application/rss+xml"/>
    <atom:link rel="hub" href="https://pubsubhubbub.appspot.com/"/>
    <description>${esc(ch.description)}</description>
    ${langTag}
    <lastBuildDate>${last}</lastBuildDate>
${items.join("\n")}
  </channel>
</rss>
`;
}

type EdgeCache = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void> };

function edgeCache(): EdgeCache | undefined {
  return (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
}

function rssResponse(method: string, body: BodyInit | null, extra?: Record<string, string>): Response {
  return new Response(method === "HEAD" ? null : body, {
    status: 200,
    headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": CACHE_CONTROL, ...extra },
  });
}

export default async function rssMiddleware(
  event: RssEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  const path = event.url.pathname;
  const parsed = parseRssRoute(path);
  if (!parsed) return next();
  const method = (event.req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return next();
  if (parsed === "redirect-root") {
    return new Response(null, { status: 301, headers: { location: `${SITE_ORIGIN}/rss.xml` } });
  }
  const edge = edgeCache();
  const key = new Request(`${SITE_ORIGIN}${parsed.selfPath}?f=rss2`);
  if (edge) {
    const hit = await edge.match(key).catch(() => undefined);
    if (hit) return rssResponse(method, hit.body, { "x-rss-cache": "HIT" });
  }
  try {
    const xml = await buildRss(parsed);
    if (edge) await edge.put(key, rssResponse("GET", xml)).catch(() => undefined);
    return rssResponse(method, xml);
  } catch {
    return new Response("feed error", { status: 503, headers: { "retry-after": "300" } });
  }
}
