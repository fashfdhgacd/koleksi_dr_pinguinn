// @ts-nocheck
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
    const handle = String((rec.author && rec.author.handle) || "unknown").replace(/^@/, "").slice(0, 80);
    const displayName = String((rec.author && rec.author.displayName) || "").slice(0, 80);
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
      items.push({ id: l.id, caption: cap || l.caption, channel: `bsky/${handle}`, at, source: "bsky", handle, displayName, text });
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

/**
 * Lemmy /api/v3/search JSON (type_=All): post titles are real titles, comments carry a plain text caption.
 * @param {unknown} json
 * @param {string[]} [wrapperHosts]
 * @returns {{items: {id: string, caption: string, channel: string, at: number, source: string}[]}}
 */
export function parseLemmySearch(json, wrapperHosts = []) {
  const root = json && typeof json === "object" ? json : {};
  /** @type {{id: string, caption: string, channel: string, at: number, source: string}[]} */
  const items = [];
  const seen = new Set();
  for (const pv of Array.isArray(root.posts) ? root.posts : []) {
    const post = (pv && pv.post) || {};
    const comm = String((pv && pv.community && pv.community.name) || "unknown").slice(0, 40);
    const title = String(post.name || "");
    const blob = [title, String(post.url || ""), String(post.body || "")].join("\n");
    const at = Date.parse(String(post.published || "")) || 0;
    const cap = isUsableTitle(cleanCaption(title)) ? cleanCaption(title) : "";
    const nsfw = Boolean((pv && pv.community && pv.community.nsfw) || post.nsfw);
    for (const l of linksWithCaptions(blob, wrapperHosts)) {
      if (seen.has(l.id.toLowerCase())) continue;
      seen.add(l.id.toLowerCase());
      items.push({ id: l.id, caption: cap || l.caption, channel: `lemmy/${comm}`, at, source: "lemmy", nsfw, text: blob });
    }
  }
  for (const cv of Array.isArray(root.comments) ? root.comments : []) {
    const c = (cv && cv.comment) || {};
    const comm = String((cv && cv.community && cv.community.name) || "unknown").slice(0, 40);
    const text = String(c.content || "");
    const at = Date.parse(String(c.published || "")) || 0;
    const nsfw = Boolean((cv && cv.community && cv.community.nsfw) || (cv && cv.post && cv.post.nsfw));
    for (const l of linksWithCaptions(text, wrapperHosts)) {
      if (seen.has(l.id.toLowerCase())) continue;
      seen.add(l.id.toLowerCase());
      items.push({ id: l.id, caption: l.caption, channel: `lemmy/${comm}`, at, source: "lemmy", nsfw, text });
    }
  }
  return { items };
}

/**
 * Nostr kind-1 events (NIP-50 search relay). The note text is the caption.
 * @param {unknown[]} events
 * @param {string[]} [wrapperHosts]
 * @returns {{items: {id: string, caption: string, channel: string, at: number, source: string}[]}}
 */

/**
 * Nostr tags: t=nsfw / adult counts as an adult signal. An empty content-warning does not.
 * @param {unknown} ev
 */
function nostrMeta(ev) {
  const tags = Array.isArray(ev && ev.tags) ? ev.tags : [];
  const flat = [];
  let nsfw = false;
  for (const t of tags) {
    if (!Array.isArray(t) || !t.length) continue;
    const k = String(t[0] || "");
    const v = String(t[1] || "");
    if (k === "t" && v) {
      flat.push(v);
      if (/^(nsfw|adult|porn|porno|bokep|xxx)$/i.test(v)) nsfw = true;
    }
    if ((k === "content-warning" || k === "l") && v && /nsfw|adult|porn|bokep|xxx/i.test(v)) nsfw = true;
  }
  return { tags: flat, nsfw };
}

export function parseNostrEvents(events, wrapperHosts = []) {
  /** @type {{id: string, caption: string, channel: string, at: number, source: string}[]} */
  const items = [];
  const seen = new Set();
  for (const e of Array.isArray(events) ? events : []) {
    const ev = e && typeof e === "object" ? e : {};
    const text = String(ev.content || "");
    const at = Math.max(0, Math.floor(Number(ev.created_at) || 0) * 1000);
    const who = String(ev.pubkey || "unknown").slice(0, 8);
    const cleaned = cleanCaption(text);
    const cap = isUsableTitle(cleaned) ? cleaned : "";
    const meta = nostrMeta(ev);
    for (const l of linksWithCaptions(text, wrapperHosts)) {
      if (seen.has(l.id.toLowerCase())) continue;
      seen.add(l.id.toLowerCase());
      items.push({ id: l.id, caption: cap || l.caption, channel: `nostr/${who}`, at, source: "nostr", text, tags: meta.tags, nsfw: meta.nsfw, author: String(ev.pubkey || who) });
    }
  }
  return { items };
}


/**
 * Mastodon / Misskey-style public tag timeline or search statuses.
 * @param {unknown} json
 * @param {string[]} [wrapperHosts]
 * @returns {{items: {id: string, caption: string, channel: string, at: number, source: string}[]}}
 */
export function parseMastoStatuses(json, wrapperHosts = []) {
  const list = Array.isArray(json) ? json : json && typeof json === "object" && Array.isArray(json.statuses) ? json.statuses : [];
  /** @type {{id: string, caption: string, channel: string, at: number, source: string}[]} */
  const items = [];
  const seen = new Set();
  for (const raw of list) {
    const p = raw && typeof raw === "object" ? raw : {};
    const html = String(p.content || p.spoiler_text || "");
    const text = html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    const at = Date.parse(String(p.created_at || "")) || 0;
    const acct = String((p.account && (p.account.acct || p.account.username)) || "unknown").slice(0, 40);
    const cap = isUsableTitle(cleanCaption(text)) ? cleanCaption(text) : "";
    for (const l of linksWithCaptions(`${text}\n${html}`, wrapperHosts)) {
      if (seen.has(l.id.toLowerCase())) continue;
      seen.add(l.id.toLowerCase());
      items.push({ id: l.id, caption: cap || l.caption, channel: `masto/${acct}`, at, source: "masto" });
    }
  }
  return { items };
}

/**
 * api.nostr.wine search JSON ({ data: [kind-1 events] }).
 * @param {unknown} json
 * @param {string[]} [wrapperHosts]
 */
export function parseNostrWineSearch(json, wrapperHosts = []) {
  const data = json && typeof json === "object" && Array.isArray(json.data) ? json.data : [];
  return parseNostrEvents(data, wrapperHosts);
}
