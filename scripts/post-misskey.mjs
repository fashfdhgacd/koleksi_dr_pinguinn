#!/usr/bin/env node
/**
 * misskey.io auto-poster (GitHub Actions, .github/workflows/post-misskey.yml).
 *
 * One run = ONE public note with 2-3 video links + 1 category hub link, videos from the LIVE sitemap,
 * filtered exactly like the justpaste.it / rentry / pastelink posters (scripts/lib/paste-roundup-lib.mjs:
 * justpaste blockReason + Andini Permata + LuluStream + locked), unposted first, repeats shuffled once
 * all were used. Language lane rotates en -> ms -> id.
 * Links: /en|/ms|/watch/<id>/<slug>?utm_source=misskey&utm_medium=social&utm_campaign=organic.
 * Dead watch pages (canonical page not HTTP 200) are dropped before posting.
 * Every note carries a CW ("18+ NSFW / Adult Video") and the #NSFW #R18 tags: misskey.io requires CW on
 * sensitive text-only notes (NSFW guideline).
 *
 * API: POST https://misskey.io/api/notes/create (permission write:notes), JSON body
 *   { i, text (<= 3000 chars), cw (1-100 chars), visibility: "public", localOnly: false }.
 * Env: MISSKEY_API_TOKEN (GitHub secret, never logged). Without it the run SKIPs cleanly.
 * State: data/misskey-posted.json ([skip ci]).
 *
 *   node scripts/post-misskey.mjs --dry-run   build and print the JSON payload, post nothing
 *   node scripts/post-misskey.mjs             post
 */
import { ORIGIN } from "./lib/justpaste-post-lib.mjs";
import {
  contentLooksSafe, emptyState, nextLane, normalizeState, pickRoundup, recordPost,
} from "./lib/paste-roundup-lib.mjs";
import { dropDeadLinks, liveHubs, loadCatalog, readJson, saveState, watchPage } from "./lib/paste-runtime.mjs";

const API = process.env.MISSKEY_API || "https://misskey.io/api";
const SOURCE = "misskey";
const STATE = process.env.MISSKEY_STATE_FILE ? new URL(`file://${process.env.MISSKEY_STATE_FILE}`) : new URL("../data/misskey-posted.json", import.meta.url);
const DRY = process.argv.includes("--dry-run");
const UA = "koleksi-misskey-post/1.0 (+https://koleksidrpinguin.com)";
const MIN_LINKS = 2;
const MAX_LINKS = 3;
const MAX_TEXT = 3000;
const CW = "18+ NSFW / Adult Video";
const TAGS = "#NSFW #R18";

const PREFIX = { en: "/en", ms: "/ms", id: "" };
const HOME_PREFIX = { en: "/en", ms: "/ms", id: "/id" };

function link(path, lang) {
  const q = new URLSearchParams({ utm_source: SOURCE, utm_medium: "social", utm_campaign: "organic" });
  if (path === "" || path === "/") return `${ORIGIN}${HOME_PREFIX[lang] || "/id"}?${q}`;
  return `${ORIGIN}${PREFIX[lang] || ""}${path}?${q}`;
}

function videoLink(item, lang) {
  const slug = item.slug && /^[a-z0-9-]+$/.test(item.slug) ? `/${item.slug}` : "";
  return link(`/watch/${encodeURIComponent(item.id)}${slug}`, lang);
}

const COPY = {
  en: {
    heads: ["Free 18+ Indonesian & Malay amateur videos", "New free 18+ Asian amateur clips today", "Watch free: 18+ Indonesian amateur videos"],
    hub: "More videos",
  },
  ms: {
    heads: ["Video lucah Melayu & Indonesia 18+ percuma", "Klip amatur Asia 18+ percuma terbaru", "Tonton percuma: video amatur 18+"],
    hub: "Lagi video",
  },
  id: {
    heads: ["Video bokep Indo & Melayu 18+ gratis", "Klip amatur Asia 18+ gratis terbaru", "Nonton gratis: bokep amatur 18+"],
    hub: "Video lainnya",
  },
};

function shortTitle(t, max = 90) {
  const s = String(t || "").replace(/\s+/g, " ").trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** Build the note text for the picked videos and one hub. */
export function buildNote(items, { lane = "en", hub = null, random = Math.random } = {}) {
  const L = COPY[lane] ? lane : "en";
  const c = COPY[L];
  const lines = [c.heads[Math.floor(random() * c.heads.length)], ""];
  for (const it of items) lines.push(`▶ ${shortTitle(it.title)}`, videoLink(it, L), "");
  if (hub) lines.push(`${c.hub} · ${hub.label}: ${link(hub.path, L)}`, "");
  else lines.push(`${c.hub}: ${link("/", L)}`, "");
  lines.push(TAGS);
  return lines.join("\n").trim();
}

export function buildPayload(text, token) {
  return { i: token, text, cw: CW, visibility: "public", localOnly: false };
}

async function createNote(payload) {
  const res = await fetch(`${API}/notes/create`, {
    method: "POST",
    headers: { "user-agent": UA, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const raw = await res.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw: raw.slice(0, 200) }; }
  if (!res.ok || !data?.createdNote?.id) {
    const err = JSON.stringify(data?.error ?? data).split(payload.i).join("***").slice(0, 300);
    throw new Error(`misskey notes/create gagal (HTTP ${res.status}): ${err}`);
  }
  return data.createdNote;
}

async function main() {
  const now = new Date();
  const token = process.env.MISSKEY_API_TOKEN || "";
  if (!DRY && !token) {
    console.log("SKIP: secret MISSKEY_API_TOKEN belum di-set di repo (Settings > Secrets and variables > Actions). Tidak posting.");
    return 0;
  }
  const state = normalizeState(await readJson(STATE, emptyState()));
  const catalog = await loadCatalog(UA);
  const lane = nextLane(state);
  const opts = { min: MIN_LINKS, max: MAX_LINKS };
  const picked = pickRoundup(catalog, state, opts);
  console.log(`Sitemap live: ${catalog.length} video · aman: ${picked.safeCount} · belum diposting tersisa: ${picked.freshLeft} · ulang: ${picked.repeated} · lane: ${lane}`);
  console.log(`Dilewati: ${JSON.stringify(picked.skipped)}`);
  const check = (it) => watchPage(it);
  let items = await dropDeadLinks(picked.items, check, UA);
  if (items.length < MIN_LINKS) {
    const again = pickRoundup(catalog.filter((c) => !items.some((x) => x.id === c.id)), state, { ...opts, max: MAX_LINKS + 3 });
    items = [...items, ...(await dropDeadLinks(again.items, check, UA))];
  }
  items = items.slice(0, MAX_LINKS);
  if (items.length < MIN_LINKS) {
    console.log(`SKIP: hanya ${items.length} video layak (minimal ${MIN_LINKS}). Tidak posting.`);
    return 0;
  }
  const hubs = await liveHubs(lane, UA);
  const hub = hubs.length ? hubs[Math.floor(Math.random() * hubs.length)] : null;
  const text = buildNote(items, { lane, hub });
  if (!contentLooksSafe(text)) throw new Error("konten memuat nama terlarang, batal");
  if (text.length > MAX_TEXT) throw new Error(`teks ${text.length} karakter melebihi batas ${MAX_TEXT}`);
  console.log(`Note: ${items.length} video, hub: ${hub ? hub.path : "(beranda)"}, ${text.length} karakter, cw: "${CW}"`);
  for (const it of items) console.log(`  ${it.id}: ${it.title}`);
  if (DRY) {
    console.log("=== DRY RUN (tidak posting) ===");
    console.log(`POST ${API}/notes/create`);
    console.log(JSON.stringify(buildPayload(text, token ? "***" : "<MISSKEY_API_TOKEN>"), null, 2));
    return 0;
  }
  const note = await createNote(buildPayload(text, token));
  const user = note.user?.username ? `@${note.user.username}` : "";
  const url = `https://misskey.io/notes/${note.id}`;
  recordPost(state, { at: now.toISOString(), url, id: note.id, user, lane, cw: CW, ids: items.map((x) => x.id) }, items.map((x) => x.id), now);
  await saveState(STATE, state);
  console.log(`Terposting: ${url} (visibility: ${note.visibility}, cw: ${note.cw ? "ya" : "TIDAK"})`);
  return 0;
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  main().then(
    (c) => process.exit(c),
    (e) => {
      console.error(`GAGAL: ${e.message}`);
      process.exit(1);
    },
  );
}
