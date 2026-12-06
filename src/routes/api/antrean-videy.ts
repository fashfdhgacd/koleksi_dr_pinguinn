import { createFileRoute } from "@tanstack/react-router";
import { isOwnerRequest } from "@/lib/owner-auth";
import { isRepoActionsRequest } from "@/lib/actions-auth";
import { VIDEY_ANTREAN, runAllowance } from "@/lib/videy-antrean/config.js";
import { fallbackTitle, isVideyId, videyFileUrl, videyWatchUrl } from "@/lib/videy-antrean/core.js";
import { classifyCaption } from "@/lib/videy-antrean/classify";
import {
  antreanDb,
  channelRows,
  channelUpsert,
  counts,
  getDailyCap,
  historyCounts,
  historyRows,
  isHistoryStatus,
  nextNum,
  queueDelete,
  queueGet,
  queueIds,
  queueInsert,
  queueRows,
  seenGet,
  seenInsert,
  seenUpdate,
  setDailyCap,
  setNum,
  todayBySource,
  unseenIds,
  type HistoryStatus,
} from "@/lib/videy-antrean/store";
import { idsFromCatalogItem, classifyUploadResult } from "@/lib/kiriman-videy";
import { MAIN_SITE } from "@/lib/satelit/config";

/**
 * POST /api/antrean-videy  (never public; nothing here shows on the site until the owner approves)
 *
 * Collector bot (GitHub Actions GITHUB_TOKEN, or the owner key):
 *   bot-state   -> { dailyCap, today, pending, allowance, channels, pendingIds }
 *   bot-filter  { items: [{id,caption,channel}] } -> { unknown }  (catalog -> "site", hard minor words -> "blocked")
 *   bot-ingest  { items, dead, channels }        -> { queued, flagged, blocked, dead, skipped }
 *   bot-dead    { ids }                          -> { removed }   (queued items that died while waiting)
 * Owner (/pemilik, header x-online-key):
 *   list        { batch }                        -> batch of 50 + counts + settings + channel status
 *   approve     { items: [{ id, title }] }       -> per id: ok | mati | gagal (same upload path as /pemilik)
 *   reject      { ids }                          -> removed, remembered forever
 *   settings    { dailyCap }                     -> saved "Batas per hari" (0..500)
 */

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex" };
function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

function cleanIds(raw: unknown, max = 2000): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    const id = String(v || "").trim();
    if (!isVideyId(id) || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

async function catalogIdSet(): Promise<Set<string>> {
  const { loadItemsRaw } = await import("@/lib/catalog/local-cache");
  const bag = (await loadItemsRaw()) as { items?: unknown[]; raw?: unknown[] };
  const items = (bag.raw || bag.items || []) as { id?: unknown; embed?: unknown; direct?: unknown }[];
  const ids = new Set<string>();
  for (const item of items) for (const id of idsFromCatalogItem(item)) ids.add(id.toLowerCase());
  return ids;
}

/**
 * Strict file check on cdn.videy.co: alive = 200/206 with a video content type. Dead = 404/410 on
 * 3 cache-busted tries. Anything else (timeouts, 5xx, html) = "unknown" (not approved now).
 */
async function videyFileState(id: string): Promise<"alive" | "dead" | "unknown"> {
  let gone = 0;
  for (let t = 0; t < 3; t++) {
    if (t) await new Promise((r) => setTimeout(r, 1200));
    try {
      const res = await fetch(`${videyFileUrl(id)}?cb=${Date.now()}${t}`, {
        headers: { Range: "bytes=0-1", "User-Agent": "Mozilla/5.0" },
        redirect: "follow",
        signal: AbortSignal.timeout(8000),
      });
      const type = String(res.headers.get("content-type") || "").toLowerCase();
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      if ((res.status === 200 || res.status === 206) && (type.startsWith("video/") || type === "application/octet-stream")) return "alive";
      if (res.status === 404 || res.status === 410) gone += 1;
    } catch {
      /* retry */
    }
  }
  return gone === 3 ? "dead" : "unknown";
}

async function botState() {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const [c, cap, channels, pendingIds, bySource] = await Promise.all([counts(db), getDailyCap(db), channelRows(db), queueIds(db), todayBySource(db)]);
  const allowance = runAllowance({ dailyCap: cap, todayCount: c.today, pending: c.pending });
  return json({ ok: true, dailyCap: cap, today: c.today, pending: c.pending, todayBySource: bySource, allowance, channels, pendingIds });
}

async function botFilter(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  // items: [{ id, caption, channel }]. Already seen -> dropped; in the catalog -> remembered "site";
  // hard minor words in the caption -> remembered "blocked" (no file check, no thumbnail, never shown).
  const list: { id: string; caption: string; channel: string }[] = [];
  const dup = new Set<string>();
  for (const raw of Array.isArray(body.items) ? body.items.slice(0, 3000) : []) {
    const r = (raw || {}) as Record<string, unknown>;
    const id = String(r.id || "").trim();
    if (!isVideyId(id) || dup.has(id.toLowerCase())) continue;
    dup.add(id.toLowerCase());
    list.push({ id, caption: String(r.caption || "").slice(0, 300), channel: String(r.channel || "").slice(0, 64) });
  }
  const fresh = await unseenIds(db, list.map((x) => x.id));
  let catalog: Set<string>;
  try {
    catalog = await catalogIdSet();
  } catch {
    return json({ ok: false, error: "catalog_unavailable" }, 503);
  }
  const stmts = [];
  const unknown: string[] = [];
  let site = 0;
  let blocked = 0;
  for (const it of list) {
    if (!fresh.has(it.id)) continue;
    if (catalog.has(it.id.toLowerCase())) {
      stmts.push(seenInsert(db, it.id, "site", { channel: it.channel }));
      site += 1;
      continue;
    }
    const verdict = classifyCaption(it.caption, { useTitle: false });
    if (verdict.blocked) {
      stmts.push(seenInsert(db, it.id, "blocked", { channel: it.channel, reason: verdict.reason }));
      blocked += 1;
      continue;
    }
    unknown.push(it.id);
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, unknown, site, blocked, known: list.length - fresh.size });
}

type IngestItem = { id: string; caption: string; channel: string; post: number; at: number; useCaption: boolean };

async function botIngest(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const items: IngestItem[] = [];
  const seenReq = new Set<string>();
  for (const raw of Array.isArray(body.items) ? body.items.slice(0, 400) : []) {
    const r = (raw || {}) as Record<string, unknown>;
    const id = String(r.id || "").trim();
    if (!isVideyId(id) || seenReq.has(id.toLowerCase())) continue;
    seenReq.add(id.toLowerCase());
    items.push({
      id,
      caption: String(r.caption || "").slice(0, 300),
      channel: String(r.channel || "").slice(0, 64),
      post: Math.max(0, Math.floor(Number(r.post) || 0)),
      at: Math.max(0, Math.floor(Number(r.at) || 0)),
      useCaption: r.useCaption !== false,
    });
  }
  const deadIn = Array.isArray(body.dead) ? (body.dead as unknown[]).slice(0, 2000) : [];
  const now = Date.now();

  // Server-side cap is authoritative (the bot's number is only a hint).
  const [c, cap] = await Promise.all([counts(db, now), getDailyCap(db)]);
  const allowance = runAllowance({ dailyCap: cap, todayCount: c.today, pending: c.pending });
  const fresh = await unseenIds(db, [...items.map((i) => i.id), ...cleanIds(deadIn.map((d) => (d as { id?: unknown })?.id ?? d))]);
  let catalog: Set<string> = new Set();
  try {
    catalog = await catalogIdSet();
  } catch {
    return json({ ok: false, error: "catalog_unavailable" }, 503);
  }

  const stmts = [];
  let num = await nextNum(db);
  let queued = 0;
  let flagged = 0;
  let blocked = 0;
  let skipped = 0;
  let site = 0;
  const perChannel: Record<string, number> = {};
  for (const it of items) {
    if (!fresh.has(it.id)) {
      skipped += 1;
      continue;
    }
    fresh.delete(it.id);
    if (catalog.has(it.id.toLowerCase())) {
      stmts.push(seenInsert(db, it.id, "site", { channel: it.channel, now }));
      site += 1;
      continue;
    }
    const verdict = classifyCaption(it.caption, { useTitle: it.useCaption });
    if (verdict.blocked) {
      stmts.push(seenInsert(db, it.id, "blocked", { channel: it.channel, reason: verdict.reason, now }));
      blocked += 1;
      continue;
    }
    if (queued >= allowance.allowed) {
      skipped += 1;
      continue;
    }
    num += 1;
    const title = verdict.title || fallbackTitle(num);
    stmts.push(
      db
        .prepare(
          `insert into videy_queue (id, id_lc, num, title, caption, channel, post_id, posted_at, added_at, category, flagged, reason)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing`,
        )
        .bind(it.id, it.id.toLowerCase(), num, title, it.caption || null, it.channel, it.post, it.at, now, verdict.category, verdict.flagged ? 1 : 0, verdict.reason || null),
    );
    stmts.push(seenInsert(db, it.id, "queued", { channel: it.channel, queued: true, reason: verdict.reason, title, postId: it.post, now }));
    queued += 1;
    if (verdict.flagged) flagged += 1;
    perChannel[it.channel] = (perChannel[it.channel] || 0) + 1;
  }
  let dead = 0;
  for (const raw of deadIn) {
    const id = String((raw as { id?: unknown })?.id ?? raw ?? "").trim();
    const channel = String((raw as { channel?: unknown })?.channel ?? "").slice(0, 64);
    if (!isVideyId(id) || !fresh.has(id)) continue;
    fresh.delete(id);
    stmts.push(seenInsert(db, id, "dead", { channel, now }));
    dead += 1;
  }
  stmts.push(setNum(db, num));
  const chans = (body.channels && typeof body.channels === "object" ? body.channels : {}) as Record<string, Record<string, unknown>>;
  for (const [name, v] of Object.entries(chans).slice(0, 40)) {
    if (!/^[A-Za-z0-9_]{3,64}$/.test(name)) continue;
    const nOrNull = (x: unknown) => (Number(x) > 0 ? Math.floor(Number(x)) : null);
    stmts.push(
      channelUpsert(db, name, {
        newest: nOrNull(v?.newest),
        oldest: nOrNull(v?.oldest),
        ok: v?.ok === true,
        error: typeof v?.error === "string" ? v.error : "",
        added: perChannel[name] || 0,
        now,
      }),
    );
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, queued, flagged, blocked, dead, site, skipped, allowance });
}

async function botDead(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const ids = cleanIds(body.ids, 2000);
  const rows = await queueGet(db, ids.slice(0, 900));
  const stmts = rows.flatMap((r) => [queueDelete(db, r.id), seenUpdate(db, r.id, "dead", { title: r.title, postId: r.post_id })]);
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, removed: rows.length });
}

async function ownerList(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const size = VIDEY_ANTREAN.batchSize;
  const [c, cap, channels] = await Promise.all([counts(db), getDailyCap(db), channelRows(db)]);
  const batches = Math.max(1, Math.ceil(c.pending / size));
  const batch = Math.min(batches, Math.max(1, Math.floor(Number(body.batch) || 1)));
  const rows = await queueRows(db, (batch - 1) * size, size);
  return json({
    ok: true,
    pending: c.pending,
    flagged: c.flagged,
    today: c.today,
    approvedToday: c.approvedToday,
    dailyCap: cap,
    dailyCapMax: VIDEY_ANTREAN.dailyCapMax,
    batchSize: size,
    batch,
    batches,
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      caption: r.caption,
      channel: r.channel,
      post: r.post_id,
      at: r.posted_at || r.added_at,
      added: r.added_at,
      category: r.category,
      flagged: Boolean(r.flagged),
      reason: r.reason,
      file: videyFileUrl(r.id),
    })),
    channels: channels.map((ch) => ({ name: ch.name, lastRun: ch.last_run, lastOk: ch.last_ok, error: ch.last_error, added: ch.added_total })),
  });
}

function cleanTitleInput(raw: unknown): string {
  return String(raw || "")
    .replace(/https?:\/\/\S+/gi, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

async function ownerApprove(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const want = new Map<string, string>();
  for (const raw of Array.isArray(body.items) ? body.items.slice(0, 25) : []) {
    const r = (raw || {}) as Record<string, unknown>;
    const id = String(r.id || "").trim();
    if (isVideyId(id)) want.set(id.toLowerCase(), cleanTitleInput(r.title));
  }
  const rows = await queueGet(db, [...want.keys()]);
  const results: { id: string; status: "ok" | "mati" | "gagal"; text?: string }[] = [];
  // Re-check every file right now: a dead one is never published ("mati").
  const states = await Promise.all(rows.map((r) => videyFileState(r.id)));
  const alive: { row: (typeof rows)[number]; title: string }[] = [];
  const stmts: ReturnType<typeof queueDelete>[] = [];
  rows.forEach((row, i) => {
    if (states[i] === "dead") {
      stmts.push(queueDelete(db, row.id), seenUpdate(db, row.id, "dead", { title: row.title, postId: row.post_id }));
      results.push({ id: row.id, status: "mati" });
    } else if (states[i] === "unknown") {
      results.push({ id: row.id, status: "gagal", text: "Videy tidak menjawab, coba lagi nanti." });
    } else {
      alive.push({ row, title: want.get(row.id.toLowerCase()) || row.title });
    }
  });
  if (stmts.length) await db.batch(stmts);
  if (!alive.length) return json({ ok: true, results });

  // Same upload path as a /pemilik paste (processUploadBatch): one "link title" line per video.
  const text = alive.map((a) => `${videyWatchUrl(a.row.id)} ${a.title}`).join("\n");
  const lines: string[] = [];
  let created: { id?: string }[] = [];
  try {
    const { processUploadBatch } = await import("@/lib/bot/upload-handler.js");
    const result = (await processUploadBatch({
      token: "panel",
      chatId: 0,
      text,
      env: process.env,
      tgSend: async (_t: string, _c: number, msg: string) => {
        lines.push(msg);
        return true;
      },
      tgSendChunks: async (_t: string, _c: number, msg: string) => {
        lines.push(msg);
      },
      MAIN_KEYBOARD: {},
    })) as { created?: { id?: string }[] } | undefined;
    created = Array.isArray(result?.created) ? result.created : [];
  } catch {
    for (const a of alive) results.push({ id: a.row.id, status: "gagal", text: "Upload gagal." });
    return json({ ok: false, error: "upload_failed", results }, 502);
  }
  const joined = lines.filter(Boolean).join("\n");
  const createdIds = new Set(created.map((c) => String(c.id || "").toLowerCase()));
  // Per-id outcome from the reply lines (✅ id —, (sudah ada), ditahan), same signals as kiriman-videy.
  const done: string[] = [];
  for (const a of alive) {
    const id = a.row.id;
    const mine = joined.split("\n").filter((l) => l.includes(id)).join("\n");
    const outcome = createdIds.has(id.toLowerCase()) ? "saved" : classifyUploadResult(mine ? [mine] : [], 0);
    if (outcome === "failed") results.push({ id, status: "gagal", text: (mine || joined).slice(0, 300) || "Gagal memasukkan video." });
    else {
      results.push({ id, status: "ok", text: outcome === "exists" ? "sudah ada" : "" });
      done.push(id);
    }
  }
  try {
    const { defaultUploadSelection } = await import("@/lib/satelit/config");
    const { applyUploadSites } = await import("@/lib/satelit/store");
    if (done.length) {
      await applyUploadSites(
        alive.filter((a) => done.includes(a.row.id)).map((a) => ({ id: a.row.id, title: a.title, host: "videy" })),
        defaultUploadSelection(),
      );
    }
  } catch {
    /* Videos are in; the satellite site list keeps its defaults. */
  }
  const titleOf = new Map(alive.map((a) => [a.row.id, a.title]));
  const fin = done.flatMap((id) => [queueDelete(db, id), seenUpdate(db, id, "approved", { videoId: id, reason: "source:bot-videy", title: titleOf.get(id) })]);
  for (let i = 0; i < fin.length; i += 80) await db.batch(fin.slice(i, i + 80));
  return json({ ok: true, results, site: MAIN_SITE });
}

/** Card preview failed in the browser: re-check those files now; dead ones leave the queue ("mati"). */
async function ownerRecheck(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const rows = await queueGet(db, cleanIds(body.ids, 50));
  const states = await Promise.all(rows.map((r) => videyFileState(r.id)));
  const dead = rows.filter((_, i) => states[i] === "dead");
  const stmts = dead.flatMap((r) => [queueDelete(db, r.id), seenUpdate(db, r.id, "dead", { title: r.title, postId: r.post_id })]);
  if (stmts.length) await db.batch(stmts);
  return json({ ok: true, results: rows.map((r, i) => ({ id: r.id, state: states[i] })) });
}

async function ownerReject(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const ids = cleanIds(body.ids, 200);
  const rows = await queueGet(db, ids);
  const stmts = rows.flatMap((r) => [queueDelete(db, r.id), seenUpdate(db, r.id, "rejected", { title: r.title, postId: r.post_id })]);
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, removed: rows.length });
}


const HISTORY_PAGE = 50;

async function catalogTitleMap(ids: string[]): Promise<Map<string, string>> {
  const want = new Set(ids.map((id) => id.toLowerCase()));
  if (!want.size) return new Map();
  const { loadItemsRaw } = await import("@/lib/catalog/local-cache");
  const bag = (await loadItemsRaw()) as { items?: unknown[]; raw?: unknown[] };
  const items = (bag.raw || bag.items || []) as { title?: unknown; id?: unknown; embed?: unknown; direct?: unknown }[];
  const out = new Map<string, string>();
  for (const item of items) {
    const title = String(item.title || "").trim();
    if (!title) continue;
    for (const id of idsFromCatalogItem(item)) {
      if (want.has(id.toLowerCase()) && !out.has(id.toLowerCase())) out.set(id.toLowerCase(), title);
    }
    if (out.size >= want.size) break;
  }
  return out;
}

async function ownerHistory(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const status: HistoryStatus = isHistoryStatus(body.status) ? body.status : "approved";
  const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
  const [countsMap, rows] = await Promise.all([historyCounts(db), historyRows(db, status, offset, HISTORY_PAGE)]);
  const missing = rows.filter((r) => !r.title).map((r) => r.video_id || r.id);
  let titles = new Map<string, string>();
  if (missing.length) {
    try {
      titles = await catalogTitleMap(missing);
    } catch {
      titles = new Map();
    }
  }
  return json({
    ok: true,
    status,
    offset,
    pageSize: HISTORY_PAGE,
    counts: countsMap,
    items: rows.map((r) => {
      const title = r.title || titles.get((r.video_id || r.id).toLowerCase()) || titles.get(r.id.toLowerCase()) || r.id;
      const watchId = r.video_id || r.id;
      return {
        id: r.id,
        title,
        channel: r.channel,
        post: r.post_id,
        status: r.status,
        reason: r.reason,
        at: r.updated_at,
        file: videyFileUrl(r.id),
        watch: r.status === "approved" ? `/watch/${watchId}` : "",
      };
    }),
  });
}

/** Put a rejected item back in the queue. Seen-ID stays so the collector never re-fetches it. Dead files become Mati. */
async function ownerRestore(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const rows = (await seenGet(db, cleanIds(body.ids, 25))).filter((r) => r.status === "rejected");
  if (!rows.length) return json({ ok: true, results: [] });
  const states = await Promise.all(rows.map((r) => videyFileState(r.id)));
  const results: { id: string; status: "ok" | "mati" | "gagal" }[] = [];
  const stmts: ReturnType<typeof queueDelete>[] = [];
  let num = await nextNum(db);
  const now = Date.now();
  rows.forEach((row, i) => {
    if (states[i] === "dead") {
      stmts.push(seenUpdate(db, row.id, "dead", { title: row.title, postId: row.post_id, now }));
      results.push({ id: row.id, status: "mati" });
      return;
    }
    if (states[i] === "unknown") {
      results.push({ id: row.id, status: "gagal" });
      return;
    }
    num += 1;
    const title = row.title || fallbackTitle(num);
    stmts.push(
      queueInsert(db, {
        id: row.id,
        num,
        title,
        channel: row.channel,
        post_id: row.post_id,
        now,
      }),
      seenUpdate(db, row.id, "queued", { title, postId: row.post_id, now }),
    );
    results.push({ id: row.id, status: "ok" });
  });
  stmts.push(setNum(db, num));
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, results });
}

async function ownerSettings(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const dailyCap = await setDailyCap(db, body.dailyCap);
  return json({ ok: true, dailyCap });
}

const BOT_ACTIONS = new Set(["bot-state", "bot-filter", "bot-ingest", "bot-dead"]);

export const Route = createFileRoute("/api/antrean-videy")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: Record<string, unknown> = {};
        try {
          body = ((await request.json()) as Record<string, unknown>) || {};
        } catch {
          return json({ ok: false, error: "bad_json" }, 400);
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, error: "bad_json" }, 400);
        const action = String(body.action || "");
        const owner = await isOwnerRequest(request);
        try {
          if (BOT_ACTIONS.has(action)) {
            if (!owner && !(await isRepoActionsRequest(request))) return json({ ok: false, error: "forbidden" }, 403);
            if (action === "bot-state") return await botState();
            if (action === "bot-filter") return await botFilter(body);
            if (action === "bot-ingest") return await botIngest(body);
            return await botDead(body);
          }
          if (!owner) return json({ ok: false, error: "forbidden" }, 403);
          if (action === "list") return await ownerList(body);
          if (action === "approve") return await ownerApprove(body);
          if (action === "reject") return await ownerReject(body);
          if (action === "recheck") return await ownerRecheck(body);
          if (action === "history") return await ownerHistory(body);
          if (action === "restore") return await ownerRestore(body);
          if (action === "settings") return await ownerSettings(body);
          return json({ ok: false, error: "unknown_action" }, 400);
        } catch (err) {
          return json({ ok: false, error: "server_error", detail: String((err as Error)?.message || err).slice(0, 200) }, 500);
        }
      },
    },
  },
});
