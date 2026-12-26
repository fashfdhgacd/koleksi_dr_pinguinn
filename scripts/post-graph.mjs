#!/usr/bin/env node
/**
 * graph.org auto-poster (GitHub Actions, .github/workflows/post-graph.yml, 3x/day).
 *
 * One run = ONE new public graph.org page alternating Malay (/ms) and English (/en) — 100% foreign
 * traffic focus. Lists 8-12 safe, descriptive-title videos from the LIVE sitemap, drops any dead
 * watch URLs, links verified live hubs (including /ms/durasi/panjang, /ms/terbaik/2026-12,
 * /en/duration/long-videos, /en/best/2026-12), and tags links with utm_source=graph.
 *
 * No account or secret needed: creates an anonymous Graph.org author token per run via
 * https://api.graph.org/createAccount and publishes via /createPage.
 * State: data/graph-posted.json ([skip ci]).
 *
 *   node scripts/post-graph.mjs --dry-run   build and print the page, post nothing
 *   node scripts/post-graph.mjs             post and verify live HTTP 200
 */
import { MIN_ITEMS } from "./lib/paste-roundup-lib.mjs";
import {
  AUTHOR_NAME,
  GRAPH_API,
  buildGraphPage,
  contentLooksSafe,
  emptyState,
  nextGraphLane,
  normalizeState,
  pickRoundup,
  recordPost,
} from "./lib/graph-post-lib.mjs";
import { dropDeadLinks, liveHubs, loadCatalog, readJson, saveState, watchPage } from "./lib/paste-runtime.mjs";

const API = process.env.GRAPH_API || GRAPH_API;
const STATE = process.env.GRAPH_STATE_FILE
  ? new URL(`file://${process.env.GRAPH_STATE_FILE}`)
  : new URL("../data/graph-posted.json", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const UA = "Mozilla/5.0 (compatible; koleksi-graph-post/1.0; +https://koleksidrpinguin.com)";

async function apiCall(method, params) {
  const res = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok || !data?.result) {
    throw new Error(`graph ${method} gagal (HTTP ${res.status}): ${JSON.stringify(data).slice(0, 260)}`);
  }
  return data.result;
}

async function verifyLive(url) {
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA } });
      const html = await r.text();
      const links = (html.match(/koleksidrpinguin\.com[^"'\s<]*utm_source=graph/g) || []).length;
      console.log(`Cek halaman: ${url} HTTP ${r.status} · link koleksidrpinguin (utm_source=graph) ${links}`);
      if (r.status === 200 && links > 0) return true;
    } catch (e) {
      console.warn(`Cek halaman percobaan ${i} gagal: ${e.message}`);
    }
    await new Promise((res) => setTimeout(res, 2000 * i));
  }
  return false;
}

async function main() {
  const raw = await readJson(STATE, emptyState());
  const state = normalizeState(raw);
  const laneArg = process.argv.find((a) => a.startsWith("--lane="))?.split("=")[1];
  const lane = laneArg === "en" || laneArg === "ms" ? laneArg : nextGraphLane(state);

  const catalog = await loadCatalog(UA);
  console.log(`Katalog sitemap: ${catalog.length} video · jalur: ${lane}`);

  const picked = pickRoundup(catalog, state);
  const live = await dropDeadLinks(picked.items, watchPage, UA);
  if (live.length < MIN_ITEMS) {
    console.log(`Skip: cuma ${live.length} video hidup (butuh minimal ${MIN_ITEMS}).`);
    return;
  }

  const hubs = await liveHubs(lane, UA);
  const page = buildGraphPage(live, { lane, now: new Date(), hubs, index: state.laneCursor });
  if (!contentLooksSafe(page.plainText)) {
    throw new Error("Blokir pengaman: kata terlarang lolos ke teks graph.org");
  }

  if (DRY) {
    console.log(`[DRY-RUN] graph.org (${lane}) · ${live.length} video · ${hubs.length} hub`);
    console.log("TITLE:", page.title);
    console.log(JSON.stringify(page.content, null, 2).slice(0, 1800));
    return;
  }

  const account = await apiCall("createAccount", {
    short_name: "koleksidrpinguin",
    author_name: AUTHOR_NAME,
    author_url: page.authorUrl,
  });
  const created = await apiCall("createPage", {
    access_token: account.access_token,
    title: page.title,
    author_name: AUTHOR_NAME,
    author_url: page.authorUrl,
    content: JSON.stringify(page.content),
    return_content: "false",
  });

  const url = created.url;
  console.log(`Terbit graph.org: ${url} (${lane}, ${live.length} video, ${hubs.length} hub)`);
  const ok = await verifyLive(url);
  if (!ok) throw new Error(`Halaman graph.org belum terverifikasi hidup: ${url}`);

  recordPost(state, { url, path: created.path, title: page.title, lane, ids: live.map((x) => x.id) }, live.map((x) => x.id));
  await saveState(STATE, state);
  console.log(`State tersimpan: ${state.posts.length} pos, ${Object.keys(state.lastPosted).length} video tercatat.`);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
