#!/usr/bin/env node
/**
 * Offline generator for unique watch-page synopses (public/synopses/<shard>.json).
 *
 * Picks the top priority videos from the same public list the watch sitemap uses
 * (listSitemapWatchEntries: hidden / blocked / gone / thin Videy pages are already out), ordered by
 * views, and writes one Indonesian synopsis per video. Every sentence only restates facts that are in
 * the catalog (title, category, source host, duration, tags); nothing about the content is invented.
 *
 * Safety: a video is skipped when its title trips the minor-content checks (minor detector, minor
 * lock, school), and a synopsis is only written when isSafeManualDescription() accepts it and the
 * minor detector finds nothing in it.
 *
 * Output is a static asset (ASSETS binding), never imported by Worker code, so the Worker bundle
 * does not grow. Shard name = FNV-1a hash of the id mod 64, two hex digits (src/lib/synopses/synopsis-store.ts).
 *
 * Usage: node scripts/generate-synopses.mjs [--count 300] [--dry]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public", "synopses");
const SHARD_COUNT = 64;
const args = process.argv.slice(2);
const COUNT = Number(args[args.indexOf("--count") + 1]) || 300;
const DRY = args.includes("--dry");

export function synopsisShardName(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % SHARD_COUNT).toString(16).padStart(2, "0");
}

function hash(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return Math.abs(h | 0);
}
const pick = (seed, list) => list[hash(seed) % list.length];

const CATEGORY_NAMES = {
  jav: "JAV", hentai: "Hentai", "ai-plus": "AI Drama", "ai-indo": "AI Drama", amatir: "Amatir",
  jilbab: "Jilbab", tante: "Tante", viral: "Viral", malaysia: "Bokep Malaysia", istri: "Istri",
  ojol: "Ojol", videy: "Videy", bokep: "Koleksi Dr. Pinguin", lainnya: "Lainnya",
};

function cleanTitle(raw) {
  let t = String(raw || "").replace(/_+/g, " ").trim();
  t = t.replace(/\s*[([]\s*(koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]\s*/gi, " ");
  for (let i = 0; i < 3; i++) t = t.replace(/[\s\-–—|:·,]*\b(koleksi\s+)?dr\.?\s*pinguin(\.com)?\s*$/i, "");
  t = t.replace(/\s*[-–|]\s*koleksidrpinguin\.com\s*$/i, "");
  return t.replace(/\s+/g, " ").replace(/^[\s\-–|]+|[\s\-–|]+$/g, "").trim();
}

function durationWords(sec) {
  const s = Number(sec || 0);
  if (!s || s < 30) return "";
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  if (m < 1) return r + " detik";
  if (m < 60) return m + " menit";
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? h + " jam " + mm + " menit" : h + " jam";
}

const GENERIC_TAGS = new Set(["telegram", "bokep", "indo", "videy", "byse", "doodstream", "lulustream", "streamtape", "putarin", "putarin", "vidara", "mxdrop", "indoav", "userbokep"]);

function tagWords(tags, title, category) {
  const t = String(title || "").toLowerCase();
  return (Array.isArray(tags) ? tags : [])
    .map((x) => String(x || "").trim().toLowerCase())
    .filter((x) => x && !GENERIC_TAGS.has(x) && x !== String(category || "").toLowerCase() && !/^\d+$/.test(x))
    .map((x) => x.replace(/-/g, " "))
    .filter((x, i, a) => a.indexOf(x) === i && !t.includes(x))
    .slice(0, 3);
}

const OPENERS = [
  (b) => "\u201c" + b.title + "\u201d adalah video" + (b.catName ? " kategori " + b.catName : "") + " di koleksidrpinguin.com" + (b.src ? " yang berasal dari " + b.src : "") + (b.dur ? (b.src ? ", berdurasi sekitar " : " yang berdurasi sekitar ") + b.dur : "") + ".",
  (b) => "Video \u201c" + b.title + "\u201d" + (b.src ? " berasal dari " + b.src : "") + (b.dur ? (b.src ? ", " : " ") + "berdurasi sekitar " + b.dur : "") + (b.catName ? ", dan ditempatkan di kategori " + b.catName : "") + ".",
  (b) => "Halaman ini memutar \u201c" + b.title + "\u201d" + (b.catName ? ", salah satu video di kategori " + b.catName : "") + (b.src ? ", dari " + b.src : "") + (b.dur ? ", dengan durasi sekitar " + b.dur : "") + ".",
  (b) => (b.catName ? "Di kategori " + b.catName + " ada" : "Ada") + " video \u201c" + b.title + "\u201d" + (b.src ? " dari " + b.src : "") + (b.dur ? " dengan durasi sekitar " + b.dur : "") + ", yang bisa ditonton langsung di halaman ini.",
  (b) => "Kalau Anda mencari \u201c" + b.title + "\u201d, videonya bisa diputar langsung di halaman ini" + (b.catName ? "; video ini ada di kategori " + b.catName : "") + (b.src ? " dan berasal dari " + b.src : "") + (b.dur ? ", dengan durasi sekitar " + b.dur : "") + ".",
  (b) => (b.src ? "Dari " + b.src + ", " : "") + "video \u201c" + b.title + "\u201d" + (b.dur ? " berdurasi sekitar " + b.dur : "") + (b.catName ? " tersimpan di kategori " + b.catName : "") + " dan bisa diputar di halaman ini.",
];

function tagSentence(b, seed) {
  if (!b.tags.length) return "";
  const list = b.tags.length === 1 ? b.tags[0] : b.tags.slice(0, -1).join(", ") + " dan " + b.tags[b.tags.length - 1];
  return pick(seed + "|t", [
    "Selain itu video ini tercatat dengan tag " + list + ".",
    "Tag yang melekat pada video ini: " + list + ".",
    "Video ini juga diberi tag " + list + ".",
  ]);
}

const PLAY_LINES = [
  "Pemutarnya ada langsung di halaman ini, jadi video bisa ditonton dari HP maupun komputer tanpa memasang aplikasi.",
  "Tidak perlu membuat akun: buka halamannya, tekan tombol putar, dan video langsung berjalan.",
  "Videonya diputar langsung di halaman ini, tanpa unduhan dan tanpa pendaftaran.",
  "Halaman ini terbuka di browser HP atau desktop, lalu video bisa diputar di tempat.",
  "Cukup satu halaman untuk menontonnya, baik dari HP maupun laptop.",
];

const RELATED_LINES = [
  (b) => b.catName ? "Di bawah pemutar tersedia daftar video lain dari kategori " + b.catName + " kalau ingin melanjutkan tontonan." : "Di bawah pemutar tersedia daftar video lain kalau ingin melanjutkan tontonan.",
  (b) => b.catName ? "Kalau ingin judul yang mirip, bagian video terkait di halaman ini menampilkan pilihan lain dari kategori " + b.catName + "." : "Bagian video terkait di halaman ini menampilkan pilihan lain untuk ditonton berikutnya.",
  (b) => "Judul lain yang masih berhubungan bisa dipilih dari daftar di bawah pemutar.",
  (b) => b.catName ? "Kategori " + b.catName + " juga berisi banyak judul lain yang bisa dijelajahi lewat tautan kategori di halaman ini." : "Tautan kategori di halaman ini membuka daftar judul lain.",
];

const COLLECTION_LINES = [
  "Koleksi di situs ini diperbarui secara rutin dengan judul baru dari beberapa sumber.",
  "Situs ini mengumpulkan video dari beberapa sumber dalam satu katalog yang bisa dicari lewat kategori.",
  "",
];

const CLOSE_LINES = [
  "Semua video di situs ini khusus untuk penonton berusia 18 tahun ke atas.",
  "Konten ini hanya untuk dewasa, 18 tahun ke atas.",
  "Khusus penonton dewasa 18+.",
];

export function buildSynopsis(item, tags) {
  const title = cleanTitle(item.title);
  const catSlug = String(item.category || "").toLowerCase();
  const catName = CATEGORY_NAMES[catSlug] || (catSlug ? catSlug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "");
  const src = item.source && !/^unknown$/i.test(item.source) ? item.source : "";
  const dur = durationWords(item.duration);
  const factParts = [];
  if (src) factParts.push("berasal dari " + src);
  if (dur) factParts.push("berdurasi sekitar " + dur);
  const b = {
    title,
    catName: catSlug === "bokep" ? "" : catName,
    src,
    dur,
    facts: factParts.length ? " " + factParts.join(" dan ") : "",
    tags: tagWords(tags, title, catSlug),
  };
  const seed = item.id + "|" + title;
  const parts = [
    pick(seed + "|o", OPENERS)(b),
    tagSentence(b, seed),
    pick(seed + "|p", PLAY_LINES),
    pick(seed + "|r", RELATED_LINES)(b),
    pick(seed + "|k", COLLECTION_LINES),
    pick(seed + "|c", CLOSE_LINES),
  ].filter(Boolean);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

const words = (s) => s.split(/\s+/).filter(Boolean).length;

async function main() {
  const server = await createServer({ root: ROOT, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
  try {
    const { listSitemapWatchEntries } = await server.ssrLoadModule("/src/lib/catalog/sitemap-entries.ts");
    const { isSafeManualDescription } = await server.ssrLoadModule("/src/lib/seo.ts");
    const { isMinorContentTitle } = await server.ssrLoadModule("/src/lib/catalog/minor-detector.js");
    const lock = await server.ssrLoadModule("/src/lib/catalog/minor-lock.js");
    const entries = await listSitemapWatchEntries();

    // Tags from the stored catalog feeds (only used when present).
    const tagsById = new Map();
    const files = [
      "src/lib/catalog/videos.json", "src/lib/catalog/putarin.json", "data/drp-bokep.json",
      ...fs.readdirSync(path.join(ROOT, "data")).filter((f) => /^(videos|putarin)-latest.*\.json$/.test(f) && !f.includes("index")).map((f) => "data/" + f),
    ];
    for (const f of files) {
      let d;
      try { d = JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8")); } catch { continue; }
      const list = Array.isArray(d) ? d : ["videos", "items", "data"].map((k) => d?.[k]).find(Array.isArray) || [];
      for (const v of list) if (v && v.id && Array.isArray(v.tags) && !tagsById.has(v.id)) tagsById.set(v.id, v.tags);
    }

    const unsafeTitle = (t) =>
      isMinorContentTitle(t) || Boolean(lock.lockedMinorReason?.(t)) || Boolean(lock.schoolReason?.(t)) || Boolean(lock.isHardMinorWording?.(t));

    const out = {};
    const skipped = { minor: 0, unsafe: 0, short: 0, words: 0, notitle: 0 };
    let scanned = 0;
    for (const item of entries) {
      if (Object.keys(out).length >= COUNT) break;
      scanned++;
      const title = cleanTitle(item.title);
      if (!title || title.length < 6) { skipped.notitle++; continue; }
      if (unsafeTitle(title)) { skipped.minor++; continue; }
      let text = buildSynopsis(item, tagsById.get(item.id));
      // Too short (no duration/source/tags): add the related-videos line variant is already in; skip instead of padding with invented facts.
      const n = words(text);
      if (n < 45 || n > 95) { skipped.words++; continue; }
      if (!isSafeManualDescription(text) || isMinorContentTitle(text) || lock.schoolReason?.(text)) { skipped.unsafe++; if (DRY) console.log("UNSAFE", item.id, title); continue; }
      out[item.id] = text;
    }

    const shards = {};
    for (const [id, text] of Object.entries(out)) (shards[synopsisShardName(id)] ||= {})[id] = text;
    if (!DRY) {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      for (const f of fs.readdirSync(OUT_DIR)) if (/^[0-9a-f]{2}\.json$/.test(f)) fs.unlinkSync(path.join(OUT_DIR, f));
      for (const [name, obj] of Object.entries(shards)) {
        const sorted = Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
        fs.writeFileSync(path.join(OUT_DIR, name + ".json"), JSON.stringify(sorted, null, 1) + "\n");
      }
    }
    const counts = Object.values(out).map(words);
    console.log(JSON.stringify({ written: counts.length, scanned, skipped, shards: Object.keys(shards).length, minWords: Math.min(...counts), maxWords: Math.max(...counts) }));
    for (const [id, text] of Object.entries(out).slice(0, 6)) console.log(id, "(" + words(text) + ")", text);
  } finally {
    await server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
