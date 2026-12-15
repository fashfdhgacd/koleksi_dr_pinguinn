import { cloneBlockReason } from "./bot/clone-link.ts";
import { LULU_DOMAINS } from "./catalog/drp-hosts.js";

export const LINK_IMPORT_SOURCES = {
  eporner: { label: "Eporner", origin: "https://www.eporner.com" },
  avtub: { label: "AVTUB", origin: "https://avtub.wiki" },
  pornhub: { label: "Pornhub", origin: "https://www.pornhub.com" },
  xvideos: { label: "Xvideos", origin: "https://www.xvideos.com" },
} as const;

export type LinkImportSource = keyof typeof LINK_IMPORT_SOURCES;
export type ImportedLink = { key: string; url: string };

const streamtapeHosts = ["streamtape.com", "streamta.pe", "strcloud.in", "streamtape.to"];
const streamwishHosts = ["streamwish.to", "streamwish.com", "embedwish.com", "playerwish.com", "uqloads.xyz", "hlswish.com"];

export const LINK_UPLOAD_TARGETS = {
  byse: {
    label: "Byse",
    autoSource: null,
    hosts: [
      "dood.la", "dood.li", "dood.to", "ds2play.com", "d000d.com", "vide0.net", "do7go.com",
      "mixdrop.co", "mixdrop.ag", "mixdrop.to", "mxdrop.to", "mixdrop.club",
      "pixeldrain.com", "pixeldrain.net", ...streamtapeHosts, ...streamwishHosts,
      "veev.to", "kinoger.pw", "poophq.com", "doods.to", "vidara.to", "vidara.so",
      "vidmoly.me", "vidmoly.net", "vidmoly.to", "vidmoly.biz", "vidsonic.net", "voe.sx",
    ],
    summary: "DoodStream, MixDrop, PixelDrain, Streamtape, StreamWish, Veev, Vidara, VidMoly, Vidsonic, dan VOE.",
  },
  vidara: {
    label: "Vidara",
    autoSource: null,
    hosts: ["drive.google.com", ...streamtapeHosts, ...LULU_DOMAINS],
    summary: "File video langsung, Google Drive publik, Streamtape, dan LuluStream.",
  },
  lulu: {
    label: "LuluStream",
    autoSource: "xvideos",
    hosts: ["youtube.com", "youtu.be", "xvideos.com", "xhamster.com", ...streamwishHosts, ...streamtapeHosts, "vidhidepro.com"],
    summary: "YouTube, Xvideos, Xhamster, StreamWish, Streamtape, dan VidHidePro.",
  },
} as const;

export type LinkUploadTarget = keyof typeof LINK_UPLOAD_TARGETS;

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
  const items = new Map<string, ImportedLink>();
  const pattern = /<a\s([^>]+)>([^]*?)<\/a\s*>|https?:\/\/[^\s<>"']+/gi;
  const markup = input.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  for (const match of markup.matchAll(pattern)) {
    const attributes = match[1] || "";
    const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"']+))/i.exec(attributes);
    const title = /(?:^|\s)(?:title|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
    const raw = match[1] ? href?.[1] ?? href?.[2] ?? href?.[3] : match[0].replace(/[),.;]+$/, "");
    const caption = [title?.[1] ?? title?.[2], match[2]?.replace(/<[^>]+>/g, " ")].filter(Boolean).join(" ");
    const item = normalize(raw, caption);
    if (item && !items.has(item.key)) items.set(item.key, item);
    if (items.size >= limit) break;
  }
  return [...items.values()];
}

/** Copy-pasted URLs or anchor links from a public listing. */
export function extractImportedLinks(source: LinkImportSource, input: string, limit = Infinity): ImportedLink[] {
  return linksFromPaste(input, (raw, caption) => normalizeImportedLink(source, raw, caption), limit);
}

function normalizeUploadLink(target: LinkUploadTarget, raw: unknown, caption: string): ImportedLink | null {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  let url: URL;
  let path: string;
  try {
    const base = target === "lulu" ? LINK_IMPORT_SOURCES.xvideos.origin : undefined;
    if (base && !/^(?:https?:\/\/|\/)/i.test(raw.trim())) return null;
    url = new URL(decodeLinkText(raw).trim(), base);
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port || path === "/") return null;

  const host = url.hostname;
  if (target === "lulu" && (host === "xvideos.com" || host === "www.xvideos.com")) {
    return normalizeImportedLink("xvideos", url.href, caption);
  }
  const direct = target === "vidara" && /\.(?:mp4|mkv|webm|mov|avi)$/i.test(path);
  const supportedHost = LINK_UPLOAD_TARGETS[target].hosts.some((domain) => host === domain || host.endsWith("." + domain));
  if (!direct && !supportedHost) return null;
  if (host === "drive.google.com" && !/^\/file\/d\/[a-z0-9_-]+(?:\/|$)/i.test(path) &&
      !(["/open", "/uc"].includes(path) && url.searchParams.has("id"))) return null;
  if (cloneBlockReason((decodeLinkText(caption) + " " + path).normalize("NFKC").replace(/[-_]+/g, " "))) return null;

  url.hash = "";
  return { key: url.href, url: url.href };
}

export function extractUploadLinks(target: LinkUploadTarget, input: string, limit = Infinity): ImportedLink[] {
  return linksFromPaste(input, (raw, caption) => normalizeUploadLink(target, raw, caption), limit);
}
