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

async function readPage(response: Response): Promise<string> {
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
      if (size > PAGE_BYTES) {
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

async function readListing(source: LinkImportSource, page: number, response: Response) {
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404 && page > 1) return { items: [], hasMore: false };
    throw new ImportLinkError(LINK_IMPORT_SOURCES[source].label + " mengembalikan HTTP " + response.status + ".");
  }
  const body = await readPage(response);
  // WordPress themes may use post-title headings instead of article elements.
  const listing = source === "avtub"
    ? (body.match(/<article\b[^>]*>[\s\S]*?<\/article>|<h[23]\b[^>]*class=["'][^"']*\b(?:entry-title|post-title|video-title)\b[^"']*["'][^>]*>[\s\S]*?<\/h[23]>/gi) ?? []).join("\n")
    : body;
  const items = extractImportedLinks(source, listing);
  const hasNext = /<(?:a|link)\s[^>]*\brel\s*=\s*(?:"next"|'next'|next(?=\s|>))/i.test(body);
  return { items, hasMore: items.length > 0 || hasNext };
}

export async function importLinkPage(source: LinkImportSource, page: number, fetchImpl: FetchPage = (url, init) => fetch(url, init)) {
  const label = LINK_IMPORT_SOURCES[source].label;
  const signal = AbortSignal.timeout(12_000);
  async function readHome() {
    const home = new URL(LINK_IMPORT_SOURCES[source].origin);
    const result = await readListing(source, 1, await fetchPage(source, home, fetchImpl, signal));
    return { items: result.items, hasMore: false };
  }
  try {
    const response = await fetchPage(source, pageUrl(source, page), fetchImpl, signal);
    if (source === "avtub" && response.status === 404) {
      await response.body?.cancel();
      const listing = new URL(page === 1 ? "/" : "/page/" + page + "/", LINK_IMPORT_SOURCES.avtub.origin);
      return await readListing(source, page, await fetchPage(source, listing, fetchImpl, signal));
    }
    if (response.status === 404 && page === 1) {
      await response.body?.cancel();
      return await readHome();
    }
    if (source === "xvideos") return await readListing(source, page, response);
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 && page > 1) return { items: [], hasMore: false };
      throw new ImportLinkError(label + " mengembalikan HTTP " + response.status + ".");
    }

    const body = await readPage(response);
    const { rows, totalPages } = recordsFromJson(source, body);
    const pages = totalPages || Number(response.headers.get("x-wp-totalpages")) || 0;
    if (page === 1 && !rows.length && !pages) return await readHome();
    return { items: itemsFromRecords(source, rows), hasMore: pages > 0 ? page < pages : rows.length > 0 };
  } catch (err) {
    if (err instanceof ImportLinkError) throw err;
    if (err instanceof SyntaxError) throw new ImportLinkError("Format daftar video dari " + label + " tidak terbaca.");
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
