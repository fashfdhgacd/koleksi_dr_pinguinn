/**
 * SQL pieces for the /pemilik popunder numbers (pure strings, no imports, so node --test can load them).
 * Source: player_errors daily counters written by /api/player-log (pop_n1..6 tabs opened, pop_x1..6 opened by
 * ExoClick, pop_w1..6 legacy Wynq, pop_f1/f2 nothing opened, tap_e / tap_r first play taps).
 */
export const POP_EVENTS = ["pop_n1", "pop_n2", "pop_n3", "pop_n4", "pop_n5", "pop_n6"] as const;
/** Same tabs, but only the ones the ExoClick fallback opened (the rest are TrafficStars; old rows have none). */
export const POP_EXO_EVENTS = ["pop_x1", "pop_x2", "pop_x3", "pop_x4", "pop_x5", "pop_x6"] as const;
/** Same tabs, but only the ones the Wynq fallback opened (TrafficStars and ExoClick both blocked). */
export const POP_WYNQ_EVENTS = ["pop_w1", "pop_w2", "pop_w3", "pop_w4", "pop_w5", "pop_w6"] as const;
/** Same tabs, but only the ones HilltopAds opened (3-network rotation, Dec 27, 2026; old rows have none). */
export const POP_HTA_EVENTS = ["pop_h1", "pop_h2", "pop_h3", "pop_h4", "pop_h5", "pop_h6"] as const;
/** Taps where TrafficStars, ExoClick and Wynq all failed to open: 1st / 2nd failed try on a video. */
export const POP_FAIL_EVENTS = ["pop_f1", "pop_f2"] as const;
export const POP_TAP_EVENTS = ["tap_e"] as const;
export const POP_REVISIT_EVENTS = ["tap_r"] as const;
const POP_IN = POP_EVENTS.map((e) => `'${e}'`).join(",");
const POP_EXO_IN = POP_EXO_EVENTS.map((e) => `'${e}'`).join(",");
const POP_WYNQ_IN = POP_WYNQ_EVENTS.map((e) => `'${e}'`).join(",");
const POP_HTA_IN = POP_HTA_EVENTS.map((e) => `'${e}'`).join(",");
const POP_FAIL_IN = POP_FAIL_EVENTS.map((e) => `'${e}'`).join(",");
const POP_TAP_IN = POP_TAP_EVENTS.map((e) => `'${e}'`).join(",");
const POP_REVISIT_IN = POP_REVISIT_EVENTS.map((e) => `'${e}'`).join(",");
/** SQL select list shared by the owner reads: opened, ExoClick fallback, both failed, first play taps. */
export const POP_SUMS = `sum(case when event in (${POP_IN}) then n else 0 end) as n,
       sum(case when event in (${POP_EXO_IN}) then n else 0 end) as exo,
       sum(case when event in (${POP_WYNQ_IN}) then n else 0 end) as wynq,
       sum(case when event in (${POP_HTA_IN}) then n else 0 end) as hta,
       sum(case when event in (${POP_FAIL_IN}) then n else 0 end) as fail,
       sum(case when event in (${POP_TAP_IN}) then n else 0 end) as tap,
       sum(case when event in (${POP_REVISIT_IN}) then n else 0 end) as revisit`;
/**
 * Same sums, but clamped PER VIDEO so a brand count can never exceed what was opened (TrafficStars can not go
 * negative): exo <= n, wynq <= n - exo. Reads the inner select (day, host, id grouped, POP_SUMS columns). Old D1 rows,
 * where a pop_x / pop_w was logged without its pop_n (PR #372 retries, 11-12 Dec 2026), are capped instead of being
 * subtracted twice; rows from the fixed client always have n >= exo + wynq.
 */
export const POP_CLAMPED_SUMS = `sum(n) as n,
       sum(min(exo, n)) as exo,
       sum(min(wynq, max(0, n - min(exo, n)))) as wynq,
       sum(min(hta, max(0, n - min(exo, n) - min(wynq, max(0, n - min(exo, n)))))) as hta,
       sum(fail) as fail,
       sum(tap) as tap,
       sum(revisit) as revisit`;
export const POP_ALL_IN = `${POP_IN},${POP_EXO_IN},${POP_WYNQ_IN},${POP_HTA_IN},${POP_FAIL_IN},${POP_TAP_IN},${POP_REVISIT_IN}`;

/**
 * One row per (day, video) with the POP_SUMS columns. The host is taken from the video's opened-tab rows
 * (pop_n*): every event of one video has its own player_errors row and each row keeps the host of the LAST
 * visitor who wrote it, so a multi-server video (visitors on IndoAV and on another server) can carry different
 * hosts on its pop_n1 and pop_x1 rows. Grouping by host as well split such a video in two, and the per-video
 * clamp then dropped the ExoClick count that landed in the group without pop_n (Dec 12, 2026: 16 of 352 ExoClick
 * opens missing in /pemilik). Binds ?1 = first day, ?2 = last day.
 */
export const POP_PER_VIDEO = `select day, id,
       coalesce(max(case when event in (${POP_IN}) then host end), max(host)) as host,
       ${POP_SUMS}
  from player_errors
 where day >= ?1 and day <= ?2 and event in (${POP_ALL_IN})
 group by day, id`;
