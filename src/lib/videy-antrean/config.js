/**
 * Antrean Videy: settings for the free collector bot (scripts/videy-collector.mjs, GitHub Actions)
 * and the /pemilik "Antrean Videy" tab. Change channels or limits here; no env vars needed.
 *
 * Sources are public Telegram channel web previews (https://t.me/s/<name>), read without login.
 * A channel is only read for videy.co links; anything else in it is ignored.
 * Checked 6 Dec 2026: onvidey posted ~24 fresh links a day (silent since 12 Dec 15:04 UTC, 14 Dec: only Bluesky still brings new links); the others hold a large older backlog
 * (still alive on cdn.videy.co), read backwards a few pages per run.
 * Do NOT add channels whose captions talk about school / SMP / SMA / under-age content.
 */
export const VIDEY_ANTREAN = {
  /**
   * Free sources. Telegram = public t.me/s previews. bsky = public AppView search (no login).
   * A failing source only logs a warning. No paid X API.
   */
  sources: [
    { id: "onvidey", kind: "telegram", name: "onvidey", note: "link lewat providey.pages.dev; 19 Des 2026: caption dipakai sebagai judul (Doni: utamakan yang punya judul); caption pendek/generik tetap jadi judul bernomor lewat pembersih judul" },
    { id: "vidiyviral", kind: "telegram", name: "vidiyviral", note: "arsip besar (2600+ post)" },
    { id: "adg9233", kind: "telegram", name: "adg9233", note: "arsip" },
    { id: "videy_co_video", kind: "telegram", name: "videy_co_video", note: "arsip" },
    { id: "cdn_video", kind: "telegram", name: "cdn_video", note: "arsip" },
    { id: "videy18", kind: "telegram", name: "videy18", note: "aktif 2026, link videy.co di pratinjau publik" },
    { id: "bsky", kind: "bsky", queries: ["bokep videy indo", "videy tante", "videy hijab", "videy cewek", "bokep indo videy", "videy viral indo", "cdn.videy.co hijab", "cdn.videy.co tante", "videy.co", "bokep videy", "videy indo", "videy jilbab", "videy colmek", "videy ngentot", "videy mesum", "videy asupan", "videy tobrut", "videy ukhti", "videy viral", "link videy", "cdn.videy.co", "videy.co/watch", "bokep indo cdn.videy.co", "video viral videy.co", "asupan videy", "videy malaysia", "videy tudung", "videil.com", "videil.com hijab", "videil.com tante"], pages: 4, authorPages: 3, authors: ["videyleana.bsky.social", "videyviralnews.bsky.social", "megavideylink.bsky.social", "fak-69.bsky.social", "andini92.bsky.social", "vid-18.bsky.social", "nosheen1617.bsky.social", "mrincognito85.bsky.social"], note: "pencarian publik Bluesky, kueri Indo dulu; gay ditandai dan dibatasi kuota, bukan diblokir" },
    { id: "lemmy", kind: "lemmy", instances: ["lemmy.world", "lemmy.ml", "sh.itjust.works", "feddit.org", "lemmy.dbzer0.com", "beehaw.org"], queries: ["videy.co", "cdn.videy.co", "videy"], note: "pencarian publik Lemmy, hanya komunitas/post NSFW dengan tautan videy.co; instance berita dibuang" },
    { id: "nostr", kind: "nostr", relays: ["wss://search.nos.today", "wss://nostr.wine"], http: "https://api.nostr.wine/search", queries: ["videy.co", "cdn.videy.co", "videy", "providey.pages.dev"], note: "HTTP api.nostr.wine + NIP-50; hanya catatan dewasa (videy + kata dewasa/tag NSFW), bukan berita" },
    { id: "OlahragaVideKu", kind: "telegram", name: "OlahragaVideKu", useCaptions: false, note: "aktif tiap hari (16 Des 2026: ~40 link/hari lewat videil.com/<id>.mp4); caption cuma 'Update Baru Masuk', judul pakai nomor" },
    { id: "videyterbaru", kind: "telegram", name: "videyterbaru", note: "arsip April 2025, tanpa caption; 15 Des 2026: 8 link hidup yang belum pernah dilihat" },
    { id: "seed", kind: "seed", file: "src/lib/videy-antrean/seed.json", note: "hasil panen manual dari X (dan 1 Tumblr), 15 Des 2026; X tidak bisa dibaca otomatis dari GitHub Actions tanpa API berbayar" },
    { id: "masto", kind: "masto", instances: ["mastodon.social", "mastodon.online", "universeodon.com", "mas.to"], tags: ["videy", "videyco", "bokep"], note: "hashtag publik Mastodon/fediverse, gratis, tanpa login" },
  ],
  /** No single source may take more than this fraction of the daily cap (even leftover). */
  sourceCeiling: 0.4,
  /** Gay-tagged items may take at most this fraction of the daily cap and of each run. */
  gayShare: 0.1,
  /** @deprecated use sources; kept as the Telegram subset so older imports still work. */
  get channels() {
    return this.sources.filter((s) => s.kind === "telegram");
  },
  /** Hosts whose first path segment is a plain Videy file id (e.g. https://providey.pages.dev/<id>). */
  idWrapperHosts: ["providey.pages.dev", "vid-x.pages.dev"],

  /** Hard cap of NEW queue items per day (TrafficStars/UTC day, reset 07.00 WIB like the panel). */
  dailyCapMax: 500,
  dailyCapDefault: 500,
  /** Scheduled collector runs per UTC day. */
  runsPerDay: 1,
  /** Upper bound on items one run may queue: equals the per-run link-check budget, so never binding. */
  maxPerRun: 1500,
  /** Ingest batch size (request batching only, not a quantity limit). */
  ingestBatch: 250,
  /** Telegram pages re-read per exhausted channel per run to pick up links skipped earlier. */
  pagesRescanPerChannel: 40,
  /** Telegram pages (~20 posts each) per channel per run: newest side, and older backlog side. */
  pagesNewPerChannel: 20,
  pagesBackfillPerChannel: 12,
  /** Retain a check budget of up to three candidates for each slot in the daily batch. */
  checksPerRunMax: 1500,
  /** Panel batch size. */
  batchSize: 100,
};

/**
 * 19 Dec 2026: Doni removed the daily quantity cap and the 1000-waiting pause ("gak ada batasan lagi").
 * The owner's "Batas harian otomatis" only pauses the schedule when set to 0.
 * No quantity limit per day or per run. Runtime stays bounded by checksPerRunMax (link checks per run;
 * unchecked links are read again next run) and the workflow timeout; ingest is sent in small batches.
 * @param {{dailyCap: number, todayCount?: number, pending?: number, manual?: boolean, config?: typeof VIDEY_ANTREAN}} args
 * @returns {{allowed: number, reason: string}}
 */
export function runAllowance({ dailyCap, manual = false, config = VIDEY_ANTREAN }) {
  const paused = !manual && Math.floor(Number(dailyCap) || 0) <= 0;
  if (paused) return { allowed: 0, reason: "paused" };
  return { allowed: config.maxPerRun, reason: "" };
}

/** Clamp the owner's "Batas harian otomatis" value (0 = pause; any positive value = no daily limit). */
/** @param {unknown} value @param {typeof VIDEY_ANTREAN} [config] */
export function clampDailyCap(value, config = VIDEY_ANTREAN) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return config.dailyCapDefault;
  return Math.max(0, Math.min(config.dailyCapMax, n));
}

/** Group a stored channel string (t.me name, or "bsky/handle", "reddit/sub") into a source id. */
/** @param {unknown} channel */
export function sourceGroup(channel) {
  const s = String(channel || "");
  if (s === "bsky" || s.startsWith("bsky/")) return "bsky";
  if (s === "reddit" || s.startsWith("reddit/")) return "reddit";
  if (s === "lemmy" || s.startsWith("lemmy/")) return "lemmy";
  if (s === "nostr" || s.startsWith("nostr/")) return "nostr";
  if (s === "masto" || s.startsWith("masto/")) return "masto";
  if (s === "x" || s.startsWith("x/") || s === "tumblr" || s.startsWith("tumblr/") || s === "seed") return "seed";
  return s;
}

/**
 * Rotate the source list at the daily quota reset so the same one is not always first.
 * @param {typeof VIDEY_ANTREAN.sources} sources
 * @param {number} [now]
 */
export function rotateSources(sources, now = Date.now()) {
  const list = Array.isArray(sources) ? [...sources] : [];
  if (!list.length) return list;
  const slot = Math.floor(now / (24 * 3600 * 1000));
  const start = ((slot % list.length) + list.length) % list.length;
  return list.slice(start).concat(list.slice(0, start));
}

/**
 * Per-source queue budgets for this run. First pass is a fair share of the daily cap;
 * leftover run allowance may go to sources that still have room, but never above the ceiling.
 * @param {{dailyCap: number, todayBySource?: Record<string, number>, runAllowed: number, sources?: typeof VIDEY_ANTREAN.sources, config?: typeof VIDEY_ANTREAN, now?: number}} args
 * @returns {{order: string[], budget: Record<string, number>, fair: number, ceiling: number}}
 */
export function sourceBudgets({ dailyCap: _dailyCap, todayBySource: _todayBySource = {}, runAllowed, sources, config = VIDEY_ANTREAN, now = Date.now() }) {
  // Caller may already have rotated the list for this run; do not rotate a second time.
  const list = Array.isArray(sources) && sources.length ? [...sources] : rotateSources(config.sources, now);
  const ids = list.map((s) => s.id || s.name || "").filter(Boolean);
  const n = Math.max(1, ids.length);
  const cap = Math.max(0, Math.floor(Number(runAllowed) || 0));
  const fair = Math.ceil(cap / n);
  const ceiling = Math.max(fair, Math.floor(cap * (config.sourceCeiling ?? 0.4)));
  const run = Math.max(0, Math.floor(Number(runAllowed) || 0));
  const perRun = Math.ceil(run / n);
  let left = run;
  /** @type {Record<string, number>} */
  const budget = {};
  for (const id of ids) {
    const already = 0; // no daily cap since 19 Dec 2026: earlier runs today do not reduce a source
    const take = Math.min(Math.max(0, fair - already), perRun, left);
    budget[id] = take;
    left -= take;
  }
  // Leftover run budget goes only to sources still under their fair daily share (never
  // to a source that already used its share — that is how one channel used to dominate).
  for (const id of ids) {
    if (!left) break;
    const already = 0; // no daily cap since 19 Dec 2026: earlier runs today do not reduce a source
    const room = Math.max(0, fair - already - (budget[id] || 0));
    const take = Math.min(room, left);
    budget[id] += take;
    left -= take;
  }
  return { order: ids, budget, fair, ceiling };
}
