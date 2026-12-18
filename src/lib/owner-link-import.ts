import { classifyCloneLink, cloneBlockReason, cloneSourceKey } from "./bot/clone-link.ts";

export const LINK_IMPORT_SOURCES = {
  eporner: { label: "Eporner", origin: "https://www.eporner.com" },
  avtub: { label: "AVTUB", origin: "https://avtub.wiki" },
  pornhub: { label: "Pornhub", origin: "https://www.pornhub.com" },
  xvideos: { label: "Xvideos", origin: "https://www.xvideos.com" },
} as const;

export type LinkImportSource = keyof typeof LINK_IMPORT_SOURCES;
export type ImportedLink = { key: string; url: string };

export type LinkUploadTarget = "byse" | "vidara" | "lulu";
export const PUBLIC_UPLOAD_SOURCE_LABELS = {
  bluesky: "Post publik Bluesky",
  lemmy: "Post publik Lemmy",
} as const;
export type PublicUploadSource = keyof typeof PUBLIC_UPLOAD_SOURCE_LABELS;
export type UploadDiscoverySource = PublicUploadSource | "xvideos";
type ListedUploadHost = {
  label: string;
  domains: readonly string[];
  status?: "Berfungsi" | "Tidak diketahui" | "Mati";
};
type UploadTarget = {
  label: string;
  autoSources: readonly UploadDiscoverySource[];
  directExtensions?: readonly string[];
  hosts: readonly ListedUploadHost[];
};

export const LINK_UPLOAD_TARGETS: Record<LinkUploadTarget, UploadTarget> = {
  byse: {
    label: "Byse",
    autoSources: ["bluesky", "lemmy"],
    hosts: [
      { label: "DoodStream", domains: ["dood.la", "dood.li", "dood.to", "ds2play.com", "d000d.com", "vide0.net", "do7go.com"], status: "Berfungsi" },
      { label: "MixDrop", domains: ["mixdrop.co", "mixdrop.ag", "mixdrop.to", "mxdrop.to", "mixdrop.club"], status: "Berfungsi" },
      { label: "PixelDrain", domains: ["pixeldrain.com", "pixeldrain.net"], status: "Berfungsi" },
      { label: "Streamtape", domains: ["streamtape.com", "streamta.pe", "strcloud.in", "streamtape.to"], status: "Berfungsi" },
      { label: "StreamWish", domains: ["streamwish.to", "streamwish.com", "embedwish.com", "playerwish.com", "uqloads.xyz", "hlswish.com"], status: "Berfungsi" },
      { label: "Veev", domains: ["veev.to", "kinoger.pw", "poophq.com", "doods.to"], status: "Berfungsi" },
      { label: "Vidara", domains: ["vidara.to", "vidara.so"], status: "Berfungsi" },
      { label: "VidMoly", domains: ["vidmoly.me", "vidmoly.net", "vidmoly.to", "vidmoly.biz"], status: "Berfungsi" },
      { label: "Vidsonic", domains: ["vidsonic.net"], status: "Berfungsi" },
      { label: "VOE", domains: ["voe.sx"], status: "Berfungsi" },
      { label: "Gupload", domains: ["gupload.xyz"], status: "Tidak diketahui" },
      { label: "LuluVdo", domains: ["luluvdo.com", "luluvdoo.com", "luluvid.com"], status: "Mati" },
      { label: "VidHide", domains: ["filelions.to", "vidhideplus.com", "dhtpre.com", "moflix-stream.click"], status: "Mati" },
    ],
  },
  vidara: {
    label: "Vidara",
    autoSources: ["bluesky", "lemmy"],
    directExtensions: ["mp4", "mkv", "webm", "mov", "avi"],
    hosts: [
      { label: "Google Drive publik", domains: ["drive.google.com"] },
      { label: "Streamtape", domains: ["streamtape.com"] },
      { label: "LuluStream", domains: ["lulustream.com"] },
    ],
  },
  lulu: {
    label: "LuluStream",
    autoSources: ["xvideos", "bluesky", "lemmy"],
    hosts: [
      { label: "YouTube", domains: ["youtube.com"] },
      { label: "Xvideos", domains: ["xvideos.com"] },
      { label: "Xhamster", domains: ["xhamster.com"] },
      { label: "StreamWish", domains: ["streamwish.com"] },
      { label: "Streamtape", domains: ["streamtape.com"] },
      { label: "VidHidePro", domains: ["vidhidepro.com"] },
    ],
  },
};

export function isLinkUploadTarget(value: unknown): value is LinkUploadTarget {
  return typeof value === "string" && Object.hasOwn(LINK_UPLOAD_TARGETS, value);
}

export function isPublicUploadSource(value: unknown): value is PublicUploadSource {
  return typeof value === "string" && Object.hasOwn(PUBLIC_UPLOAD_SOURCE_LABELS, value);
}

function isActiveUploadHost(host: ListedUploadHost): boolean {
  return !host.status || host.status === "Berfungsi";
}

export function uploadSearchDomains(target: LinkUploadTarget): string[] {
  const hosts = LINK_UPLOAD_TARGETS[target].hosts.filter(isActiveUploadHost);
  return hosts.flatMap((host) => host.domains.slice(0, 1))
    .concat(hosts.flatMap((host) => host.domains.slice(1)));
}

/** Xvideos language mirrors that list the same videos with the same /video.<id>/ paths. */
export const XVIDEOS_MIRROR_HOSTS: ReadonlySet<string> = new Set(["www.xvideos.es", "www.xv-ru.com"]);

export function isLinkImportSource(value: unknown): value is LinkImportSource {
  return typeof value === "string" && Object.hasOwn(LINK_IMPORT_SOURCES, value);
}

export function isLinkImportOrigin(source: LinkImportSource, url: URL): boolean {
  const host = new URL(LINK_IMPORT_SOURCES[source].origin).hostname.replace(/^www\./, "");
  return url.protocol === "https:" && url.hostname.replace(/^www\./, "") === host
    && !url.username && !url.password && !url.port;
}

function decodeLinkText(value: string): string {
  return value
    .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (entity, hex, decimal) => {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ");
}

export function normalizeImportedLink(source: LinkImportSource, raw: unknown, title = ""): ImportedLink | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  const origin = LINK_IMPORT_SOURCES[source].origin;
  let url: URL;
  let path: string;
  try {
    url = new URL(decodeLinkText(raw).trim(), origin);
    if (url.protocol === "http:") url.protocol = "https:";
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (source === "xvideos" && url.protocol === "https:" && XVIDEOS_MIRROR_HOSTS.has(url.hostname) && !url.username && !url.password && !url.port) {
    // Mirror listings (for example www.xvideos.es) use the same video paths.
    url.hostname = "www.xvideos.com";
  }
  if (!isLinkImportOrigin(source, url) || cloneBlockReason((decodeLinkText(title) + " " + path).normalize("NFKC").replace(/[-_]+/g, " "))) return null;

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
      // Listing links may carry player/thumb segments: /video.<id>/60969756/0/<slug>.
      // The normal video page URL is /video.<id>/<slug>.
      const full = /^(\/video\.[a-z0-9]{4,64})\/(?:\d{1,20}|THUMBNUM)\/(?:\d{1,20}|THUMBNUM)\/([^/]+)\/?$/i.exec(path);
      if (full) canonical.pathname = full[1] + "/" + full[2];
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

function linksFromPaste(input: string, normalize: (raw: unknown, caption: string) => ImportedLink | null, limit: number): ImportedLink[] {
  if (limit <= 0) return [];
  const items = new Map<string, ImportedLink>();
  const pattern = /<a\s([^>]+)>([^]*?)<\/a\s*>|<(?:iframe|video|source)\s([^>]+)>|https?:\/\/[^\s<>"']+/gi;
  const markup = input.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  for (const match of markup.matchAll(pattern)) {
    const attributes = match[1] || match[3] || "";
    const hrefs = attributes.matchAll(/(?:^|\s)(?:href|src|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"']+))/gi);
    const title = /(?:^|\s)(?:title|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
    const urls = attributes ? Array.from(hrefs, (href) => href[1] ?? href[2] ?? href[3]) : [match[0].replace(/[),.;]+$/, "")];
    const caption = [title?.[1] ?? title?.[2], match[2]?.replace(/<[^>]+>/g, " ")].filter(Boolean).join(" ");
    for (const raw of urls) {
      const item = normalize(raw, caption);
      if (item && !items.has(item.key)) items.set(item.key, item);
      if (items.size >= limit) return [...items.values()];
    }
  }
  return [...items.values()];
}

/** Copy-pasted URLs or anchor links from a public listing. */
export function extractImportedLinks(source: LinkImportSource, input: string, limit = Infinity): ImportedLink[] {
  return linksFromPaste(input, (raw, caption) => normalizeImportedLink(source, raw, caption), limit);
}

export function normalizeUploadLink(target: LinkUploadTarget, raw: unknown, caption = ""): ImportedLink | null {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  let url: URL;
  let path: string;
  try {
    const input = decodeLinkText(raw).trim();
    const base = target === "lulu" && /^\/video(?:\.|\d)/i.test(input) ? LINK_IMPORT_SOURCES.xvideos.origin : undefined;
    url = new URL(input.startsWith("//") ? "https:" + input : input, base);
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port || path === "/") return null;

  const host = url.hostname.replace(/^www\./, "");
  const settings = LINK_UPLOAD_TARGETS[target];
  const matchedHost = host === "youtu.be" ? "youtube.com" : host;
  const supportedHost = settings.hosts.find((entry) => entry.domains.includes(matchedHost));
  const direct = settings.directExtensions?.some((extension) => path.toLowerCase().endsWith("." + extension));
  if (!direct && (!supportedHost || !isActiveUploadHost(supportedHost))) return null;
  if (cloneBlockReason((decodeLinkText(caption) + " " + path).normalize("NFKC").replace(/[-_]+/g, " "))) return null;

  if (matchedHost === "youtube.com" && target === "lulu") {
    const id = path === "/watch" && host === "youtube.com"
      ? url.searchParams.get("v")
      : (host === "youtu.be" ? /^\/([\w-]+)\/?$/ : /^\/(?:shorts|live|embed)\/([\w-]+)\/?$/).exec(path)?.[1];
    if (!id || !/^[a-z0-9_-]{11}$/i.test(id)) return null;
    return { key: "youtube:" + id, url: "https://www.youtube.com/watch?v=" + id };
  }
  if (target === "lulu" && host === "xvideos.com") {
    return normalizeImportedLink("xvideos", url.href, caption);
  }
  if (host === "drive.google.com" && !/^\/file\/d\/[a-z0-9_-]+(?:\/|$)/i.test(path) &&
      !(["/open", "/uc"].includes(path) && url.searchParams.has("id"))) return null;
  const clone = classifyCloneLink(url.href);
  if (host === "xhamster.com" && clone.kind !== "xhamster") return null;

  url.hash = "";
  return { key: clone.kind && clone.code ? cloneSourceKey(clone.kind, clone.code) : url.href, url: url.href };
}

export function extractUploadLinks(target: LinkUploadTarget, input: string, limit = Infinity): ImportedLink[] {
  return linksFromPaste(input, (raw, caption) => normalizeUploadLink(target, raw, caption), limit);
}
