#!/usr/bin/env node
/**
 * Static prerender (Jan 2027, CPU cost). Runs at the end of `npm run build`.
 *
 * Renders every public page once with the freshly built Worker (local workerd via `wrangler dev`)
 * and writes it into .output/public as <path>.html, plus the catalog JSON the browser asks for
 * (/_s/...json, see src/lib/catalog/client.ts). The front entry (scripts/cf-front.mjs) serves these
 * files; anything not prebuilt still goes to the app, so a skipped or failed prerender only means
 * "same as before", never a broken site.
 *
 * Same data as production: the owner's moderation state (hide, block, edits, unhide, reviews, ad
 * config) is copied from the production KV into the local KV, and the like/view rankings are
 * rebuilt in a local D1 from production aggregates. If that copy fails, nothing is prerendered
 * (fail closed: a prebuilt page must never show a video the owner hid).
 *
 * Needs CLOUDFLARE_API_TOKEN (Workers Builds provides it). Without it, or with KDP_PRERENDER=0,
 * the step is skipped.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, cpSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cpus } from "node:os";
import * as pc from "./prerender-cache.mjs";

const root = process.cwd();
const server = join(root, ".output/server");
const pub = join(root, ".output/public");
// Rendered files go to a staging folder first: wrangler dev watches the assets folder and
// reloads the local worker on every new file there, which made the crawl crawl.
const out = join(root, ".output/prerender-out");
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || "1ef0240f16747fd792f70e13c29790e0";
const KV_NS = "8c809729ccd64e5da6e9cb7dd62fb40b";
const D1_ID = "97453aca-c414-4251-92db-a7fb6d8d3b54";
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const WRANGLER = ["-y", "wrangler@4.177.0"];
const UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const ORIGIN_HOST = "koleksidrpinguin.com";
const MAX_PAGES = Number(process.env.KDP_PRERENDER_MAX) || 60000;
const started = Date.now();
const log = (...a) => console.log(`[prerender ${((Date.now() - started) / 1000).toFixed(0)}s]`, ...a);

if (process.env.KDP_PRERENDER === "0") {
  log("skipped (KDP_PRERENDER=0)");
  process.exit(0);
}
// Local test hook: pre-fetched seed files instead of the Cloudflare API.
const SEED_KV = process.env.KDP_PRERENDER_SEED_KV || "";
const SEED_SQL = process.env.KDP_PRERENDER_SEED_SQL || "";
if (!TOKEN && !(SEED_KV && SEED_SQL)) {
  log("skipped (no CLOUDFLARE_API_TOKEN): the Worker serves every page as before");
  process.exit(0);
}
if (!existsSync(join(server, "index.mjs"))) {
  log("skipped (no .output/server/index.mjs)");
  process.exit(0);
}

async function cf(path, init = {}) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...(init.headers || {}) },
  });
  return res;
}

// ---------------------------------------------------------------- seed: KV
const KV_PREFIXES = ["owner:", "embed:", "rank:", "likes:", "kiriman:"];
const KV_REQUIRED = ["owner:hide:v1", "owner:catalog-block:v1", "owner:edit:v1", "owner:unhide:v1"];

async function kvSeed() {
  const names = [];
  for (const prefix of KV_PREFIXES) {
    let cursor = "";
    for (let i = 0; i < 20; i++) {
      const q = new URLSearchParams({ prefix, limit: "1000" });
      if (cursor) q.set("cursor", cursor);
      const res = await cf(`/storage/kv/namespaces/${KV_NS}/keys?${q}`);
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(`KV list ${prefix}: HTTP ${res.status}`);
      for (const k of body.result) names.push(k.name);
      cursor = body.result_info?.cursor || "";
      if (!cursor) break;
    }
  }
  for (const k of KV_REQUIRED) if (!names.includes(k)) log(`note: KV ${k} does not exist (treated as empty)`);
  const rows = [];
  for (const name of names) {
    const res = await cf(`/storage/kv/namespaces/${KV_NS}/values/${encodeURIComponent(name)}`);
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`KV get ${name}: HTTP ${res.status}`);
    rows.push({ key: name, value: await res.text() });
  }
  return rows;
}

// ---------------------------------------------------------------- seed: D1 (rankings only)
async function d1(sql, params = []) {
  const res = await cf(`/d1/database/${D1_ID}/query`, { method: "POST", body: JSON.stringify({ sql, params }) });
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error(`D1: HTTP ${res.status} ${JSON.stringify(body.errors || "").slice(0, 200)}`);
  return body.result?.[0]?.results || [];
}
const sqlStr = (v) => (v == null ? "NULL" : typeof v === "number" ? String(Math.trunc(v)) : `'${String(v).replace(/'/g, "''")}'`);

async function d1SeedSql() {
  const now = Date.now();
  const DAY = 86_400_000;
  const schema = [
    "CREATE TABLE IF NOT EXISTS analytics_events ( id text primary key, event_type text not null default 'pageview', visitor_id text, session_id text, page text, path text, referrer text, user_agent text, device_type text, browser text, host text, created_at integer not null , country text, w integer, utm text);",
    "CREATE INDEX IF NOT EXISTS analytics_events_created_at_idx on analytics_events (created_at);",
    "CREATE TABLE IF NOT EXISTS video_likes ( id text primary key, n integer not null default 0, updated_at integer not null );",
    "CREATE TABLE IF NOT EXISTS video_like_guard ( id text not null, visitor text not null, day text not null, liked integer not null default 1, created_at integer not null, primary key (id, visitor, day) );",
    "CREATE INDEX IF NOT EXISTS video_like_guard_day on video_like_guard (day);",
  ];
  const out = [...schema];
  const likes = await d1("select id, n from video_likes where n > 0 order by n desc limit 20000");
  for (const r of likes) out.push(`INSERT OR REPLACE INTO video_likes (id, n, updated_at) VALUES (${sqlStr(r.id)}, ${sqlStr(r.n)}, ${now});`);
  const since = new Date(now + 7 * 3600_000 - 40 * DAY).toISOString().slice(0, 10);
  const guard = await d1("select id, day, sum(liked) as n from video_like_guard where day >= ? group by id, day", [since]);
  for (const r of guard) out.push(`INSERT OR REPLACE INTO video_like_guard (id, visitor, day, liked, created_at) VALUES (${sqlStr(r.id)}, 'prerender', ${sqlStr(r.day)}, ${sqlStr(r.n)}, ${now});`);
  // Watch pageviews per path in three age buckets: sums over 7 / 30 / 90 days stay exact.
  const buckets = [
    [0, 7, 1],
    [7, 30, 10],
    [30, 90, 40],
  ];
  let seq = 0;
  for (const [from, to, age] of buckets) {
    const rows = await d1(
      "select path, sum(coalesce(w, 1)) as n from analytics_events where event_type = 'pageview' and created_at >= ? and created_at < ? and path like '/watch/%' group by path order by n desc limit 20000",
      [now - to * DAY, now - from * DAY],
    );
    for (const r of rows) {
      out.push(`INSERT INTO analytics_events (id, event_type, path, created_at, w) VALUES ('p${seq++}', 'pageview', ${sqlStr(r.path)}, ${now - age * DAY}, ${sqlStr(r.n)});`);
    }
  }
  log(`D1 seed: ${likes.length} likes, ${guard.length} like-days, ${seq} view buckets`);
  return out.join("\n");
}

// ---------------------------------------------------------------- incremental cache (R2)
const cacheDir = join(root, ".wrangler/prerender-cache");
const cacheFile = join(root, ".wrangler/prerender-cache.tar.br");
const r2Path = `/r2/buckets/${pc.BUCKET}/objects/${encodeURIComponent(pc.OBJECT_KEY)}`;

/** Previous build's pages, or null (then everything is rendered, as before). Never throws. */
// Local test hook: a cache file on disk instead of R2.
const LOCAL_CACHE = process.env.KDP_PRERENDER_LOCAL_CACHE || "";

async function restoreCache() {
  if ((!TOKEN && !LOCAL_CACHE) || process.env.KDP_PRERENDER_FULL === "1") return null;
  try {
    if (LOCAL_CACHE) {
      if (!existsSync(LOCAL_CACHE)) return null;
      await pc.unpackTo(LOCAL_CACHE, cacheDir);
      const m = JSON.parse(readFileSync(join(cacheDir, "__manifest.json"), "utf8"));
      return m && typeof m === "object" && m.pages && m.fp ? m : null;
    }
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${r2Path}`, { headers: { authorization: `Bearer ${TOKEN}` } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, Buffer.from(await res.arrayBuffer()));
    await pc.unpackTo(cacheFile, cacheDir);
    rmSync(cacheFile, { force: true });
    const m = JSON.parse(readFileSync(join(cacheDir, "__manifest.json"), "utf8"));
    return m && typeof m === "object" && m.pages && m.fp ? m : null;
  } catch (e) {
    log(`cache not used (${e?.message || e})`);
    rmSync(cacheDir, { recursive: true, force: true });
    return null;
  }
}

async function saveCache(manifest, relFiles) {
  if (!TOKEN && !LOCAL_CACHE) return;
  try {
    writeFileSync(join(out, "__manifest.json"), JSON.stringify(manifest));
    const sz = await pc.packDir(out, [...relFiles, "__manifest.json"], cacheFile);
    rmSync(join(out, "__manifest.json"), { force: true });
    if (LOCAL_CACHE) {
      cpSync(cacheFile, LOCAL_CACHE);
      rmSync(cacheFile, { force: true });
      log(`cache saved locally: ${relFiles.length} files, ${(sz.packed / 1e6).toFixed(1)} MB`);
      return;
    }
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${r2Path}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/octet-stream" },
      body: readFileSync(cacheFile),
    });
    rmSync(cacheFile, { force: true });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    log(`cache saved: ${relFiles.length} files, ${(sz.packed / 1e6).toFixed(1)} MB (raw ${(sz.raw / 1e6).toFixed(0)} MB)`);
  } catch (e) {
    rmSync(join(out, "__manifest.json"), { force: true });
    log(`cache not saved (${e?.message || e}); next build renders everything`);
  }
}

// ---------------------------------------------------------------- local workers
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 4).join(" ")} failed (${r.status}): ${(r.stderr || String(r.error || "")).slice(-600)}`);
}

const persist = join(root, ".wrangler/prerender-state");
const cfgPath = join(server, "wrangler.prerender.json");

function writeConfig() {
  const j = JSON.parse(readFileSync(join(server, "wrangler.json"), "utf8"));
  writeFileSync(join(server, "prerender-entry.mjs"), 'import app from "./index.mjs";\nexport default app;\n');
  j.main = "prerender-entry.mjs";
  delete j.triggers;
  delete j.routes;
  if (j.assets) delete j.assets.run_worker_first;
  j.observability = { enabled: false };
  j.vars = { ...(j.vars || {}), KDP_PRERENDER: "1" };
  writeFileSync(cfgPath, JSON.stringify(j, null, 2));
}

async function startWorker(port, dir) {
  const child = spawn("npx", [...WRANGLER, "dev", "-c", cfgPath, "--local", "--port", String(port), "--inspector-port", String(port + 1000), "--ip", "127.0.0.1", "--persist-to", dir, "--log-level", "error"], {
    cwd: server,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CLOUDFLARE_API_TOKEN: "" },
    stdio: ["ignore", "ignore", "pipe"],
    detached: true,
  });
  let err = "";
  child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (child.exitCode != null) throw new Error(`wrangler dev exited: ${err}`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/robots.txt`);
      await r.arrayBuffer();
      return child;
    } catch {
      /* not up yet */
    }
  }
  throw new Error(`wrangler dev did not start: ${err}`);
}

// ---------------------------------------------------------------- crawl
const SKIP_PATH = /^\/(?:api|pemilik|cdn-cgi|thumb|assets|videy-thumbs|synopses|icons|ads|data|_s|__grok|og)(?:\/|$)/;
const FILE_EXT = /\.[a-z0-9]{2,5}$/i;

function normPath(href) {
  if (!href || href.startsWith("#") || /^(?:mailto|tel|javascript|data):/i.test(href)) return null;
  let u;
  try {
    u = new URL(href, `https://${ORIGIN_HOST}/`);
  } catch {
    return null;
  }
  if (u.hostname !== ORIGIN_HOST && u.hostname !== `www.${ORIGIN_HOST}`) return null;
  const p = u.pathname;
  if (p.length > 1 && p.endsWith("/")) return null;
  if (SKIP_PATH.test(p) || FILE_EXT.test(p) || p.length > 300) return null;
  if (u.search && [...u.searchParams.keys()].some((k) => !/^utm_/i.test(k))) return null;
  return p;
}

function filePathFor(p) {
  let d;
  try {
    d = decodeURIComponent(p);
  } catch {
    return null;
  }
  if (d.includes("..") || /[\\\0<>:"|?*]/.test(d)) return null;
  return d === "/" ? join(out, "index.html") : join(out, d.slice(1) + ".html");
}

/**
 * Router hydration data carries each match's render time ("u:<ms>"), which made every page differ on
 * every build, so Workers Builds re-uploaded all ~60k pages each time. The client never needs the real
 * time (a prebuilt page is already hours old, so its loader data counts as stale either way), so a
 * fixed time keeps unchanged pages byte-identical and only pages whose content changed are uploaded.
 */
const FIXED_MATCH_TIME = "1767225600000";
export function stablePageHtml(body) {
  return body.replace(/(\{i:"[^"]*",u:)\d{13}(,s:")/g, `$1${FIXED_MATCH_TIME}$2`);
}

function save(file, body) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

let liveSlots = [];
function killChild(c) {
  try {
    if (c) process.kill(-c.pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { for (const s of liveSlots) killChild(s.child); process.exit(1); });

const written = { html: 0, json: 0, skipped: 0, failed: 0 };
const skippedSamples = [];

async function main() {
  log("copying production moderation state");
  const kvRows = SEED_KV ? JSON.parse(readFileSync(SEED_KV, "utf8")) : await kvSeed();
  const seedSql = SEED_SQL ? readFileSync(SEED_SQL, "utf8") : await d1SeedSql();
  log(`KV seed: ${kvRows.length} keys`);

  const code = pc.codeKey(root);
  const global = pc.globalKey(kvRows);
  const fp = pc.loadFingerprints(root, kvRows);
  const prev = await restoreCache();
  const mode = pc.decideMode({ manifest: prev, code, global, now: Date.now(), force: process.env.KDP_PRERENDER_FULL === "1" });
  const dirty = mode.incremental ? pc.dirtyIds(prev.fp, fp) : new Set();
  log(`mode: ${mode.why}${mode.incremental ? ` (${dirty.size} changed videos, ${Object.keys(prev.pages).length} cached pages)` : ""}`);
  const newPages = {};
  let reused = 0;

  writeConfig();
  rmSync(out, { recursive: true, force: true });
  rmSync(persist, { recursive: true, force: true });
  const kvFile = join(root, ".wrangler/prerender-kv.json");
  const sqlFile = join(root, ".wrangler/prerender-d1.sql");
  mkdirSync(dirname(kvFile), { recursive: true });
  writeFileSync(kvFile, JSON.stringify(kvRows));
  writeFileSync(sqlFile, seedSql);
  const localEnv = { ...process.env, WRANGLER_SEND_METRICS: "false", CLOUDFLARE_API_TOKEN: "" };
  // One state folder per local worker: a shared SQLite store made parallel workers wait on each other.
  const n = Math.max(1, Math.min(4, cpus().length - 1, Number(process.env.KDP_PRERENDER_WORKERS) || 4));
  const ports = Array.from({ length: n }, (_, i) => 18850 + i);
  const dirs = ports.map((_, i) => join(persist, String(i)));
  // Seed one state folder, then copy it: d1 execute of the ranking copy is the slow part.
  run("npx", [...WRANGLER, "kv", "bulk", "put", kvFile, "--binding", "ANALYTICS_KV", "-c", cfgPath, "--local", "--persist-to", dirs[0]], { cwd: server, env: localEnv });
  run("npx", [...WRANGLER, "d1", "execute", "koleksi-analytics", "--local", "--file", sqlFile, "-c", cfgPath, "--persist-to", dirs[0], "-y"], { cwd: server, env: localEnv });
  for (const dir of dirs.slice(1)) cpSync(dirs[0], dir, { recursive: true });
  rmSync(kvFile, { force: true });

  log(`starting ${n} local worker(s)`);
  // A local worker's memory grows with every distinct page it renders and it slows sharply
  // after a few thousand pages, so each one is restarted after RECYCLE_AFTER requests.
  const RECYCLE_AFTER = Number(process.env.KDP_PRERENDER_RECYCLE) || 1200;
  const slots = ports.map((port, i) => ({ port, dir: dirs[i], child: null, served: 0, inflight: 0, ready: null }));
  liveSlots = slots;
  await Promise.all(slots.map(async (s) => (s.child = await startWorker(s.port, s.dir))));
  for (const s of slots) s.ready = Promise.resolve();
  let rr = 0;

  async function recycle(s) {
    let done;
    s.ready = new Promise((r) => (done = r));
    while (s.inflight > 0) await new Promise((r) => setTimeout(r, 50));
    killChild(s.child);
    await new Promise((r) => setTimeout(r, 500));
    s.child = await startWorker(s.port, s.dir);
    s.served = 0;
    done();
  }

  async function get(path) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const s = slots[rr++ % slots.length];
      await s.ready;
      s.inflight++;
      s.served++;
      try {
        const res = await fetch(`http://127.0.0.1:${s.port}` + path, { redirect: "manual", headers: { "user-agent": UA, "accept-language": "id,en;q=0.8" } });
        const body = await res.text();
        return { status: res.status, headers: res.headers, body };
      } catch (e) {
        if (attempt === 2) throw e;
        await new Promise((r) => setTimeout(r, 500));
      } finally {
        s.inflight--;
        if (s.served >= RECYCLE_AFTER && !s.recycling) {
          s.recycling = true;
          recycle(s).finally(() => (s.recycling = false));
        }
      }
    }
  }

  // Seeds: home pages, category index, every sitemap URL.
  const queue = ["/", "/ms", "/en", "/kategori", "/ms/kategori", "/en/kategori"];
  const seen = new Set(queue);
  const sm = await get("/sitemap.xml");
  const sitemaps = [...sm.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  for (const s of sitemaps) {
    const p = normPath(s.replace(/&amp;/g, "&"));
    const path = new URL(s).pathname;
    const r = await get(path);
    for (const m of r.body.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const q = normPath(m[1].replace(/&amp;/g, "&"));
      // Sitemaps list only the /ms copy of a watch page (Jan 2, 2027); the / and /en copies are still
      // served to visitors, so build them too (otherwise they fall back to the app and cost CPU).
      const family = q && /^\/ms\/watch\//.test(q) ? [q, q.slice(3), `/en${q.slice(3)}`] : [q];
      for (const f of family) {
        if (f && !seen.has(f)) {
          seen.add(f);
          queue.push(f);
        }
      }
    }
    void p;
  }
  // Local test hook: render only the first N seed pages.
  const seedLimit = Number(process.env.KDP_PRERENDER_SEED_LIMIT) || 0;
  if (seedLimit && queue.length > seedLimit) {
    queue.length = seedLimit;
    seen.clear();
    for (const q of queue) seen.add(q);
  }
  log(`sitemaps: ${sitemaps.length}, seed pages: ${queue.length}`);

  const watchIds = new Set();
  const WATCH = /^\/(?:(?:ms|en|id)\/)?watch\/([^/]+)\//;
  const conc = n * 3;
  let qi = 0;
  async function pageWorker() {
    while (qi < queue.length && seen.size <= MAX_PAGES) {
      const path = queue[qi++];
      const wid = pc.watchIdOf(path);
      if (mode.incremental && wid) {
        const entry = prev.pages[path];
        const file = filePathFor(path);
        const cached = file && join(cacheDir, file.slice(out.length + 1));
        if (file && pc.canReuse(entry, wid, dirty) && existsSync(cached)) {
          mkdirSync(dirname(file), { recursive: true });
          copyFileSync(cached, file);
          newPages[path] = entry;
          written.html++;
          reused++;
          watchIds.add(wid);
          for (const q of entry.links || []) {
            if (!seen.has(q) && seen.size < MAX_PAGES) {
              seen.add(q);
              queue.push(q);
            }
          }
          if (written.html % 2000 === 0) log(`${written.html} pages (${queue.length - qi} queued, ${reused} reused)`);
          continue;
        }
      }
      let r;
      try {
        r = await get(path);
      } catch {
        written.failed++;
        continue;
      }
      const type = r.headers.get("content-type") || "";
      if (r.status !== 200 || !type.includes("text/html") || r.headers.has("x-robots-tag") || r.headers.has("set-cookie") || !r.body.includes("</html>")) {
        written.skipped++;
        if (skippedSamples.length < 30) skippedSamples.push(`${r.status} ${path}`);
        continue;
      }
      const file = filePathFor(path);
      if (!file) continue;
      save(file, stablePageHtml(r.body));
      written.html++;
      const w = path.match(WATCH);
      if (w) watchIds.add(decodeURIComponent(w[1]));
      const links = new Set();
      for (const m of r.body.matchAll(/href="([^"]+)"/g)) {
        const q = normPath(m[1].replace(/&amp;/g, "&"));
        if (q) links.add(q);
        if (q && !seen.has(q) && seen.size < MAX_PAGES) {
          seen.add(q);
          queue.push(q);
        }
      }
      if (wid) {
        const refs = new Set();
        for (const q of links) {
          const id = pc.watchIdOf(q);
          if (id && id !== wid) refs.add(id);
        }
        newPages[path] = { refs: [...refs], links: [...links] };
      }
      if (written.html % 2000 === 0) log(`${written.html} pages (${queue.length - qi} queued)`);
    }
  }
  await Promise.all(Array.from({ length: conc }, pageWorker));
  log(`pages done: ${written.html} written (${reused} reused from cache), ${written.skipped} skipped, ${written.failed} failed`);

  // Catalog JSON the browser asks for (catalogPath in src/lib/catalog/client.ts).
  const jsonJobs = [["/api/data?type=categories&v=2", "categories.json"]];
  for (const id of watchIds) {
    const e = encodeURIComponent(id);
    jsonJobs.push([`/api/data?type=detail&id=${e}&v=2`, `detail/${id}.json`]);
    jsonJobs.push([`/api/data?type=related&limit=12&id=${e}&v=2`, `related/${id}.json`]);
  }
  // Lists (latest, category pages) are server-rendered into the HTML above; /api/data only serves
  // search, detail, related and categories, so only those are prebuilt.
  let ji = 0;
  let reusedJson = 0;
  async function jsonWorker() {
    while (ji < jsonJobs.length) {
      const [path, rel] = jsonJobs[ji++];
      if (mode.incremental && (rel.startsWith("detail/") || rel.startsWith("related/"))) {
        const id = rel.slice(rel.indexOf("/") + 1, -5);
        const cached = join(cacheDir, "_s", rel);
        if (!dirty.has(id) && existsSync(cached)) {
          const body = readFileSync(cached, "utf8");
          let ok = true;
          for (const m of body.matchAll(/"id":"([^"]+)"/g)) if (dirty.has(m[1])) { ok = false; break; }
          if (ok) {
            save(join(out, "_s", rel), body);
            written.json++;
            reusedJson++;
            continue;
          }
        }
      }
      let r;
      try {
        r = await get(path);
      } catch {
        written.failed++;
        continue;
      }
      if (r.status !== 200 || !(r.headers.get("content-type") || "").includes("json") || !r.body.startsWith('{"ok":true')) {
        written.skipped++;
        continue;
      }
      if (rel.includes("..")) continue;
      save(join(out, "_s", rel), r.body);
      written.json++;
    }
  }
  await Promise.all(Array.from({ length: conc }, jsonWorker));
  for (const s of slots) killChild(s.child);
  log(`JSON: ${reusedJson} reused from cache`);
  // Keep this build's watch pages + their JSON for the next build (skipped ones are simply not kept).
  const keep = [];
  for (const p of Object.keys(newPages)) {
    const f = filePathFor(p);
    if (f && existsSync(f)) keep.push(f.slice(out.length + 1));
  }
  for (const id of watchIds) for (const k of ["detail", "related"]) if (existsSync(join(out, "_s", k, `${id}.json`))) keep.push(`_s/${k}/${id}.json`);
  // A broken run (nothing written, or many failures) must not replace a good cache: keep the old one.
  if (!written.html || written.failed > Math.max(50, written.html * 0.02)) log(`cache not saved (html ${written.html}, failed ${written.failed}); the previous cache stays`);
  else await saveCache({ v: pc.CACHE_VERSION, code, global, fullAt: mode.incremental ? prev.fullAt : Date.now(), fp, pages: newPages }, keep);
  rmSync(cacheDir, { recursive: true, force: true });
  save(join(out, "_s", "build.json"), JSON.stringify({ at: new Date().toISOString(), mode: mode.why, reused, reusedJson, ...written }));
  cpSync(out, pub, { recursive: true });
  rmSync(out, { recursive: true, force: true });
  log(`done: ${written.html} pages, ${written.json} JSON, ${written.skipped} skipped, ${written.failed} failed`);
  if (skippedSamples.length) log("skipped e.g.:", skippedSamples.slice(0, 10).join(" | "));
}

try {
  await main();
  process.exit(0);
} catch (err) {
  for (const s of liveSlots) killChild(s.child);
  // Fail closed for moderation, open for the site: remove every prebuilt file, deploy app-only.
  console.error("[prerender] FAILED, deploying without prebuilt pages:", err?.message || err);
  try {
    rmSync(out, { recursive: true, force: true });
    for (const f of ["index.html", "_s"]) rmSync(join(pub, f), { recursive: true, force: true });
    const { readdirSync, statSync } = await import("node:fs");
    const walk = (d) => {
      for (const name of readdirSync(d)) {
        const f = join(d, name);
        if (statSync(f).isDirectory()) walk(f);
        else if (f.endsWith(".html") && !f.includes(`${join(pub, "__grok")}`)) rmSync(f, { force: true });
      }
    };
    walk(pub);
  } catch {
    /* best effort */
  }
  process.exit(0);
}
