#!/usr/bin/env node
/**
 * pastelink.net auto-poster (GitHub Actions, .github/workflows/post-pastelink.yml).
 *
 * One run = ONE new PUBLIC pastelink paste listing 8-12 videos from the LIVE sitemap, filtered
 * exactly like the justpaste.it poster (scripts/lib/paste-roundup-lib.mjs: justpaste blockReason +
 * Andini Permata + LuluStream + locked), unposted first, repeats shuffled once all were used.
 * Language lane rotates en -> ms -> id, with short lines in the other two languages.
 * Links carry ?utm_source=pastelink&utm_medium=paste&utm_campaign=organic. Plain text body
 * (option_links=show makes bare URLs clickable).
 *
 * API (https://pastelink.net/api-documentation): POST https://api.pastelink.net/create-paste,
 * form fields, api_key required (key from the API page of a free Pastelink account).
 * Env: PASTELINK_API_KEY (GitHub secret, never logged). Without it the run SKIPs cleanly.
 * State: data/pastelink-posted.json ([skip ci]).
 *
 *   node scripts/post-pastelink.mjs --dry-run   build and print the paste, post nothing
 *   node scripts/post-pastelink.mjs             post (or API dry_run when PASTELINK_API_DRY_RUN=1)
 */
import { ORIGIN } from "./lib/justpaste-post-lib.mjs";
import {
  MIN_ITEMS, buildRoundup, contentLooksSafe, emptyState, nextLane, normalizeState, pickRoundup, recordPost,
} from "./lib/paste-roundup-lib.mjs";
import { dropDeadLinks, liveHubs, loadCatalog, readJson, saveState, watchPage } from "./lib/paste-runtime.mjs";

const API = process.env.PASTELINK_API || "https://api.pastelink.net";
const SOURCE = "pastelink";
const STATE = process.env.PASTELINK_STATE_FILE ? new URL(`file://${process.env.PASTELINK_STATE_FILE}`) : new URL("../data/pastelink-posted.json", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const UA = "koleksi-pastelink-post/1.0 (+https://koleksidrpinguin.com)";

async function createPaste(key, { title, body }) {
  const fields = new URLSearchParams({
    api_key: key,
    title: title.slice(0, 160),
    body,
    option_visibility: "public",
    option_links: "show",
    option_security: "none",
  });
  if (process.env.PASTELINK_API_DRY_RUN === "1") fields.set("dry_run", "true");
  const res = await fetch(`${API}/create-paste`, {
    method: "POST",
    headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded" },
    body: fields,
  });
  const data = await res.json().catch(() => ({}));
  if (Number(data.response_code) !== 200) {
    const err = JSON.stringify(data.errors ?? data.error ?? data).split(key).join("***").slice(0, 300);
    throw new Error(`pastelink create-paste gagal (HTTP ${res.status}, response_code ${data.response_code}): ${err}`);
  }
  return data;
}

async function verifyLive(url) {
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA } });
      const html = await r.text();
      const links = (html.match(/koleksidrpinguin\.com[^"'\s<]*utm_source=pastelink/g) || []).length;
      console.log(`Cek halaman: ${url} HTTP ${r.status} · link koleksidrpinguin (utm_source=pastelink) ${links}`);
      if (r.status === 200 && links > 0) return true;
    } catch (e) {
      console.warn(`Cek halaman gagal: ${e.message}`);
    }
    await new Promise((res) => setTimeout(res, 3000 * i));
  }
  return false;
}

async function main() {
  const now = new Date();
  const key = process.env.PASTELINK_API_KEY || "";
  if (!DRY && !key) {
    console.log("SKIP: secret PASTELINK_API_KEY belum di-set di repo (Settings > Secrets and variables > Actions). Tidak posting.");
    return 0;
  }
  const state = normalizeState(await readJson(STATE, emptyState()));
  const catalog = await loadCatalog(UA);
  const lane = nextLane(state);
  const picked = pickRoundup(catalog, state);
  console.log(`Sitemap live: ${catalog.length} video · aman: ${picked.safeCount} · belum diposting tersisa: ${picked.freshLeft} · ulang: ${picked.repeated} · lane: ${lane}`);
  console.log(`Dilewati: ${JSON.stringify(picked.skipped)}`);
  const check = (it) => watchPage(it);
  let items = await dropDeadLinks(picked.items, check, UA);
  if (items.length < MIN_ITEMS) {
    const again = pickRoundup(catalog.filter((c) => !items.some((x) => x.id === c.id)), state, { max: MIN_ITEMS + 4 });
    items = [...items, ...(await dropDeadLinks(again.items, check, UA))].slice(0, picked.target);
  }
  if (items.length < MIN_ITEMS) {
    console.log(`SKIP: hanya ${items.length} video layak (minimal ${MIN_ITEMS}). Tidak posting.`);
    return 0;
  }
  const hubs = await liveHubs(lane, UA);
  const previous = state.posts.map((p) => p.url).filter(Boolean).reverse();
  const page = buildRoundup(items, { source: SOURCE, lane, format: "text", hubs, previous: previous.slice(0, 10), now });
  if (!contentLooksSafe(page.body + page.title)) throw new Error("konten memuat nama terlarang, batal");
  console.log(`Paste: ${page.title} (${items.length} video, hub: ${hubs.map((h) => h.path).join(", ") || "-"} )`);
  for (const it of items) console.log(`  ${it.id}: ${it.title}`);
  if (DRY) {
    console.log("=== DRY RUN (tidak posting) ===");
    console.log(page.body);
    return 0;
  }
  const made = await createPaste(key, page);
  if (process.env.PASTELINK_API_DRY_RUN === "1") {
    console.log(`API dry_run OK (tidak ada paste dibuat): ${JSON.stringify({ ...made, api_key: undefined }).slice(0, 300)}`);
    return 0;
  }
  const rawUrl = String(made.url || "").trim();
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : /^[a-zA-Z0-9_-]+$/.test(rawUrl) ? `https://pastelink.net/${rawUrl}` : "";
  if (!/^https:\/\/pastelink\.net\/[a-zA-Z0-9_-]+/.test(url)) throw new Error(`pastelink tidak mengembalikan URL: ${JSON.stringify(made).slice(0, 200)}`);
  recordPost(state, { at: now.toISOString(), url, title: page.title, lane, ids: items.map((x) => x.id) }, items.map((x) => x.id), now);
  await saveState(STATE, state);
  console.log(`Terposting: ${url}`);
  return (await verifyLive(url)) ? 0 : 1;
}

main().then(
  (c) => process.exit(c),
  (e) => {
    console.error(`GAGAL: ${e.message}`);
    process.exit(1);
  },
);
