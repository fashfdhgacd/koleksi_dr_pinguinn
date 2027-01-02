/**
 * Incremental prerender cache (Jan 2, 2027: builds took ~17 min, ~13 of them re-rendering ~60k pages
 * although only a few hundred change per upload).
 *
 * Watch pages (3 languages) and their detail/related JSON are the bulk of the work and rarely change,
 * so they are kept between builds in the private R2 bucket `kdp-build-cache` (one brotli'd tar, ~100 MB).
 * Listing pages (home, categories, pagination) shift on every upload and are always rendered.
 *
 * A cached watch page is reused only when ALL of these hold:
 *  - same code (hash of the source tree, data files excluded) and same global KV config,
 *  - the last full render is younger than FULL_EVERY_MS (views/likes counts are refreshed daily),
 *  - its own video and every video it links to have the same fingerprint (catalog entry, poster,
 *    owner hide/edit/block/review state). A hidden, blocked or edited video therefore re-renders its
 *    own page (which then drops out) and every cached page that links to it.
 * Anything unexpected (no cache, download error, bad manifest) means a full render, exactly as before.
 */
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, statSync, createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";
import zlib from "node:zlib";

export const CACHE_VERSION = 1;
export const FULL_EVERY_MS = 24 * 3600_000;
export const BUCKET = "kdp-build-cache";
export const OBJECT_KEY = `prerender-v${CACHE_VERSION}.tar.br`;
export const WATCH_RE = /^\/(?:(?:ms|en|id)\/)?watch\/([^/]+)\//;

const sha = (s) => createHash("sha1").update(s).digest("hex");

/** Files whose change never alters rendered HTML: data (fingerprinted per video), bots, docs, tests. */
const CODE_SKIP = [
  /^data\//, /^public\//, /^sites\//, /^\.github\//, /^stats-history\//, /^docs\//, /^anti-blokir\//,
  /^extensions\//, /^tmp\//, /\.md$/i, /\.test\.[a-z]+$/, /\.py$/,
  /^src\/lib\/catalog\/(?:video-stats|site-likes|rank-periods|rank-periods-meta|posters|dead-sources|catalog-blocklist)\.json$/,
];
const BUILD_SCRIPTS = new Set(["scripts/prerender.mjs", "scripts/prerender-cache.mjs", "scripts/cf-front.mjs", "scripts/cf-worker-entry.mjs", "scripts/cf-patch-wrangler.mjs", "scripts/with-app-env.mjs", "scripts/check-catalog.mjs", "scripts/migrate.mjs"]);

export function codeFilter(path) {
  if (path.startsWith("scripts/")) return BUILD_SCRIPTS.has(path);
  return !CODE_SKIP.some((re) => re.test(path));
}

/** Hash of the source tree from git (blob ids, no history needed). null when git is unavailable. */
export function codeKey(root) {
  const r = spawnSync("git", ["ls-tree", "-r", "HEAD"], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return null;
  const lines = r.stdout.split("\n").filter((l) => {
    const tab = l.indexOf("\t");
    return tab > 0 && codeFilter(l.slice(tab + 1));
  });
  return lines.length ? sha(lines.join("\n")) : null;
}

/** KV keys that affect every page (hero, satellites, allowed hosts). Per-video and counter keys are not global. */
// Only keys that change public pages. kiriman:videy:v1 (visitor submissions, private until approved)
// changed on every submission and forced a full render each build (Jan 2, 2027), so it is left out.
export const GLOBAL_KV = ["owner:hero:v1", "owner:satelit:v1", "embed:allowed-hosts:v1"];
export const PER_VIDEO_KV = /^owner:(?:hide|edit|catalog-block|unhide|review-state|flag-review):/;

export function globalKey(kvRows) {
  const m = new Map(kvRows.map((r) => [r.key, r.value]));
  return sha(GLOBAL_KV.map((k) => `${k}=${m.get(k) ?? ""}`).join("\n"));
}

/** Data files fingerprinted per video (titles, posters, embeds, dead sources, blocklist). Counters are not. */
export function dataFiles(root) {
  const out = [];
  const dir = join(root, "data");
  if (existsSync(dir)) for (const f of readdirSync(dir)) if (f.endsWith(".json")) out.push(join(dir, f));
  for (const f of ["posters.json", "dead-sources.json", "catalog-blocklist.json"]) {
    const p = join(root, "src/lib/catalog", f);
    if (existsSync(p)) out.push(p);
  }
  return out;
}

/**
 * Per-video fingerprints. Every object with a string `id` in the data files is a catalog entry; its
 * `code` is an alias (dead-sources keys by code). Then every per-video structure (data lookups and
 * owner KV state) adds the value it holds under an id or alias: an object key, or a string in an array.
 */
export function fingerprints(jsonDocs) {
  const parts = new Map(); // id -> string[]
  const alias = new Map(); // id|code -> id
  const add = (id, s) => {
    let a = parts.get(id);
    if (!a) parts.set(id, (a = []));
    a.push(s);
  };
  const collect = (v, depth = 0) => {
    if (depth > 6 || v == null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) collect(x, depth + 1);
      return;
    }
    if (typeof v.id === "string" && v.id) {
      alias.set(v.id, v.id);
      if (typeof v.code === "string" && v.code && !alias.has(v.code)) alias.set(v.code, v.id);
      add(v.id, JSON.stringify(v));
      return;
    }
    for (const x of Object.values(v)) collect(x, depth + 1);
  };
  for (const d of jsonDocs) collect(d.json);
  const refer = (v, tag, depth = 0) => {
    if (depth > 6 || v == null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) {
        if (typeof x === "string") {
          const id = alias.get(x);
          if (id) add(id, `${tag}[]`);
        } else refer(x, tag, depth + 1);
      }
      return;
    }
    if (typeof v.id === "string") return; // catalog entry, already collected
    for (const [k, x] of Object.entries(v)) {
      const id = alias.get(k);
      if (id) add(id, `${tag}.${k}=${JSON.stringify(x)}`);
      else refer(x, tag, depth + 1);
    }
  };
  for (const d of jsonDocs) refer(d.json, d.tag);
  const fp = {};
  for (const [id, a] of parts) fp[id] = sha(a.sort().join("\n")).slice(0, 16);
  return fp;
}

export function loadFingerprints(root, kvRows) {
  const docs = [];
  for (const f of dataFiles(root)) {
    try {
      docs.push({ tag: f.slice(root.length + 1), json: JSON.parse(readFileSync(f, "utf8")) });
    } catch {
      /* unreadable file: its videos simply get no entry (treated as changed) */
    }
  }
  for (const r of kvRows) {
    if (!PER_VIDEO_KV.test(r.key)) continue;
    try {
      docs.push({ tag: r.key, json: JSON.parse(r.value) });
    } catch {
      docs.push({ tag: r.key, json: null });
    }
  }
  return fingerprints(docs);
}

/** Ids whose fingerprint differs (new, changed, or gone) between two fingerprint maps. */
export function dirtyIds(prev, cur) {
  const d = new Set();
  for (const [id, h] of Object.entries(cur)) if (prev[id] !== h) d.add(id);
  for (const id of Object.keys(prev)) if (!(id in cur)) d.add(id);
  return d;
}

export function watchIdOf(path) {
  const m = path.match(WATCH_RE);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

/** Full render or incremental, and why. */
export function decideMode({ manifest, code, global, now, force }) {
  if (force) return { incremental: false, why: "forced full render" };
  if (!manifest) return { incremental: false, why: "no cache yet" };
  if (manifest.v !== CACHE_VERSION) return { incremental: false, why: "cache format changed" };
  if (!code || manifest.code !== code) return { incremental: false, why: "code changed" };
  if (manifest.global !== global) return { incremental: false, why: "site settings changed" };
  if (!(now - Number(manifest.fullAt) < FULL_EVERY_MS)) return { incremental: false, why: "daily full render" };
  return { incremental: true, why: "incremental" };
}

/** A cached page may be reused when neither its own video nor any linked video changed. */
export function canReuse(entry, id, dirty) {
  if (!entry || !id || dirty.has(id)) return false;
  for (const r of entry.refs || []) if (dirty.has(r)) return false;
  return true;
}

// ---------------------------------------------------------------- pack / unpack
/**
 * Streams tar -> brotli -> file. A full site is ~2.9 GB of raw HTML/JSON (Jan 2, 2027), over Node's
 * 2 GiB single-buffer limit, so nothing here may read the whole archive into memory.
 */
export async function packDir(dir, relFiles, outFile) {
  const list = join(dir, "..", "prerender-cache.list");
  writeFileSync(list, relFiles.join("\n"));
  let raw = 0;
  try {
    const tar = spawn("tar", ["-cf", "-", "-C", dir, "-T", list], { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    tar.stderr.on("data", (d) => (err = (err + d).slice(-300)));
    const done = new Promise((res) => tar.on("close", res));
    tar.stdout.on("data", (d) => (raw += d.length));
    const br = zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 } });
    await pipeline(tar.stdout, br, createWriteStream(outFile));
    const code = await done;
    if (code !== 0) throw new Error(`tar create failed: ${err}`);
  } finally {
    rmSync(list, { force: true });
  }
  return { raw, packed: statSync(outFile).size };
}

export async function unpackTo(file, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tar = spawn("tar", ["-xf", "-", "-C", dir], { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  tar.stderr.on("data", (d) => (err = (err + d).slice(-300)));
  const done = new Promise((res) => tar.on("close", res));
  await pipeline(createReadStream(file), zlib.createBrotliDecompress(), tar.stdin);
  const code = await done;
  if (code !== 0) throw new Error(`tar extract failed: ${err}`);
}

export function fileSize(p) {
  try {
    return statSync(p).size;
  } catch {
    return 0;
  }
}
