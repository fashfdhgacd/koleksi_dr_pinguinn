import { createFileRoute } from "@tanstack/react-router";
import { isOwnerRequest } from "@/lib/owner-auth";
import { isRepoActionsRequest } from "@/lib/actions-auth";
import { VIDEY_ANTREAN, runAllowance, sourceGroup } from "@/lib/videy-antrean/config.js";
import { fallbackTitle, isVideyId, videyFileUrl, videyWatchUrl } from "@/lib/videy-antrean/core.js";
import {
  APPROVE_CHUNK, REVIEW_SIZES,
  approveDecision,
  approveReasonId,
  displayTitle,
  gayAllowance,
  isRealCaption,
  shouldMarkMati,
  workerHint,
  isFallbackTitle,
} from "@/lib/videy-antrean/decide.js";
import { classifyCaption } from "@/lib/videy-antrean/classify";
import { cleanAntreanTitle, hasLinkText, stripTitleLinks } from "@/lib/videy-antrean/title-links.js";
import { dropReason, isGayItem, isBotGayRejectReason } from "@/lib/videy-antrean/content-filter.js";
import { openXSeedPr } from "@/lib/videy-antrean/x-seed-pr";
import { screenXItems, X_MAX, X_BYTES } from "@/lib/videy-antrean/x-batch.js";
import { dispatchVideyCollector } from "@/lib/videy-antrean/dispatch";
import {
  antreanDb,
  channelRows,
  channelUpsert,
  counts,
  createManualRun,
  claimManualBatch,
  isManualRunActive,
  getDailyCap,
  historyCounts,
  historyRows,
  isHistoryStatus,
  isQueueFilter,
  clearBlockAuthors,
  gayFilterRejected,
  nextNum,
  queueAllPending,
  queueDelete,
  queueEditedRows,
  queueGet,
  queueIds,
  queueInsert,
  queueRows,
  recentDead,
  seenDelete,
  seenGet,
  seenInsert,
  seenRestoreToQueue,
  seenUpdate,
  setDailyCap,
  setNum,
  todayBySource,
  unseenIds,
  type HistoryStatus,
  type QueueFilter,
} from "@/lib/videy-antrean/store";
import { idsFromCatalogItem, classifyUploadResult } from "@/lib/kiriman-videy";
import { MAIN_SITE } from "@/lib/satelit/config";

type FilterFields = {
  id: string;
  caption: string;
  channel: string;
  handle?: string;
  displayName?: string;
  text?: string;
  title?: string;
  tags?: string[];
  nsfw?: boolean;
  source?: string;
  author?: string;
};

function filterFields(r: Record<string, unknown>): FilterFields {
  const tags = Array.isArray(r.tags) ? r.tags.map((x) => String(x)) : [];
  return {
    id: String(r.id || "").trim(),
    caption: String(r.caption || "").slice(0, 300),
    channel: String(r.channel || "").slice(0, 64),
    handle: String(r.handle || r.author || "").slice(0, 80),
    displayName: String(r.displayName || "").slice(0, 80),
    text: String(r.text || "").slice(0, 2000),
    title: String(r.title || "").slice(0, 200),
    tags,
    nsfw: r.nsfw === true,
    source: String(r.source || ""),
    author: String(r.author || "").slice(0, 80),
  };
}

function contentDropOf(it: FilterFields) {
  return dropReason({
    source: it.source || sourceGroup(it.channel),
    channel: it.channel,
    handle: it.handle,
    author: it.author,
    displayName: it.displayName,
    text: it.text,
    title: it.title,
    caption: it.caption,
    tags: it.tags,
    nsfw: it.nsfw,
  });
}

/**
 * POST /api/antrean-videy  (never public; nothing here shows on the site until the owner approves)
 *
 * Collector bot (GitHub Actions GITHUB_TOKEN, or the owner key):
 *   bot-state   { manualRun? } -> { dailyCap, today, pending, allowance, channels, pendingIds }
 *   bot-filter  { items: [{id,caption,channel}] } -> { unknown }  (catalog -> "site", hard minor words -> "blocked")
 *   bot-ingest  { items, dead, channels, manualRun? } -> { queued, flagged, blocked, dead, skipped }
 *   bot-dead    { ids, confirmed? }              -> { removed }   (only when two collector checks failed)
 *   bot-rescue  { items }                        -> { restored }  (false-dead ids put back in the queue)
 * Owner (/pemilik, header x-online-key):
 *   start      -> schedule one manual collection batch
 *   list        { batch, batchSize }             -> review page + counts + settings + channel status
 *   approve     { items: [{ id, title }], aliveIds } -> per id: ok | mati | retry | gagal
 *   frame       { id, ok, how }                  -> browser decode is proof of life; may restore or mark Mati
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
  const { loadItemsWithRaw } = await import("@/lib/catalog/local-cache");
  const bag = (await loadItemsWithRaw()) as { items?: unknown[]; raw?: unknown[] };
  const items = (bag.raw || bag.items || []) as { id?: unknown; embed?: unknown; direct?: unknown }[];
  const ids = new Set<string>();
  for (const item of items) for (const id of idsFromCatalogItem(item)) ids.add(id.toLowerCase());
  return ids;
}

/**
 * Hint from the Worker to cdn.videy.co. The CDN often 404s Range requests from Workers while a
 * browser can still play the file, so a "dead" result here is only a hint — never enough to mark Mati.
 */
/** Max time approve waits for the cdn.videy.co liveness hint before proceeding without it. */
const APPROVE_HINT_BUDGET_MS = 4000;

async function hintWithDeadline(
  probe: Promise<"alive" | "dead" | "unknown">,
  ms: number,
): Promise<"alive" | "dead" | "unknown" | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([probe.catch(() => "unknown" as const), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function videyFileState(id: string): Promise<"alive" | "dead" | "unknown"> {
  let gone = 0;
  for (let t = 0; t < 3; t++) {
    if (t) await new Promise((r) => setTimeout(r, 1200));
    try {
      const headers: Record<string, string> = { "User-Agent": "Mozilla/5.0" };
      // First two tries use a tiny Range; the last try is a normal GET in case the CDN blocks Range.
      if (t < 2) headers.Range = "bytes=0-1";
      const res = await fetch(`${videyFileUrl(id)}?cb=${Date.now()}${t}`, {
        headers,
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

async function botState(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const manualRun = body.manualRun;
  const manual = typeof manualRun === "string";
  if (manualRun !== undefined && (!manual || !(await isManualRunActive(db, manualRun)))) {
    return json({ ok: false, error: "invalid_manual_run" }, 403);
  }
  const [c, cap, channels, pendingIds, bySource, deadRows] = await Promise.all([
    counts(db),
    getDailyCap(db),
    channelRows(db),
    queueIds(db),
    todayBySource(db),
    recentDead(db, 200),
  ]);
  const allowance = runAllowance({ dailyCap: cap, todayCount: c.today, pending: c.pending, manual });
  return json({
    ok: true,
    dailyCap: cap,
    today: c.today,
    todayGay: c.todayGay,
    pending: c.pending,
    todayBySource: bySource,
    allowance,
    channels,
    pendingIds,
    deadIds: deadRows.map((r) => ({ id: r.id, channel: r.channel, title: r.title, post: r.post_id })),
  });
}

async function botFilter(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  // items: [{ id, caption, channel, ... }]. Already seen -> dropped; in the catalog -> remembered "site";
  // hard minor words in the caption -> remembered "blocked"; gay / news / not-adult -> "rejected".
  const list: FilterFields[] = [];
  const dup = new Set<string>();
  for (const raw of Array.isArray(body.items) ? body.items.slice(0, 3000) : []) {
    const it = filterFields((raw || {}) as Record<string, unknown>);
    if (!isVideyId(it.id) || dup.has(it.id.toLowerCase())) continue;
    dup.add(it.id.toLowerCase());
    list.push(it);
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
  let rejected = 0;
  const now = Date.now();
  for (const it of list) {
    if (!fresh.has(it.id)) continue;
    if (catalog.has(it.id.toLowerCase())) {
      stmts.push(seenInsert(db, it.id, "site", { channel: it.channel, now }));
      site += 1;
      continue;
    }
    const why = contentDropOf(it);
    if (why) {
      stmts.push(seenInsert(db, it.id, "rejected", { channel: it.channel, reason: why, now }));
      rejected += 1;
      continue;
    }
    const verdict = classifyCaption(it.caption, { useTitle: false });
    if (verdict.blocked) {
      stmts.push(seenInsert(db, it.id, "blocked", { channel: it.channel, reason: verdict.reason, now }));
      blocked += 1;
      continue;
    }
    unknown.push(it.id);
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, unknown, site, blocked, rejected, known: list.length - fresh.size });
}

type IngestItem = FilterFields & { post: number; at: number; useCaption: boolean };

async function botIngest(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const items: IngestItem[] = [];
  const seenReq = new Set<string>();
  for (const raw of Array.isArray(body.items) ? body.items.slice(0, 1000) : []) {
    const r = (raw || {}) as Record<string, unknown>;
    const id = String(r.id || "").trim();
    if (!isVideyId(id) || seenReq.has(id.toLowerCase())) continue;
    seenReq.add(id.toLowerCase());
    items.push({
      ...filterFields(r),
      id,
      post: Math.max(0, Math.floor(Number(r.post) || 0)),
      at: Math.max(0, Math.floor(Number(r.at) || 0)),
      useCaption: r.useCaption !== false,
    });
  }
  const deadIn = Array.isArray(body.dead) ? (body.dead as unknown[]).slice(0, 2000) : [];
  const now = Date.now();
  const manualRun = body.manualRun;
  const manual = typeof manualRun === "string";
  // followUp: later ingest batches of the same manual run (already claimed by its first batch).
  const followUp = manual && body.followUp === true;
  if (manualRun !== undefined && (!manual || !(followUp ? await isManualRunActive(db, manualRun) : await claimManualBatch(db, manualRun, items.map((it) => it.id))))) {
    return json({ ok: false, error: "invalid_manual_run" }, 403);
  }

  // Server-side cap is authoritative (the bot's number is only a hint).
  const [c, cap] = await Promise.all([counts(db, now), getDailyCap(db)]);
  const allowance = runAllowance({ dailyCap: cap, todayCount: c.today, pending: c.pending, manual });
  const fresh = await unseenIds(db, [...items.map((i) => i.id), ...cleanIds(deadIn.map((d) => (d as { id?: unknown })?.id ?? d))]);
  let catalog: Set<string> = new Set();
  try {
    catalog = await catalogIdSet();
  } catch {
    return json({ ok: false, error: "catalog_unavailable" }, 503);
  }

  // Captioned items fill the daily quota first, across every source, then caption-less ones.
  items.sort((a, b) => {
    const ac = a.useCaption && isRealCaption(a.caption, a.id) ? 1 : 0;
    const bc = b.useCaption && isRealCaption(b.caption, b.id) ? 1 : 0;
    return bc - ac;
  });
  const stmts = [];
  let num = await nextNum(db);
  let queued = 0;
  let flagged = 0;
  let blocked = 0;
  let skipped = 0;
  let deferred = false;
  let site = 0;
  // No daily quantity cap since 19 Dec 2026. Gay stays reduced (~10% of a run) while other videos
  // are still waiting for slots; once those are placed, extra gay items may fill the free slots.
  const gayRunCap = gayAllowance(allowance.allowed);
  let normalLeft = items.filter((it) => fresh.has(it.id) && !isGayItem(it)).length;
  let gayThisRun = 0;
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
    const why = contentDropOf(it);
    if (why) {
      stmts.push(seenInsert(db, it.id, "rejected", { channel: it.channel, reason: why, now }));
      blocked += 1;
      continue;
    }
    const verdict = classifyCaption(it.caption, { useTitle: it.useCaption });
    if (verdict.blocked) {
      stmts.push(seenInsert(db, it.id, "blocked", { channel: it.channel, reason: verdict.reason, now }));
      blocked += 1;
      continue;
    }
    const gay = isGayItem(it);
    if (!gay) normalLeft -= 1;
    if (queued >= allowance.allowed || (gay && gayThisRun >= gayRunCap && normalLeft > 0)) {
      skipped += 1;
      deferred = true;
      continue;
    }
    num += 1;
    const title = verdict.title || fallbackTitle(num);
    stmts.push(
      queueInsert(db, {
        id: it.id,
        num,
        title,
        caption: it.caption || "",
        channel: it.channel,
        post_id: it.post,
        posted_at: it.at,
        category: verdict.category,
        flagged: Boolean(verdict.flagged),
        reason: verdict.reason || "",
        now,
        gay,
      }),
    );
    stmts.push(seenInsert(db, it.id, "queued", { channel: it.channel, queued: true, reason: verdict.reason, title, postId: it.post, now, gay }));
    queued += 1;
    if (gay) {
      gayThisRun += 1;
    }
    if (verdict.flagged) flagged += 1;
    perChannel[it.channel] = (perChannel[it.channel] || 0) + 1;
  }
  let dead = 0;
  for (const raw of deadIn) {
    const rec = (raw || {}) as { id?: unknown; channel?: unknown; confirmed?: unknown; http?: unknown; ffmpeg?: unknown };
    const id = String(rec.id ?? (typeof raw === "string" ? raw : "") ?? "").trim();
    const channel = String(rec.channel ?? "").slice(0, 64);
    const confirmed =
      rec.confirmed === true || shouldMarkMati({ collectorHttp: rec.http === "dead" ? "dead" : "", ffmpeg: rec.ffmpeg === "fail" ? "fail" : "" });
    if (!isVideyId(id) || !fresh.has(id) || !confirmed) continue;
    fresh.delete(id);
    stmts.push(seenInsert(db, id, "dead", { channel, now, reason: "collector:http+ffmpeg" }));
    dead += 1;
  }
  stmts.push(setNum(db, num));
  const chans = (body.channels && typeof body.channels === "object" ? body.channels : {}) as Record<string, Record<string, unknown>>;
  for (const [name, v] of Object.entries(chans).slice(0, 40)) {
    if (!/^[A-Za-z0-9_]{3,64}$/.test(name)) continue;
    const nOrNull = (x: unknown) => (Number(x) > 0 ? Math.floor(Number(x)) : null);
    const cursor = (v?.cursor ?? v) as { newest?: unknown; oldest?: unknown } | null;
    stmts.push(
      channelUpsert(db, name, {
        // Keep the prior positions if a limit kept any submitted item out of D1.
        newest: deferred ? null : nOrNull(cursor?.newest),
        oldest: deferred ? null : nOrNull(cursor?.oldest),
        ok: v?.ok === true,
        error: typeof v?.error === "string" ? v.error : "",
        added: perChannel[name] || 0,
        now,
      }),
    );
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, queued, flagged, blocked, dead, site, skipped, deferred, allowance });
}

/**
 * One-off / repeatable cleanup: stored Antrean titles (and captions) that carry link text are rewritten
 * with the shared sanitizer; nothing usable left -> the item's numbered fallback title. dry: report only.
 */
async function botCleanTitles(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const dry = body.dry === true;
  const queue = await queueAllPending(db, 5000);
  const seen = await db
    .prepare("select id, status, coalesce(title,'') as title, coalesce(video_id,'') as video_id from videy_seen where coalesce(title,'') <> ''")
    .all<{ id: string; status: string; title: string; video_id: string }>();
  // Approved rows: reuse the (already cleaned) published catalog title so history matches the site.
  const catalogTitles = await catalogTitleMap((seen.results || []).filter((r) => r.status === "approved").map((r) => r.video_id || r.id)).catch(
    () => new Map<string, string>(),
  );
  const numOf = new Map(queue.map((r) => [r.id.toLowerCase(), r.num]));
  const stmts: ReturnType<typeof queueDelete>[] = [];
  const changes: { where: string; id: string; before: string; after: string }[] = [];
  let queueTitles = 0;
  let queueCaptions = 0;
  for (const r of queue) {
    const title = cleanAntreanTitle(r.title, r.num);
    const capRaw = String(r.caption || "");
    const caption = hasLinkText(capRaw) ? stripTitleLinks(capRaw) : capRaw;
    if (title !== r.title) queueTitles += 1;
    if (caption !== capRaw) queueCaptions += 1;
    if (title !== r.title || caption !== capRaw) {
      if (title !== r.title) changes.push({ where: "queue", id: r.id, before: r.title, after: title });
      stmts.push(db.prepare("update videy_queue set title = ?, caption = ? where id = ?").bind(title, caption, r.id));
    }
  }
  const seenByStatus: Record<string, number> = {};
  for (const r of seen.results || []) {
    let title = cleanAntreanTitle(r.title, numOf.get(r.id.toLowerCase()) || 0);
    if (r.status === "approved" && !numOf.has(r.id.toLowerCase()) && title !== r.title) {
      const cat = String(catalogTitles.get((r.video_id || r.id).toLowerCase()) || catalogTitles.get(r.id.toLowerCase()) || "")
        .replace(/\s*-\s*koleksidrpinguin\.com\s*$/i, "")
        .trim();
      if (cat && !hasLinkText(cat)) title = cat;
    }
    if (title === r.title) continue;
    seenByStatus[r.status] = (seenByStatus[r.status] || 0) + 1;
    if (r.status !== "queued") changes.push({ where: `seen:${r.status}`, id: r.id, before: r.title, after: title });
    stmts.push(db.prepare("update videy_seen set title = ? where id = ?").bind(title, r.id));
  }
  if (!dry) for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, dry, queueScanned: queue.length, queueTitles, queueCaptions, seenByStatus, changes: changes.slice(0, 400) });
}

async function botSweep(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const dry = body.dry === true;
  const now = Date.now();
  const [rows, gayRejected] = await Promise.all([queueAllPending(db, 5000), gayFilterRejected(db)]);
  const releasedBySource: Record<string, number> = {};
  for (const r of gayRejected) {
    const src = sourceGroup(r.channel) || "other";
    releasedBySource[src] = (releasedBySource[src] || 0) + 1;
  }
  const released = gayRejected.length;
  const stmts = [];
  if (!dry) {
    for (const r of gayRejected) stmts.push(seenDelete(db, r.id));
    stmts.push(clearBlockAuthors(db));
  }
  /** @type {Record<string, number>} */
  const removed: Record<string, number> = {};
  const reasons: Record<string, number> = {};
  let total = 0;
  for (const r of rows) {
    const it: FilterFields = {
      id: r.id,
      caption: r.caption,
      channel: r.channel,
      title: r.title,
    };
    const why = contentDropOf(it);
    if (!why) continue;
    if (isBotGayRejectReason(why)) continue;
    const src = sourceGroup(r.channel) || "other";
    removed[src] = (removed[src] || 0) + 1;
    reasons[why] = (reasons[why] || 0) + 1;
    total += 1;
    if (dry) continue;
    stmts.push(queueDelete(db, r.id), seenUpdate(db, r.id, "rejected", { title: r.title, postId: r.post_id, reason: `sweep:${why}`, now }));
  }
  if (!dry) {
    for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  }
  const pendingLeft = rows.length - total;
  return json({ ok: true, dry, total, removed, reasons, pendingLeft, scanned: rows.length, released, releasedBySource });
}

async function botDead(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  // Only drop queued items when the collector confirms two independent checks failed.
  if (body.confirmed !== true) return json({ ok: true, removed: 0, skipped: "unconfirmed" });
  const ids = cleanIds(body.ids, 2000);
  const rows = await queueGet(db, ids.slice(0, 900));
  const stmts = rows.flatMap((r) => [queueDelete(db, r.id), seenUpdate(db, r.id, "dead", { title: r.title, postId: r.post_id, reason: "collector:http+ffmpeg" })]);
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, removed: rows.length });
}

/** Restore false-dead ids to the pending queue. The seen row is kept so the collector will not re-fetch them. */
async function botRescue(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const list: { id: string; title: string; caption: string; channel: string; post: number }[] = [];
  const seenReq = new Set<string>();
  for (const raw of Array.isArray(body.items) ? body.items.slice(0, 400) : []) {
    const r = (raw || {}) as Record<string, unknown>;
    const id = String(r.id || "").trim();
    if (!isVideyId(id) || seenReq.has(id.toLowerCase())) continue;
    seenReq.add(id.toLowerCase());
    list.push({
      id,
      title: String(r.title || "").slice(0, 120),
      caption: String(r.caption || "").slice(0, 300),
      channel: String(r.channel || "").slice(0, 64),
      post: Math.max(0, Math.floor(Number(r.post) || 0)),
    });
  }
  const rows = (await seenGet(db, list.map((x) => x.id))).filter((r) => r.status === "dead");
  const byId = new Map(list.map((x) => [x.id.toLowerCase(), x]));
  if (!rows.length) return json({ ok: true, restored: 0 });
  const already = await queueGet(db, rows.map((r) => r.id));
  const inQueue = new Set(already.map((r) => r.id.toLowerCase()));
  let num = await nextNum(db);
  const now = Date.now();
  const stmts = [];
  let restored = 0;
  for (const row of rows) {
    if (inQueue.has(row.id.toLowerCase())) {
      stmts.push(seenRestoreToQueue(db, row.id, { now }));
      restored += 1;
      continue;
    }
    const extra = byId.get(row.id.toLowerCase());
    num += 1;
    const title = displayTitle(extra?.title || extra?.caption || row.title, row.id, num);
    stmts.push(
      queueInsert(db, {
        id: row.id,
        num,
        title,
        caption: extra?.caption || "",
        channel: extra?.channel || row.channel,
        post_id: extra?.post || row.post_id,
        now,
        reason: "rescued",
      }),
      seenRestoreToQueue(db, row.id, { title, postId: extra?.post || row.post_id, now, reason: "rescued" }),
    );
    restored += 1;
  }
  stmts.push(setNum(db, num));
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ ok: true, restored });
}

async function ownerList(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const requested = Number(body.batchSize);
  const size = REVIEW_SIZES.includes(requested) ? requested : VIDEY_ANTREAN.batchSize;
  const filter: QueueFilter = isQueueFilter(body.filter) ? body.filter : "all";
  const [c, cap, channels] = await Promise.all([counts(db), getDailyCap(db), channelRows(db)]);
  const filteredTotal = filter === "edited" ? c.edited : filter === "unedited" ? c.unedited : c.pending;
  const batches = Math.max(1, Math.ceil(filteredTotal / size));
  const batch = Math.min(batches, Math.max(1, Math.floor(Number(body.batch) || 1)));
  const rows = await queueRows(db, (batch - 1) * size, size, filter);
  return json({
    ok: true,
    pending: c.pending,
    flagged: c.flagged,
    edited: c.edited,
    unedited: c.unedited,
    filter,
    filteredTotal,
    today: c.today,
    approvedToday: c.approvedToday,
    dailyCap: cap,
    dailyCapMax: VIDEY_ANTREAN.dailyCapMax,
    batchSize: size,
    batch,
    batches,
    items: rows.map((r) => ({
      id: r.id,
      num: r.num,
      // Owner-typed titles are shown exactly as saved (a short title is not swapped for the numbered fallback).
      title: r.title_edited && String(r.title || "").trim() ? String(r.title).trim() : displayTitle(r.title, r.id, r.num),
      titleEdited: Boolean(r.title_edited),
      caption: r.caption,
      hasCaption: isRealCaption(r.title, r.id) || isRealCaption(r.caption, r.id),
      channel: r.channel,
      post: r.post_id,
      at: r.posted_at || r.added_at,
      added: r.added_at,
      category: r.category,
      flagged: Boolean(r.flagged),
      gay: Boolean(r.gay),
      reason: r.reason,
      file: videyFileUrl(r.id),
    })),
    channels: channels.map((ch) => ({ name: ch.name, lastRun: ch.last_run, lastOk: ch.last_ok, error: ch.last_error, added: ch.added_total })),
  });
}

/** Return all pending items whose title was edited by the owner (for "Terbitkan Semua Sudah Diedit"). */
async function ownerListEdited() {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const rows = await queueEditedRows(db, 500);
  return json({
    ok: true,
    items: rows.map((r) => ({
      id: r.id,
      title: String(r.title || "").trim() || displayTitle(r.title, r.id, r.num),
      flagged: Boolean(r.flagged),
    })),
  });
}

function cleanTitleInput(raw: unknown): string {
  return stripTitleLinks(String(raw || ""))
    .replace(/https?:\/\/\S+/gi, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/**
 * Owner typed a title on an Antrean card: save it on the queue row so a refresh (or another device)
 * shows it again. Same cleaning as approve (links stripped, max 120). Moderation is not relaxed:
 * the approve/upload path still runs its title checks, and the yellow "cek dulu" note can only be
 * added by an edit, never removed.
 */
async function ownerSaveTitle(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const id = String(body.id || "").trim();
  if (!isVideyId(id)) return json({ ok: false, error: "bad_id" }, 400);
  const title = cleanTitleInput(body.title);
  if (!title) return json({ ok: false, error: "empty_title" }, 400);
  const [row] = await queueGet(db, [id]);
  if (!row) return json({ ok: false, error: "not_in_queue" }, 404);
  const verdict = classifyCaption(title, { useTitle: true });
  const flagged = Boolean(row.flagged) || Boolean(verdict.flagged) || Boolean(verdict.blocked);
  const reason = row.flagged ? row.reason || "" : flagged ? verdict.reason || "judul diubah" : row.reason || "";
  await db
    .prepare("update videy_queue set title = ?, title_edited = 1, flagged = ?, reason = ? where id_lc = ?")
    .bind(title, flagged ? 1 : 0, reason, id.toLowerCase())
    .run();
  return json({ ok: true, id: row.id, title, titleEdited: true, flagged, reason });
}

async function ownerApprove(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const want = new Map<string, string>();
  for (const raw of Array.isArray(body.items) ? body.items.slice(0, APPROVE_CHUNK) : []) {
    const r = (raw || {}) as Record<string, unknown>;
    const id = String(r.id || "").trim();
    if (isVideyId(id)) want.set(id.toLowerCase(), cleanTitleInput(r.title));
  }
  const ids = [...want.keys()];
  const clientAlive = new Set(
    (Array.isArray(body.aliveIds) ? body.aliveIds : []).map((v) => String(v || "").toLowerCase()).filter(Boolean),
  );
  const [rows, seenRows] = await Promise.all([queueGet(db, ids), seenGet(db, ids)]);
  let catalog: Set<string> = new Set();
  try {
    catalog = await catalogIdSet();
  } catch {
    catalog = new Set();
  }
  const rowOf = new Map(rows.map((r) => [r.id.toLowerCase(), r]));
  const seenOf = new Map(seenRows.map((r) => [r.id.toLowerCase(), r]));
  type Res = { id: string; status: "ok" | "mati" | "gagal" | "retry"; text?: string };
  const results: Res[] = [];
  const upload: { id: string; title: string; row?: (typeof rows)[number]; republish: boolean }[] = [];
  const drop: ReturnType<typeof queueDelete>[] = [];

  for (const key of ids) {
    const row = rowOf.get(key);
    const seen = seenOf.get(key);
    const displayId = row?.id || seen?.id || key;
    const decision = approveDecision({ inQueue: Boolean(row), seenStatus: seen?.status, inCatalog: catalog.has(key) });
    if (decision === "exists") {
      if (row) drop.push(queueDelete(db, row.id), seenUpdate(db, row.id, "approved", { videoId: row.id, title: want.get(key) || row.title, reason: "source:bot-videy" }));
      else if (seen && seen.status !== "approved") drop.push(seenUpdate(db, seen.id, "approved", { videoId: seen.video_id || seen.id }));
      results.push({ id: displayId, status: "ok", text: approveReasonId("exists") });
      continue;
    }
    if (decision === "rejected") {
      results.push({ id: displayId, status: "gagal", text: approveReasonId("rejected") });
      continue;
    }
    if (decision === "missing") {
      results.push({ id: displayId, status: "gagal", text: approveReasonId("missing") });
      continue;
    }
    const picked = want.get(key) || row?.title || seen?.title || "";
    const title = (picked ? cleanAntreanTitle(picked, row?.num || 0) : "") || displayTitle("", displayId, row?.num || 0);
    upload.push({ id: displayId, title, row, republish: decision === "republish" });
  }
  if (drop.length) await db.batch(drop);

  // Worker check is a hint only. A panel frame that already decoded is proof of life.
  // Never mark Mati and never drop from the queue based on this check alone.
  const needHint = upload.filter((u) => !clientAlive.has(u.id.toLowerCase()));
  // The probe is only a hint, but its 3 tries (8 s timeout each + 1.2 s gaps) could hold a single
  // "Setujui Langsung" for ~26 s when cdn.videy.co is slow from the Worker. Cap the wait: if the probe
  // has not answered in time, treat the item as not probed (same as a decoded panel frame: proceed).
  const hints = await Promise.all(needHint.map((u) => hintWithDeadline(videyFileState(u.id), APPROVE_HINT_BUDGET_MS)));
  const hintOf = new Map<string, ReturnType<typeof workerHint>>();
  needHint.forEach((u, i) => {
    if (hints[i] !== "timeout") hintOf.set(u.id.toLowerCase(), workerHint(hints[i]));
  });
  const alive: typeof upload = [];
  for (const u of upload) {
    if (clientAlive.has(u.id.toLowerCase()) || hintOf.get(u.id.toLowerCase()) === "alive" || !hintOf.has(u.id.toLowerCase())) {
      alive.push(u);
    } else {
      results.push({ id: u.id, status: "retry", text: approveReasonId("retry") });
    }
  }
  if (!alive.length) return json({ ok: true, results });

  const text = alive.map((a) => `${videyWatchUrl(a.id)} ${a.title}`).join("\n");
  const lines: string[] = [];
  let created: { id?: string }[] = [];
  try {
    const { processUploadBatch } = await import("@/lib/bot/upload-handler.js");
    const result = (await processUploadBatch({
      token: "panel",
      groupVideyQueue: true,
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
    for (const a of alive) results.push({ id: a.id, status: "retry", text: "Upload gagal, coba lagi." });
    return json({ ok: true, results });
  }
  const joined = lines.filter(Boolean).join("\n");
  const createdIds = new Set(created.map((c) => String(c.id || "").toLowerCase()));
  const done: typeof alive = [];
  for (const a of alive) {
    const mine = joined.split("\n").filter((l) => l.includes(a.id)).join("\n");
    const outcome = createdIds.has(a.id.toLowerCase()) ? "saved" : classifyUploadResult(mine ? [mine] : [], 0);
    if (outcome === "failed") {
      results.push({ id: a.id, status: "retry", text: (mine || joined).slice(0, 300) || "Gagal memasukkan video, coba lagi." });
    } else {
      results.push({ id: a.id, status: "ok", text: outcome === "exists" ? approveReasonId("exists") : approveReasonId("ok") });
      done.push(a);
    }
  }
  try {
    const { defaultUploadSelection } = await import("@/lib/satelit/config");
    const { applyUploadSites } = await import("@/lib/satelit/store");
    if (done.length) {
      await applyUploadSites(
        done.map((a) => ({ id: a.id, title: a.title, host: "videy" })),
        defaultUploadSelection(),
      );
    }
  } catch {
    /* Videos are in; the satellite site list keeps its defaults. */
  }
  // D1 is marked approved only for items the upload path actually accepted (saved, queued-for-flush, or already in the catalog).
  const fin = done.flatMap((a) => {
    const stmts = [seenUpdate(db, a.id, "approved", { videoId: a.id, reason: "source:bot-videy", title: a.title })];
    if (a.row) stmts.unshift(queueDelete(db, a.id));
    return stmts;
  });
  for (let i = 0; i < fin.length; i += 80) await db.batch(fin.slice(i, i + 80));
  return json({ ok: true, results, site: MAIN_SITE });
}

/** Card preview failed: re-check from the Worker for a hint only. Never mark Mati from this alone. */
async function ownerRecheck(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const rows = await queueGet(db, cleanIds(body.ids, 50));
  const states = await Promise.all(rows.map((r) => videyFileState(r.id)));
  return json({
    ok: true,
    results: rows.map((r, i) => ({ id: r.id, state: workerHint(states[i]) })),
  });
}

/**
 * The owner's browser reports whether a card's <video> actually decoded.
 * A successful decode is proof of life (and restores a false Mati row).
 * A real media error can mark Mati; a 30s timeout is only "unverified".
 */
async function ownerFrame(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const id = String(body.id || "").trim();
  if (!isVideyId(id)) return json({ ok: false, error: "bad_id" }, 400);
  const how = String(body.how || "");
  const ok = body.ok === true;
  const [queue, seenRows] = await Promise.all([queueGet(db, [id]), seenGet(db, [id])]);
  const row = queue[0];
  const seen = seenRows[0];
  if (!row && !seen) return json({ ok: true, status: "missing" });
  const now = Date.now();
  if (ok) {
    if (seen?.status === "dead") {
      let num = await nextNum(db);
      if (!row) {
        num += 1;
        const title = displayTitle(seen.title, seen.id, num);
        await db.batch([
          queueInsert(db, { id: seen.id, num, title, channel: seen.channel, post_id: seen.post_id, now, reason: "frame-ok" }),
          seenRestoreToQueue(db, seen.id, { title, postId: seen.post_id, now, reason: "frame-ok" }),
          setNum(db, num),
        ]);
      } else {
        await db.batch([seenRestoreToQueue(db, seen.id, { now, reason: "frame-ok" })]);
      }
      return json({ ok: true, status: "restored" });
    }
    return json({ ok: true, status: "alive" });
  }
  if (how === "error" && shouldMarkMati({ browser: "fail" }) && row) {
    await db.batch([queueDelete(db, row.id), seenUpdate(db, row.id, "dead", { title: row.title, postId: row.post_id, reason: "browser-error", now })]);
    return json({ ok: true, status: "mati" });
  }
  return json({ ok: true, status: "unverified" });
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

/**
 * Restore a just-rejected item back to videy_queue (5-second "Urungkan" toast).
 * Preserves title & title_edited and never weakens moderation flags.
 */
async function ownerUndoReject(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const snap = ((body.item && typeof body.item === "object" ? body.item : body) || {}) as Record<string, unknown>;
  const id = String(snap.id || "").trim();
  if (!isVideyId(id)) return json({ ok: false, error: "bad_id" }, 400);
  const [existingQueue, seenRows] = await Promise.all([queueGet(db, [id]), seenGet(db, [id])]);
  const seen = seenRows[0];
  if (!seen || seen.status !== "rejected") return json({ ok: false, error: "not_rejected" }, 409);
  const now = Date.now();
  const titleEdited = Boolean(snap.titleEdited);
  const rawTitle = cleanTitleInput(snap.title || seen.title || "");
  if (existingQueue.length) {
    await db.batch([seenRestoreToQueue(db, seen.id, { title: rawTitle || seen.title, postId: seen.post_id, now })]);
    return json({ ok: true, id: seen.id, restored: true });
  }
  const providedNum = Math.floor(Number(snap.num) || 0);
  let num = providedNum > 0 ? providedNum : (await nextNum(db)) + 1;
  const title = rawTitle || displayTitle(seen.title, seen.id, num);
  const verdict = classifyCaption(title, { useTitle: true });
  const flagged = Boolean(snap.flagged) || Boolean(verdict.flagged) || Boolean(verdict.blocked);
  const reason = String(snap.reason || "").trim() || (flagged ? verdict.reason || "" : "");
  const stmts = [
    queueInsert(db, {
      id: seen.id,
      num,
      title,
      caption: String(snap.caption || "").slice(0, 500),
      channel: seen.channel || String(snap.channel || ""),
      post_id: seen.post_id || Math.floor(Number(snap.post) || 0),
      posted_at: Math.floor(Number(snap.at) || 0) || now,
      category: String(snap.category || "videy") || "videy",
      flagged,
      reason,
      now,
      gay: Boolean(snap.gay),
      title_edited: titleEdited,
    }),
    seenRestoreToQueue(db, seen.id, { title, postId: seen.post_id, now }),
  ];
  if (providedNum <= 0) stmts.push(setNum(db, num));
  await db.batch(stmts);
  return json({ ok: true, id: seen.id, restored: true, title, titleEdited });
}


const HISTORY_PAGE = 50;

async function catalogTitleMap(ids: string[]): Promise<Map<string, string>> {
  const want = new Set(ids.map((id) => id.toLowerCase()));
  if (!want.size) return new Map();
  const { loadItemsWithRaw } = await import("@/lib/catalog/local-cache");
  const bag = (await loadItemsWithRaw()) as { items?: unknown[]; raw?: unknown[] };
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
  // Approved Videy items are queued and committed by the hourly flush. Until the deploy that follows,
  // /watch/<id> is a 404, so the panel must not link them yet.
  let liveIds: Set<string> | null = null;
  if (status === "approved" && rows.length) {
    try {
      liveIds = await catalogIdSet();
    } catch {
      liveIds = null;
    }
  }
  return json({
    ok: true,
    status,
    offset,
    pageSize: HISTORY_PAGE,
    counts: countsMap,
    items: rows.map((r) => {
      const stored = String(r.title || "").trim();
      // A stored "Bokep Videy Indo 0998" is already the final numbered title; keep it (do not renumber to 0000).
      const title = isFallbackTitle(stored)
        ? stored
        : displayTitle(stored || titles.get((r.video_id || r.id).toLowerCase()) || titles.get(r.id.toLowerCase()) || "", r.id, 0);
      const watchId = r.video_id || r.id;
      const pending = Boolean(liveIds && r.status === "approved" && !liveIds.has(watchId.toLowerCase()) && !liveIds.has(r.id.toLowerCase()));
      return {
        id: r.id,
        title,
        channel: r.channel,
        post: r.post_id,
        status: r.status,
        reason: r.reason,
        at: r.updated_at,
        file: videyFileUrl(r.id),
        watch: r.status === "approved" && !pending ? `/watch/${watchId}` : "",
        pending,
      };
    }),
  });
}

/** Put a rejected item back in the queue. Seen-ID stays so the collector never re-fetches it. Dead files become Mati. */
async function ownerRestore(body: Record<string, unknown>) {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const rows = (await seenGet(db, cleanIds(body.ids, 25))).filter((r) => r.status === "rejected" || r.status === "dead");
  if (!rows.length) return json({ ok: true, results: [] });
  const already = await queueGet(db, rows.map((r) => r.id));
  const inQueue = new Set(already.map((r) => r.id.toLowerCase()));
  // Liveness check first. It is a hint only (the Worker can be blocked by the CDN), so a file that
  // does not answer still goes back to the queue, flagged "unverified": the card preview and the
  // collector's two-check rule then decide.
  const hints = await Promise.all(rows.map((r) => videyFileState(r.id)));
  const hintOf = new Map(rows.map((r, i) => [r.id.toLowerCase(), workerHint(hints[i])]));
  const results: { id: string; status: "ok" | "mati" | "gagal"; hint?: string }[] = [];
  const stmts: ReturnType<typeof queueDelete>[] = [];
  let num = await nextNum(db);
  const now = Date.now();
  for (const row of rows) {
    if (inQueue.has(row.id.toLowerCase())) {
      stmts.push(seenRestoreToQueue(db, row.id, { title: row.title, postId: row.post_id, now }));
      results.push({ id: row.id, status: "ok", hint: hintOf.get(row.id.toLowerCase()) });
      continue;
    }
    num += 1;
    const title = displayTitle(row.title, row.id, num);
    stmts.push(
      queueInsert(db, {
        id: row.id,
        num,
        title,
        channel: row.channel,
        post_id: row.post_id,
        now,
      }),
      seenRestoreToQueue(db, row.id, { title, postId: row.post_id, now }),
    );
    results.push({ id: row.id, status: "ok", hint: hintOf.get(row.id.toLowerCase()) });
  }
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

async function ownerImportX(body: Record<string, unknown>) {
  const { items } = body;
  if (body.confirmPublic !== true || !Array.isArray(items) || !items.length || items.length > X_MAX ||
      new TextEncoder().encode(JSON.stringify({ items })).length > X_BYTES) {
    return json({ ok: false, error: "bad_batch" }, 400);
  }
  const clean = screenXItems(items).filter((it) => {
    const verdict = classifyCaption(it.caption, { useTitle: false });
    return !verdict.blocked && !verdict.flagged && !contentDropOf(it);
  });
  if (!clean.length) return json({ ok: true, count: 0 });
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const [catalog, unseen] = await Promise.all([catalogIdSet(), unseenIds(db, clean.map((it) => it.id))]);
  if (!catalog.size) return json({ ok: false, error: "catalog_unavailable" }, 503);
  const fresh = clean.filter((it) => unseen.has(it.id) && !catalog.has(it.id.toLowerCase()));
  if (!fresh.length) return json({ ok: true, count: 0 });
  const result = await openXSeedPr(fresh);
  return json(result, result.ok ? 200 : 502);
}

async function ownerStart() {
  const db = await antreanDb();
  if (!db) return json({ ok: false, error: "d1_unavailable" }, 503);
  const result = await dispatchVideyCollector(await createManualRun(db));
  return json(result, result.ok ? 202 : 502);
}

const BOT_ACTIONS = new Set(["bot-state", "bot-filter", "bot-ingest", "bot-dead", "bot-rescue", "bot-sweep", "bot-clean-titles"]);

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
            if (action === "bot-state") return await botState(body);
            if (action === "bot-filter") return await botFilter(body);
            if (action === "bot-ingest") return await botIngest(body);
            if (action === "bot-rescue") return await botRescue(body);
            if (action === "bot-sweep") return await botSweep(body);
            if (action === "bot-clean-titles") return await botCleanTitles(body);
            return await botDead(body);
          }
          if (!owner) return json({ ok: false, error: "forbidden" }, 403);
          if (action === "import-x") return await ownerImportX(body);
          if (action === "start") return await ownerStart();
          if (action === "list") return await ownerList(body);
          if (action === "list-edited") return await ownerListEdited();
          if (action === "save-title") return await ownerSaveTitle(body);
          if (action === "approve") return await ownerApprove(body);
          if (action === "reject") return await ownerReject(body);
          if (action === "undo-reject") return await ownerUndoReject(body);
          if (action === "recheck") return await ownerRecheck(body);
          if (action === "frame") return await ownerFrame(body);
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
