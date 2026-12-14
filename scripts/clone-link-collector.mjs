import {
  CLONE_COLLECTOR_AUDIENCE,
  CLONE_DISCOVERY_LIMIT,
  normalizeCloneCandidate,
  parseCloneInput,
} from "../src/lib/bot/clone-link.ts";
import { VIDEY_ANTREAN } from "../src/lib/videy-antrean/config.js";
import { parseTelegramPage } from "../src/lib/videy-antrean/core.js";

const OWNER_TOOLS = "https://koleksidrpinguin.com/api/owner-tools";
const BLUESKY_DOMAINS = [
  "vidara.to",
  "vidara.sx",
  "byse.sx",
  "bysejikuar.com",
  "bysebuho.com",
  "byseqekaho.com",
  "doodstream.com",
  "playmogo.com",
  "my3cloud.com",
];

const SOURCES = [
  ...VIDEY_ANTREAN.channels.map(({ name }) => ({
    id: `telegram/${name}`,
    url: `https://t.me/s/${name}`,
    parse: async (response) => parseTelegramPage(await response.text()).map(({ channel, post, at, text }) => ({
      sourceUrl: `https://t.me/${channel}/${post}`,
      at,
      text,
    })),
  })),
  ...BLUESKY_DOMAINS.map((domain) => {
    const url = new URL("https://api.bsky.app/xrpc/app.bsky.feed.searchPosts");
    url.search = new URLSearchParams({ q: domain, sort: "latest", limit: "50" }).toString();
    return {
      id: `bluesky/${domain}`,
      url: url.href,
      parse: async (response) => parseBluesky(await response.json()),
    };
  }),
];

function parseBluesky(data) {
  if (!Array.isArray(data?.posts)) throw new Error("Invalid Bluesky response");
  const posts = [];
  for (const post of data.posts) {
    const path = /^at:\/\/(did:[a-z]+:[\w.:%-]+)\/app\.bsky\.feed\.post\/([\w-]+)$/.exec(post?.uri || "");
    if (!path) continue;
    const text = typeof post.record?.text === "string" ? post.record.text : "";
    const facets = Array.isArray(post.record?.facets) ? post.record.facets : [];
    const links = facets.flatMap((facet) => Array.isArray(facet?.features) ? facet.features.map((feature) => feature?.uri) : []);
    links.push(post.embed?.external?.uri, post.record?.embed?.external?.uri);
    posts.push({
      text,
      links: links.filter((link) => typeof link === "string"),
      sourceUrl: `https://bsky.app/profile/${path[1]}/post/${path[2]}`,
      at: Date.parse(post.record?.createdAt) || Date.parse(post.indexedAt) || 0,
    });
  }
  return posts;
}

async function scan(source, fetchImpl) {
  try {
    const response = await fetchImpl(source.url, {
      headers: { "user-agent": "koleksidrpinguin-clone-collector/1" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return { id: source.id, error: `HTTP ${response.status}`, hits: [] };
    const hits = [];
    for (const post of await source.parse(response)) {
      const { links } = parseCloneInput([post.text, ...(post.links || [])].join("\n"));
      const title = post.text.replace(/https?:\/\/[^\s<>"']+/gi, " ");
      for (const url of links) {
        const candidate = normalizeCloneCandidate({ url, title, sourceUrl: post.sourceUrl });
        if (candidate) hits.push({ at: post.at, candidate });
      }
    }
    return { id: source.id, error: "", hits };
  } catch {
    return { id: source.id, error: "Sumber tidak terbaca", hits: [] };
  }
}

export async function collectCloneLinks(fetchImpl = fetch) {
  const results = await Promise.all(SOURCES.map((source) => scan(source, fetchImpl)));
  const ordered = results.flatMap((result) => result.hits).sort((a, b) => b.at - a.at);
  const items = new Map();
  for (const { candidate } of ordered) {
    if (!items.has(candidate.key)) items.set(candidate.key, candidate);
    if (items.size === CLONE_DISCOVERY_LIMIT) break;
  }
  return {
    items: [...items.values()],
    sources: results.map(({ id, error, hits }) => ({ id, error, count: hits.length })),
  };
}

async function queue(items) {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: requestUrl, ACTIONS_ID_TOKEN_REQUEST_TOKEN: requestToken } = process.env;
  if (!requestUrl || !requestToken) throw new Error("Identitas GitHub Actions tidak tersedia.");
  const tokenUrl = new URL(requestUrl);
  tokenUrl.searchParams.set("audience", CLONE_COLLECTOR_AUDIENCE);
  const tokenResponse = await fetch(tokenUrl, {
    headers: { authorization: `Bearer ${requestToken}` },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!tokenResponse.ok) throw new Error(`Permintaan identitas gagal (HTTP ${tokenResponse.status}).`);
  const { value } = await tokenResponse.json();
  if (typeof value !== "string" || !value) throw new Error("Identitas GitHub Actions kosong.");

  const response = await fetch(OWNER_TOOLS, {
    method: "POST",
    headers: { authorization: `Bearer ${value}`, "content-type": "application/json" },
    body: JSON.stringify({ action: "clone-collect", items }),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Gagal mengirim temuan (HTTP ${response.status}).`);
  const result = await response.json();
  if (!result.ok || !Number.isInteger(result.added)) throw new Error("Respons antrean tidak valid.");
  console.log(`${result.added} link baru masuk ke Temuan bot.`);
}

async function main() {
  const { items, sources } = await collectCloneLinks();
  for (const { id, count, error } of sources) {
    console.log(`${id} — ${error || `${count} link cocok`}`);
  }
  if (sources.every((source) => source.error)) throw new Error("Semua sumber gagal dibaca.");
  console.log(`${items.length} temuan unik dari semua sumber.`);
  if (process.env.CLONE_DRY_RUN === "false" && items.length) await queue(items);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof SyntaxError ? "Respons JSON tidak valid." : error.message);
    process.exitCode = 1;
  });
}
