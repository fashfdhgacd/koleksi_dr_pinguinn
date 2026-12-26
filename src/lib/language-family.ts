import { langSwitchForPath } from "./catalog/en-landing.ts";
import { decodePublicPath, localizedPath } from "./public-locale.ts";

export function languageFamily(href: string) {
  const url = new URL(href, "https://local.invalid");
  const { path } = decodePublicPath(url.pathname);
  const suffix = url.search + url.hash;
  // Programmatic Duration & Monthly Best-Of hubs (/ms <-> /en)
  if (path === "/durasi/panjang" || path === "/en/duration/long-videos") {
    return { ms: "/ms/durasi/panjang" + suffix, id: "/ms/durasi/panjang" + suffix, en: "/en/duration/long-videos" + suffix };
  }
  if (path === "/durasi/ringkas" || path === "/en/duration/short-clips") {
    return { ms: "/ms/durasi/ringkas" + suffix, id: "/ms/durasi/ringkas" + suffix, en: "/en/duration/short-clips" + suffix };
  }
  const monthMatch = /^\/(?:terbaik|en\/best)\/(\d{4}-\d{2})$/.exec(path);
  if (monthMatch) {
    const ym = monthMatch[1]!;
    return { ms: `/ms/terbaik/${ym}${suffix}`, id: `/ms/terbaik/${ym}${suffix}`, en: `/en/best/${ym}${suffix}` };
  }
  const landing = /^\/(en|cari|genre)(?:\/|$)/.test(path);
  const pair = landing ? langSwitchForPath(path) : null;
  const page = path.match(/\/halaman\/([1-9]\d*)$/)?.[0] ?? "";
  if (path.startsWith("/en/") && pair && /^\/(cari|genre)\/?$/.test(pair.idHref)) {
    return { ms: localizedPath(path, "ms") + suffix, id: localizedPath(path, "id") + suffix, en: path + suffix };
  }
  const base = path.startsWith("/en") && pair ? pair.idHref + (pair.idHref.split("/").length > 2 ? page : "") : path;
  // Never emit /en/cari/<slug>: that is just the Indonesian landing with an /en prefix,
  // and it competed in the sitemap with the real /en/<keyword> pages.
  const english = path.startsWith("/en") ? path :
    pair ? pair.enHref + (pair.enHref !== "/en" ? page : "") : localizedPath(base, "en");
  return { ms: localizedPath(base, "ms") + suffix, id: localizedPath(base, "id") + suffix, en: english + suffix };
}
