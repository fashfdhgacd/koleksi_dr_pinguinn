/**
 * Antrean Videy storage in D1 (ANALYTICS_DB, existing binding; no new env vars, no KV).
 * Writes happen only when the collector bot runs (a few times a day) or when the owner acts.
 *
 *  videy_seen     every Videy id the bot ever handled, forever: queued / approved / rejected / dead /
 *                 site (already in the catalog) / blocked (hard minor words). Checked before any insert.
 *                 `queued` = 1 when it entered the review queue (counts toward the daily cap).
 *  videy_queue    only items waiting for review (deleted on approve / reject / dead).
 *  videy_channel  per Telegram channel: newest + oldest post read, last run result.
 *  videy_setting  owner settings ("daily_cap").
 */
import { getD1, type D1DatabaseLike } from "@/lib/analytics-d1";
import { VIDEY_ANTREAN, clampDailyCap, sourceGroup } from "@/lib/videy-antrean/config.js";
import { utcDayStart } from "@/lib/videy-antrean/core.js";

const SCHEMA = [
  `create table if not exists videy_seen (
     id_lc text primary key,
     id text not null,
     status text not null,
     channel text,
     queued integer not null default 0,
     reason text,
     video_id text,
     title text,
     post_id integer,
     first_at integer not null,
     updated_at integer not null,
     gay integer not null default 0
   )`,
  `create index if not exists videy_seen_queued_first on videy_seen (queued, first_at)`,
  `create index if not exists videy_seen_status_updated on videy_seen (status, updated_at)`,
  `create table if not exists videy_queue (
     id text primary key,
     id_lc text not null unique,
     num integer not null,
     title text not null,
     caption text,
     channel text,
     post_id integer,
     posted_at integer,
     added_at integer not null,
     category text,
     flagged integer not null default 0,
     reason text,
     gay integer not null default 0,
     title_edited integer not null default 0
   )`,
  `create index if not exists videy_queue_added on videy_queue (added_at)`,
  `create table if not exists videy_channel (
     name text primary key,
     newest integer,
     oldest integer,
     last_run integer,
     last_ok integer,
     last_error text,
     added_total integer not null default 0
   )`,
  `create table if not exists videy_setting (key text primary key, value text not null)`,
  `create table if not exists videy_manual_run (
     id text primary key,
     expires_at integer not null,
     batch_hash text
   )`,
  `create table if not exists videy_block_author (
     source text not null,
     author text not null,
     reason text,
     added_at integer not null,
     primary key (source, author)
   )`,
];

let schemaReady: Promise<void> | null = null;

export async function antreanDb(): Promise<D1DatabaseLike | null> {
  const db = await getD1();
  if (!db) return null;
  if (!schemaReady) {
    schemaReady = db
      .batch(SCHEMA.map((sql) => db.prepare(sql)))
      .then(() => undefined)
      .catch((err) => {
        schemaReady = null;
        throw err;
      });
  }
  await schemaReady;
  await migrateSeen(db);
  return db;
}

/** Add title/post_id and the history index on databases created before those columns existed. */
async function migrateSeen(db: D1DatabaseLike) {
  const info = await db.prepare("pragma table_info(videy_seen)").all<{ name: string }>();
  const names = new Set((info.results || []).map((r) => r.name));
  if (!names.has("title")) await db.prepare("alter table videy_seen add column title text").run();
  if (!names.has("post_id")) await db.prepare("alter table videy_seen add column post_id integer").run();
  if (!names.has("gay")) await db.prepare("alter table videy_seen add column gay integer not null default 0").run();
  await db.prepare("create index if not exists videy_seen_status_updated on videy_seen (status, updated_at)").run();
  const qinfo = await db.prepare("pragma table_info(videy_queue)").all<{ name: string }>();
  const qnames = new Set((qinfo.results || []).map((r) => r.name));
  if (!qnames.has("gay")) await db.prepare("alter table videy_queue add column gay integer not null default 0").run();
  // 1 = the owner typed this title in /pemilik; list shows it as typed (no numbered-fallback swap).
  if (!qnames.has("title_edited")) await db.prepare("alter table videy_queue add column title_edited integer not null default 0").run();
}

export type QueueRow = {
  id: string;
  num: number;
  title: string;
  caption: string;
  channel: string;
  post_id: number;
  posted_at: number;
  added_at: number;
  category: string;
  flagged: number;
  reason: string;
  gay: number;
  title_edited?: number;
};

export async function getDailyCap(db: D1DatabaseLike): Promise<number> {
  const row = await db.prepare("select value from videy_setting where key = 'daily_cap'").first<{ value: string }>();
  return row ? clampDailyCap(row.value) : VIDEY_ANTREAN.dailyCapDefault;
}

export async function setDailyCap(db: D1DatabaseLike, value: unknown): Promise<number> {
  const cap = clampDailyCap(value);
  await db
    .prepare("insert into videy_setting (key, value) values ('daily_cap', ?) on conflict(key) do update set value = excluded.value")
    .bind(String(cap))
    .run();
  return cap;
}

/** Authorize one submitted batch, with time for an active job ahead of this one. */
export async function createManualRun(db: D1DatabaseLike): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await db.batch([
    db.prepare("delete from videy_manual_run where expires_at <= ?").bind(now),
    db.prepare("insert into videy_manual_run (id, expires_at) values (?, ?)").bind(id, now + 6 * 60 * 60 * 1000),
  ]);
  return id;
}

export async function isManualRunActive(db: D1DatabaseLike, id: string): Promise<boolean> {
  if (id.length !== 36) return false;
  return Boolean(await db.prepare("select 1 from videy_manual_run where id = ? and expires_at > ?").bind(id, Date.now()).first());
}

/** A failed ingest can retry the same ordered list, but cannot submit a second batch. */
export async function claimManualBatch(db: D1DatabaseLike, id: string, ids: string[]): Promise<boolean> {
  if (id.length !== 36) return false;
  const bytes = new TextEncoder().encode(JSON.stringify(ids.map((value) => value.toLowerCase())));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Buffer.from(digest).toString("hex");
  return Boolean(await db
    .prepare("update videy_manual_run set batch_hash = ? where id = ? and expires_at > ? and (batch_hash is null or batch_hash = ?) returning id")
    .bind(hash, id, Date.now(), hash)
    .first());
}

export async function counts(db: D1DatabaseLike, now = Date.now()) {
  const day = utcDayStart(now);
  const [p, t, a, g] = await Promise.all([
    db.prepare("select count(*) as n, sum(flagged) as f, sum(coalesce(title_edited,0)) as e from videy_queue").first<{ n: number; f: number | null; e: number | null }>(),
    db.prepare("select count(*) as n from videy_seen where queued = 1 and first_at >= ?").bind(day).first<{ n: number }>(),
    db.prepare("select count(*) as n from videy_seen where status = 'approved' and updated_at >= ?").bind(day).first<{ n: number }>(),
    db.prepare("select count(*) as n from videy_seen where queued = 1 and first_at >= ? and coalesce(gay,0) = 1").bind(day).first<{ n: number }>(),
  ]);
  const pending = Number(p?.n) || 0;
  const edited = Number(p?.e) || 0;
  return {
    pending,
    flagged: Number(p?.f) || 0,
    edited,
    unedited: Math.max(0, pending - edited),
    today: Number(t?.n) || 0,
    todayGay: Number(g?.n) || 0,
    approvedToday: Number(a?.n) || 0,
    dayStart: day,
  };
}

/** Which of `ids` were never seen before (case-insensitive). */
export async function todayBySource(db: D1DatabaseLike, now = Date.now()): Promise<Record<string, number>> {
  const res = await db
    .prepare("select coalesce(channel,'') as channel, count(*) as n from videy_seen where queued = 1 and first_at >= ? group by channel")
    .bind(utcDayStart(now))
    .all<{ channel: string; n: number }>();
  const out: Record<string, number> = {};
  for (const r of res.results || []) {
    const g = sourceGroup(r.channel);
    if (!g) continue;
    out[g] = (out[g] || 0) + (Number(r.n) || 0);
  }
  return out;
}

export async function unseenIds(db: D1DatabaseLike, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const uniq = [...new Map(ids.map((id) => [id.toLowerCase(), id])).values()];
  for (let i = 0; i < uniq.length; i += 80) {
    const chunk = uniq.slice(i, i + 80);
    const res = await db
      .prepare(`select id_lc from videy_seen where id_lc in (${chunk.map(() => "?").join(",")})`)
      .bind(...chunk.map((id) => id.toLowerCase()))
      .all<{ id_lc: string }>();
    const known = new Set((res.results || []).map((r) => r.id_lc));
    for (const id of chunk) if (!known.has(id.toLowerCase())) out.add(id);
  }
  return out;
}

export type SeenOpts = {
  channel?: string;
  queued?: boolean;
  reason?: string;
  videoId?: string;
  title?: string;
  postId?: number;
  now?: number;
  gay?: boolean;
};

export function seenInsert(db: D1DatabaseLike, id: string, status: string, opts: SeenOpts = {}) {
  const now = opts.now ?? Date.now();
  return db
    .prepare(
      `insert into videy_seen (id_lc, id, status, channel, queued, reason, video_id, title, post_id, first_at, updated_at, gay)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict(id_lc) do nothing`,
    )
    .bind(
      id.toLowerCase(),
      id,
      status,
      opts.channel || null,
      opts.queued ? 1 : 0,
      opts.reason || null,
      opts.videoId || null,
      opts.title || null,
      opts.postId || null,
      now,
      now,
      opts.gay ? 1 : 0,
    );
}

export function seenUpdate(db: D1DatabaseLike, id: string, status: string, opts: SeenOpts = {}) {
  return db
    .prepare(
      "update videy_seen set status = ?, reason = coalesce(?, reason), video_id = coalesce(?, video_id), title = coalesce(?, title), post_id = coalesce(?, post_id), updated_at = ? where id_lc = ?",
    )
    .bind(status, opts.reason || null, opts.videoId || null, opts.title || null, opts.postId ?? null, opts.now ?? Date.now(), id.toLowerCase());
}

/** Recent Mati rows so the collector can re-check (and rescue) false deads. Seen-ID is kept. */
export async function recentDead(db: D1DatabaseLike, limit = 200): Promise<HistoryRow[]> {
  const res = await db
    .prepare(
      `select id, coalesce(title,'') as title, coalesce(channel,'') as channel, coalesce(post_id,0) as post_id,
              status, coalesce(reason,'') as reason, coalesce(video_id,'') as video_id,
              first_at, updated_at
       from videy_seen where status = 'dead' order by updated_at desc limit ?`,
    )
    .bind(Math.max(1, Math.min(500, Math.floor(Number(limit) || 200))))
    .all<HistoryRow>();
  return res.results || [];
}

/** Put a dead (or rejected) id back in the pending queue. queued=1 so it stays remembered; first_at is unchanged. */
export function seenRestoreToQueue(db: D1DatabaseLike, id: string, opts: SeenOpts = {}) {
  return db
    .prepare(
      `update videy_seen set status = 'queued', queued = 1, reason = coalesce(?, reason),
              title = coalesce(?, title), post_id = coalesce(?, post_id), updated_at = ?
       where id_lc = ?`,
    )
    .bind(opts.reason || null, opts.title || null, opts.postId ?? null, opts.now ?? Date.now(), id.toLowerCase());
}


export async function listBlockedAuthors(db: D1DatabaseLike): Promise<Record<string, string[]>> {
  const res = await db.prepare("select source, author from videy_block_author").all<{ source: string; author: string }>();
  /** @type {Record<string, string[]>} */
  const out: Record<string, string[]> = {};
  for (const r of res.results || []) {
    const src = String(r.source || "");
    const author = String(r.author || "");
    if (!src || !author) continue;
    (out[src] ||= []).push(author);
  }
  return out;
}

export function blockAuthorInsert(db: D1DatabaseLike, source: string, author: string, reason = "", now = Date.now()) {
  return db
    .prepare(
      "insert into videy_block_author (source, author, reason, added_at) values (?, ?, ?, ?) on conflict(source, author) do nothing",
    )
    .bind(String(source || ""), String(author || "").toLowerCase(), reason || "", now);
}

/** Every pending review row (for content-filter sweeps). Does not touch approved/history. */
export async function queueAllPending(db: D1DatabaseLike, limit = 5000): Promise<QueueRow[]> {
  const res = await db
    .prepare(
      `select id, num, title, coalesce(caption,'') as caption, coalesce(channel,'') as channel, coalesce(post_id,0) as post_id,
              coalesce(posted_at,0) as posted_at, added_at, coalesce(category,'videy') as category, flagged, coalesce(reason,'') as reason, coalesce(gay,0) as gay
       from videy_queue order by added_at asc, num asc limit ?`,
    )
    .bind(Math.max(1, Math.min(8000, Math.floor(Number(limit) || 5000))))
    .all<QueueRow>();
  return res.results || [];
}

export function queueDelete(db: D1DatabaseLike, id: string) {
  return db.prepare("delete from videy_queue where id_lc = ?").bind(id.toLowerCase());
}

export function seenDelete(db: D1DatabaseLike, id: string) {
  return db.prepare("delete from videy_seen where id_lc = ?").bind(id.toLowerCase());
}

export function clearBlockAuthors(db: D1DatabaseLike) {
  return db.prepare("delete from videy_block_author");
}

export type SeenRejectRow = { id: string; channel: string; reason: string };

/** Rows the old hard gay filter marked rejected (not owner reviews). */
export async function gayFilterRejected(db: D1DatabaseLike): Promise<SeenRejectRow[]> {
  const res = await db
    .prepare(
      `select id, coalesce(channel,'') as channel, coalesce(reason,'') as reason
       from videy_seen
       where status = 'rejected'
         and (reason = 'gay-author' or reason like 'gay:%' or reason = 'sweep:gay-author' or reason like 'sweep:gay:%')
       limit 5000`,
    )
    .all<SeenRejectRow>();
  return res.results || [];
}

export async function nextNum(db: D1DatabaseLike): Promise<number> {
  const row = await db.prepare("select value from videy_setting where key = 'num'").first<{ value: string }>();
  return Math.max(0, Number(row?.value) || 0);
}

export function setNum(db: D1DatabaseLike, n: number) {
  return db
    .prepare("insert into videy_setting (key, value) values ('num', ?) on conflict(key) do update set value = excluded.value")
    .bind(String(n));
}

export async function queueIds(db: D1DatabaseLike): Promise<string[]> {
  const res = await db.prepare("select id from videy_queue order by added_at asc limit 5000").all<{ id: string }>();
  return (res.results || []).map((r) => r.id);
}

export const QUEUE_FILTERS = ["all", "unedited", "edited"] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number];

export function isQueueFilter(v: unknown): v is QueueFilter {
  return QUEUE_FILTERS.includes(String(v) as QueueFilter);
}

export async function queueRows(db: D1DatabaseLike, offset: number, limit: number, filter: QueueFilter = "all"): Promise<QueueRow[]> {
  const where =
    filter === "edited"
      ? "where coalesce(title_edited,0) = 1"
      : filter === "unedited"
        ? "where coalesce(title_edited,0) = 0"
        : "";
  const res = await db
    .prepare(
      `select id, num, title, coalesce(caption,'') as caption, coalesce(channel,'') as channel, coalesce(post_id,0) as post_id,
              coalesce(posted_at,0) as posted_at, added_at, coalesce(category,'videy') as category, flagged, coalesce(reason,'') as reason, coalesce(gay,0) as gay, coalesce(title_edited,0) as title_edited
       from videy_queue
       ${where}
       order by case
         when coalesce(gay,0) = 1 then 2
         when title not like 'Bokep Videy Indo %'
          and title not like 'Koleksi Videy #%'
          and lower(trim(title)) != lower(id)
          and instr(trim(title), ' ') > 0
          and length(trim(title)) >= 6
         then 0 else 1 end,
         added_at asc, num asc
       limit ? offset ?`,
    )
    .bind(limit, offset)
    .all<QueueRow>();
  return res.results || [];
}

export async function queueEditedRows(db: D1DatabaseLike, limit = 500): Promise<QueueRow[]> {
  const res = await db
    .prepare(
      `select id, num, title, coalesce(caption,'') as caption, coalesce(channel,'') as channel, coalesce(post_id,0) as post_id,
              coalesce(posted_at,0) as posted_at, added_at, coalesce(category,'videy') as category, flagged, coalesce(reason,'') as reason, coalesce(gay,0) as gay, coalesce(title_edited,0) as title_edited
       from videy_queue
       where coalesce(title_edited,0) = 1
       order by added_at asc, num asc
       limit ?`,
    )
    .bind(Math.max(1, Math.min(1000, Math.floor(Number(limit) || 500))))
    .all<QueueRow>();
  return res.results || [];
}

export async function queueGet(db: D1DatabaseLike, ids: string[]): Promise<QueueRow[]> {
  if (!ids.length) return [];
  const res = await db
    .prepare(
      `select id, num, title, coalesce(caption,'') as caption, coalesce(channel,'') as channel, coalesce(post_id,0) as post_id,
              coalesce(posted_at,0) as posted_at, added_at, coalesce(category,'videy') as category, flagged, coalesce(reason,'') as reason, coalesce(gay,0) as gay, coalesce(title_edited,0) as title_edited
       from videy_queue where id_lc in (${ids.map(() => "?").join(",")})`,
    )
    .bind(...ids.map((id) => id.toLowerCase()))
    .all<QueueRow>();
  return res.results || [];
}


export function queueInsert(
  db: D1DatabaseLike,
  row: {
    id: string;
    num: number;
    title: string;
    caption?: string;
    channel?: string;
    post_id?: number;
    posted_at?: number;
    category?: string;
    flagged?: boolean;
    reason?: string;
    now?: number;
    gay?: boolean;
    title_edited?: boolean;
  },
) {
  const now = row.now ?? Date.now();
  return db
    .prepare(
      `insert into videy_queue (id, id_lc, num, title, caption, channel, post_id, posted_at, added_at, category, flagged, reason, gay, title_edited)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing`,
    )
    .bind(
      row.id,
      row.id.toLowerCase(),
      row.num,
      row.title,
      row.caption || null,
      row.channel || null,
      row.post_id || null,
      row.posted_at || null,
      now,
      row.category || "videy",
      row.flagged ? 1 : 0,
      row.reason || null,
      row.gay ? 1 : 0,
      row.title_edited ? 1 : 0,
    );
}

export const HISTORY_STATUSES = ["approved", "rejected", "dead"] as const;
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];

export function isHistoryStatus(v: unknown): v is HistoryStatus {
  return HISTORY_STATUSES.includes(String(v) as HistoryStatus);
}

export type HistoryRow = {
  id: string;
  title: string;
  channel: string;
  post_id: number;
  status: HistoryStatus;
  reason: string;
  video_id: string;
  first_at: number;
  updated_at: number;
};

export type HistoryCounts = Record<HistoryStatus, { total: number; today: number }>;

export function emptyHistoryCounts(): HistoryCounts {
  return { approved: { total: 0, today: 0 }, rejected: { total: 0, today: 0 }, dead: { total: 0, today: 0 } };
}

export async function historyCounts(db: D1DatabaseLike, now = Date.now()): Promise<HistoryCounts> {
  const day = utcDayStart(now);
  const res = await db
    .prepare(
      `select status, count(*) as total, sum(case when updated_at >= ? then 1 else 0 end) as today
       from videy_seen where status in ('approved','rejected','dead') group by status`,
    )
    .bind(day)
    .all<{ status: string; total: number; today: number | null }>();
  const out = emptyHistoryCounts();
  for (const r of res.results || []) {
    if (isHistoryStatus(r.status)) out[r.status] = { total: Number(r.total) || 0, today: Number(r.today) || 0 };
  }
  return out;
}

export async function historyRows(db: D1DatabaseLike, status: HistoryStatus, offset: number, limit: number): Promise<HistoryRow[]> {
  const res = await db
    .prepare(
      `select id, coalesce(title,'') as title, coalesce(channel,'') as channel, coalesce(post_id,0) as post_id,
              status, coalesce(reason,'') as reason, coalesce(video_id,'') as video_id,
              first_at, updated_at
       from videy_seen where status = ? order by updated_at desc, id_lc desc limit ? offset ?`,
    )
    .bind(status, limit, offset)
    .all<HistoryRow>();
  return res.results || [];
}

export async function seenGet(db: D1DatabaseLike, ids: string[]): Promise<HistoryRow[]> {
  if (!ids.length) return [];
  const res = await db
    .prepare(
      `select id, coalesce(title,'') as title, coalesce(channel,'') as channel, coalesce(post_id,0) as post_id,
              status, coalesce(reason,'') as reason, coalesce(video_id,'') as video_id,
              first_at, updated_at
       from videy_seen where id_lc in (${ids.map(() => "?").join(",")})`,
    )
    .bind(...ids.map((id) => id.toLowerCase()))
    .all<HistoryRow>();
  return res.results || [];
}

export type ChannelRow = { name: string; newest: number | null; oldest: number | null; last_run: number | null; last_ok: number | null; last_error: string | null; added_total: number };

export async function channelRows(db: D1DatabaseLike): Promise<ChannelRow[]> {
  const active = new Set(VIDEY_ANTREAN.sources.map((source) => source.kind === "telegram" ? source.name : source.id));
  const res = await db.prepare("select * from videy_channel").all<ChannelRow>();
  const rows = (res.results || []).filter((row) => active.has(row.name));
  // added_total only counted items whose channel equals the source id, but Bluesky/Lemmy/Nostr/Mastodon/seed
  // items are stored as "bsky/<handle>", "x/<user>", ... so those sources always showed total 0.
  // Count what actually entered the queue, grouped by source.
  try {
    const seen = await db
      .prepare("select coalesce(channel,'') as channel, count(*) as n from videy_seen where queued = 1 group by channel")
      .all<{ channel: string; n: number }>();
    const totals: Record<string, number> = {};
    for (const r of seen.results || []) {
      const g = sourceGroup(r.channel);
      if (g) totals[g] = (totals[g] || 0) + (Number(r.n) || 0);
    }
    for (const row of rows) if (totals[row.name] !== undefined) row.added_total = Math.max(Number(row.added_total) || 0, totals[row.name]);
  } catch {
    /* keep stored totals */
  }
  return rows;
}

export function channelUpsert(
  db: D1DatabaseLike,
  name: string,
  v: { newest?: number | null; oldest?: number | null; ok?: boolean; error?: string; added?: number; now?: number },
) {
  const now = v.now ?? Date.now();
  return db
    .prepare(
      `insert into videy_channel (name, newest, oldest, last_run, last_ok, last_error, added_total) values (?, ?, ?, ?, ?, ?, ?)
       on conflict(name) do update set
         newest = coalesce(max(coalesce(videy_channel.newest, 0), coalesce(excluded.newest, 0)), videy_channel.newest),
         oldest = case when excluded.oldest is null then videy_channel.oldest
                       when videy_channel.oldest is null then excluded.oldest
                       else min(videy_channel.oldest, excluded.oldest) end,
         last_run = excluded.last_run,
         last_ok = case when excluded.last_ok is null then videy_channel.last_ok else excluded.last_ok end,
         last_error = excluded.last_error,
         added_total = videy_channel.added_total + excluded.added_total`,
    )
    .bind(name, v.newest ?? null, v.oldest ?? null, now, v.ok ? now : null, v.error ? v.error.slice(0, 200) : null, Math.max(0, v.added || 0));
}
