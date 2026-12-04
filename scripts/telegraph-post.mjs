#!/usr/bin/env node
/**
 * Telegraph (telegra.ph) auto-poster (GitHub Actions, .github/workflows/telegraph-post.yml, daily).
 *
 * One run = at most ONE public Telegraph page in English listing up to 12 new public videos
 * (live in the sitemap, passing the site + Bluesky + English blocklists), each linking to
 * /en/watch/<id> with UTM utm_source=telegraph. Text and links only, never a thumbnail.
 * Telegraph needs no sign-up: each run creates an anonymous author ("Koleksi Dr. Pinguin") with
 * the public createAccount call, so there is no secret to store. Listed ids live in
 * data/telegraph-posted.json (committed by the workflow, [skip ci]).
 *
 *   node scripts/telegraph-post.mjs            post
 *   node scripts/telegraph-post.mjs --dry-run  print the page, change nothing
 */
import { readFile, writeFile } from "node:fs/promises";
import { AUTHOR_NAME, AUTHOR_URL, MIN_ITEMS, ORIGIN, buildPage, isHardStop, pickItems } from "./lib/telegraph-post-lib.mjs";

const API = process.env.TELEGRAPH_API || "https://api.telegra.ph";
const STATE = new URL("../data/telegraph-posted.json", import.meta.url);
const CATALOG = ["videos-latest.json", "videos-latest-p02.json"].map((f) => new URL(`../data/${f}`, import.meta.url));
const DRY = process.argv.includes("--dry-run");
const UA = "koleksi-telegraph-post/1.0 (+https://koleksidrpinguin.com)";

async function readJson(url, fallback) {
  try {
    return JSON.parse(await readFile(url, "utf8"));
  } catch {
    return fallback;
  }
}

async function getText(url) {
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA } });
      if (r.ok) return await r.text();
      console.warn(`${url} -> HTTP ${r.status}`);
    } catch (e) {
      console.warn(`${url} -> ${e.message}`);
    }
    await new Promise((res) => setTimeout(res, 2000 * i));
  }
  throw new Error(`gagal ambil ${url}`);
}

async function liveIds() {
  const index = await getText(`${ORIGIN}/sitemap.xml`);
  const maps = [...index.matchAll(/<loc>([^<]+sitemap-watch-[^<]+)<\/loc>/g)].map((m) => m[1]);
  const ids = new Set();
  for (const m of maps) {
    const xml = await getText(m);
    for (const x of xml.matchAll(/<loc>https:\/\/koleksidrpinguin\.com\/watch\/([^<?#/]+)<\/loc>/g)) ids.add(decodeURIComponent(x[1]));
  }
  return ids;
}

/** One Telegraph API call (POST form). The access token is never logged. */
async function call(method, fields) {
  const res = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const err = String(data?.error || `HTTP ${res.status}`);
    throw Object.assign(new Error(`${method}: ${err}`), { hard: isHardStop(err) });
  }
  return data.result;
}

async function main() {
  const state = await readJson(STATE, { pages: [] });
  if (!Array.isArray(state?.pages)) throw new Error("riwayat telegraph tidak valid");
  const items = [];
  for (const f of CATALOG) {
    const d = await readJson(f, []);
    if (Array.isArray(d)) items.push(...d);
  }
  const ids = await liveIds();
  console.log(`Katalog: ${items.length} item · sitemap live: ${ids.size} · halaman sebelumnya: ${state.pages.length}.`);
  const { items: picked, skipped } = pickItems(items, ids, state);
  for (const [id, why] of skipped.slice(0, 15)) console.log(`  lewati ${id}: ${why}`);
  if (skipped.length > 15) console.log(`  … +${skipped.length - 15} lainnya.`);
  if (picked.length < MIN_ITEMS) {
    console.log(`Cuma ${picked.length} video baru yang lolos (minimal ${MIN_ITEMS}). Tidak posting.`);
    return;
  }
  const page = buildPage(picked);
  console.log(`Halaman: ${page.title} (${picked.length} video)`);
  for (const it of picked) console.log(`  ${it.id}: ${it.title}`);
  if (DRY) {
    console.log("(dry run) tidak posting.");
    return;
  }
  const account = await call("createAccount", { short_name: "drpinguin", author_name: AUTHOR_NAME, author_url: AUTHOR_URL });
  const created = await call("createPage", {
    access_token: String(account.access_token || ""),
    title: page.title,
    author_name: AUTHOR_NAME,
    author_url: AUTHOR_URL,
    content: JSON.stringify(page.content),
    return_content: "false",
  });
  state.pages.push({ url: created.url, title: page.title, ids: picked.map((p) => p.id), at: new Date().toISOString() });
  await writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`);
  console.log(`Terposting: ${created.url}`);
}

main().catch((e) => {
  console.error(`GAGAL${e.hard ? " (stop keras)" : ""}: ${e.message}`);
  process.exit(1);
});
