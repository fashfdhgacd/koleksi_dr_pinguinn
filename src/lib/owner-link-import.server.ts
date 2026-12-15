import {
  extractImportedLinks,
  isLinkImportOrigin,
  LINK_IMPORT_SOURCES,
  normalizeImportedLink,
  type ImportedLink,
  type LinkImportSource,
} from "./owner-link-import.ts";

const PAGE_BYTES = 4 * 1024 * 1024;
const USER_AGENT = "KDP-LinkImporter/1.0";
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
    const row = value as { url?: unknown; link?: unknown; title?: string | { rendered?: string } };
    const title = typeof row.title === "string" ? row.title : row.title?.rendered ?? "";
    const item = normalizeImportedLink(source, row.url ?? row.link, title);
    if (item && !items.has(item.key)) items.set(item.key, item);
  }
  return [...items.values()];
}

export async function importLinkPage(source: LinkImportSource, page: number, fetchImpl: FetchPage = (url, init) => fetch(url, init)) {
  const label = LINK_IMPORT_SOURCES[source].label;
  const signal = AbortSignal.timeout(12_000);
  try {
    let response = await fetchPage(source, pageUrl(source, page), fetchImpl, signal);
    let html = source === "xvideos";
    if (source === "avtub" && response.status === 404) {
      await response.body?.cancel();
      const listing = new URL(page === 1 ? "/" : "/page/" + page + "/", LINK_IMPORT_SOURCES.avtub.origin);
      response = await fetchPage(source, listing, fetchImpl, signal);
      html = true;
    }
    if (!response.ok) {
      if (response.status === 404 && page > 1) return { items: [], hasMore: false };
      throw new ImportLinkError(label + " mengembalikan HTTP " + response.status + ".");
    }

    const body = await readPage(response);
    if (html) {
      // AVTUB listing links live inside post cards. Ignore site navigation.
      const listing = source === "avtub"
        ? Array.from(body.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/gi), (match) => match[0]).join("\n")
        : body;
      const items = extractImportedLinks(source, listing);
      return { items, hasMore: items.length > 0 };
    }

    const { rows, totalPages } = recordsFromJson(source, body);
    const pages = totalPages || Number(response.headers.get("x-wp-totalpages")) || 0;
    return { items: itemsFromRecords(source, rows), hasMore: rows.length > 0 && (!pages || page < pages) };
  } catch (err) {
    if (err instanceof ImportLinkError) throw err;
    if (err instanceof SyntaxError) throw new ImportLinkError("Format daftar video dari " + label + " tidak terbaca.");
    throw new ImportLinkError("Gagal mengambil daftar link dari " + label + ".");
  }
}
