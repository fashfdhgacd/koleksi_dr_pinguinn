import { publicationDate } from "./publication-date.js";
import { loadItems } from "./local";
import { isVidey, slugOf, sourceLabel } from "./local-shared";
import { isThinVideyItem } from "./thin-videy";
import { significantLastmod } from "./lastmod.js";
import { readOwnerEditState } from "./owner-edit-store";
import { isSeoBlockedId } from "./seo-block";
import { isGoneVideo } from "./dead-ids";
// Ids of videos.json only (~6k strings), not the 1.4 MB catalog: this module runs on watch pages.
// scripts/videos-ids.test.mjs keeps it equal to videos.json.
import bundledCatalogIds from "./videos-ids.json";
import { loadDurationMap } from "./duration-store";

/**
 * The bundled catalog (videos.json, ~6.1k IndoAV/UserBokep titles) carries no per-video date. Those
 * titles were already live on the site when the file entered this repo (first commit ae0b8c0,
 * 15 Sep 2026), so that commit time is a true "published here by" date. Without any date the watch
 * page emits no VideoObject (uploadDate is required) and the video sitemap has no publication_date.
 */
export const BUNDLED_CATALOG_PUBLISHED = "2026-09-15T05:31:17+07:00";
let bundledIds: Set<string> | undefined;
function bundledFallbackDate(id: string): string | undefined {
  bundledIds ??= new Set(bundledCatalogIds as string[]);
  return bundledIds.has(id) ? publicationDate(BUNDLED_CATALOG_PUBLISHED) : undefined;
}

export type SitemapWatchEntry = {
  id: string;
  lastmod?: string;
  published?: string;
  /** Real catalog timestamp of the upload (updated_at) when recorded; used by the RSS pubDate. */
  publishedAt?: string;
  title?: string;
  category?: string;
  embed?: string;
  /** File video langsung (mis. cdn.videy.co/*.mp4) — untuk video:content_loc. */
  direct?: string;
  thumbnail?: string;
  duration?: number;
  views?: number;
  /** Host label (IndoAV, UserBokep, …) so the sitemap blurb matches the watch page. */
  source?: string;
  /** Manual description from the owner (/pemilik "Edit"). */
  description?: string;
};

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function toPositiveInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw === "string" && /^\d+(\.\d+)?$/.test(raw.trim())) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return undefined;
}

function toSitemapLastmod(raw: unknown): string | undefined {
  if (raw == null || raw === "") return undefined;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return undefined;
}

/**
 * Semua ID katalog yang bisa di /watch/{id} (termasuk Videy), untuk sitemap. Dibangun dari katalog
 * live, jadi upload baru (Videy juga) otomatis masuk; respons sitemap di-cache 1 jam.
 * Tidak memfilter silo (JAV/AI+/Indo) — GSC butuh daftar URL lengkap.
 */
/** Entries per catalog build (the items array changes only on a rebuild); callers only read them. */
const memo = new WeakMap<object, SitemapWatchEntry[]>();

export async function listSitemapWatchEntries(): Promise<SitemapWatchEntry[]> {
  const base = await listBaseEntries();
  // Owner edits (title/category) are a significant change: lastmod moves to the edit date.
  let edits: Record<string, { at: number }> = {};
  try {
    edits = (await readOwnerEditState()).ids;
  } catch {
    /* KV unavailable: fall back to upload dates */
  }
  const now = Date.now();
  const measured = await loadDurationMap();
  return base.map((e) => {
    let out = e;
    if (!out.duration) {
      const d = measured[out.id];
      if (typeof d === "number" && d > 0) out = { ...out, duration: d };
    }
    const at = edits[e.id]?.at;
    if (!at) return out;
    const lastmod = significantLastmod(undefined, at, now);
    return lastmod && (!out.lastmod || lastmod > out.lastmod) ? { ...out, lastmod } : out;
  });
}

async function listBaseEntries(): Promise<SitemapWatchEntry[]> {
  const { items } = await loadItems();
  const hit = memo.get(items);
  if (hit) return hit;
  const seen = new Set<string>();
  const out: SitemapWatchEntry[] = [];
  for (const it of items) {
    if (!it?.id || seen.has(it.id) || isSeoBlockedId(it.id) || isGoneVideo(it.id)) continue;
    // Thin Videy pages (placeholder / auto-collected / ultra-thin titles) are noindex (thin-videy.ts): keep them out of the sitemap too.
    if (isThinVideyItem(it, isVidey(it))) continue;
    seen.add(it.id);
    const lastmod = significantLastmod(it.createdAt ?? it.date, undefined) ?? toSitemapLastmod(it.createdAt ?? it.date);
    const entry: SitemapWatchEntry = { id: it.id, published: publicationDate(it.createdAt) ?? publicationDate(it.date) ?? bundledFallbackDate(it.id) };
    const stamped = publicationDate((it as { updated_at?: unknown }).updated_at);
    if (stamped && stamped.includes("T")) entry.publishedAt = stamped;
    if (lastmod) entry.lastmod = lastmod;
    const title = str(it.title);
    if (title) entry.title = title;
    // Sama dengan halaman tonton (toCard → slugOf), bukan field mentah.
    const category = slugOf(it) || str(it.category);
    if (category) entry.category = category;
    const embed = str(it.embed);
    if (/^https:\/\//i.test(embed)) entry.embed = embed;
    const direct = str(it.direct);
    if (/^https:\/\//i.test(direct)) entry.direct = direct;
    const thumb = str(it.poster) || str(it.thumbnail);
    if (thumb) entry.thumbnail = thumb;
    const duration = toPositiveInt(it.duration);
    if (duration) entry.duration = duration;
    const views = toPositiveInt(it.views);
    if (views) entry.views = views;
    const source = sourceLabel(it);
    if (source && !/^unknown$/i.test(source)) entry.source = source;
    const description = str(it.ownerDescription);
    if (description) entry.description = description;
    out.push(entry);
  }
  // Paling ditonton dulu (child sitemap 1 = video terpopuler), lalu terbaru.
  out.sort((a, b) => {
    const va = a.views || 0;
    const vb = b.views || 0;
    if (va !== vb) return vb - va;
    const da = a.lastmod || "";
    const db = b.lastmod || "";
    if (da !== db) return db.localeCompare(da);
    return a.id.localeCompare(b.id);
  });
  memo.set(items, out);
  return out;
}

/** id -> tanggal unggah mentah (createdAt ?? date), per build katalog (in-memory, tanpa KV/D1). */
const dateMemo = new WeakMap<object, Map<string, string | number>>();

export async function uploadDateOf(id: string): Promise<string | number | undefined> {
  const { items } = await loadItems();
  let map = dateMemo.get(items);
  if (!map) {
    map = new Map();
    for (const it of items) {
      if (!it?.id || map.has(it.id)) continue;
      const raw = publicationDate(it.createdAt) ?? publicationDate(it.date) ?? bundledFallbackDate(it.id);
      if (typeof raw === "number" || (typeof raw === "string" && raw.trim())) map.set(it.id, raw);
    }
    dateMemo.set(items, map);
  }
  return map.get(id);
}
