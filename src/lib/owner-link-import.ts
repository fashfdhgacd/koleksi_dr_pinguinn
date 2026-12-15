import { cloneBlockReason } from "./bot/clone-link.ts";

export const LINK_IMPORT_SOURCES = {
  eporner: { label: "Eporner", origin: "https://www.eporner.com" },
  avtub: { label: "AVTUB", origin: "https://avtub.wiki" },
  pornhub: { label: "Pornhub", origin: "https://www.pornhub.com" },
  xvideos: { label: "Xvideos", origin: "https://www.xvideos.com" },
} as const;

export type LinkImportSource = keyof typeof LINK_IMPORT_SOURCES;
export type ImportedLink = { key: string; url: string };

export function isLinkImportSource(value: unknown): value is LinkImportSource {
  return typeof value === "string" && Object.hasOwn(LINK_IMPORT_SOURCES, value);
}

export function isLinkImportOrigin(source: LinkImportSource, url: URL): boolean {
  const host = new URL(LINK_IMPORT_SOURCES[source].origin).hostname.replace(/^www\./, "");
  return url.protocol === "https:" && url.hostname.replace(/^www\./, "") === host
    && !url.username && !url.password && !url.port;
}

export function normalizeImportedLink(source: LinkImportSource, raw: unknown, title = ""): ImportedLink | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  const origin = LINK_IMPORT_SOURCES[source].origin;
  let url: URL;
  let path: string;
  try {
    url = new URL(raw.trim().replace(/&(?:amp|#38|#x26);/gi, "&"), origin);
    if (url.protocol === "http:") url.protocol = "https:";
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (!isLinkImportOrigin(source, url) || cloneBlockReason((title + " " + path).normalize("NFKC").replace(/[-_]+/g, " "))) return null;

  let id: string;
  const canonical = new URL(origin);
  canonical.pathname = url.pathname;
  switch (source) {
    case "eporner": {
      const match = /^\/(?:hd-porn\/|video-)([a-z0-9]{6,64})(?:\/|$)/i.exec(path);
      if (!match) return null;
      id = match[1];
      break;
    }
    case "pornhub": {
      const viewkey = url.searchParams.get("viewkey") || "";
      if (path !== "/view_video.php" || !/^[a-z0-9]{6,64}$/i.test(viewkey)) return null;
      id = viewkey;
      canonical.searchParams.set("viewkey", viewkey);
      break;
    }
    case "xvideos": {
      const match = /^\/video(?:\.[a-z0-9]{4,64}|\d{4,20})(?:\/|$)/i.exec(path);
      if (!match) return null;
      id = match[0].replace(/\/$/, "");
      break;
    }
    case "avtub": {
      if (!/^\/[\p{L}\p{N}][\p{L}\p{N}_/-]*(?:\.html)?\/?$/u.test(path)) return null;
      if (/^\/(?:page|category|tag|search|feed|wp-[^/]+|about|contact|privacy(?:-policy)?|dmca|disclaimer|terms)(?:\/|$)/i.test(path)) return null;
      id = path.replace(/\/$/, "");
      break;
    }
  }

  return { key: source + ":" + id, url: canonical.href };
}

/** Copy-pasted URLs or anchor links from a public listing. */
export function extractImportedLinks(source: LinkImportSource, input: string, limit = Infinity): ImportedLink[] {
  const items = new Map<string, ImportedLink>();
  const pattern = /(?:<a\b[^>]*?\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')|https?:\/\/[^\s<>"']+)/gi;
  for (const match of input.matchAll(pattern)) {
    const raw = (match[1] ?? match[2] ?? match[0]).replace(/[),.;]+$/, "");
    const item = normalizeImportedLink(source, raw);
    if (item && !items.has(item.key)) items.set(item.key, item);
    if (items.size >= limit) break;
  }
  return [...items.values()];
}
