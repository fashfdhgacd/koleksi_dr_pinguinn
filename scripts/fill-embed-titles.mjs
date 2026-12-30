// Bot GitHub (bukan Worker, jadi tidak menambah CPU Cloudflare): cari video embed yang judulnya
// masih otomatis ("Video g1cdkdfr - koleksidrpinguin.com"), buka halaman host-nya, ambil judul
// asli dari og:title / <title>, lalu simpan. Commit-nya [skip ci]; deploy ikut jadwal scheduled-deploy.
// Jalankan: node scripts/fill-embed-titles.mjs [--dry]
import fs from "node:fs";
import path from "node:path";
import { cleanUploadTitle, isPlaceholderTitle, BRAND_SUFFIX } from "../src/lib/bot/title-brand.js";
import { uploadRejectReason } from "../src/lib/bot/title-guard.js";
import { detectCategory } from "../src/lib/bot/parse.js";

const DATA = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "data");
const ATTEMPTS_FILE = path.join(DATA, "embed-title-attempts.json");
const MAX_FETCH = 80;
const MAX_TRIES = 3;
const DRY = process.argv.includes("--dry");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const AUTO_TITLE_RE = /^Video [a-z0-9]{4,40}$/i;
const SITE_WORDS = /\b(?:upload|uploads|videos?\s+&|earn money|watch|stream(?:ing)?|free|download|online|hosting|player)\b/i;

/** @param {string} t */
export function isAutoTitle(t) {
  const base = String(t || "").replace(BRAND_SUFFIX, "").trim();
  return AUTO_TITLE_RE.test(base) || isPlaceholderTitle(cleanUploadTitle(base));
}

/** @param {string} s */
function decode(s) {
  return String(s || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/**
 * Page title -> video title: drop " - SITENAME - slogan" pieces (anything naming the host or
 * sounding like a site slogan), keep the rest.
 * @param {string} raw @param {string} host
 */
export function titleFromPage(raw, host) {
  const label = String(host || "").replace(/^www\./, "").split(".")[0].toLowerCase();
  const parts = decode(raw).split(/\s+[-|–—]\s+/);
  while (parts.length > 1) {
    const last = parts[parts.length - 1].toLowerCase().replace(/[^a-z0-9]/g, "");
    if ((label && last.includes(label.replace(/[^a-z0-9]/g, ""))) || SITE_WORDS.test(parts[parts.length - 1])) parts.pop();
    else break;
  }
  return parts.join(" - ").trim();
}

/** @param {string} html */
function pageTitle(html) {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i);
  if (og) return og[1];
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return t ? t[1] : "";
}

/** @param {string} url */
async function fetchTitle(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow", signal: ctrl.signal });
    if (!r.ok) return "";
    const html = (await r.text()).slice(0, 200000);
    return titleFromPage(pageTitle(html), new URL(url).hostname);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/** Page link for an embed: /e/ and /embed- forms usually have no real <title>; the /v/ page does. */
function pageUrl(rec) {
  const u = String(rec.direct || rec.embed || "");
  return u.replace(/^(https?:\/\/[^/]+)\/e\//i, "$1/v/");
}

async function main() {
  const files = fs.readdirSync(DATA).filter((f) => /^videos(?:-latest(?:-p\d+)?)?\.json$/.test(f));
  const attempts = fs.existsSync(ATTEMPTS_FILE) ? JSON.parse(fs.readFileSync(ATTEMPTS_FILE, "utf8")) : {};
  let fetched = 0, filled = 0, held = 0;
  const changedFiles = new Set();
  for (const f of files) {
    const p = path.join(DATA, f);
    const raw = fs.readFileSync(p, "utf8");
    const items = JSON.parse(raw);
    if (!Array.isArray(items)) continue;
    let changed = false;
    for (const rec of items) {
      if (fetched >= MAX_FETCH) break;
      if (!/^g[a-z0-9]{4,40}$/i.test(String(rec.id || ""))) continue; // generic embeds only
      if (!isAutoTitle(rec.title)) continue;
      if ((attempts[rec.id] || 0) >= MAX_TRIES) continue;
      const url = pageUrl(rec);
      if (!/^https?:\/\//.test(url)) continue;
      fetched++;
      const found = await fetchTitle(url);
      const clean = found ? cleanUploadTitle(found) : "Video";
      if (!found || clean === "Video" || isAutoTitle(clean)) {
        attempts[rec.id] = (attempts[rec.id] || 0) + 1;
        console.log(`- ${rec.id} ${url}: judul tidak ketemu (percobaan ${attempts[rec.id]})`);
        continue;
      }
      if (uploadRejectReason(clean)) {
        attempts[rec.id] = MAX_TRIES; // owner decides in /pemilik
        held++;
        console.log(`! ${rec.id}: judul "${clean}" kena filter, dibiarkan`);
        continue;
      }
      const cat = detectCategory(clean);
      const oldCat = rec.category;
      rec.title = `${clean}${BRAND_SUFFIX}`;
      if (!oldCat || oldCat === "lainnya") {
        rec.category = cat;
        rec.tags = [cat, ...(rec.tags || []).filter((t) => t !== oldCat && t !== cat)];
      }
      rec.updated_at = new Date().toISOString();
      delete attempts[rec.id];
      changed = true;
      filled++;
      console.log(`+ ${rec.id}: ${rec.title}`);
    }
    if (changed && !DRY) {
      fs.writeFileSync(p, JSON.stringify(items, null, raw.includes("\n  ") ? 2 : undefined) + (raw.endsWith("\n") ? "\n" : ""));
      changedFiles.add(f);
    }
  }
  if (!DRY) fs.writeFileSync(ATTEMPTS_FILE, JSON.stringify(attempts, null, 2) + "\n");
  console.log(`dicek ${fetched}, diisi ${filled}, ditahan ${held}`);
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) await main();
