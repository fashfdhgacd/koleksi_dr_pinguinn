#!/usr/bin/env node
/**
 * Nostr auto-poster (GitHub Actions, .github/workflows/nostr-post.yml, every 8 h = up to 3 notes/day).
 *
 * Nostr needs no account or sign-up: identity = a keypair. One run = at most ONE kind-1 note: the
 * newest public video that passes the Bluesky poster's rules (live in the public sitemap, added in
 * the last few days, strict blocklists, not posted before), as English text + link
 * (/en/watch/<id>?utm_source=nostr), NSFW content-warning (NIP-36) and hashtags. Text and link
 * only, never a thumbnail. The profile (kind 0) is published whenever its text changes.
 * Sent to several public relays; the run is green when at least one relay accepts.
 * Env: NOSTR_SECRET_KEY (64-char hex, GitHub secret, never logged). Missing -> exit 0 (skip).
 * Posted ids: data/nostr-posted.json (committed by the workflow, [skip ci]).
 *
 *   node scripts/nostr-post.mjs            post (needs env)
 *   node scripts/nostr-post.mjs --dry-run  print the note, send nothing
 */
import { readFile, writeFile } from "node:fs/promises";
import { PROFILE, RELAYS, ORIGIN, buildNote, npub, pickNext, profileKey, publicKey, signEvent } from "./lib/nostr-lib.mjs";

const STATE = new URL("../data/nostr-posted.json", import.meta.url);
const CATALOG = ["videos-latest.json", "videos-latest-p02.json"].map((f) => new URL(`../data/${f}`, import.meta.url));
const DRY = process.argv.includes("--dry-run");
const UA = "koleksi-nostr-post/1.0 (+https://koleksidrpinguin.com)";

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

/** Send one event to one relay; resolves { relay, ok, msg }. Never throws. */
function sendToRelay(url, ev, timeoutMs = 12_000) {
  return new Promise((resolve) => {
    let done = false;
    let ws;
    const finish = (ok, msg) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      resolve({ relay: url, ok, msg: String(msg || "").slice(0, 120) });
    };
    const timer = setTimeout(() => finish(false, "timeout"), timeoutMs);
    try {
      ws = new WebSocket(url);
      ws.onopen = () => ws.send(JSON.stringify(["EVENT", ev]));
      ws.onmessage = (m) => {
        try {
          const d = JSON.parse(String(m.data));
          if (d[0] === "OK" && d[1] === ev.id) finish(d[2] === true, d[3]);
        } catch {
          /* ignore */
        }
      };
      ws.onerror = () => finish(false, "error");
      ws.onclose = () => finish(false, "closed");
    } catch (e) {
      finish(false, e.message);
    }
  });
}

async function publish(ev) {
  const res = await Promise.all(RELAYS.map((r) => sendToRelay(r, ev)));
  for (const r of res) console.log(`  ${r.ok ? "OK  " : "FAIL"} ${r.relay} ${r.msg}`);
  return res.filter((r) => r.ok).length;
}

async function main() {
  const sk = String(process.env.NOSTR_SECRET_KEY || "").trim();
  if (!DRY && !/^[0-9a-f]{64}$/i.test(sk)) {
    console.log("NOSTR_SECRET_KEY belum di-set. Lewati (tidak gagal).");
    return;
  }
  const state = await readJson(STATE, { posted: [] });
  if (!Array.isArray(state?.posted)) throw new Error("riwayat nostr tidak valid");
  const items = [];
  for (const f of CATALOG) {
    const d = await readJson(f, []);
    if (Array.isArray(d)) items.push(...d);
  }
  const ids = await liveIds();
  console.log(`Katalog: ${items.length} item · sitemap live: ${ids.size} · sudah diposting: ${state.posted.length}.`);
  const picked = pickNext(items, ids, state);
  for (const [id, why] of picked.skipped.slice(0, 10)) console.log(`  lewati ${id}: ${why}`);
  const note = picked.item ? buildNote(picked.item) : null;
  if (DRY) {
    console.log(note ? `Catatan:\n${note.content}\nTags: ${JSON.stringify(note.tags)}` : "Tidak ada video baru yang lolos.");
    console.log("(dry run) tidak mengirim.");
    return;
  }
  console.log(`Akun Nostr: ${npub(publicKey(sk))}`);
  if (state.profile !== profileKey()) {
    const ok = await publish(signEvent({ kind: 0, content: JSON.stringify(PROFILE) }, sk));
    if (ok) {
      state.profile = profileKey();
      console.log("Profil dipublikasikan.");
    }
  }
  if (!note) {
    console.log("Tidak ada video baru yang lolos cek. Tidak posting.");
    await writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`);
    return;
  }
  const ev = signEvent(note, sk);
  console.log(`Pilih ${picked.item.id}: ${ev.id}`);
  const accepted = await publish(ev);
  if (!accepted) throw new Error("tidak ada relay yang menerima");
  state.posted.push({ id: String(picked.item.id), title: picked.item.title, event: ev.id, relays: accepted, at: new Date().toISOString() });
  await writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`);
  console.log(`Terposting ke ${accepted}/${RELAYS.length} relay.`);
}

main().catch((e) => {
  console.error(`GAGAL: ${e.message}`);
  process.exit(1);
});
