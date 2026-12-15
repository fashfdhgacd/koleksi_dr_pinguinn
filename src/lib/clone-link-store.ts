/**
 * Clone Link storage in D1 (ANALYTICS_DB, existing binding; no new bindings).
 *  clone_seen          source link (kind:code), claimed before a transfer and kept as its history.
 *  clone_lulu_pending  Xvideos/Xhamster pages sent to LuluStream remote upload, waiting to finish.
 *  clone_candidates   links found by the collector, waiting for the owner's review.
 *  clone_findings_complete keeps track of archives whose full results are saved.
 */
import { getD1, type D1DatabaseLike } from "@/lib/analytics-d1";
import { CLONE_MAX_LINKS, type CloneCandidate } from "@/lib/bot/clone-link";

const SCHEMA = [
  "create table if not exists clone_seen (src text primary key, new_id text, status text not null, at integer not null)",
  "create table if not exists clone_lulu_pending (code text primary key, src text not null, url text not null, title text not null, warn text, added_at integer not null, checked_at integer, status text not null default 'pending', note text)",
  "create index if not exists clone_lulu_pending_status on clone_lulu_pending (status, added_at)",
  "create table if not exists clone_candidates (src text primary key, url text not null, title text not null, source_url text not null, added_at integer not null, dismissed integer not null default 0)",
  "create index if not exists clone_candidates_waiting on clone_candidates (added_at, src) where dismissed = 0",
  // The old clone_findings_imports marks only the first 50 results. Replay those archives once.
  "create table if not exists clone_findings_complete (artifact_id integer primary key, imported_at integer not null)",
];

let ready: Promise<void> | null = null;

export async function cloneDb(): Promise<D1DatabaseLike | null> {
  const db = await getD1();
  if (!db) return null;
  if (!ready) {
    ready = db
      .batch(SCHEMA.map((sql) => db.prepare(sql)))
      .then(() => undefined)
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  await ready;
  return db;
}

export async function seenSources(db: D1DatabaseLike, keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    if (!part.length) continue;
    const rows = await db
      .prepare("select src, new_id from clone_seen where src in (" + part.map(() => "?").join(",") + ")")
      .bind(...part)
      .all<{ src: string; new_id: string }>();
    for (const r of rows.results || []) out.set(r.src, r.new_id || "");
  }
  return out;
}

export async function markSeen(db: D1DatabaseLike, src: string, newId: string, status: string) {
  await db
    .prepare("insert into clone_seen (src, new_id, status, at) values (?, ?, ?, ?) on conflict(src) do update set new_id = excluded.new_id, status = excluded.status, at = excluded.at")
    .bind(src, newId, status, Date.now())
    .run();
}

export async function claimCloneSource(
  db: D1DatabaseLike,
  src: string,
  status: "processing" | "catalog" | "blocked" = "processing",
  id = "",
): Promise<boolean> {
  const result = await db
    .prepare("insert or ignore into clone_seen (src, new_id, status, at) values (?, ?, ?, ?)")
    .bind(src, id, status, Date.now())
    .run();
  return Number((result as { meta?: { changes?: number } }).meta?.changes) === 1;
}

export async function releaseCloneSource(db: D1DatabaseLike, src: string) {
  await db.prepare("delete from clone_seen where src = ? and status = 'processing'").bind(src).run();
}

export type CloneHistory = {
  key: string;
  id: string | null;
  status: string;
  at: number;
  url: string | null;
  title: string | null;
};

export async function listCloneHistory(db: D1DatabaseLike): Promise<CloneHistory[]> {
  const rows = await db
    .prepare(`select s.src as key, s.new_id as id, s.status, s.at, c.url, c.title
      from clone_seen s left join clone_candidates c on c.src = s.src
      order by s.at desc, s.src limit ?`)
    .bind(CLONE_MAX_LINKS)
    .all<CloneHistory>();
  return rows.results || [];
}

export async function importedCloneArtifacts(db: D1DatabaseLike, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await db
    .prepare("select artifact_id from clone_findings_complete where artifact_id in (select value from json_each(?))")
    .bind(JSON.stringify(ids))
    .all<{ artifact_id: number }>();
  return new Set(rows.results?.map((row) => row.artifact_id));
}

export async function addCloneCandidates(db: D1DatabaseLike, items: CloneCandidate[], artifactId: number): Promise<number> {
  const now = Date.now();
  // D1 batches are transactional. Concurrent refreshes consume the same artifact only once.
  const insert = db
    .prepare(`with incoming as (
        select json_extract(value, '$.key') as src,
               json_extract(value, '$.url') as url,
               json_extract(value, '$.title') as title,
               json_extract(value, '$.sourceUrl') as source_url
        from json_each(?)
      )
      insert or ignore into clone_candidates (src, url, title, source_url, added_at)
      select src, url, title, source_url, ? from incoming
      where not exists (select 1 from clone_seen where src = incoming.src)
        and not exists (select 1 from clone_candidates where src = incoming.src)
        and not exists (select 1 from clone_findings_complete where artifact_id = ?)`)
    .bind(JSON.stringify(items), now, artifactId);
  const record = db.prepare("insert or ignore into clone_findings_complete (artifact_id, imported_at) values (?, ?)")
    .bind(artifactId, now);
  const [result] = await db.batch([insert, record]) as { meta?: { changes?: number } }[];
  return result.meta?.changes ?? 0;
}

export async function listCloneCandidates(db: D1DatabaseLike): Promise<CloneCandidate[]> {
  const rows = await db
    .prepare(`select src as key, url, title, source_url as sourceUrl
      from (
        select src, url, title, source_url, added_at,
          row_number() over (
            partition by substr(src, 1, instr(src, ':') - 1)
            order by added_at, src
          ) as host_position
        from clone_candidates c
        where dismissed = 0 and not exists (select 1 from clone_seen where src = c.src)
      )
      order by host_position, added_at, src limit ?`)
    .bind(CLONE_MAX_LINKS)
    .all<CloneCandidate>();
  return rows.results || [];
}

export async function dismissCloneCandidates(db: D1DatabaseLike, keys: string[]): Promise<void> {
  await db
    .prepare("update clone_candidates set dismissed = 1 where src in (select value from json_each(?))")
    .bind(JSON.stringify(keys.slice(0, CLONE_MAX_LINKS)))
    .run();
}

export type LuluPending = { code: string; src: string; url: string; title: string; warn: string | null; added_at: number; status: string; note: string | null };

export async function addLuluPending(db: D1DatabaseLike, row: { code: string; src: string; url: string; title: string; warn: string }) {
  const now = Date.now();
  await db.batch([
    db.prepare("insert or ignore into clone_lulu_pending (code, src, url, title, warn, added_at, status) values (?, ?, ?, ?, ?, ?, 'pending')")
      .bind(row.code, row.src, row.url, row.title, row.warn || null, now),
    db.prepare("update clone_seen set new_id = ?, status = 'lulu-pending', at = ? where src = ?")
      .bind("lu-" + row.code, now, row.src),
  ]);
}

export async function listLuluPending(db: D1DatabaseLike, limit = 50): Promise<LuluPending[]> {
  const rows = await db
    .prepare("select code, src, url, title, warn, added_at, status, note from clone_lulu_pending where status = 'pending' order by added_at limit ?")
    .bind(limit)
    .all<LuluPending>();
  return rows.results || [];
}

export async function setLuluStatus(db: D1DatabaseLike, code: string, status: string, note: string) {
  await db.prepare("update clone_lulu_pending set status = ?, note = ?, checked_at = ? where code = ?").bind(status, note, Date.now(), code).run();
}

export async function luluCounts(db: D1DatabaseLike): Promise<Record<string, number>> {
  const rows = await db.prepare("select status, count(*) as n from clone_lulu_pending group by status").all<{ status: string; n: number }>();
  const out: Record<string, number> = {};
  for (const r of rows.results || []) out[r.status] = Number(r.n) || 0;
  return out;
}
