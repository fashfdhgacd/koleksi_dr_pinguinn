#!/usr/bin/env node
/**
 * SEO guard for koleksidrpinguin.com. See scripts/lib/seo-guard-lib.mjs for the rules.
 *
 *   node scripts/seo-guard.mjs --ci --base http://127.0.0.1:8799   # CI, against the built site
 *   node scripts/seo-guard.mjs --repair                             # live (site-health.yml)
 *
 * Live auto-repair is limited to safe actions:
 *   - stale edge cache (page fails but a cache-busted copy passes): Cloudflare purge (only if the
 *     existing CLOUDFLARE_API_TOKEN has cache-purge permission; otherwise logged), then IndexNow;
 *   - URLs that were broken in the open guard issue and pass again: IndexNow re-ping;
 *   - failed Workers Builds deploy on main: one empty retry commit per failed commit;
 *   - site actually DOWN (key pages 5xx/unreachable on 3 checks over ~2 min): Cloudflare rollback
 *     to the previous deployment if the token allows it, else git revert of the newest code commit
 *     of the last 12 h (max one auto-revert per 24 h). Never on SEO problems alone (fix forward).
 * Everything else: one deduplicated GitHub issue (label seo-guard) + one Telegram alert when the
 * problem set changes. The issue closes itself when all checks pass.
 */
import http from "node:http";
import https from "node:https";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import {
  ALLOWED_ID_CATEGORIES, ORIGIN, categoryOf, fingerprint, isDataOrBotCommit, isNoindex, issueBody, pageProblems, parseHead,
  pathOf, readIssueState, redirectProblems, sample, sitemapForbidden, sitemapLocs, verdict,
} from "./lib/seo-guard-lib.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const CI = flag("--ci");
const REPAIR = flag("--repair") && !CI;
const BASE = opt("--base", process.env.SITE_URL || ORIGIN).replace(/\/$/, "");
const WATCH_SAMPLE = Number(opt("--watch-sample", process.env.SEO_GUARD_WATCH_SAMPLE || (CI ? 24 : 16)));
const PAGE_SAMPLE = Number(opt("--page-sample", 10));
/** Live: one request at a time with a pause, so Cloudflare's rate limiting never sees a burst. */
const CONCURRENCY = CI ? 4 : 1;
const GAP_MS = CI ? 0 : 350;
/** Live: the full catalog count is site-health's job; the guard samples a few watch sitemaps. */
const WATCH_CHUNKS = CI ? Infinity : 2;
const MIN_WATCH = Number(opt("--min-watch", process.env.MIN_WATCH_URLS || (CI ? 1000 : 9000)));
const SEED = CI ? 7 : Math.floor(Date.now() / 3600_000);
const UA = "koleksi-seo-guard/1.0 (+github-actions)";
const REPO = process.env.GITHUB_REPOSITORY || "fashfdhgacd/koleksi_dr_pinguinn";
const GH = String(process.env.GITHUB_TOKEN || "").trim();
const WORKER = "koleksi-dr-pinguinn";
const BUILD_CHECK = "Workers Builds: " + WORKER;
const INDEXNOW_KEY = "73356680884e9de90f845b0907eb4053";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const say = (s) => { log.push(s); console.log(s); };

/** One request, no redirect following. host overrides the Host header (CI). */
function request(url, { host, method = "GET", headers = {} } = {}) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(u, { method, headers: { "user-agent": UA, accept: "text/html,application/xml;q=0.9,*/*;q=0.8", ...(host ? { host } : {}), ...headers }, timeout: 30_000 }, (res) => {
      const chunks = [];
      let size = 0;
      res.on("data", (c) => { size += c.length; if (size <= 4_000_000) chunks.push(c); });
      res.on("end", () => {
        const h = {};
        for (const [k, v] of Object.entries(res.headers)) h[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
        resolve({ status: res.statusCode || 0, headers: h, body: Buffer.concat(chunks).toString("utf8") });
      });
      res.on("error", (e) => resolve({ status: 0, headers: {}, body: "", error: String(e.message || e) }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (e) => resolve({ status: 0, headers: {}, body: "", error: String(e.message || e) }));
    req.end();
  });
}

/** Cloudflare challenge / WAF answer to the runner itself, not a site problem. */
let blockedCount = 0;
function isEdgeBlock(res) {
  if (res.status !== 403) return false;
  return Boolean(res.headers["cf-mitigated"]) || /Just a moment|Attention Required|cf-error|cf_chl|error code: 10\d\d/i.test(res.body.slice(0, 3000));
}

/** GET a site path (or absolute ORIGIN URL) through BASE; live runs retry transient failures. */
async function get(pathOrUrl, { host } = {}) {
  const path = pathOrUrl.startsWith("http") ? pathOf(pathOrUrl) : pathOrUrl;
  const target = BASE + path;
  const h = host || (CI ? "koleksidrpinguin.com" : undefined);
  if (GAP_MS) await sleep(GAP_MS);
  let res = await request(target, { host: h });
  if (isEdgeBlock(res)) { blockedCount++; res.blocked = true; }
  if (res.status === 403 && !get.logged403) {
    get.logged403 = true;
    const t = /<title>([^<]{0,80})/i.exec(res.body)?.[1] || res.body.slice(0, 80).replace(/\s+/g, " ");
    say("403 pertama: " + path + " server=" + (res.headers.server || "-") + " cf-mitigated=" + (res.headers["cf-mitigated"] || "-") + " body=" + t);
  }
  for (let i = 0; !CI && i < 2 && (res.status === 0 || res.status >= 500 || res.status === 429); i++) {
    await sleep(15_000);
    res = await request(target, { host: h });
  }
  return res;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// ---------------------------------------------------------------- checks
const problems = [];
let checked = 0;
const keyResults = [];
const pageCache = new Map();

async function checkPage(path, kind = "page") {
  const res = await get(path);
  checked++;
  pageCache.set(path, res);
  const p = res.blocked ? [] : pageProblems(path, res, { kind });
  problems.push(...p);
  return { path, res, p };
}

async function runChecks() {
  // Key entry pages.
  for (const path of ["/ms", "/kategori"]) {
    const r = await checkPage(path);
    keyResults.push(r.res);
  }
  if (verdict(problems, checked, keyResults) === "down") return;

  // robots.txt and the owner panel.
  const robots = await get("/robots.txt");
  if (robots.status !== 200) problems.push({ code: "robots-txt", path: "/robots.txt", detail: "HTTP " + robots.status });
  else for (const rule of ["Disallow: /pemilik", "Disallow: /api/"]) if (!robots.body.includes(rule)) problems.push({ code: "robots-txt", path: "/robots.txt", detail: "missing " + rule });
  const owner = await get("/pemilik");
  if (owner.status === 200 && !isNoindex(parseHead(owner.body).robots, owner.headers["x-robots-tag"])) problems.push({ code: "pemilik-indexable", path: "/pemilik", detail: "owner panel has no noindex" });

  // Permanent redirects.
  problems.push(...redirectProblems("/", await get("/"), "/ms"));
  const www = CI ? await get("/kategori/jilbab", { host: "www.koleksidrpinguin.com" }) : await request("https://www.koleksidrpinguin.com/kategori/jilbab");
  problems.push(...redirectProblems("www.koleksidrpinguin.com/kategori/jilbab", www, ORIGIN + "/kategori/jilbab"));

  // Sitemaps.
  const index = await get("/sitemap.xml");
  if (index.status !== 200) { problems.push({ code: "sitemap", path: "/sitemap.xml", detail: "HTTP " + index.status }); return; }
  const children = sitemapLocs(index.body);
  if (!children.length) { problems.push({ code: "sitemap", path: "/sitemap.xml", detail: "no <loc>" }); return; }
  const pageLocs = [];
  const watchLocs = [];
  const watchChildren = children.filter((c) => /sitemap-watch/.test(c));
  const fetchChildren = [...children.filter((c) => !/sitemap-watch/.test(c)), ...(Number.isFinite(WATCH_CHUNKS) ? sample(watchChildren, WATCH_CHUNKS, SEED) : watchChildren)];
  await pool(fetchChildren, Math.min(3, CONCURRENCY), async (child) => {
    const r = await get(child);
    if (r.blocked) return;
    const locs = r.status === 200 ? sitemapLocs(r.body) : [];
    if (r.status !== 200 || !locs.length || /<error|sitemap error/i.test(r.body.slice(0, 500))) {
      problems.push({ code: "sitemap", path: pathOf(child), detail: "HTTP " + r.status + ", " + locs.length + " URLs" });
      return;
    }
    if (/sitemap-watch/.test(child)) watchLocs.push(...locs); else pageLocs.push(...locs);
  });
  say("sitemap: " + children.length + " child sitemaps, " + pageLocs.length + " page URLs, " + watchLocs.length + " watch URLs");
  if (!Number.isFinite(WATCH_CHUNKS) && watchLocs.length < MIN_WATCH) problems.push({ code: "sitemap", path: "/sitemap.xml", detail: "only " + watchLocs.length + " watch URLs (min " + MIN_WATCH + ")" });
  problems.push(...sitemapForbidden(pageLocs));

  // Every category in the sitemap: the bare /kategori/<slug> (Indonesian canonical) plus the /ms and
  // /en copies must be 200, self-canonical and indexable, whatever URL the sitemap happens to list.
  const listed = [...new Set(pageLocs.map(pathOf).filter((p) => { const c = categoryOf(p); return c && !p.includes("/halaman/") && !p.includes("?"); }))];
  const slugs = [...new Set(listed.map((p) => categoryOf(p).slug))];
  const copies = listed.filter((p) => categoryOf(p).prefix && categoryOf(p).prefix !== "id");
  const catPaths = [...new Set([...slugs.map((s) => "/kategori/" + s), ...(CI ? copies : sample(copies, 10, SEED))])];
  await pool(catPaths, CONCURRENCY, (p) => checkPage(p));
  say("category pages checked: " + catPaths.length + " (" + slugs.length + " slugs)");

  // /id/kategori/<slug> copies must 301 to the bare URL (always the ones #261 moved, plus a sample).
  const idSlugs = [...new Set(["malaysia", "jav", "hentai", ...sample(slugs, 3, SEED)])].filter((s) => slugs.includes(s) && !ALLOWED_ID_CATEGORIES.has(s));
  for (const slug of idSlugs) problems.push(...redirectProblems("/id/kategori/" + slug, await get("/id/kategori/" + slug), "/kategori/" + slug));

  // Other sitemap pages (sample).
  const otherPages = pageLocs.map(pathOf).filter((p) => !categoryOf(p) && !p.includes("?"));
  await pool(sample(otherPages, PAGE_SAMPLE, SEED), CONCURRENCY, (p) => checkPage(p));

  // Watch pages (sample, at least a few /ms/watch).
  const watchPaths = watchLocs.map(pathOf);
  const ms = watchPaths.filter((p) => p.startsWith("/ms/watch/"));
  const picked = [...new Set([...sample(ms, 4, SEED), ...sample(watchPaths, WATCH_SAMPLE, SEED + 1)])];
  await pool(picked, CONCURRENCY, (p) => checkPage(p, "watch"));
  say("watch pages checked: " + picked.length);

  // Slugless watch URLs must 301 to the keyword-slug URL.
  const withSlug = picked.filter((p) => /^\/(?:ms\/)?watch\/[^/]+\/[^/]+$/.test(p)).slice(0, 3);
  for (const p of withSlug) {
    const bare = p.replace(/\/[^/]+$/, "");
    problems.push(...redirectProblems(bare, await get(bare), p));
  }
}

// ---------------------------------------------------------------- GitHub / Cloudflare helpers
async function gh(path, { method = "GET", body } = {}) {
  if (!GH) return { ok: false, status: 0, json: null };
  const res = await fetch("https://api.github.com" + path, {
    method,
    headers: { authorization: "Bearer " + GH, accept: "application/vnd.github+json", "user-agent": UA, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res) return { ok: false, status: 0, json: null };
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}

async function cf(path, { method = "GET", body } = {}) {
  const token = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
  if (!token) return { ok: false, status: 0, json: null };
  const res = await fetch("https://api.cloudflare.com/client/v4" + path, {
    method,
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res) return { ok: false, status: 0, json: null };
  const json = await res.json().catch(() => null);
  return { ok: res.ok && json?.success !== false, status: res.status, json };
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function telegram(lines) {
  if (!GH) return;
  try {
    const res = await fetch(ORIGIN + "/api/owner-tools", {
      method: "POST",
      headers: { authorization: "Bearer " + GH, "content-type": "application/json" },
      body: JSON.stringify({ action: "share-alert", lines }),
      signal: AbortSignal.timeout(20_000),
    });
    say("telegram alert: HTTP " + res.status);
  } catch (e) {
    say("telegram alert failed: " + (e?.message || e));
  }
}

async function indexNow(paths) {
  const urlList = [...new Set(paths)].filter((p) => p.startsWith("/") && !p.startsWith("/pemilik") && !p.startsWith("/api/")).slice(0, 100).map((p) => ORIGIN + p);
  if (!urlList.length) return null;
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: "koleksidrpinguin.com", key: INDEXNOW_KEY, keyLocation: ORIGIN + "/" + INDEXNOW_KEY + ".txt", urlList }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  return "IndexNow " + urlList.length + " URL -> HTTP " + (res ? res.status : "error");
}

/** Pages whose problems disappear on a cache-busted fetch: stale edge cache. */
async function staleCachePaths() {
  const contentBad = [...new Set(problems.filter((p) => p.path.startsWith("/") && !p.code.startsWith("http") && pageCache.has(p.path)).map((p) => p.path))].slice(0, 30);
  const stale = [];
  for (const path of contentBad) {
    const sep = path.includes("?") ? "&" : "?";
    const res = await get(path + sep + "seo_guard=" + Date.now());
    const left = pageProblems(path, res, { kind: path.includes("/watch/") ? "watch" : "page" })
      .filter((p) => !(p.code === "canonical-mismatch" && p.detail.includes("seo_guard=")));
    if (!left.length) stale.push(path);
  }
  return stale;
}

async function purge(paths) {
  const zone = await cf("/zones?name=koleksidrpinguin.com");
  const id = zone.json?.result?.[0]?.id;
  if (!id) return "Cloudflare purge: token tidak punya akses zone (HTTP " + zone.status + "), dilewati";
  const files = paths.flatMap((p) => [ORIGIN + p]).slice(0, 30);
  const r = await cf("/zones/" + id + "/purge_cache", { method: "POST", body: { files } });
  return "Cloudflare purge " + files.length + " URL -> " + (r.ok ? "OK" : "gagal (HTTP " + r.status + ", kemungkinan izin token)");
}

/** Newest main commit carrying a Workers Builds check, and its conclusion. */
async function latestBuild() {
  const commits = await gh("/repos/" + REPO + "/commits?sha=main&per_page=15");
  if (!commits.ok || !Array.isArray(commits.json)) return null;
  for (const c of commits.json) {
    const runs = await gh("/repos/" + REPO + "/commits/" + c.sha + "/check-runs?check_name=" + encodeURIComponent(BUILD_CHECK));
    const run = runs.json?.check_runs?.[0];
    if (run) return { sha: c.sha, message: c.commit?.message || "", status: run.status, conclusion: run.conclusion, headSha: commits.json[0].sha };
  }
  return null;
}

async function retryDeploy(build) {
  if (/\[seo-guard\] redeploy/.test(build.message)) {
    problems.push({ code: "deploy-failed", path: "Workers Builds", detail: "deploy gagal lagi setelah retry otomatis (" + build.sha.slice(0, 7) + "); perlu perbaikan kode" });
    return "Deploy retry sudah pernah dicoba untuk build ini, tidak diulang";
  }
  try {
    git("config", "user.name", "seo-guard[bot]");
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com");
    git("fetch", "-q", "origin", "main");
    git("checkout", "-q", "-B", "main", "origin/main");
    git("commit", "--allow-empty", "-m", "ci: ulang deploy Workers Builds untuk " + build.sha.slice(0, 7) + " [seo-guard] redeploy");
    git("push", "-q", "origin", "main");
    return "Deploy " + build.sha.slice(0, 7) + " gagal -> commit kosong dipush untuk memicu ulang Workers Builds";
  } catch (e) {
    problems.push({ code: "deploy-failed", path: "Workers Builds", detail: "deploy " + build.sha.slice(0, 7) + " gagal dan retry otomatis tidak bisa dipush" });
    return "Retry deploy gagal: " + String(e.message || e).split("\n")[0];
  }
}

async function rollback() {
  const account = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  if (account) {
    const deps = await cf("/accounts/" + account + "/workers/scripts/" + WORKER + "/deployments");
    const list = deps.json?.result?.deployments || [];
    const prev = list[1]?.versions?.[0]?.version_id;
    if (deps.ok && prev) {
      const r = await cf("/accounts/" + account + "/workers/scripts/" + WORKER + "/deployments", { method: "POST", body: { strategy: "percentage", versions: [{ version_id: prev, percentage: 100 }], annotations: { "workers/message": "seo-guard: site down, rollback" } } });
      if (r.ok) return "Situs DOWN -> Cloudflare rollback ke versi sebelumnya " + prev;
    }
  }
  // Fallback: revert the newest code commit of the last 12 h (deploys previous code via Workers Builds).
  try {
    git("fetch", "-q", "origin", "main");
    git("checkout", "-q", "-B", "main", "origin/main");
    const recentRevert = git("log", "--since=24 hours ago", "--format=%s", "origin/main").split("\n").some((s) => /\[seo-guard\] rollback/.test(s));
    if (recentRevert) return "Situs DOWN, tapi auto-revert sudah dipakai dalam 24 jam terakhir; tidak diulang";
    const rows = git("log", "--since=12 hours ago", "--format=%H%x09%P%x09%s", "origin/main").split("\n").filter(Boolean);
    const target = rows.map((r) => r.split("\t")).find(([, , s]) => !isDataOrBotCommit(s));
    if (!target) return "Situs DOWN, tidak ada commit kode dalam 12 jam terakhir untuk di-revert (kemungkinan masalah Cloudflare)";
    const [sha, parents] = target;
    git("config", "user.name", "seo-guard[bot]");
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com");
    const args = ["revert", "--no-edit"];
    if (parents.split(" ").length > 1) args.push("-m", "1");
    git(...args, sha);
    git("commit", "--amend", "-m", "Revert " + sha.slice(0, 7) + ": situs down setelah deploy [seo-guard] rollback");
    git("push", "-q", "origin", "main");
    return "Situs DOWN -> revert " + sha.slice(0, 7) + " dipush (Workers Builds deploy ulang kode sebelumnya)";
  } catch (e) {
    return "Rollback gagal: " + String(e.message || e).split("\n")[0];
  }
}

// ---------------------------------------------------------------- main
await runChecks();
let v = verdict(problems, checked, keyResults);
const repairs = [];
// Cloudflare challenged the runner: results are not about the site. Report and stop, no issue/repair.
if (!CI && blockedCount && (blockedCount >= 5 || keyResults.some((r) => r.blocked))) {
  say("SKIP: Cloudflare memblok/menantang runner GitHub (" + blockedCount + " jawaban 403 challenge). Hasil tidak dipakai; tidak ada issue/repair.");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "## SEO guard\n\n\u0060\u0060\u0060\n" + log.join("\n") + "\n\u0060\u0060\u0060\n");
  console.log("::warning::SEO guard dilewati: runner kena challenge Cloudflare (" + blockedCount + "x 403)");
  process.exit(0);
}

if (REPAIR && v === "down") {
  // Confirm: 2 more checks ~60 s apart before touching anything.
  for (let i = 0; i < 2 && v === "down"; i++) {
    await sleep(60_000);
    const again = await Promise.all(["/ms", "/kategori"].map((p) => get(p)));
    if (!again.every((r) => r.status === 0 || r.status >= 500)) v = "recovered";
  }
  if (v === "down") repairs.push(await rollback());
  else {
    problems.length = 0; checked = 0; keyResults.length = 0;
    await runChecks();
    v = verdict(problems, checked, keyResults);
  }
}

let issue = null;
if (REPAIR) {
  const build = await latestBuild();
  if (build) {
    say("Workers Builds terakhir: " + build.sha.slice(0, 7) + " " + build.status + "/" + (build.conclusion || "-"));
    if (build.status === "completed" && ["failure", "timed_out", "startup_failure"].includes(build.conclusion || "")) repairs.push(await retryDeploy(build));
  }
  const stale = problems.length ? await staleCachePaths() : [];
  if (stale.length) {
    repairs.push(await purge(stale));
    const ping = await indexNow(stale);
    if (ping) repairs.push(ping);
  }
  const found = await gh("/repos/" + REPO + "/issues?state=open&labels=seo-guard&per_page=5");
  issue = Array.isArray(found.json) ? found.json[0] || null : null;
  const prev = issue ? readIssueState(issue.body) : null;
  if (prev?.paths?.length) {
    const nowBad = new Set(problems.map((p) => p.path));
    const recovered = prev.paths.filter((p) => !nowBad.has(p) && p.startsWith("/"));
    const ping = await indexNow(recovered);
    if (ping) repairs.push("pulih: " + ping);
  }
}

for (const p of problems) say("FAIL " + p.code + " " + p.path + " — " + p.detail);
for (const r of repairs) say("REPAIR " + r);
say("verdict: " + v + ", pages checked " + checked + ", problems " + problems.length);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "## SEO guard" + (CI ? " (CI)" : "") + "\n\n\u0060\u0060\u0060\n" + log.join("\n") + "\n\u0060\u0060\u0060\n");

if (CI) process.exit(problems.length ? 1 : 0);

let exitCode = 0;
if (REPAIR && GH) {
  const runUrl = process.env.GITHUB_RUN_ID ? "https://github.com/" + REPO + "/actions/runs/" + process.env.GITHUB_RUN_ID : "";
  if (problems.length) {
    const body = issueBody(problems, { verdictText: v, runUrl, repairs });
    const prev = issue ? readIssueState(issue.body) : null;
    const changed = !prev || prev.fingerprint !== fingerprint(problems);
    if (!issue) {
      await gh("/repos/" + REPO + "/labels", { method: "POST", body: { name: "seo-guard", color: "d93f0b", description: "Otomatis: SEO guard" } });
      const r = await gh("/repos/" + REPO + "/issues", { method: "POST", body: { title: "SEO guard: masalah di situs live", body, labels: ["seo-guard"] } });
      say("issue dibuat: " + (r.json?.html_url || "HTTP " + r.status));
    } else {
      await gh("/repos/" + REPO + "/issues/" + issue.number, { method: "PATCH", body: { body } });
      if (changed) await gh("/repos/" + REPO + "/issues/" + issue.number + "/comments", { method: "POST", body: { body: "Daftar masalah berubah (" + problems.length + "). " + runUrl } });
      say("issue #" + issue.number + " di-update" + (changed ? " (berubah)" : " (sama, tanpa notifikasi)"));
    }
    if (changed) {
      await telegram(["SEO guard: " + v + ", " + problems.length + " masalah", ...problems.slice(0, 8).map((p) => p.code + " " + p.path), ...repairs.slice(0, 3)]);
      exitCode = 1;
    }
  } else if (issue) {
    await gh("/repos/" + REPO + "/issues/" + issue.number + "/comments", { method: "POST", body: { body: "Semua cek SEO lulus lagi. " + repairs.join("; ") + " " + runUrl } });
    await gh("/repos/" + REPO + "/issues/" + issue.number, { method: "PATCH", body: { state: "closed" } });
    await telegram(["SEO guard: pulih, semua cek lulus"]);
    say("issue #" + issue.number + " ditutup");
  }
} else if (problems.length) exitCode = 1;
process.exit(exitCode);
