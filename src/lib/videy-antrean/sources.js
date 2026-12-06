/** @ts-nocheck */
/**
 * Parsers for non-Telegram free sources (Bluesky public AppView, Reddit public search JSON).
 * Pure: no network, no "@/" imports. The collector fetches; these only read the JSON.
 * @ts-nocheck
 */
import { linksWithCaptions, cleanCaption, isUsableTitle } from "./core.js";

/**
 * @param {unknown} json
 * @param {string[]} [wrapperHosts]
 * @returns {{items: {id: string, caption: string, channel: string, at: number, source: string}[], cursor: string, newest: number}}
 */
export function parseBskySearch(json, wrapperHosts = []) {
  const root = /** @type {{posts?: unknown[], cursor?: string}} */ (json && typeof json === "object" ? json : {});
  const posts = Array.isArray(root.posts) ? root.posts : [];
  /** @type {{id: string, caption: string, channel: string, at: number, source: string}[]} */
  const items = [];
  const seen = new Set();
  let newest = 0;
  for (const p of posts) {
    const rec = p && typeof p === "object" ? p : {};
    const record = rec.record && typeof rec.record === "object" ? rec.record : {};
    const text = String(record.text || "");
    const handle = String((rec.author && rec.author.handle) || "unknown").replace(/^@/, "").slice(0, 40);
    const at = Date.parse(String(record.createdAt || rec.indexedAt || "")) || 0;
    if (at > newest) newest = at;
    const extra = [];
    const embed = rec.embed || record.embed || {};
    if (embed.external && embed.external.uri) extra.push(String(embed.external.uri));
    if (embed.record && embed.record.uri) extra.push(String(embed.record.uri));
    const blob = [text, ...extra].join("\n");
    const cap = isUsableTitle(cleanCaption(text)) ? cleanCaption(text) : "";
    for (const l of linksWithCaptions(blob, wrapperHosts)) {
      if (seen.has(l.id.toLowerCase())) continue;
      seen.add(l.id.toLowerCase());
      items.push({ id: l.id, caption: cap || l.caption, channel: `bsky/${handle}`, at, source: "bsky" });
    }
  }
  const cursor = String(root.cursor || "");
  return { items, cursor, newest };
}

/**
 * @param {unknown} json
 * @param {string[]} [wrapperHosts]
 * @returns {{items: {id: string, caption: string, channel: string, at: number, source: string}[]}}
 */
export function parseRedditListing(json, wrapperHosts = []) {
  const root = /** @type {{data?: {children?: unknown[]}}} */ (json && typeof json === "object" ? json : {});
  const children = Array.isArray(root.data?.children) ? root.data.children : [];
  /** @type {{id: string, caption: string, channel: string, at: number, source: string}[]} */
  const items = [];
  const seen = new Set();
  for (const c of children) {
    const d = c && c.data && typeof c.data === "object" ? c.data : {};
    const title = String(d.title || "");
    const body = String(d.selftext || "");
    const url = String(d.url || "");
    const sub = String(d.subreddit || "unknown").slice(0, 40);
    const at = Math.max(0, Math.floor(Number(d.created_utc) || 0) * 1000);
    const cap = isUsableTitle(cleanCaption(title)) ? cleanCaption(title) : cleanCaption(body);
    const blob = [title, body, url].join("\n");
    for (const l of linksWithCaptions(blob, wrapperHosts)) {
      if (seen.has(l.id.toLowerCase())) continue;
      seen.add(l.id.toLowerCase());
      items.push({ id: l.id, caption: cap || l.caption, channel: `reddit/${sub}`, at, source: "reddit" });
    }
  }
  return { items };
}
