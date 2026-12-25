#!/usr/bin/env node
/**
 * IndexNow sync (Bing, Yandex, Seznam, Naver, Yep; DuckDuckGo and Ecosia read Bing's index).
 *
 * Reads the LIVE sitemap index (so every URL sent is already deployed), compares each
 * `<loc> <lastmod>` with data/indexnow-urls.txt, and POSTs only new, changed or removed URLs to
 * api.indexnow.org in small POSTs (100 URL each, max 500 per run, new /watch pages first). Removed URLs (merged / redirected) are sent too so the
 * engines recrawl them and pick up the 301. Then it rewrites the state file.
 *
 * Runs in GitHub Actions (.github/workflows/indexnow.yml): no Worker env, no KV, no Cloudflare cost
 * beyond a normal crawl of the sitemap (~12 requests per run).
 *
 *   node scripts/indexnow-sync.mjs            submit the diff, update state
 *   node scripts/indexnow-sync.mjs --all      submit every sitemap URL once, update state
 *   node scripts/indexnow-sync.mjs --dry-run  print what would be sent, change nothing
 *
 * Google does not use IndexNow; it reads the sitemap from robots.txt / Search Console.
 *
 * Only koleksidrpinguin.com is synced. The retired satellites videyy.icu and videqsss.icu now
 * 301 to https://koleksidrpinguin.com/ at the Cloudflare edge, so their old absolute-URL state
 * lines in data/indexnow-urls.txt are simply dropped on the next state write.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import {
  formatIndexNowState,
  parseIndexNowOriginState,
  parseIndexNowState,
  planIndexNowSync,
  removalBudget,
  prioritizeIndexNow,
  seedIndexNowPaths,
  pruneHeldRemovals,
  pruneStaleState,
} from "./lib/indexnow-sync-lib.mjs";

/** Public IndexNow key (also served as /{key}.txt on the host). Not a secret. */
const SITES = [
  { origin: "https://koleksidrpinguin.com", key: "73356680884e9de90f845b0907eb4053", seedIfEmpty: false, listPath: "/sitemap.xml" },
];
const ENDPOINTS = ["https://api.indexnow.org/indexnow", "https://yandex.com/indexnow"];
const STATE = new URL("../data/indexnow-urls.txt", import.meta.url);
/**
 * Small submissions: Bing Webmaster flags big "batch mode" dumps. Each POST carries at most
 * MAX_PER_POST URLs with a pause between POSTs, and one run sends at most MAX_PER_RUN URLs;
 * the rest stay out of state so the next run (every 6 h / after the next upload) sends them.
 */
const MAX_PER_POST = 100;
const MAX_PER_RUN = 500;
const POST_GAP_MS = 3000;
/** Cap on removed URLs per run, so a broken sitemap can never flood the engines. */
const MAX_REMOVED = 2000;

const args = new Set(process.argv.slice(2));
const ALL = args.has("--all");
const DRY = args.has("--dry-run");

async function getText(url) {
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": "koleksi-indexnow-sync/1.0" } });
      if (r.ok) return await r.text();
      console.warn(`${url} -> HTTP ${r.status}`);
    } catch (e) {
      console.warn(`${url} -> ${e.message}`);
    }
    await new Promise((res) => setTimeout(res, 2000 * i));
  }
  throw new Error(`gagal ambil ${url}`);
}

const unxml = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");

/** [{loc, lastmod}] for each <tag> block (url or sitemap). */
function blocks(xml, tag) {
  const out = [];
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g");
  for (const m of xml.matchAll(re)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(m[1])?.[1];
    if (!loc) continue;
    const lastmod = /<lastmod>([^<]+)<\/lastmod>/.exec(m[1])?.[1] || "";
    out.push({ loc: unxml(loc.trim()), lastmod: lastmod.trim() });
  }
  return out;
}

/**
 * path -> lastmod, from the live sitemap index (following all child sitemaps) or a plain urlset.
 * The root may itself be a child file, so children are de-duplicated and the root is visited once.
 */
async function liveUrls(origin, listPath = "/sitemap.xml") {
  const root = `${origin}${listPath}`;
  const map = new Map();
  const seen = new Set([root]);
  const queue = [root];
  const add = (urls) => {
    for (const u of urls) {
      if (u.loc !== origin && !u.loc.startsWith(`${origin}/`)) continue;
      const path = u.loc === origin ? "/" : u.loc.slice(origin.length);
      map.set(path, u.lastmod || "-");
    }
  };
  while (queue.length) {
    const file = queue.shift();
    const xml = await getText(file);
    const children = blocks(xml, "sitemap").filter((s) => /<sitemapindex[\s>]/.test(xml));
    if (children.length) {
      for (const s of children) {
        if (seen.has(s.loc)) continue;
        seen.add(s.loc);
        queue.push(s.loc);
      }
      continue;
    }
    const urls = blocks(xml, "url");
    if (!urls.length) throw new Error(`${file} kosong`);
    add(urls);
  }
  if (!map.size) throw new Error(`${root} tidak berisi URL untuk ${origin}`);
  return map;
}


/** One POST with a 30 s timeout and one retry after a network error. */
async function postOnce(endpoint, payload) {
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: payload,
        signal: AbortSignal.timeout(30000),
      });
      return { r, body: (await r.text()).slice(0, 300) };
    } catch (err) {
      lastErr = err;
      if (attempt === 1) await new Promise((res) => setTimeout(res, 3000));
    }
  }
  throw lastErr;
}

async function submit(origin, key, urls) {
  const host = new URL(origin).host;
  for (let i = 0; i < urls.length; i += MAX_PER_POST) {
    if (i > 0) await new Promise((res) => setTimeout(res, POST_GAP_MS));
    const urlList = urls.slice(i, i + MAX_PER_POST);
    const payload = JSON.stringify({ host, key, keyLocation: `${origin}/${key}.txt`, urlList });
    for (const [n, endpoint] of ENDPOINTS.entries()) {
      let r;
      let body;
      try {
        ({ r, body } = await postOnce(endpoint, payload));
      } catch (err) {
        // A socket reset from yandex.com used to crash the run before the state file was written
        // (5–6 Dec 2026), so every later run re-sent the same URLs. The shared endpoint already
        // fans out to Yandex; a direct-call failure is a warning, the shared one still fails the run.
        const msg = err instanceof Error ? err.message : String(err);
        if (n === 0) throw new Error(`IndexNow ${host} ${new URL(endpoint).host}: ${msg}`);
        console.warn(`Yandex IndexNow ${host}: ${msg} (dilewati, api.indexnow.org sudah meneruskan)`);
        continue;
      }
      console.log(`IndexNow ${host} ${new URL(endpoint).host} POST ${urlList.length} URL -> HTTP ${r.status} ${body}`);
      // Shared endpoint must accept (200/202). Yandex is the same body; a Yandex blip does not
      // fail the run because the shared endpoint already fans out, but we still call Yandex directly.
      if (n === 0 && r.status !== 200 && r.status !== 202) throw new Error(`IndexNow ${host} HTTP ${r.status}`);
      if (n > 0 && r.status !== 200 && r.status !== 202) console.warn(`Yandex IndexNow ${host} HTTP ${r.status}`);
    }
  }
}

async function planOne(site, contents) {
  const { origin, seedIfEmpty } = site;
  const live = await liveUrls(origin, site.listPath);
  const prev = origin.includes("koleksidrpinguin.com")
    ? parseIndexNowState(contents)
    : parseIndexNowOriginState(contents, origin);
  const prevOrNull = prev.size ? prev : null;
  console.log(`== ${origin} ==`);
  console.log(`sitemap live: ${live.size} URL; state: ${prevOrNull ? prev.size : "belum ada"}`);
  const maxRemoved = removalBudget(live, prev, MAX_REMOVED);
  if (maxRemoved === 0) {
    console.warn(`::warning::${origin} sitemap menyusut (${live.size}/${prev.size}). URL hilang ditahan, sinkronisasi URL aktif tetap berjalan.`);
  }

  let sendPlan;
  if (!prevOrNull && !ALL && seedIfEmpty) {
    const send = seedIndexNowPaths(live, { max: MAX_PER_RUN });
    const next = new Map();
    for (const path of send) {
      if (live.has(path)) next.set(path, live.get(path));
    }
    sendPlan = { send, next };
    console.log(`state belum ada: seed ${send.length} URL (drip)`);
  } else if (!prevOrNull && !ALL) {
    sendPlan = { send: [], next: new Map(live) };
    console.log("state belum ada: dicatat saja, tidak ada yang dikirim");
  } else {
    sendPlan = planIndexNowSync(live, prevOrNull, { all: ALL, maxRemoved });
  }
  const { send, next } = sendPlan;
  if (prevOrNull && !ALL) {
    const removedCount = send.filter((path) => !live.has(path)).length;
    console.log(`baru/berubah: ${send.length - removedCount}; hilang dari sitemap: ${removedCount}`);
    if (next.size > live.size) console.log(`sisa URL hilang dalam antrean: ${next.size - live.size}`);
  }
  const ordered = prioritizeIndexNow([...new Set(send)], prevOrNull);
  const deferred = ordered.slice(MAX_PER_RUN);
  for (const path of deferred) {
    if (prevOrNull?.has(path)) next.set(path, prevOrNull.get(path));
    else next.delete(path);
  }
  if (deferred.length) console.log(`ditunda ke run berikutnya: ${deferred.length} URL`);
  // Shrink guard holding removals while the live sitemap is large and was fetched completely:
  // the held entries are stale (removed pages, old bare /watch/<id> URLs, retired locale pages).
  // Prune them so state matches the live sitemap again instead of holding them forever.
  if (prevOrNull && pruneHeldRemovals(live, prev, MAX_REMOVED)) {
    const pruned = pruneStaleState(next, live);
    console.log(`state dirapikan: ${pruned} URL basi (tidak ada di sitemap live) dihapus dari state`);
  }
  const urls = ordered.slice(0, MAX_PER_RUN).map((p) => (p === "/sitemap.xml" ? `${origin}/sitemap.xml` : origin + p));
  if (!urls.includes(`${origin}/sitemap.xml`) && urls.length) urls.unshift(`${origin}/sitemap.xml`);
  return { origin, key: site.key, urls, next };
}

const contents = await readFile(STATE, "utf8").catch((e) => {
  if (e?.code === "ENOENT") return "";
  throw e;
});

// One site failing (e.g. its shrink guard or an unreachable sitemap) must not block the others.
// A failed site is skipped and keeps its previous state lines untouched.
const plans = [];
const failed = [];
for (const site of SITES) {
  try {
    plans.push({ ...(await planOne(site, contents)), submitted: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    failed.push(site.origin);
    console.error(`DILEWATI: ${msg} (situs lain tetap jalan; state situs ini tidak diubah)`);
  }
}

if (DRY) {
  for (const plan of plans) {
    console.log(`[dry-run] ${plan.origin} akan dikirim ${plan.urls.length} URL`, plan.urls.slice(0, 10));
  }
  if (failed.length) {
    console.error(`Situs dilewati/gagal run ini: ${[...new Set(failed)].join(", ")}; berhasil direncanakan: ${plans.length}`);
    if (plans.length === 0) process.exit(1);
  }
  process.exit(0);
}

for (const plan of plans) {
  try {
    if (plan.urls.length) await submit(plan.origin, plan.key, plan.urls);
    else console.log(`${plan.origin}: tidak ada URL baru`);
    plan.submitted = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    failed.push(plan.origin);
    console.error(`${plan.origin} GAGAL kirim: ${msg} (situs lain tetap jalan; state situs ini tidak diubah)`);
  }
}

const previousLines = (origin) =>
  origin.includes("koleksidrpinguin.com")
    ? formatIndexNowState(parseIndexNowState(contents))
    : formatIndexNowState(parseIndexNowOriginState(contents, origin), origin);
const parts = [];
for (const site of SITES) {
  const plan = plans.find((p) => p.origin === site.origin);
  const isKdp = site.origin.includes("koleksidrpinguin.com");
  if (plan?.submitted) {
    if (plan.next?.size || isKdp) parts.push(formatIndexNowState(plan.next, isKdp ? "" : site.origin));
  } else {
    parts.push(previousLines(site.origin));
  }
}
const lines = parts.filter(Boolean).join("\n");
const tempState = new URL(`../data/indexnow-urls.txt.${process.pid}.tmp`, import.meta.url);
await writeFile(tempState, (lines ? lines + "\n" : ""));
await rename(tempState, STATE);
console.log(`state ditulis: ${lines ? lines.split("\n").filter(Boolean).length : 0} baris`);

// WebSub: same run as IndexNow, one POST, no new env. Keep in sync with src/lib/bot/websub.ts.
const WEBSUB_HUB = "https://pubsubhubbub.appspot.com/";
const WEBSUB_FEED_URL = "https://koleksidrpinguin.com/rss.xml";
try {
  const wr = await fetch(WEBSUB_HUB, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ "hub.mode": "publish", "hub.url": WEBSUB_FEED_URL }).toString(),
    // Short timeout: a slow hub must never hold up or fail the IndexNow run.
    signal: AbortSignal.timeout(10_000),
  });
  console.log(`WebSub ${WEBSUB_FEED_URL} -> HTTP ${wr.status}`);
} catch (err) {
  console.warn(`WebSub gagal: ${err instanceof Error ? err.message : err}`);
}

if (failed.length) {
  // Exit 1 only if NO site got through, so the state commit step still saves the sites that did.
  const okCount = plans.filter((p) => p.submitted).length;
  console.error(`Situs dilewati/gagal run ini: ${[...new Set(failed)].join(", ")}; berhasil: ${okCount}`);
  if (okCount === 0) process.exitCode = 1;
}
