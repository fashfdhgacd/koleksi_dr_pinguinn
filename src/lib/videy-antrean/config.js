/**
 * Antrean Videy: settings for the free collector bot (scripts/videy-collector.mjs, GitHub Actions)
 * and the /pemilik "Antrean Videy" tab. Change channels or limits here; no env vars needed.
 *
 * Sources are public Telegram channel web previews (https://t.me/s/<name>), read without login.
 * A channel is only read for videy.co links; anything else in it is ignored.
 * Checked 6 Dec 2026: onvidey posts ~50 fresh links a day; the others hold a large older backlog
 * (still alive on cdn.videy.co), read backwards a few pages per run.
 * Do NOT add channels whose captions talk about school / SMP / SMA / under-age content.
 */
export const VIDEY_ANTREAN = {
  channels: [
    { name: "onvidey", useCaptions: false, note: "aktif harian, link lewat providey.pages.dev (ID Videy asli); caption cuma kalimat Inggris, judul pakai nomor" },
    { name: "vidiyviral", note: "arsip besar (2600+ post)" },
    { name: "adg9233", note: "arsip" },
    { name: "videy_co_video", note: "arsip" },
    { name: "cdn_video", note: "arsip" },
  ],
  /** Hosts whose first path segment is a plain Videy file id (e.g. https://providey.pages.dev/<id>). */
  idWrapperHosts: ["providey.pages.dev", "vid-x.pages.dev"],

  /** Hard cap of NEW queue items per day (TrafficStars/UTC day, reset 07.00 WIB like the panel). */
  dailyCapMax: 500,
  dailyCapDefault: 500,
  /** Collector runs per day (cron in .github/workflows/videy-collector.yml); per-run share = cap / runs. */
  runsPerDay: 4,
  /** Pause collecting while this many items wait for review. */
  backlogPause: 1000,
  /** Telegram pages (~20 posts each) per channel per run: newest side, and older backlog side. */
  pagesNewPerChannel: 5,
  pagesBackfillPerChannel: 3,
  /** Unknown links liveness-checked per run at most (dead ones are counted, not queued). */
  checksPerRunMax: 400,
  /** Panel batch size. */
  batchSize: 50,
};

/** Per-run share of today's remaining allowance. */
/**
 * @param {{dailyCap: number, todayCount: number, pending: number, config?: typeof VIDEY_ANTREAN}} args
 * @returns {{allowed: number, reason: string}}
 */
export function runAllowance({ dailyCap, todayCount, pending, config = VIDEY_ANTREAN }) {
  const cap = Math.max(0, Math.min(config.dailyCapMax, Math.floor(Number(dailyCap) || 0)));
  const left = Math.max(0, cap - Math.max(0, Math.floor(Number(todayCount) || 0)));
  if (!left) return { allowed: 0, reason: cap ? "daily_cap" : "paused" };
  if (Math.floor(Number(pending) || 0) >= config.backlogPause) return { allowed: 0, reason: "backlog" };
  const perRun = Math.ceil(cap / Math.max(1, config.runsPerDay));
  const room = Math.max(0, config.backlogPause - Math.floor(Number(pending) || 0));
  return { allowed: Math.min(left, perRun, room), reason: "" };
}

/** Clamp the owner's "Batas per hari" value. */
/** @param {unknown} value @param {typeof VIDEY_ANTREAN} [config] */
export function clampDailyCap(value, config = VIDEY_ANTREAN) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return config.dailyCapDefault;
  return Math.max(0, Math.min(config.dailyCapMax, n));
}
