/**
 * Web push sendiri (tanpa layanan pihak ketiga), murni Web Crypto:
 *  - VAPID JWT ES256 (RFC 8292), kunci privat dari secret VAPID_PRIVATE_KEY (base64url scalar d)
 *  - payload terenkripsi aes128gcm (RFC 8291)
 * Penyimpanan di D1 (ANALYTICS_DB): push_subs (satu baris per langganan, ditulis sekali saat
 * pengunjung tap "Aktifkan notifikasi") dan push_log (satu baris per kiriman, maks 2 per hari WIB).
 * Dipanggil sekali per batch upload dari bot (upload-handler.js). Tidak ada timer/polling.
 */
import { getD1, type D1DatabaseLike } from "@/lib/analytics-d1";
import { watchPath } from "@/lib/watch-slug";
import {
  b64uToBytes,
  bytesToB64u,
  encryptPayload,
  pickPushVideo,
  summarizeStatuses,
  validSubscription,
  type PushSub,
} from "@/lib/web-push-core";

export { b64uToBytes, bytesToB64u, encryptPayload, validSubscription, type PushSub };

const enc = new TextEncoder();

export const VAPID_PUBLIC_KEY =
  "BBXqnGgBHfzCURAS5J60ltkSpMHD__nBM3-Jex_euH4hMs8M80yt7qnGQDuqc3SV7Ro9938YWYX1pyADypU7dpc";
const VAPID_SUBJECT = "https://koleksidrpinguin.com";
export const MAX_PUSH_PER_DAY = 2;
const MAX_SUBS_PER_SEND = 900;

const SCHEMA = [
  `create table if not exists push_subs (
     endpoint text primary key,
     p256dh text not null,
     auth text not null,
     created_at integer not null
   )`,
  `create table if not exists push_log (
     day text not null,
     sent_at integer not null,
     subs integer not null default 0,
     ok integer not null default 0
   )`,
  `create index if not exists push_log_day on push_log (day)`,
];

const g = globalThis as typeof globalThis & { __pushSchema__?: Promise<void> };

export async function pushDb(): Promise<D1DatabaseLike | null> {
  const db = await getD1().catch(() => null);
  if (!db) return null;
  g.__pushSchema__ ??= db
    .batch(SCHEMA.map((s) => db.prepare(s)))
    .then(() => undefined)
    .catch((err) => {
      g.__pushSchema__ = undefined;
      throw err;
    });
  await g.__pushSchema__;
  return db;
}

// ---------- VAPID ----------
async function readSecret(): Promise<string> {
  let v = "";
  try {
    v = String(process.env.VAPID_PRIVATE_KEY || "").trim();
  } catch {
    /* ignore */
  }
  if (v) return v;
  try {
    const mod = (await import("cloudflare:workers")) as { env?: Record<string, unknown> };
    v = String(mod.env?.VAPID_PRIVATE_KEY || "").trim();
  } catch {
    /* ignore */
  }
  if (v) return v;
  const ge = (globalThis as { __env__?: Record<string, unknown> }).__env__;
  return String(ge?.VAPID_PRIVATE_KEY || "").trim();
}

let vapidKeyCache: CryptoKey | null = null;
async function vapidSigningKey(): Promise<CryptoKey> {
  if (vapidKeyCache) return vapidKeyCache;
  const d = await readSecret();
  if (!d) throw new Error("VAPID_PRIVATE_KEY belum di-set");
  const pub = b64uToBytes(VAPID_PUBLIC_KEY);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d,
    x: bytesToB64u(pub.slice(1, 33)),
    y: bytesToB64u(pub.slice(33, 65)),
    ext: false,
  };
  vapidKeyCache = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return vapidKeyCache;
}

async function vapidAuthHeader(endpoint: string): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = bytesToB64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64u(
    enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT })),
  );
  const unsigned = `${header}.${claims}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidSigningKey(), enc.encode(unsigned));
  return `vapid t=${unsigned}.${bytesToB64u(sig)}, k=${VAPID_PUBLIC_KEY}`;
}

export type PushMessage = { title: string; body: string; url: string; icon?: string };

/** Kirim satu notifikasi. Return status HTTP dari push service (201 = ok, 404/410 = langganan mati). */
export async function sendOne(sub: PushSub, msg: PushMessage): Promise<number> {
  const body = await encryptPayload(sub.p256dh, sub.auth, JSON.stringify(msg));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidAuthHeader(sub.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body,
  });
  return res.status;
}

function wibDay(now = Date.now()): string {
  return new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export type PushReport = { sent: number; total: number; removed: number; skipped?: string; error?: string; statuses?: string };

/**
 * Sekali per batch upload: kirim "video baru" ke semua pelanggan, maks MAX_PUSH_PER_DAY per hari (WIB).
 * Tidak pernah melempar error ke pemanggil.
 */
export async function pushNewVideos(videos: { id: string; title: string; hidden?: boolean }[]): Promise<PushReport> {
  // Only videos with a real title: placeholder Videy titles ("Koleksi Videy #2900") make a useless
  // notification and must not use up the daily quota.
  const { first, count } = pickPushVideo(videos);
  if (!first) return { sent: 0, total: 0, removed: 0, skipped: "tidak ada video publik berjudul" };
  try {
    if (!(await readSecret())) return { sent: 0, total: 0, removed: 0, skipped: "VAPID_PRIVATE_KEY belum di-set" };
    const db = await pushDb();
    if (!db) return { sent: 0, total: 0, removed: 0, error: "D1 tidak tersedia" };
    const day = wibDay();
    const row = (await db.prepare("select count(*) as n from push_log where day = ?").bind(day).first()) as { n?: number } | null;
    if (Number(row?.n || 0) >= MAX_PUSH_PER_DAY) {
      return { sent: 0, total: 0, removed: 0, skipped: `batas ${MAX_PUSH_PER_DAY}x/hari tercapai` };
    }
    const subs = ((await db
      .prepare("select endpoint, p256dh, auth from push_subs order by created_at desc limit ?")
      .bind(MAX_SUBS_PER_SEND)
      .all()) as { results?: PushSub[] }).results || [];
    if (!subs.length) return { sent: 0, total: 0, removed: 0, skipped: "belum ada pelanggan" };
    // Catat dulu supaya batch paralel tidak lolos batas harian.
    const sentAt = Date.now();
    await db.prepare("insert into push_log (day, sent_at, subs, ok) values (?, ?, ?, 0)").bind(day, sentAt, subs.length).run();
    const msg: PushMessage = {
      title: count > 1 ? `${count} video baru di Koleksi Dr. Pinguin` : "Video baru di Koleksi Dr. Pinguin",
      body: String(first.title || "Video baru").slice(0, 120),
      url: count > 1 ? "/" : watchPath(first.id, first.title),
      icon: "/logo-penguin.png",
    };
    let sent = 0;
    const statuses: Record<string, number> = {};
    const dead: string[] = [];
    const CONC = 20;
    for (let i = 0; i < subs.length; i += CONC) {
      await Promise.all(
        subs.slice(i, i + CONC).map(async (s) => {
          try {
            const st = await sendOne(s, msg);
            statuses[String(st)] = (statuses[String(st)] || 0) + 1;
            if (st >= 200 && st < 300) sent++;
            else if (st === 404 || st === 410) dead.push(s.endpoint);
          } catch {
            statuses.err = (statuses.err || 0) + 1; // satu langganan gagal tidak menghentikan batch
          }
        }),
      );
    }
    if (dead.length) {
      await db.batch(dead.map((e) => db.prepare("delete from push_subs where endpoint = ?").bind(e))).catch(() => undefined);
    }
    // push_log.ok was written as 0 and never updated, so it could not tell a working push from a dead one.
    await db
      .prepare("update push_log set ok = ? where day = ? and sent_at = ?")
      .bind(sent, day, sentAt)
      .run()
      .catch(() => undefined);
    return { sent, total: subs.length, removed: dead.length, statuses: summarizeStatuses(statuses) };
  } catch (err) {
    return { sent: 0, total: 0, removed: 0, error: (err instanceof Error ? err.message : String(err)).slice(0, 160) };
  }
}

export function pushReportLine(r: PushReport): string {
  if (r.error) return `🔔 Push gagal: ${r.error}`;
  if (r.skipped) return `🔔 Push dilewati: ${r.skipped}`;
  const failed = r.sent < r.total && r.statuses ? ` · status ${r.statuses}` : "";
  return `🔔 Push: ${r.sent}/${r.total} terkirim${r.removed ? ` · ${r.removed} langganan mati dihapus` : ""}${failed}`;
}
