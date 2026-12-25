#!/usr/bin/env node
/**
 * rentry.co auto-poster (GitHub Actions, .github/workflows/post-rentry.yml).
 *
 * One run = ONE new public rentry.co Markdown page listing 8-12 videos from the LIVE sitemap,
 * filtered exactly like the justpaste.it poster (scripts/lib/paste-roundup-lib.mjs: justpaste
 * blockReason + Andini Permata + LuluStream + locked), unposted first, repeats shuffled once all
 * were used. Language lane rotates en -> ms -> id; the page also carries short lines in the other
 * two languages. Links: /en|/ms|/watch/<id>/<slug>?utm_source=rentry&utm_medium=paste&utm_campaign=organic.
 * Dead watch pages (not HTTP 200) are dropped before posting.
 * No account needed: GET https://rentry.co/ sets the csrftoken cookie, POST /api/new creates a page.
 * Optional master index page: only maintained when the secret RENTRY_EDIT_CODE is set (used as the
 * custom edit code, never committed; the repo is public). State: data/rentry-posted.json ([skip ci]).
 *
 *   node scripts/post-rentry.mjs --dry-run   build and print the page, post nothing
 *   node scripts/post-rentry.mjs             post
 */
import { ORIGIN } from "./lib/justpaste-post-lib.mjs";
import {
  MIN_ITEMS, buildIndex, buildRoundup, contentLooksSafe, emptyState, nextLane, normalizeState, pickRoundup, recordPost, watchUrl,
} from "./lib/paste-roundup-lib.mjs";
import { dropDeadLinks, liveHubs, loadCatalog, readJson, saveState, watchPage } from "./lib/paste-runtime.mjs";

const RENTRY = process.env.RENTRY_ORIGIN || "https://rentry.co";
const SOURCE = "rentry";
const STATE = process.env.RENTRY_STATE_FILE ? new URL(`file://${process.env.RENTRY_STATE_FILE}`) : new URL("../data/rentry-posted.json", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const UA = "Mozilla/5.0 (compatible; koleksi-rentry-post/1.0; +https://koleksidrpinguin.com)";

function cookiesFrom(res, jar) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const c of list) {
    const [kv] = c.split(";");
    const i = kv.indexOf("=");
    if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
  }
}

async function rentrySession() {
  const jar = new Map();
  const res = await fetch(`${RENTRY}/` , { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`rentry.co GET -> HTTP ${res.status}`);
  cookiesFrom(res, jar);
  const html = await res.text();
  const csrf = jar.get("csrftoken") || (html.match(/name="csrfmiddlewaretoken" value="([^"]+)"/) || [])[1];
  if (!csrf) throw new Error("rentry.co: csrftoken tidak ditemukan");
  return { jar, csrf };
}

async function rentryPost(path, fields, session) {
  const body = new URLSearchParams({ csrfmiddlewaretoken: session.csrf, ...fields });
  const res = await fetch(`${RENTRY}${path}`, {
    method: "POST",
    headers: {
      "user-agent": UA,
      referer: `${RENTRY}`,
      "content-type": "application/x-www-form-urlencoded",
      cookie: [...session.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "),
    },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || String(data.status) !== "200") {
    throw new Error(`rentry ${path} -> HTTP ${res.status} ${JSON.stringify({ ...data, edit_code: data.edit_code ? "***" : undefined }).slice(0, 300)}`);
  }
  return data;
}

async function verifyLive(url, mustContain) {
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA } });
      const html = await r.text();
      const links = (html.match(/href="https:\/\/koleksidrpinguin\.com[^"]*utm_source=rentry[^"]*"/g) || []).length;
      console.log(`Cek halaman: ${url} HTTP ${r.status} · link koleksidrpinguin (utm_source=rentry) ${links} · judul ada: ${html.includes(mustContain) ? "ya" : "tidak"}`);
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
  const state = normalizeState(await readJson(STATE, emptyState()));
  const catalog = await loadCatalog(UA);
  const lane = nextLane(state);
  const picked = pickRoundup(catalog, state);
  console.log(`Sitemap live: ${catalog.length} video · aman: ${picked.safeCount} · belum diposting tersisa: ${picked.freshLeft} · ulang: ${picked.repeated} · lane: ${lane}`);
  console.log(`Dilewati: ${JSON.stringify(picked.skipped)}`);
  let items = await dropDeadLinks(picked.items, (it) => watchPage(it), UA);
  if (items.length < MIN_ITEMS) {
    // Refill from the remaining safe pool if dead links dropped us under the minimum.
    const again = pickRoundup(catalog.filter((c) => !items.some((x) => x.id === c.id)), state, { max: MIN_ITEMS + 4 });
    const extra = await dropDeadLinks(again.items, (it) => watchPage(it), UA);
    items = [...items, ...extra].slice(0, picked.target);
  }
  if (items.length < MIN_ITEMS) {
    console.log(`SKIP: hanya ${items.length} video layak (minimal ${MIN_ITEMS}). Tidak posting.`);
    return 0;
  }
  const hubs = await liveHubs(lane, UA);
  const previous = state.posts.map((p) => p.url).filter(Boolean).reverse();
  const page = buildRoundup(items, { source: SOURCE, lane, format: "md", hubs, previous: previous.slice(0, 10), now });
  if (!contentLooksSafe(page.body + page.title)) throw new Error("konten memuat nama terlarang, batal");
  console.log(`Halaman: ${page.title} (${items.length} video, hub: ${hubs.map((h) => h.path).join(", ") || "-"} )`);
  for (const it of items) console.log(`  ${it.id}: ${it.title}`);
  if (DRY) {
    console.log("=== DRY RUN (tidak posting) ===");
    console.log(page.body);
    return 0;
  }
  const session = await rentrySession();
  const editCode = process.env.RENTRY_EDIT_CODE || "";
  const fields = { text: page.body };
  if (editCode.length >= 1 && editCode.length <= 100) fields.edit_code = editCode;
  const created = await rentryPost("/api/new", fields, session);
  const url = created.url;
  recordPost(state, { at: now.toISOString(), url, slug: created.url_short, title: page.title, lane, ids: items.map((x) => x.id) }, items.map((x) => x.id), now);
  await saveState(STATE, state);
  console.log(`Terposting: ${url}`);
  const ok = await verifyLive(url, "");
  if (!ok) console.warn("Peringatan: halaman belum terverifikasi HTTP 200 dengan link.");

  // Optional master index (needs the edit code secret; never stored in the repo).
  if (editCode) {
    try {
      const idx = buildIndex(state.posts, { source: SOURCE, format: "md" });
      if (state.index?.slug) {
        await rentryPost(`/api/edit/${encodeURIComponent(state.index.slug)}`, { edit_code: editCode, text: idx.body }, session);
        console.log(`Indeks diperbarui: ${RENTRY}/${state.index.slug}`);
      } else {
        const made = await rentryPost("/api/new", { text: idx.body, edit_code: editCode }, session);
        state.index = { slug: made.url_short, url: made.url };
        await saveState(STATE, state);
        console.log(`Indeks dibuat: ${made.url}`);
      }
    } catch (e) {
      console.warn(`Indeks dilewati: ${e.message}`);
    }
  }
  return ok ? 0 : 1;
}

main().then(
  (c) => process.exit(c),
  (e) => {
    console.error(`GAGAL: ${e.message}`);
    process.exit(1);
  },
);
