import { decodePublicPath } from "../../src/lib/public-locale";
import { watchPath } from "../../src/lib/watch-slug.ts";
import { languageFamily } from "../../src/lib/language-family";
import { deployVersionId } from "../../src/lib/catalog/build-snapshot-store";
/**
 * Dynamic sitemap for Google Search Console.
 * Nitro middleware (Cloudflare) — do not keep static public/sitemap*.xml or they shadow this.
 * Includes Google video sitemap extension (video:video) for /watch entries.
 */
import { DEFAULT_PAGE_SIZE, type CategoryInfo } from "../../src/lib/catalog/types";
import { listCategory, listLatest, listListedCategories } from "../../src/lib/catalog/local";
import { ALL_CATEGORIES, LANDINGS, LANDING_INDEX_PAGES, LANDING_MIN_VIDEOS, LANDING_PAGE_SIZE, LANDING_POOL, SOURCE_POOL, acceptLandingCard } from "../../src/lib/catalog/landing";
import { enHref } from "../../src/lib/catalog/halaman";
import { indexableEnLandings } from "../../src/lib/catalog/en-landing-query";
import { isMinorContentTitle } from "../../src/lib/catalog/minor-detector.js";
import { isSeoBlockedId } from "../../src/lib/catalog/seo-block";
import { STATIC_PAGE_LASTMOD } from "../../src/lib/catalog/lastmod.js";
import { listSitemapWatchEntries } from "../../src/lib/catalog/sitemap-entries";
import { SITE_ORIGIN, publicWatchDescription, structuredVideoName, seoVideoThumbnail } from "../../src/lib/seo";
import { formatVideoSitemapXml, sitemapVideoLocs, videoSitemapTags } from "../../src/lib/catalog/video-sitemap-tags";
import { formatWatchUrlEntries, formatImageSitemapXml } from "../../src/lib/catalog/sitemap-format";
import { DURATION_HUBS, rollingHubMonths } from "../../src/lib/catalog/seo-hubs-meta";

interface SitemapEvent {
  url: URL;
  req: { method: string; headers: Headers };
}

/** Small child sitemaps (≤1000 URLs) so Google fetches/processes each quickly. */
const WATCH_CHUNK = 1_000;

const LEGAL_PATHS = ["/tentang", "/syarat", "/privasi", "/2257", "/dmca", "/kontak", "/teman"] as const;

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function urlEntry(loc: string, opts?: { changefreq?: string; priority?: string; lastmod?: string }): string {
  const parts = [`  <url>`, `    <loc>${escapeXml(loc)}</loc>`];
  if (opts?.lastmod) parts.push(`    <lastmod>${escapeXml(opts.lastmod)}</lastmod>`);
  if (opts?.changefreq) parts.push(`    <changefreq>${opts.changefreq}</changefreq>`);
  if (opts?.priority) parts.push(`    <priority>${opts.priority}</priority>`);
  parts.push(`  </url>`);
  return parts.join("\n");
}

/**
 * lastmod per listing page = upload date of the newest public video on it (the page content changes
 * when a video lands), so crawlers can tell which category pages actually changed.
 */
function listingLastmods(entries: Array<{ category?: string; lastmod?: string }>): { all?: string; bySlug: Map<string, string> } {
  const bySlug = new Map<string, string>();
  let all: string | undefined;
  for (const e of entries) {
    if (!e.lastmod) continue;
    if (!all || e.lastmod > all) all = e.lastmod;
    const slug = (e.category || "").toLowerCase();
    if (!slug) continue;
    const prev = bySlug.get(slug);
    if (!prev || e.lastmod > prev) bySlug.set(slug, e.lastmod);
  }
  return { all, bySlug };
}

/** Landing pages whose ?page=2..5 go in the sitemap (only listed categories; ai-plus as before). */
const PAGED_SITEMAP_SLUGS = ["ai-plus", "ai-indo", "videy", "malaysia", "bokep", "jav"];

/** /cari/<slug> landings that are indexable, plus how many /halaman pages stay in the sitemap. */
async function indexableLandings(): Promise<Array<{ slug: string; pages: number }>> {
  const out: Array<{ slug: string; pages: number }> = [];
  for (const l of LANDINGS) {
    try {
      const pool = l.category === ALL_CATEGORIES ? await listLatest(1, SOURCE_POOL) : await listCategory(l.category, 1, LANDING_POOL);
      const clean = pool.items.filter(
        (c) => acceptLandingCard(c, l) && !isMinorContentTitle(c.title) && !isSeoBlockedId(c.id),
      );
      if (clean.length < LANDING_MIN_VIDEOS) continue;
      const pages = Math.min(LANDING_INDEX_PAGES, Math.max(1, Math.ceil(clean.length / LANDING_PAGE_SIZE)));
      out.push({ slug: l.slug, pages });
    } catch {
      /* skip this landing */
    }
  }
  return out;
}

function pageEntries(
  categories: CategoryInfo[],
  mods: { all?: string; bySlug: Map<string, string> },
  landings: Array<{ slug: string; pages: number }> = [],
  homePages = 1,
  enLandings: Array<{ slug: string; pages: number }> = [],
): string[] {
  const out: string[] = [
    urlEntry(`${SITE_ORIGIN}/`, { changefreq: "hourly", priority: "1.0", lastmod: mods.all }),
    ...Array.from({ length: Math.max(0, homePages - 1) }, (_, i) =>
      urlEntry(`${SITE_ORIGIN}/halaman/${i + 2}`, { changefreq: "hourly", priority: "0.8", lastmod: mods.all }),
    ),
    urlEntry(`${SITE_ORIGIN}/kategori`, { changefreq: "daily", priority: "0.8", lastmod: mods.all }),
    // Ranking pages (src/lib/catalog/rankings.ts), refreshed with the 12-hourly stats.
    urlEntry(`${SITE_ORIGIN}/kategori/paling-ditonton`, { changefreq: "daily", priority: "0.8" }),
    urlEntry(`${SITE_ORIGIN}/kategori/paling-disukai`, { changefreq: "daily", priority: "0.8" }),
  ];
  // Parameterized ?periode=minggu / ?periode=bulan tabs stay crawlable via UI links, not sitemap-pages.xml.
  for (const c of categories) {
    out.push(
      urlEntry(`${SITE_ORIGIN}/kategori/${encodeURIComponent(c.slug)}`, {
        changefreq: "daily",
        priority: c.slug === "jav" || c.slug === "ai-plus" ? "0.8" : "0.7",
        lastmod: mods.bySlug.get(c.slug.toLowerCase()),
      }),
    );
  }
  // Pagination pages 2..5 of the top landing pages are indexable (same cap as DEEP_PAGE_NOINDEX on
  // the category route), so list them while they exist: crawlers reach older videos faster.
  for (const slug of PAGED_SITEMAP_SLUGS) {
    const cat = categories.find((c) => c.slug === slug);
    const pages = cat && typeof cat.count === "number" ? Math.min(5, Math.ceil(cat.count / DEFAULT_PAGE_SIZE)) : 1;
    for (let n = 2; n <= pages; n++) {
      out.push(urlEntry(`${SITE_ORIGIN}/kategori/${slug}/halaman/${n}`, { changefreq: "daily", priority: "0.5", lastmod: mods.bySlug.get(slug) }));
    }
  }
  out.push(urlEntry(`${SITE_ORIGIN}/cari`, { changefreq: "weekly", priority: "0.6", lastmod: "2026-11-05" }));
  // Keyword collections: only page 1 in the sitemap (deeper pages stay reachable via links).
  for (const landing of landings) {
    out.push(urlEntry(`${SITE_ORIGIN}/cari/${landing.slug}`, { changefreq: "daily", priority: "0.6" }));
  }
  out.push(urlEntry(`${SITE_ORIGIN}/en`, { changefreq: "weekly", priority: "0.6", lastmod: "2026-11-13" }));
  for (const landing of enLandings) {
    out.push(urlEntry(`${SITE_ORIGIN}${enHref(landing.slug, 1)}`, { changefreq: "daily", priority: "0.6" }));
  }
  // Programmatic Duration & Auto-Rolling Monthly Best-Of hubs (/ms & /en)
  const [curMonth, prevMonth] = rollingHubMonths();
  for (const hubPath of [
    DURATION_HUBS.long.msPath,
    DURATION_HUBS.short.msPath,
    DURATION_HUBS.long.enPath,
    DURATION_HUBS.short.enPath,
    `/ms/terbaik/${curMonth}`,
    `/en/best/${curMonth}`,
    `/ms/terbaik/${prevMonth}`,
    `/en/best/${prevMonth}`,
  ]) {
    out.push(urlEntry(`${SITE_ORIGIN}${hubPath}`, { changefreq: "daily", priority: "0.7", lastmod: mods.all }));
  }
  for (const path of LEGAL_PATHS) {
    out.push(urlEntry(`${SITE_ORIGIN}${path}`, { changefreq: "monthly", priority: "0.3", lastmod: STATIC_PAGE_LASTMOD[path] }));
  }
  return out;
}

function videoBlock(item: Awaited<ReturnType<typeof listSitemapWatchEntries>>[number]): string {
  // No " - koleksidrpinguin.com" / "(Koleksi Dr. Pinguin …)" in video:title (same name as the VideoObject).
  const title = structuredVideoName(item.title || "") || "Video";
  const desc = publicWatchDescription({
    id: item.id,
    title,
    category: item.category || null,
    duration: item.duration ?? null,
    description: item.description ?? null,
    creator: item.source || null,
    source: item.source || null,
  });
  const thumb = seoVideoThumbnail(item.id, item.thumbnail);

  // Videy: content_loc only (the mp4 on our <video>). Do not also list videy.co/v/?id= as
  // player_loc — that player is not on our watch page, and GSC flags "video not on the page".
  const { contentLoc, playerLoc } = sitemapVideoLocs({ direct: item.direct, embed: item.embed });
  return formatVideoSitemapXml({
    title,
    description: desc,
    thumbnail: thumb,
    contentLoc,
    playerLoc,
    duration: item.duration,
    published: item.published,
    views: item.views,
    tags: videoSitemapTags({ category: item.category, title: item.title }),
  });
}

function watchEntries(
  entries: Awaited<ReturnType<typeof listSitemapWatchEntries>>,
  start: number,
  end: number,
): string[] {
  return entries.slice(start, end).flatMap((item) =>
    formatWatchUrlEntries(item, SITE_ORIGIN, seoVideoThumbnail(item.id, item.thumbnail)),
  );
}

function localizedEntries(entries: string[], indexableCollections?: Set<string>) {
  const seen = new Set<string>();
  return entries.flatMap(entry => {
    const value = /<loc>([^<]+)<\/loc>/.exec(entry)?.[1];
    if (!value) return [entry];
    const base = new URL(value.replaceAll("&amp;", "&"));
    const urls = languageFamily(base.pathname + base.search);
    return [...new Set(Object.values(urls))].flatMap(path => {
      const url = new URL(path, base.origin).href;
      // Paired English and Indonesian collections have independent item counts.
      if (indexableCollections) {
        const route = decodePublicPath(new URL(url).pathname).path;
        if (/^\/(?:en|cari)\/[^/]+/.test(route) && !indexableCollections.has(route)) return [];
      }
      if (seen.has(url)) return [];
      seen.add(url);
      return [entry.replace("<loc>" + value + "</loc>", "<loc>" + escapeXml(url) + "</loc>")];
    });
  });
}

function wrapUrlset(body: string[], indexableCollections?: Set<string>): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${localizedEntries(body, indexableCollections).join("\n")}\n</urlset>\n`;
}

function wrapWatchUrlset(body: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${body.join("\n")}\n</urlset>\n`;
}

function wrapIndex(locs: Array<{ loc: string; lastmod?: string }>): string {
  const rows = locs.map((x) => {
    const bits = [`  <sitemap>`, `    <loc>${escapeXml(x.loc)}</loc>`];
    if (x.lastmod) bits.push(`    <lastmod>${escapeXml(x.lastmod)}</lastmod>`);
    bits.push(`  </sitemap>`);
    return bits.join("\n");
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join("\n")}\n</sitemapindex>\n`;
}

function xmlResponse(method: string, xml: string): Response {
  return new Response(method === "HEAD" ? null : xml, {
    status: 200,
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}

function errorXml(method: string, message: string): Response {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><!-- ${escapeXml(message)} --></urlset>\n`;
  return new Response(method === "HEAD" ? null : xml, {
    status: 500,
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
}

async function buildPagesXml(): Promise<string> {
  const [categories, entries, landings, enLandings, latest] = await Promise.all([
    listListedCategories({ sitemap: true }),
    listSitemapWatchEntries(),
    indexableLandings(),
    indexableEnLandings(),
    listLatest(1, 1).catch(() => ({ total: 0 })),
  ]);
  const homePages = Math.min(5, Math.max(1, Math.ceil((latest.total || 0) / DEFAULT_PAGE_SIZE)));
  const pages = pageEntries(categories, listingLastmods(entries), landings, homePages, enLandings);
  const indexableCollections = new Set<string>();
  for (const [prefix, list] of [["/cari", landings], ["/en", enLandings]] as const) {
    for (const { slug, pages: count } of list) {
      for (let n = 1; n <= count; n++) {
        indexableCollections.add(prefix + "/" + slug + (n > 1 ? "/halaman/" + n : ""));
      }
    }
  }
  return wrapUrlset(pages, indexableCollections);
}

async function buildWatchXml(chunkIndex?: number): Promise<{ xml: string; total: number; chunks: number }> {
  const entries = await listSitemapWatchEntries();
  const chunks = Math.max(1, Math.ceil(entries.length / WATCH_CHUNK));
  const idx = chunkIndex == null ? 0 : chunkIndex;
  if (idx < 0 || idx >= chunks) {
    return { xml: wrapUrlset([]), total: entries.length, chunks };
  }
  const start = idx * WATCH_CHUNK;
  const end = Math.min(entries.length, start + WATCH_CHUNK);
  return {
    xml: wrapWatchUrlset(watchEntries(entries, start, end)),
    total: entries.length,
    chunks,
  };
}

function maxLastmod(list: Array<{ lastmod?: string }>): string | undefined {
  let best: string | undefined;
  for (const e of list) if (e.lastmod && (!best || e.lastmod > best)) best = e.lastmod;
  return best;
}

async function buildImagesXml(): Promise<string> {
  const entries = (await listSitemapWatchEntries()).slice(0, WATCH_CHUNK);
  return formatImageSitemapXml(entries, SITE_ORIGIN, (item) => seoVideoThumbnail(item.id, item.thumbnail));
}

async function buildRootXml(): Promise<string> {
  // Always a sitemap index: pages + images + watch chunks of ≤1000 URLs, ordered by popularity.
  const entries = await listSitemapWatchEntries();
  const watchChunks = Math.max(1, Math.ceil(Math.max(entries.length, 1) / WATCH_CHUNK));
  const locs: Array<{ loc: string; lastmod?: string }> = [
    { loc: `${SITE_ORIGIN}/sitemap-pages.xml`, lastmod: maxLastmod(entries) },
    { loc: `${SITE_ORIGIN}/sitemap-images.xml`, lastmod: maxLastmod(entries.slice(0, WATCH_CHUNK)) },
  ];
  for (let i = 1; i <= watchChunks; i++) {
    const slice = entries.slice((i - 1) * WATCH_CHUNK, i * WATCH_CHUNK);
    locs.push({ loc: `${SITE_ORIGIN}/sitemap-watch-${i}.xml`, lastmod: maxLastmod(slice) });
  }
  return wrapIndex(locs);
}

type EdgeCache = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void> };

function edgeCache(): EdgeCache | undefined {
  return (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
}

export default async function sitemapMiddleware(
  event: SitemapEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  const method = (event.req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return next();

  const path = event.url.pathname;
  const isRoot = path === "/sitemap.xml";
  const isPages = path === "/sitemap-pages.xml";
  const isImages = path === "/sitemap-images.xml";
  const isWatch = path === "/sitemap-watch.xml";
  const watchChunkMatch = path.match(/^\/sitemap-watch-(\d+)\.xml$/);
  if (!isRoot && !isPages && !isImages && !isWatch && !watchChunkMatch) return next();

  // Edge cache (Cache API, per colo, 1 jam): bots hitting the sitemap don't rebuild it each time.
  const edge = edgeCache();
  // ?f= names the URL format (keyword-slug watch URLs since Dec 2026) so a format change never
  // serves the previous hour's cached copy.
  // The deploy version is part of the key, so a deploy (canonical/URL change, new uploads) never serves
  // the previous build's sitemap for up to an hour (seen after #390: stale /id URLs).
  const version = edge ? await deployVersionId() : null;
  const key = new Request(`${SITE_ORIGIN}${path}?f=slug2${version ? `&v=${version}` : ""}`);
  if (edge) {
    const hit = await edge.match(key).catch(() => undefined);
    if (hit) {
      return new Response(method === "HEAD" ? null : hit.body, {
        status: 200,
        headers: {
          "content-type": "application/xml; charset=utf-8",
          "cache-control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
          "x-sitemap-cache": "HIT",
        },
      });
    }
  }

  try {
    let xml: string;
    if (isPages) xml = await buildPagesXml();
    else if (isImages) xml = await buildImagesXml();
    else if (isWatch) xml = (await buildWatchXml(0)).xml;
    else if (watchChunkMatch) {
      const n = Number(watchChunkMatch[1]);
      const built = await buildWatchXml(n - 1);
      if (n < 1 || n > built.chunks) return new Response("Not Found", { status: 404 });
      xml = built.xml;
    } else xml = await buildRootXml();
    if (edge) await edge.put(key, xmlResponse("GET", xml)).catch(() => undefined);
    return xmlResponse(method, xml);
  } catch (err) {
    const message = err instanceof Error ? err.message : "sitemap error";
    return errorXml(method, message);
  }
}
