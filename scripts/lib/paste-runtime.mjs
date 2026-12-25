// Shared runtime pieces for the paste posters (network helpers live here, pure logic in paste-roundup-lib.mjs).
import { readFile, writeFile } from "node:fs/promises";
import { ORIGIN, parseWatchSitemap } from "./justpaste-post-lib.mjs";
import { HUBS } from "./paste-roundup-lib.mjs";

export async function readJson(url, fallback) {
  try {
    return JSON.parse(await readFile(url, "utf8"));
  } catch {
    return fallback;
  }
}

export async function saveState(url, state) {
  const { lastPosted, ...rest } = state;
  const head = JSON.stringify(rest, null, 2).replace(/\n}$/, "");
  const ids = JSON.stringify(Object.fromEntries(Object.entries(lastPosted).sort(([a], [b]) => a.localeCompare(b))));
  await writeFile(url, `${head},\n  "lastPosted": ${ids}\n}\n`);
}

export async function getText(url, UA) {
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

/** Every public video from the live sitemap (/watch/<id> entries only). */
export async function loadCatalog(UA) {
  const index = await getText(`${ORIGIN}/sitemap.xml`, UA);
  const maps = [...index.matchAll(/<loc>([^<]+sitemap-watch-[^<]+)<\/loc>/g)].map((m) => m[1]);
  const seen = new Set();
  const out = [];
  for (const m of maps) {
    for (const it of parseWatchSitemap(await getText(m, UA))) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      out.push(it);
    }
  }
  return out;
}

async function status(url, UA) {
  try {
    const r = await fetch(url, { method: "GET", headers: { "user-agent": UA }, redirect: "manual" });
    return r.status;
  } catch {
    return 0;
  }
}

/** Drop picked videos whose watch page is not HTTP 200 right now (dead links never get posted). */
export async function dropDeadLinks(items, urlOf, UA) {
  const live = [];
  for (const it of items) {
    const s = await status(urlOf(it), UA);
    if (s === 200) live.push(it);
    else console.log(`  lewati ${it.id}: halaman tonton HTTP ${s}`);
  }
  return live;
}

/** Hub pages for the lane that answer 200 right now. */
export async function liveHubs(lane, UA) {
  const out = [];
  for (const h of HUBS[lane] || HUBS.id) {
    const prefix = lane === "en" ? "/en" : lane === "ms" ? "/ms" : "";
    const path = `${prefix}${h.path}`;
    if ((await status(`${ORIGIN}${path}`, UA)) === 200) out.push({ path: h.path, label: h.label });
  }
  return out;
}

/** Canonical watch page (with slug) used to confirm a video is alive (bare /watch/<id> 301s to it). */
export function watchPage(it) {
  const slug = it.slug && /^[a-z0-9-]+$/.test(it.slug) ? `/${it.slug}` : "";
  return `${ORIGIN}/watch/${encodeURIComponent(it.id)}${slug}`;
}
