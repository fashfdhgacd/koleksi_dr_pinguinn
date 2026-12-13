/**
 * Clone Link storage in D1 (ANALYTICS_DB, existing binding; no new bindings).
 *  clone_seen          every source link the owner cloned (kind:code), so a resend never makes a 2nd copy.
 *  clone_lulu_pending  Xvideos/Xhamster pages sent to LuluStream remote upload, waiting to finish.
 */
import { getD1, type D1DatabaseLike } from "@/lib/analytics-d1";

const SCHEMA = [
  "create table if not exists clone_seen (src text primary key, new_id text, status text not null, at integer not null)",
  "create table if not exists clone_lulu_pending (code text primary key, src text not null, url text not null, title text not null, warn text, added_at integer not null, checked_at integer, status text not null default 'pending', note text)",
  "create index if not exists clone_lulu_pending_status on clone_lulu_pending (status, added_at)",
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

export type LuluPending = { code: string; src: string; url: string; title: string; warn: string | null; added_at: number; status: string; note: string | null };

export async function addLuluPending(db: D1DatabaseLike, row: { code: string; src: string; url: string; title: string; warn: string }) {
  await db
    .prepare("insert or ignore into clone_lulu_pending (code, src, url, title, warn, added_at, status) values (?, ?, ?, ?, ?, ?, 'pending')")
    .bind(row.code, row.src, row.url, row.title, row.warn || null, Date.now())
    .run();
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
