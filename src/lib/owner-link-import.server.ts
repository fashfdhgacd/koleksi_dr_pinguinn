import { parseCloneInput } from "./bot/clone-link.ts";
import {
  extractImportedLinks,
  isLinkImportOrigin,
  LINK_IMPORT_SOURCES,
  normalizeImportedLink,
  normalizeUploadLink,
  uploadSearchDomains,
  type ImportedLink,
  type LinkImportSource,
  type LinkUploadTarget,
  type PublicUploadSource,
} from "./owner-link-import.ts";

const PAGE_BYTES = 4 * 1024 * 1024;
const USER_AGENT = "KDP-LinkImporter/1.0";
const DOMAINS_PER_PAGE = 3;
const publicSearch: Record<PublicUploadSource, { name: string; endpoint: string; params: Record<string, string> }> = {
  bluesky: {
    name: "Bluesky",
    endpoint: "https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts",
    params: { sort: "latest", limit: "100" },
  },
  lemmy: {
    name: "Lemmy",
    endpoint: "https://lemmy.world/api/v3/search",
    params: { type_: "Posts", sort: "New", limit: "50" },
  },
};
type FetchPage = typeof fetch;

export class ImportLinkError extends Error {}

function pageUrl(source: LinkImportSource, page: number): URL {
  const base = LINK_IMPORT_SOURCES[source].origin;
  switch (source) {
    case "eporner":
      return new URL("/api/v2/video/search/?query=all&per_page=100&order=latest&thumbs=none&format=json&page=" + page, base);
    case "avtub":
      return new URL("/wp-json/wp/v2/posts?per_page=100&_fields=link,title&page=" + page, base);
    case "pornhub":
      return new URL("/webmasters/search?ordering=newest&page=" + page, base);
    case "xvideos":
      return new URL(page === 1 ? "/new" : "/new/" + (page - 1), base);
  }
}

async function fetchPage(source: LinkImportSource, url: URL, fetchImpl: FetchPage, signal: AbortSignal): Promise<Response> {
  const init: RequestInit = {
    headers: { "user-agent": USER_AGENT, accept: "application/json, text/html" },
    redirect: "manual",
    signal,
  };
  let response = await fetchImpl(url, init);
  const location = response.headers.get("location");
  if (response.status >= 300 && response.status < 400 && location) {
    const target = new URL(location, url);
    if (!isLinkImportOrigin(source, target)) throw new ImportLinkError("Sumber mengalihkan ke situs lain.");
    await response.body?.cancel();
    response = await fetchImpl(target, init);
  }
  if (response.headers.get("cf-mitigated") === "challenge") {
    await response.body?.cancel();
    throw new ImportLinkError(LINK_IMPORT_SOURCES[source].label + " meminta verifikasi browser.");
  }
  return response;
}

async function readPage(response: Response, limit = PAGE_BYTES): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new ImportLinkError("Ukuran halaman sumber melebihi batas.");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function recordsFromJson(source: LinkImportSource, raw: string): { rows: unknown[]; totalPages: number } {
  const data = JSON.parse(raw) as { videos?: unknown; total_pages?: unknown } | null;
  const rows = source === "avtub" ? data : data?.videos;
  if (!Array.isArray(rows)) throw new ImportLinkError("Format daftar video dari sumber tidak terbaca.");
  return { rows, totalPages: Number(data?.total_pages) || 0 };
}

function itemsFromRecords(source: LinkImportSource, rows: unknown[]): ImportedLink[] {
  const items = new Map<string, ImportedLink>();
  for (const value of rows) {
    if (!value || typeof value !== "object") continue;
    const row = value as { url?: unknown; link?: unknown; id?: unknown; video_id?: unknown; title?: string | { rendered?: unknown } };
    const title = typeof row.title === "string" ? row.title : typeof row.title?.rendered === "string" ? row.title.rendered : "";
    let url = row.url ?? row.link;
    if (!url && source === "eporner" && typeof row.id === "string" && /^[a-z0-9]{6,64}$/i.test(row.id)) {
      url = "/video-" + row.id + "/";
    }
    if (!url && source === "pornhub" && typeof row.video_id === "string" && /^[a-z0-9]{6,64}$/i.test(row.video_id)) {
      url = "/view_video.php?viewkey=" + row.video_id;
    }
    const item = normalizeImportedLink(source, url, title);
    if (item && !items.has(item.key)) items.set(item.key, item);
  }
  return [...items.values()];
}

const SITEMAP_BYTES = 64 * 1024 * 1024;
const PAGE_SIZE = 100;
const XVIDEOS_LISTING_ORIGIN = "https://www.xvideos.es";
const PORNHUB_HOME_ORIGINS = ["https://www.pornhub.com", "https://de.pornhub.com", "https://rt.pornhub.com"];

/** Pages that answer with a bot check, a challenge script or a "visit the site" stub instead of content. */
function looksBlocked(body: string): boolean {
  if (body.length > 200_000) return false;
  return /Please visit <a href='https:\/\/www\.xvideos\.com'|leastFactor\s*\(|cf-challenge|challenge-platform|Just a moment\.\.\.|<title>\.<\/title>/i.test(body);
}

function blockedError(source: LinkImportSource) {
  return new ImportLinkError(LINK_IMPORT_SOURCES[source].label +
    " memblokir permintaan otomatis dari server situs, jadi daftar link tidak bisa diambil. " +
    "Buka situs sumber di browser, salin halamannya, lalu tempel di \"Ambil dari teks\".");
}

function decodeXml(value: string) {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

function slicePage(items: ImportedLink[], page: number) {
  const start = (page - 1) * PAGE_SIZE;
  return { items: items.slice(start, start + PAGE_SIZE), hasMore: start + PAGE_SIZE < items.length };
}

async function fetchText(source: LinkImportSource, url: URL, fetchImpl: FetchPage, signal: AbortSignal, limit = PAGE_BYTES) {
  const response = await fetchPage(source, url, fetchImpl, signal);
  if (!response.ok) {
    await response.body?.cancel();
    return { status: response.status, body: "", blocked: response.status === 403 || response.status === 429 || response.status === 503 };
  }
  const body = await readPage(response, limit);
  return { status: response.status, body, blocked: looksBlocked(body) };
}

/** AVTUB moved from WordPress to a static site; its public sitemap lists the newest videos first. */
async function avtubPage(page: number, fetchImpl: FetchPage, signal: AbortSignal) {
  const sitemap = await fetchText("avtub", new URL("/sitemap.xml", LINK_IMPORT_SOURCES.avtub.origin), fetchImpl, signal);
  const items = new Map<string, ImportedLink>();
  if (sitemap.status === 200 && !sitemap.blocked) {
    for (const match of sitemap.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
      const item = normalizeImportedLink("avtub", decodeXml(match[1]));
      if (item && item.url.includes("/video/") && !items.has(item.key)) items.set(item.key, item);
    }
  }
  if (items.size) return slicePage([...items.values()], page);
  // Fallback: the home page and category listings (Astro markup, links on the card anchors).
  if (page > 1) return { items: [], hasMore: false };
  const home = await fetchText("avtub", new URL("/", LINK_IMPORT_SOURCES.avtub.origin), fetchImpl, signal);
  if (home.blocked) throw blockedError("avtub");
  if (home.status !== 200) throw new ImportLinkError("AVTUB mengembalikan HTTP " + home.status + ".");
  return { items: extractImportedLinks("avtub", home.body), hasMore: false };
}

/** Eporner shows a browser check to the site's server; its public video sitemaps stay readable. */
async function epornerSitemapPage(page: number, fetchImpl: FetchPage, signal: AbortSignal) {
  const index = await fetchText("eporner", new URL("/sitemap.xml", LINK_IMPORT_SOURCES.eporner.origin), fetchImpl, signal);
  if (index.blocked) throw blockedError("eporner");
  if (index.status !== 200) throw new ImportLinkError("Eporner mengembalikan HTTP " + index.status + ".");
  const files = [...index.body.matchAll(/<loc>\s*(https:\/\/www\.eporner\.com\/sitemap\/flv(\d+)\.xml)\s*<\/loc>/gi)]
    .map((match) => ({ url: match[1], number: Number(match[2]) }))
    .sort((a, b) => b.number - a.number)
    .slice(0, 2);
  if (!files.length) throw new ImportLinkError("Sitemap video Eporner tidak ditemukan.");
  const rows = new Map<string, { item: ImportedLink; date: string }>();
  for (const file of files) {
    const sitemap = await fetchText("eporner", new URL(file.url), fetchImpl, signal, SITEMAP_BYTES);
    if (sitemap.status !== 200 || sitemap.blocked) continue;
    const pattern = /<loc>\s*(https:\/\/www\.eporner\.com\/(?:video-|hd-porn\/)[^<\s]+)\s*<\/loc>(?:\s*<video:video>([\s\S]*?)<\/video:video>)?/gi;
    for (const match of sitemap.body.matchAll(pattern)) {
      const meta = match[2] ?? "";
      const title = decodeXml(/<video:title>([^<]*)</i.exec(meta)?.[1] ?? "");
      const date = /<video:publication_date>([^<]*)</i.exec(meta)?.[1] ?? "";
      const item = normalizeImportedLink("eporner", decodeXml(match[1]), title);
      if (!item) continue;
      const previous = rows.get(item.key);
      if (!previous || date > previous.date) rows.set(item.key, { item, date });
    }
  }
  if (!rows.size) throw blockedError("eporner");
  const sorted = [...rows.values()].sort((a, b) => b.date.localeCompare(a.date)).map((row) => row.item);
  return slicePage(sorted, page);
}

async function epornerPage(page: number, fetchImpl: FetchPage, signal: AbortSignal) {
  let api: Response | null = null;
  try {
    api = await fetchPage("eporner", pageUrl("eporner", page), fetchImpl, signal);
  } catch {
    api = null;
  }
  if (api?.ok) {
    const body = await readPage(api);
    if (!looksBlocked(body) && body.trimStart().startsWith("{")) {
      try {
        const { rows, totalPages } = recordsFromJson("eporner", body);
        const items = itemsFromRecords("eporner", rows);
        if (items.length || rows.length === 0) return { items, hasMore: totalPages > 0 ? page < totalPages : rows.length > 0 };
      } catch {
        // Not the API format; use the sitemap instead.
      }
    }
  } else {
    await api?.body?.cancel();
  }
  return await epornerSitemapPage(page, fetchImpl, signal);
}

type SitemapText = { status: number; body: string; blocked: boolean };

/** Edge cache of Pornhub sitemap files that were served normally, reused when Pornhub answers with a browser check. */
async function pornhubSitemapCache(): Promise<Cache | null> {
  try {
    const store = (globalThis as { caches?: { default?: Cache } }).caches;
    return store?.default ?? null;
  } catch {
    return null;
  }
}

const pornhubCacheKey = (url: URL) => new Request("https://koleksidrpinguin.com/__owner-import/pornhub-sitemap?u=" + encodeURIComponent(url.href));

/**
 * Reads a public Pornhub sitemap. Pornhub sometimes answers the site's server with a browser check (HTTP 200);
 * the check is never solved. Instead the same public URL is requested again, and if it still fails, the last
 * copy that Pornhub served normally (kept in the edge cache for a day) is used.
 */
async function pornhubSitemapText(url: URL, fetchImpl: FetchPage, signal: AbortSignal, limit: number): Promise<SitemapText> {
  let last: SitemapText = { status: 0, body: "", blocked: false };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      last = await fetchText("pornhub", url, fetchImpl, signal, limit);
    } catch {
      if (signal.aborted) break;
      last = { status: 0, body: "", blocked: false };
      continue;
    }
    if (last.status === 200 && !last.blocked) {
      const cache = await pornhubSitemapCache();
      if (cache) {
        try {
          await cache.put(pornhubCacheKey(url), new Response(last.body, { headers: { "content-type": "text/xml", "cache-control": "max-age=86400" } }));
        } catch {
          /* cache optional */
        }
      }
      return last;
    }
    if (last.status === 404) return last;
  }
  const cache = await pornhubSitemapCache();
  if (cache) {
    try {
      const hit = await cache.match(pornhubCacheKey(url));
      if (hit) return { status: 200, body: await hit.text(), blocked: false };
    } catch {
      /* cache optional */
    }
  }
  return last;
}

const PORNHUB_SITEMAP_ORIGINS = ["https://www.pornhub.com", "https://de.pornhub.com"];

/** Pornhub's public video sitemaps (listed in /sitemaps.xml) stay readable for the site's server. */
async function pornhubSitemapPage(page: number, fetchImpl: FetchPage, signal: AbortSignal) {
  const rows = new Map<string, { item: ImportedLink; date: string }>();
  // The German mirror publishes the same public sitemaps and often answers normally while www shows a browser check.
  for (const origin of PORNHUB_SITEMAP_ORIGINS) {
    const index = await pornhubSitemapText(new URL("/sitemaps.xml", origin), fetchImpl, signal, PAGE_BYTES);
    if (index.status !== 200 || index.blocked) continue;
    const files = [...index.body.matchAll(/<loc>\s*(https:\/\/(?:www|de)\.pornhub\.com\/sitemap_g_vids(\d+)\.xml)\s*<\/loc>/gi)]
      .map((match) => ({ url: match[1], number: Number(match[2]) }))
      .sort((a, b) => b.number - a.number);
    // The newest file can briefly answer with a browser check; then the next newest file is used instead.
    let used = 0;
    for (const file of files.slice(0, 3)) {
      if (used >= 1 && rows.size >= PAGE_SIZE * 3) break;
      const sitemap = await pornhubSitemapText(new URL(file.url), fetchImpl, signal, SITEMAP_BYTES).catch(() => null);
      if (!sitemap || sitemap.status !== 200 || sitemap.blocked) continue;
      const pattern = /<loc>\s*(https:\/\/(?:www|de)\.pornhub\.com\/view_video\.php\?viewkey=[^<\s]+)\s*<\/loc>(?:\s*<video:video>([\s\S]*?)<\/video:video>)?/gi;
      let found = 0;
      for (const match of sitemap.body.matchAll(pattern)) {
        const meta = match[2] ?? "";
        const title = decodeXml(/<video:title>([^<]*)</i.exec(meta)?.[1] ?? "");
        const date = /<video:publication_date>([^<]*)</i.exec(meta)?.[1] ?? "";
        const item = normalizeImportedLink("pornhub", decodeXml(match[1]).replace(/^https:\/\/de\.pornhub\.com\//i, "https://www.pornhub.com/"), title);
        if (!item) continue;
        found++;
        const previous = rows.get(item.key);
        if (!previous || date > previous.date) rows.set(item.key, { item, date });
      }
      if (found) used++;
    }
    if (rows.size >= PAGE_SIZE) break;
  }
  if (!rows.size) return null;
  const sorted = [...rows.values()].sort((a, b) => b.date.localeCompare(a.date)).map((row) => row.item);
  return slicePage(sorted, page);
}

/** Pornhub's public video sitemaps list the videos; the webmasters API and home page are fallbacks. */
async function pornhubPage(page: number, fetchImpl: FetchPage, signal: AbortSignal) {
  // The sitemaps come first: the webmasters API answers the site's server only intermittently (30 links per page).
  const fromSitemap = await pornhubSitemapPage(page, fetchImpl, signal).catch(() => null);
  if (fromSitemap && (fromSitemap.items.length || page > 1)) return fromSitemap;
  let api: Response | null = null;
  try {
    api = await fetchPage("pornhub", pageUrl("pornhub", page), fetchImpl, signal);
  } catch {
    api = null;
  }
  if (api?.ok) {
    const body = await readPage(api);
    if (!looksBlocked(body) && body.trimStart().startsWith("{")) {
      try {
        const { rows } = recordsFromJson("pornhub", body);
        const items = itemsFromRecords("pornhub", rows);
        if (items.length) return { items, hasMore: true };
        if (page > 1) return { items: [], hasMore: false };
      } catch {
        // Fall through to the home page.
      }
    }
  } else {
    await api?.body?.cancel();
  }
  if (page > 1) return { items: [], hasMore: false };
  // The www home page sometimes answers with a browser check; language mirrors serve the same listing.
  let lastStatus = 0;
  let blocked = false;
  for (const home of PORNHUB_HOME_ORIGINS) {
    let listing;
    try {
      listing = await fetchText("pornhub", new URL("/", home), fetchImpl, signal);
    } catch (err) {
      if (err instanceof ImportLinkError && /verifikasi browser/.test(err.message)) { blocked = true; continue; }
      continue;
    }
    lastStatus = listing.status;
    if (listing.blocked) { blocked = true; continue; }
    if (listing.status !== 200) continue;
    const items = extractImportedLinks("pornhub", listing.body);
    if (items.length) return { items, hasMore: false };
    if (/viewkey=/i.test(listing.body)) return { items, hasMore: false };
    blocked = true;
  }
  if (blocked) throw blockedError("pornhub");
  throw new ImportLinkError("Pornhub mengembalikan HTTP " + lastStatus + ".");
}

/** Xvideos refuses the site's server; its Spanish mirror serves the same public listings. */
async function xvideosPage(page: number, fetchImpl: FetchPage, signal: AbortSignal) {
  const path = page === 1 ? "/" : "/new/" + (page - 1);
  let listing = await fetchText("xvideos", new URL(path, XVIDEOS_LISTING_ORIGIN), fetchImpl, signal).catch(() => null);
  if (!listing || listing.status !== 200 || listing.blocked || !/\/video[.\d]/i.test(listing.body)) {
    const retry = await fetchText("xvideos", new URL(path, XVIDEOS_LISTING_ORIGIN), fetchImpl, signal).catch(() => null);
    if (retry && retry.status === 200 && !retry.blocked && /\/video[.\d]/i.test(retry.body)) listing = retry;
    else if (!listing) listing = retry;
  }
  if (!listing) throw blockedError("xvideos");
  if (listing.status !== 200 || listing.blocked) {
    listing = await fetchText("xvideos", new URL(page === 1 ? "/" : "/new/" + (page - 1), LINK_IMPORT_SOURCES.xvideos.origin), fetchImpl, signal);
  }
  if (listing.status === 404 && page > 1) return { items: [], hasMore: false };
  if (listing.blocked) throw blockedError("xvideos");
  if (listing.status !== 200) throw new ImportLinkError("Xvideos mengembalikan HTTP " + listing.status + ".");
  const items = extractImportedLinks("xvideos", listing.body);
  // A real listing whose videos are all filtered out is not a block.
  if (!items.length && !/href=["'][^"']*\/video[.\d]/i.test(listing.body)) throw blockedError("xvideos");
  return { items, hasMore: true };
}

export async function importLinkPage(source: LinkImportSource, page: number, fetchImpl: FetchPage = (url, init) => fetch(url, init)) {
  const label = LINK_IMPORT_SOURCES[source].label;
  const signal = AbortSignal.timeout(25_000);
  try {
    switch (source) {
      case "eporner": return await epornerPage(page, fetchImpl, signal);
      case "avtub": return await avtubPage(page, fetchImpl, signal);
      case "pornhub": return await pornhubPage(page, fetchImpl, signal);
      case "xvideos": return await xvideosPage(page, fetchImpl, signal);
    }
  } catch (err) {
    if (err instanceof ImportLinkError) throw err;
    throw new ImportLinkError("Gagal mengambil daftar link dari " + label + ".");
  }
}

type ExternalCard = { external?: { uri?: unknown; title?: unknown } };
type BlueskyPost = {
  record?: { text?: unknown; facets?: Array<{ features?: Array<{ uri?: unknown }> }>; embed?: ExternalCard };
  embed?: ExternalCard;
};

type LemmyPost = { post?: { name?: unknown; body?: unknown; url?: unknown; deleted?: boolean; removed?: boolean } };

function compatiblePostLinks(target: LinkUploadTarget, body: unknown, titles: unknown[], references: unknown[]) {
  const text = typeof body === "string" ? body : "";
  const { links } = parseCloneInput([text, ...references.filter((uri) => typeof uri === "string")].join("\n"));
  const caption = [text.replace(/https?:\/\/[^\s<>"']+/gi, " "), ...titles]
    .filter((value) => typeof value === "string").join(" ");
  return links.map((link) => normalizeUploadLink(target, link, caption)).filter((item) => item !== null);
}

function blueskyLinks(target: LinkUploadTarget, posts: BlueskyPost[]): ImportedLink[] {
  return posts.flatMap((post) => {
    const record = post?.record;
    const cards = [post?.embed?.external, record?.embed?.external];
    const facets = Array.isArray(record?.facets) ? record.facets : [];
    const references = facets.flatMap((facet) => Array.isArray(facet?.features) ? facet.features.map((feature) => feature?.uri) : []);
    references.push(...cards.map((card) => card?.uri));
    return compatiblePostLinks(target, record?.text, cards.map((card) => card?.title), references);
  });
}

function lemmyLinks(target: LinkUploadTarget, posts: LemmyPost[]): ImportedLink[] {
  return posts.flatMap((entry) => {
    const post = entry?.post;
    if (!post || post.deleted || post.removed) return [];
    return compatiblePostLinks(target, post.body, [post.name], [post.url]);
  });
}

async function findPublicLinks(source: PublicUploadSource, target: LinkUploadTarget, domain: string, fetchImpl: FetchPage, signal: AbortSignal) {
  const search = publicSearch[source];
  const url = new URL(search.endpoint);
  url.search = new URLSearchParams({ q: domain, ...search.params }).toString();
  const response = await fetchImpl(url, { redirect: "error", signal, headers: { "user-agent": USER_AGENT } });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ImportLinkError(search.name + " mengembalikan HTTP " + response.status + ".");
  }
  const data = JSON.parse(await readPage(response)) as { posts?: unknown[] } | null;
  if (!Array.isArray(data?.posts)) throw new ImportLinkError("Format hasil dari " + search.name + " tidak terbaca.");
  return source === "bluesky" ? blueskyLinks(target, data.posts as BlueskyPost[]) : lemmyLinks(target, data.posts as LemmyPost[]);
}

/** One bounded set of public searches, based only on the selected server's supported domains. */
export async function importPublicUploadPage(source: PublicUploadSource, target: LinkUploadTarget, page: number, fetchImpl: FetchPage = (url, init) => fetch(url, init)) {
  const domains = uploadSearchDomains(target);
  const start = (page - 1) * DOMAINS_PER_PAGE;
  const selected = domains.slice(start, start + DOMAINS_PER_PAGE);
  const signal = AbortSignal.timeout(12_000);
  try {
    const results = await Promise.all(selected.map((domain) => findPublicLinks(source, target, domain, fetchImpl, signal)));
    const items = new Map<string, ImportedLink>();
    for (const item of results.flat()) {
      if (!items.has(item.key)) items.set(item.key, item);
    }
    return { items: [...items.values()], hasMore: start + selected.length < domains.length };
  } catch (err) {
    if (err instanceof ImportLinkError) throw err;
    throw new ImportLinkError("Gagal membaca tautan publik dari " + publicSearch[source].name + ".");
  }
}
