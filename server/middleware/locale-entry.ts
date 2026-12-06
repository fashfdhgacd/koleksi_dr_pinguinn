/** Explicit locale URLs always win. Only the bare entry point consults the visitor's preference. */
export default function localeEntry(event: { url: URL; req: { method: string; headers: Headers } }, next: () => unknown) {
  if (event.url.pathname !== "/" || !["GET", "HEAD"].includes(event.req.method)) return next();
  const language = /(?:^|;\s*)dp_lang=(id|en|ms)(?:;|$)/.exec(event.req.headers.get("cookie") || "")?.[1];
  // Default and Malay preference: permanent redirect so Google consolidates / onto /ms.
  // id/en stay 302 — they follow a personal cookie and must not be cached as the public homepage.
  if (language === "id" || language === "en") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: (language === "id" ? "/id" : "/en/home") + event.url.search,
        "Cache-Control": "private, no-store",
        Vary: "Cookie",
      },
    });
  }
  return new Response(null, {
    status: 301,
    headers: {
      Location: "/ms" + event.url.search,
      "Cache-Control": "public, max-age=3600",
      Vary: "Cookie",
    },
  });
}
