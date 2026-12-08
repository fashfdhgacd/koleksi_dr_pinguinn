#!/usr/bin/env node
/**
 * FediNSFW (PieFed, https://fedinsfw.app) auto-poster (GitHub Actions,
 * .github/workflows/fedinsfw-post.yml, every 8 h = about 3 posts/day).
 *
 * One run = exactly ONE link post: the newest professional-JAV catalog item (category "jav" with a
 * studio product code in the title, live in the public sitemap, passing the strict denylist in
 * scripts/lib/fedinsfw-post-lib.mjs), not posted before, into `porn` and `nsfwhardcore` in turn.
 * Every post is nsfw:true, titled "[JAV] <clean title> (via koleksidrpinguin.com)", linking to
 * /en/watch/<id> with UTM tags. Posted ids live in data/fedinsfw-posted.json (committed by the
 * workflow, [skip ci]).
 *
 * API (PieFed alpha, Lemmy-compatible): POST /api/alpha/user/login {username,password} -> {jwt};
 * GET /api/alpha/community?name=... (public) -> community_view.community.id;
 * POST /api/alpha/post {title, community_id, url, body, nsfw} with "Authorization: Bearer <jwt>".
 * Any non-2xx (401/403/429, "banned", ...) fails the job loudly: no retry loops.
 *
 * Env: FEDINSFW_PASSWORD (GitHub secret, never logged), FEDINSFW_USERNAME (optional, default
 * koleksidrpinguin). If the password is missing the script exits 0 with a skip message.
 *
 *   node scripts/fedinsfw-post.mjs            post (needs env)
 *   node scripts/fedinsfw-post.mjs --dry-run  print what would be posted, no login, no writes
 */
import { readFile, readdir, writeFile } from "node:fs/promises";
import {
  INSTANCE, MAX_JITTER_MS, ORIGIN, USERNAME_DEFAULT, buildPostBody, isHardStop, nextCommunity, pickNext,
} from "./lib/fedinsfw-post-lib.mjs";

const BASE = process.env.FEDINSFW_INSTANCE || INSTANCE; // override only for local mock tests
const STATE = new URL("../data/fedinsfw-posted.json", import.meta.url);
const DATA_DIR = new URL("../data/", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const UA = "koleksi-fedinsfw-post/1.0 (+https://koleksidrpinguin.com)";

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

/** Video ids in the LIVE sitemap: public and indexable only (hidden / review-pending are not listed). */
async function liveIds() {
  const index = await getText(`${ORIGIN}/sitemap.xml`);
  const maps = [...index.matchAll(/<loc>([^<]+sitemap-watch-[^<]+)<\/loc>/g)].map((m) => m[1]);
  const ids = new Set();
  for (const m of maps) {
    const xml = await getText(m);
    for (const x of xml.matchAll(/<loc>https:\/\/koleksidrpinguin\.com\/watch\/([^<?#/]+)<\/loc>/g)) {
      ids.add(decodeURIComponent(x[1]));
    }
  }
  return ids;
}

async function loadCatalog() {
  const names = (await readdir(DATA_DIR)).filter((f) => /^putarin-latest(-p\d+)?\.json$/.test(f));
  const items = [];
  for (const f of names) {
    const d = await readJson(new URL(f, DATA_DIR), []);
    if (Array.isArray(d)) items.push(...d);
  }
  return items;
}

/** One API call. Throws on any non-2xx with the server's own message (never the request body). */
async function api(path, { method = "GET", jwt, body, secrets = [] } = {}) {
  const res = await fetch(new URL(`/api/alpha${path}`, BASE), {
    method,
    headers: {
      "user-agent": UA,
      accept: "application/json",
      ...(body ? { "content-type": "application/json" } : {}),
      ...(jwt ? { authorization: `Bearer ${jwt}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = {};
  }
  if (!res.ok) {
    let msg = String(data?.message || data?.error || data?.status || text.slice(0, 200) || "").trim();
    for (const s of secrets) if (s) msg = msg.split(s).join("[redacted]");
    throw Object.assign(new Error(`${method} ${path}: HTTP ${res.status} ${msg}`.trim()), {
      status: res.status,
      hard: isHardStop(res.status, msg),
    });
  }
  return data;
}

/** Public community lookup (no login). Refuses removed / banned / mod-only / non-NSFW communities. */
async function resolveCommunity(name) {
  const data = await api(`/community?name=${encodeURIComponent(name)}`);
  const c = data?.community_view?.community;
  if (!c || !Number.isInteger(c.id)) throw new Error(`komunitas ${name} tidak ditemukan`);
  if (c.removed || c.deleted || c.banned) throw new Error(`komunitas ${name} dihapus/dibanned`);
  if (c.restricted_to_mods) throw new Error(`komunitas ${name} hanya untuk moderator`);
  if (c.nsfw !== true) throw new Error(`komunitas ${name} tidak ditandai NSFW`);
  return { id: c.id, name: c.name || name, nsfw: !!c.nsfw };
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

async function main() {
  const password = String(process.env.FEDINSFW_PASSWORD || "");
  const username = String(process.env.FEDINSFW_USERNAME || "").trim() || USERNAME_DEFAULT;
  if (!DRY && !password) {
    console.log("FEDINSFW_PASSWORD belum di-set. Lewati (tidak gagal).");
    return;
  }

  const state = JSON.parse(await readFile(STATE, "utf8"));
  if (!Array.isArray(state?.posted)) throw new Error("riwayat posting tidak valid");
  const items = await loadCatalog();
  const ids = await liveIds();
  console.log(`Katalog Putarin: ${items.length} item · sitemap live: ${ids.size} video · sudah diposting: ${state.posted.length}.`);
  const picked = pickNext(items, ids, state);
  for (const [id, why] of picked.skipped.slice(0, 15)) console.log(`  lewati ${id}: ${why}`);
  if (picked.skipped.length > 15) console.log(`  … +${picked.skipped.length - 15} lainnya.`);
  const item = picked.item;
  if (!item) {
    console.log("Tidak ada video JAV baru yang lolos cek. Tidak posting.");
    return;
  }

  const communityName = nextCommunity(state);
  const community = await resolveCommunity(communityName);
  console.log(`Komunitas: ${community.name} (id ${community.id}, nsfw=${community.nsfw}).`);
  const body = buildPostBody(item, community.id);
  console.log(`Pilih ${item.id}: ${body.title}`);
  console.log(`Link: ${body.url}`);

  if (DRY) {
    console.log("(dry run) tidak login, tidak posting. Request yang akan dikirim:");
    console.log(JSON.stringify({ POST: `${INSTANCE}/api/alpha/post`, as: username, body }, null, 2));
    return;
  }

  const jitter = Math.floor(Math.random() * MAX_JITTER_MS * (process.env.FEDINSFW_NO_JITTER ? 0 : 1));
  console.log(`Tunggu ${Math.round(jitter / 1000)} dtk sebelum login.`);
  await sleep(jitter);

  const secrets = [password];
  const login = await api("/user/login", { method: "POST", body: { username, username_or_email: username, password }, secrets });
  const jwt = String(login?.jwt || "");
  if (!jwt) throw new Error("login tidak mengembalikan jwt");
  secrets.push(jwt);

  const res = await api("/post", { method: "POST", jwt, body, secrets });
  const post = res?.post_view?.post || {};
  const web = post.ap_id || (post.id ? `${BASE}/post/${post.id}` : "");
  state.posted.push({
    id: String(item.id),
    title: body.title,
    source_title: item.title,
    community: community.name,
    post_id: post.id ?? null,
    url: web,
    at: new Date().toISOString(),
  });
  await writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`);
  console.log(`Terposting di ${community.name}: ${web || "(tanpa url dari server)"}`);
}

main().catch((e) => {
  const password = String(process.env.FEDINSFW_PASSWORD || "");
  const msg = password ? String(e.message).split(password).join("[redacted]") : String(e.message);
  console.error(`GAGAL${e.hard ? " (stop keras: ban/limit/auth)" : ""}: ${msg}`);
  process.exit(1);
});
