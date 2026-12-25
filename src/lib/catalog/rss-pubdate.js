/**
 * RSS <pubDate> helpers. Publication time = the real catalog timestamp of the upload
 * (`updated_at`, written when the video entered the catalog), falling back to the catalog day
 * (`published`, midnight UTC) and then to the sitemap lastmod day. Nothing is invented: an item
 * without any real date gets no <pubDate>.
 */

/** @param {unknown} raw @returns {number | undefined} epoch ms */
export function toEpochMs(raw) {
  if (raw == null || raw === "") return undefined;
  let ms;
  if (typeof raw === "number") ms = raw < 1e12 ? raw * 1000 : raw;
  else if (typeof raw === "string") {
    const s = raw.trim();
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      ms = n < 1e12 ? n * 1000 : n;
    } else if (/^\d{4}-\d\d-\d\d$/.test(s)) ms = Date.parse(`${s}T00:00:00Z`);
    else if (/^\d{4}-\d\d-\d\dT/.test(s)) ms = Date.parse(s);
    else return undefined;
  } else return undefined;
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

/**
 * @param {{ publishedAt?: unknown, published?: unknown, lastmod?: unknown }} entry
 * @param {number} [now]
 * @returns {number | undefined}
 */
export function rssPubMs(entry, now = Date.now()) {
  for (const raw of [entry?.publishedAt, entry?.published, entry?.lastmod]) {
    const ms = toEpochMs(raw);
    // A future timestamp is not a real publication time; try the next candidate.
    if (ms !== undefined && ms <= now) return ms;
  }
  return undefined;
}

/** RFC 2822 / RFC 822 date in GMT, e.g. "Thu, 24 Dec 2026 09:44:55 GMT". */
export function rfc822(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toUTCString().replace(/UTC$/, "GMT");
}
