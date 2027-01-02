import { enqueuePanelGroup } from "./videy-queue.js";
import { parseMessage, detectCategory, cleanTitle, brandTitle, urlHash, normalizeEpisodeWord } from "@/lib/bot/parse.js";
import { coverageLines, reconcileLine } from "./upload-coverage.js";
import { toRecord } from "@/lib/bot/store.js";
import {
  fetchPutarinMeta,
  fetchStreamtapeMeta,
  fetchEmbedPageMeta,
  expandPutarinFolder,
  fetchByseMeta,
  fetchDrpPageMeta,
} from "@/lib/bot/providers.js";
import { DRP_CATEGORY } from "@/lib/catalog/drp-hosts.js";
import { upsertVideosBatch } from "@/lib/bot/github.js";
import { postNewVideosToChannelReport, channelReportLine } from "@/lib/bot/channel-post";
import { pushNewVideos, pushReportLine } from "@/lib/web-push";
import { indexNowAfterBatch } from "@/lib/bot/indexnow";
import { mergeLatestPosters, isHttpPoster } from "@/lib/bot/posters.js";
import { lockedMinorReason } from "@/lib/catalog/minor-lock.js";
import { uploadModeration } from "@/lib/catalog/moderation.js";
import { hasJavCode, uploadRejectReason, uploadWarnReason } from "@/lib/bot/title-guard.js";
import { HOLD_REASON, explainTerm, holdReplyLines, isHeldDraftReason, titleHold, uploadAction } from "@/lib/bot/title-hold.js";
import { isGenericTitle } from "@/lib/catalog/generic-title.js";
import { approvedSeries, recordDecision, seriesKey } from "@/lib/owner-decisions.js";

/**
 * Series memory (Jan 1, 2027): the owner's "Tayangkan" on one episode carries over to later episodes
 * of the same series title. Only for REVIEW_PENDING holds (age not provable from the title alone);
 * hard minor locks, detector holds and school words are never released this way.
 * The ledger is read once per batch, and only when an upload actually hit REVIEW_PENDING.
 */
/** @type {Map<string, string> | null} */
let seriesLedger = null;
/** @param {string} title */
async function seriesApprovedId(title) {
  const key = seriesKey(title);
  if (!key) return "";
  try {
    if (!seriesLedger) {
      const { readReviewState } = await import("@/lib/owner-review-store");
      seriesLedger = approvedSeries((await readReviewState(true)).decisions);
    }
    return seriesLedger.get(key) || "";
  } catch {
    return "";
  }
}
/**
 * Same effect as the owner's Tayangkan (unhide + "show" in the ledger), noted as carried over.
 * @param {string} id @param {string} title @param {string} fromId
 */
async function approveSeriesEpisode(id, title, fromId) {
  try {
    const { setUnhidden } = await import("@/lib/catalog/unhide-store");
    const { readReviewState, writeReviewState } = await import("@/lib/owner-review-store");
    await setUnhidden(id, true);
    const state = await readReviewState(true);
    state.decisions = recordDecision(state.decisions, id, "show", { title });
    state.proof = { ...(state.proof || {}), [id]: { note: `otomatis: seri sama dengan ${fromId} yang sudah disetujui pemilik`, at: Date.now() } };
    await writeReviewState(state);
    return true;
  } catch {
    return false;
  }
}
import { guardGivenCategory, hasGayCue } from "@/lib/bot/category-guard.js";
import { hasEpisodeMarker, hasEpisodeWord } from "@/lib/catalog/series";
import { embedDomainOf, readEmbedHosts } from "@/lib/embed-hosts.js";

/** Title is clean for the hard checks too (reject list + minor-lock). Used for hold suggestions. */
/** The word/reason behind an upload moderation hold, for the bot reply. */
/** @param {{ review?: string, hide?: string } | null | undefined} mod */
function moderationWord(mod) {
  return String(mod?.review || mod?.hide || "").replace(/^review-pending:\s*/, "") || "cek judul";
}

function hardOk(t) {
  return !uploadRejectReason(t) && !lockedMinorReason(t);
}

/** Raw catalog items (hidden ones included) to find held drafts on a resend; [] when unavailable. */
/**
 * The bundled catalog as a plain merged list (hidden items included), for dedupe and numbering.
 * Jan 2, 2027: this used loadItemsRaw(), which on a cold isolate builds every catalog index
 * (~3 s locally, far more on Workers). Since the static pages went live the Worker rarely has that
 * cache warm, so /pemilik batches of 15 links hit the 15 s CPU limit (exceededResources, HTTP 503).
 * assembleLocal() is only the merge of the bundled JSON (~0.1 s); upload only needs ids and titles.
 */
let liteCatalog = null;
async function rawCatalogItems() {
  if (liteCatalog) return liteCatalog;
  try {
    const { assembleLocal } = await import("@/lib/catalog/local-cache");
    liteCatalog = assembleLocal().items || [];
    return liteCatalog;
  } catch {
    return [];
  }
}

/**
 * Dedupe keys of the deployed catalog (already in this isolate's memory), so upsertVideosBatch does
 * not have to download every data chunk from GitHub again (Worker ran out of memory, Dec 30, 2026).
 * Same keys as github.js: lowercased id, and the code after /e|v|d|f|watch/ in the embed URL.
 * null when the catalog is unavailable (then github.js reads all chunks as before).
 */
async function catalogKeys() {
  try {
    const items = await rawCatalogItems();
    if (!items.length) return null;
    const ids = new Set();
    const embeds = new Set();
    for (const it of items) {
      const id = String(it?.id || "").toLowerCase().trim();
      if (id) ids.add(id);
      const e = String(it?.embed || it?.direct || it?.video_url || "").toLowerCase().trim();
      if (!e) continue;
      const m = e.match(/\/(?:e|v|d|f|watch)\/([a-z0-9_-]+)/i);
      const key = m ? m[1].toLowerCase() : e;
      // Short numeric codes (vids.st /v/226172) can repeat across hosts; the id key covers those.
      if (!/^\d{1,7}$/.test(key)) embeds.add(key);
    }
    return { ids, embeds };
  } catch {
    return null;
  }
}

/** Owner's own LuluStream / DoodStream / Byse uploads ("byse-probe" = Byse on a not-yet-listed domain). */
const DRP_HOSTS = new Set(["lulu", "dood", "byse", "byse-probe", "mxdrop", "vidara"]);
/**
 * Owner rule 2026-11-28: "Episode" in the title = AI Drama, even on his own hosts; else "bokep".
 * Gay content wins over that Episode rule (title cue or an explicit AI GAY category from the
 * message). Other given categories are ignored here so own-host uploads stay in bokep / AI Drama.
 * @param {string} baseTitle
 * @param {string} [given]
 */
export function drpUploadCategory(baseTitle, given) {
  const g = String(given || "").toLowerCase().trim();
  if (g === "ai-gay" || hasGayCue(baseTitle)) return "ai-gay";
  return hasEpisodeWord(baseTitle) ? "ai-plus" : DRP_CATEGORY;
}
function isDrpHost(host) {
  return DRP_HOSTS.has(String(host || ""));
}

/**
 * Interim title when Lulu/Dood/Byse give none (marked titleAuto so /pemilik lists it for a real title);
 * processUploadBatch replaces it with the numbered "Koleksi Dr. Pinguin Bokep N".
 */
function drpAutoTitle(video) {
  return `Bokep Indo Pilihan ${String(video.code || video.id || "").replace(/^(?:lu|dd|by|mx|vd)-/i, "")}`.trim();
}

/** /kategori/bokep auto title, numbered on from the catalog: "Koleksi Dr. Pinguin Bokep 13". */
const DRP_NUMBERED_RE = /^Koleksi Dr\. Pinguin Bokep (\d+)\b/i;
function drpNumberedTitle(n) {
  return `Koleksi Dr. Pinguin Bokep ${n}`;
}

/** Highest N already used by "Koleksi Dr. Pinguin Bokep N" titles in the (deployed) catalog. */
async function drpTitleMax() {
  try {
    let max = 0;
    for (const it of await rawCatalogItems()) {
      const m = String(it?.title || "").match(DRP_NUMBERED_RE);
      if (m) max = Math.max(max, Number(m[1]) || 0);
    }
    return max;
  } catch {
    return 0;
  }
}

function hasUserTitle(raw) {
  const t = cleanTitle(String(raw || ""));
  return Boolean(t && t !== "Video");
}

async function resolveMetaFast(video, givenTitle, env) {
  let title =
    hasUserTitle(givenTitle) || hasUserTitle(video.title)
      ? cleanTitle(givenTitle || video.title || "") || `Video ${video.id}`
      : "";
  let thumb = String(video.poster || video.thumbnail || "").trim();
  if (thumb && !isHttpPoster(thumb)) thumb = "";

  try {
    if (video.host === "putarin") {
      const meta = await fetchPutarinMeta(video.id, env);
      if (!title && meta.title) title = cleanTitle(meta.title);
      if (!thumb && isHttpPoster(meta.thumb)) thumb = meta.thumb;
    } else if (video.host === "streamtape") {
      const meta = await fetchStreamtapeMeta(video.id, env);
      if (!title && meta.title) title = cleanTitle(meta.title);
      if (!thumb && isHttpPoster(meta.thumb)) thumb = meta.thumb;
    } else if ((video.host === "indoav" || video.host === "userbokep" || video.host === "embed") && (!thumb || !title)) {
      const meta = await fetchEmbedPageMeta(video.embed, video.id);
      if (!title && meta.title) title = cleanTitle(meta.title);
      if (!thumb && isHttpPoster(meta.thumb)) thumb = meta.thumb;
    } else if (isDrpHost(video.host)) {
      // Best effort, once per upload. Byse (incl. unknown domains) always asks the public details
      // endpoint: it also confirms the link really is Byse and gives the real embed domain.
      let embed = "";
      let byseOk = false;
      let length = 0;
      if (video.host === "byse" || video.host === "byse-probe") {
        const meta = await fetchByseMeta(video.origin, video.code);
        byseOk = Boolean(meta.ok);
        if (!title && meta.title) title = cleanTitle(meta.title);
        if (!thumb && isHttpPoster(meta.thumb)) thumb = meta.thumb;
        if (meta.embed) embed = meta.embed;
        if (meta.length) length = meta.length;
        // Share-link slug (/d/<code>/<title-slug>, parse.js) when Byse's details gave no title.
        if (!title && video.slugTitle) title = cleanTitle(video.slugTitle);
      } else if (!thumb || !title) {
        const meta = await fetchDrpPageMeta(video.host, video.embed, video.code);
        if (!title && meta.title) title = cleanTitle(meta.title);
        if (!thumb && isHttpPoster(meta.thumb)) thumb = meta.thumb;
      }
      const auto = !title || title === "Video";
      return { title: auto ? drpAutoTitle(video) : title, thumb, embed, byseOk, length, titleAuto: auto };
    }
  } catch {
    /* fallback */
  }

  if (isDrpHost(video.host)) {
    if (!title && video.slugTitle) title = cleanTitle(video.slugTitle);
    const auto = !title || title === "Video";
    return { title: auto ? drpAutoTitle(video) : title, thumb, embed: "", byseOk: false, length: 0, titleAuto: auto };
  }

  if (!title) {
    title = givenTitle && givenTitle !== "Video" ? givenTitle : `Video ${video.id}`;
  }
  return { title, thumb };
}

/** Auto titles for Videy uploads without a typed title; picked in turn by the running number. */
const VIDEY_AUTO_TITLES = [
  (n) => `Video Viral Videy Indo Terbaru ${n}`,
  (n) => `Link Videy Viral Hari Ini ${n}`,
  (n) => `Bokep Videy Indo Viral ${n}`,
  (n) => `Videy Viral Terbaru ${n}`,
  (n) => `Video Videy Indo Lagi Rame ${n}`,
  (n) => `Link Videy Bokep Indo ${n}`,
];

function videyAutoTitle(n) {
  return VIDEY_AUTO_TITLES[(n - 1) % VIDEY_AUTO_TITLES.length](n);
}

/** Videy videos already in the catalog, for the next auto-title number. */
async function videyCount() {
  try {
    const { isVidey } = await import("@/lib/catalog/local-shared");
    const list = await rawCatalogItems();
    let n = 0;
    for (const it of list) if (isVidey(it)) n++;
    return n;
  } catch {
    return 0;
  }
}

/**
 * Running Videy number shared across bursts: the bundled catalog only knows deployed videos, so two
 * uploads before the next deploy used to get the same number. KV (existing ANALYTICS_KV binding)
 * keeps the last number handed out; we take the higher of both and reserve the whole block at once.
 */
const VIDEY_N_KEY = "bot:videy:n";
async function reserveVideyNumbers(count) {
  let kv = null;
  try {
    kv = await import("@/lib/owner-analytics-shared");
  } catch {
    kv = null;
  }
  const fromCatalog = await videyCount();
  let fromKv = 0;
  if (kv) fromKv = Math.floor(Number(await kv.optionalKvGet(VIDEY_N_KEY)) || 0);
  const start = Math.max(fromCatalog, fromKv);
  if (kv) await kv.optionalKvPut(VIDEY_N_KEY, String(start + count));
  return start;
}

/** Ids already in the (deployed) catalog, lowercased. */
async function catalogIds() {
  try {
    return new Set((await rawCatalogItems()).map((it) => String(it?.id || "").toLowerCase()));
  } catch {
    return new Set();
  }
}

/** Upload-queue mode: KV flag bot:queue:on ("0" off = direct commits, "dry" shadow, "1" queue Videy); default "1". */
const QUEUE_DEFAULT_MODE = "1";
async function queueMode() {
  try {
    const kv = await import("@/lib/owner-analytics-shared");
    const v = String((await kv.optionalKvGet("bot:queue:on")) ?? "").trim();
    return v || QUEUE_DEFAULT_MODE;
  } catch {
    return "0";
  }
}

export const DEAD_VIDEY_REASON = "dead-videy-mp4";

/** Videy file URL as videy.co builds it: 9-char id ending in 2 is .mov, everything else .mp4. */
function videyFileUrl(id) {
  const s = String(id || "");
  return `https://cdn.videy.co/${s}.${s.length === 9 && s.endsWith("2") ? "mov" : "mp4"}`;
}

/** True only when cdn.videy.co answers 404/410 on 3 tries (cache-busted, ~1.5 s apart). */
async function isDeadVideyFile(id, file = "") {
  if (!/^[A-Za-z0-9]{4,40}$/.test(String(id || ""))) return false;
  // Videy mirror (cdn2.aceimg.com/<id>.mp4): check that exact file, not cdn.videy.co.
  const url = /^https:\/\/cdn\d*\.aceimg\.com\//i.test(String(file || "")) ? String(file) : videyFileUrl(id);
  for (let t = 0; t < 3; t++) {
    if (t) await new Promise((r) => setTimeout(r, 1500));
    try {
      const r = await fetch(`${url}?cb=${Date.now()}${t}`, {
        headers: { Range: "bytes=0-1", "User-Agent": "Mozilla/5.0" },
        redirect: "follow",
      });
      try {
        await r.body?.cancel();
      } catch {
        /* ignore */
      }
      if (r.status !== 404 && r.status !== 410) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) || 1 }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Process upload batch: ACK already sent by caller.
 * Titles/thumbs: skip remote fetch when user sent title; else parallel <=5 with short timeout.
 * When API returns thumb, save poster/thumbnail on record + merge data/latest-posters.json.
 * GitHub: one upsertVideosBatch per feed file.
 */
export async function processUploadBatch({ token, chatId, text, env, tgSend, tgSendChunks, MAIN_KEYBOARD, groupVideyQueue = false, deferDeploy = false }) {
  const parsedMsg = parseMessage(text);
  if (!parsedMsg.videos.length) {
    await tgSend(
      token,
      chatId,
      "❌ Tidak ada link IndoAV / UserBokep / Puterin / Streamtape / Videy / LuluStream / DoodStream / Byse yang valid.\n\nKirim link lengkap, atau pakai tombol menu.",
      { reply_markup: MAIN_KEYBOARD }
    );
    return;
  }

  await tgSend(token, chatId, `⏳ Menerima ${parsedMsg.videos.length} link. Sedang diproses…`);

  const lines = [...coverageLines(parsedMsg)];
  let blockedTotal = 0;
  let createdTotal = 0;
  let skippedTotal = 0;
  let failedTotal = 0;
  let aiGayDropped = 0;
  let rejectedTotal = 0;
  let heldTotal = 0;
  /** upload id → approved episode id of the same series (series memory). */
  const seriesOk = new Map();
  seriesLedger = null;
  let catalogRaw = null;
  const posterBatch = {};
  const postersCommitted = { added: 0, updated: 0, total: 0, any: false };
  const createdRecords = [];

  /** @type {any[]} */
  const queue = [];
  // Folder pages are fetched in parallel (puterin.biz can take 3-25 s per page): a sequential loop
  // over 10+ folders ran past the Worker's waitUntil budget and the batch died with no reply.
  const folderKids = await mapPool(parsedMsg.videos, 6, async (video) => {
    if (!(video.host === "putarin-folder" || video.folder)) return null;
    const folderTitle = cleanTitle(String(video.title || parsedMsg.title || ""));
    try {
      return { kids: await expandPutarinFolder(video.id, folderTitle) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  parsedMsg.videos.forEach((video, i) => {
    const folderTitle = cleanTitle(String(video.title || parsedMsg.title || ""));
    const res = folderKids[i];
    if (res) {
      if (res.error) {
        lines.push(`⚠️ Gagal baca folder ${video.id}: ${res.error}`);
        failedTotal += 1;
        return;
      }
      const kids = res.kids || [];
      if (!kids.length) {
        lines.push(`⚠️ Folder kosong / gagal dibaca: ${video.id}`);
        failedTotal += 1;
        return;
      }
      lines.push(`📁 Folder ${video.id}: ${kids.length} video`);
      for (const kid of kids) queue.push(kid);
      return;
    }
    queue.push(folderTitle && folderTitle !== "Video" ? { ...video, title: folderTitle } : video);
  });

  const queuedInitial = queue.length;

  // Lulu/Dood/Byse already on the site (any catalog copy, incl. the data/drp-bokep.json import): a
  // resend is a duplicate. The bot's own dedupe only sees data/videos-latest*.json, so on 2026-10-29
  // 295 Byse links already in drp-bokep were stored again with generic numbered titles that shadowed
  // the real ones. Held drafts (title-hold.js) still go through: a resend is how they get published.
  // A known real title is kept for the reply and reused if the record is ever written again.
  const knownDrp = new Map();
  if (queue.some((v) => isDrpHost(v.host))) {
    if (catalogRaw === null) catalogRaw = await rawCatalogItems();
    for (const it of catalogRaw) {
      const id = String(it?.id || "").toLowerCase();
      if (!/^(?:lu|dd|by)-/.test(id)) continue;
      const prev = knownDrp.get(id);
      const real = isGenericTitle(it.title, it) ? "" : String(it.title || "");
      const held = it.hidden === true && isHeldDraftReason(it.hidden_reason);
      knownDrp.set(id, { title: prev?.title || real, held: Boolean(prev?.held || held) });
    }
    for (let i = queue.length - 1; i >= 0; i--) {
      const v = queue[i];
      if (!isDrpHost(v.host)) continue;
      const known = knownDrp.get(String(v.id || "").toLowerCase());
      if (!known || known.held) continue;
      queue.splice(i, 1);
      skippedTotal += 1;
      lines.push(`⏭️ ${v.id} sudah ada di web${known.title ? ` — ${known.title}` : ""} (dilewati, judul lama dipakai)`);
    }
  }

  if (!queue.length) {
    await tgSendChunks(
      token,
      chatId,
      [`✅ 0 dibuat · ⏭️ ${skippedTotal} skip · ⚠️ ${failedTotal} gagal`, "", ...lines].join("\n") || "Tidak ada yang diproses.",
      { reply_markup: MAIN_KEYBOARD },
    );
    return;
  }

  const metas = await mapPool(queue, 5, async (video) => {
    const given = cleanTitle(String(video.title || parsedMsg.title || ""));
    return resolveMetaFast(video, given, env);
  });

  // Lulu/Dood/Byse without a host title but already known with a real one (e.g. a held draft resent
  // without a typed title): reuse it before falling back to a number.
  for (let i = 0; i < metas.length; i++) {
    if (!metas[i]?.titleAuto || !isDrpHost(queue[i]?.host)) continue;
    const known = knownDrp.get(String(queue[i].id || "").toLowerCase());
    if (known?.title) metas[i] = { ...metas[i], title: cleanTitle(known.title), titleAuto: false };
  }

  // Lulu/Dood/Byse without a real title (none, or a page-title placeholder like "Jelajahi video
  // ExaStream"): "Koleksi Dr. Pinguin Bokep N", numbered on from the highest N in the catalog.
  if (metas.some((m) => m?.titleAuto)) {
    let n = await drpTitleMax();
    for (let i = 0; i < metas.length; i++) {
      if (!metas[i]?.titleAuto) continue;
      n += 1;
      metas[i] = { ...metas[i], title: drpNumberedTitle(n) };
    }
  }

  // Videy without a typed title: a keyword title with a running number (counts on from the Videy
  // videos already listed). Marked titleAuto so /pemilik can list them for a real title later.
  const autoTitled = new Set();
  if (queue.some((v) => v.host === "videy" && !hasUserTitle(v.title || parsedMsg.title))) {
    // Links already in the catalog are skipped as duplicates later: they get no number.
    const known = await catalogIds();
    const wants = (v) =>
      v.host === "videy" && !hasUserTitle(v.title || parsedMsg.title) && !known.has(String(v.id || "").toLowerCase());
    const need = queue.filter(wants).length;
    let n = await reserveVideyNumbers(need);
    for (let i = 0; i < queue.length; i++) {
      const v = queue[i];
      if (!wants(v)) continue;
      n += 1;
      metas[i] = { ...(metas[i] || {}), title: videyAutoTitle(n), thumb: "" };
      autoTitled.add(i);
    }
  }

  // Upload-queue mode is read before the dead-file check: in mode "1" Videy records go to the KV
  // queue and the hourly flush re-checks each file right before it goes live, so the upfront check
  // is redundant — and on a 100+ link batch it was what pushed the request past its budget.
  const queueModeNow = await queueMode();
  // Generic-embed domain allowlist (lib/embed-hosts.js): read once per batch.
  const embedHosts = await readEmbedHosts().catch(() => new Set());
  // Videy only: a video whose file is gone on cdn.videy.co (404 on every retry) is stored hidden,
  // never deleted. Network errors or any other status count as alive. Other sources are never checked.
  const deadVidey = new Set();
  if (queueModeNow !== "1") {
    await mapPool(
      queue.map((v, i) => [v, i]).filter(([v]) => v.host === "videy"),
      // 8 at a time: a 100+ link batch must finish well inside the Worker's waitUntil budget.
      8,
      async ([v, i]) => {
        if (await isDeadVideyFile(v.id, v.direct)) deadVidey.add(i);
      },
    );
  }

  const byFile = new Map();
  for (let i = 0; i < queue.length; i++) {
    let video = queue[i];
    let meta = metas[i] || { title: `Video ${video.id}`, thumb: "" };
    // Owner order 2026-12-20: the LuluStream account is banned; every LuluStream video was removed.
    // LuluStream links (lplaygo / luluvdo / lulustream / luluvid / ...) are never stored again.
    if (video.host === "lulu") {
      rejectedTotal += 1;
      lines.push(`⛔ ${video.id}: LuluStream sudah dibanned, link LuluStream tidak dimasukkan ke web.`);
      continue;
    }
    // Unknown "/e/<code>" host that Byse does not know (filehost.net, miixdrop.st, Dec 31, 2026): keep it
    // as a generic embed (same path as any other unknown player) instead of dropping the link.
    if (video.host === "byse-probe" && !meta.byseOk) {
      const embedUrl = String(video.embed || "");
      let source = "";
      try {
        source = new URL(embedUrl).hostname.replace(/^www\./, "");
      } catch {
        source = "";
      }
      if (source) {
        video = { id: `g${urlHash(embedUrl)}`, host: "embed", source, embed: embedUrl, direct: embedUrl, file: "videos.json", ...(video.title ? { title: video.title } : {}) };
        queue[i] = video;
        if (meta.titleAuto) meta = metas[i] = { title: `Video ${video.id}`, thumb: meta.thumb || "" };
      }
    }
    if (isDrpHost(video.host)) {
      // Byse on a domain not in drp-hosts.js: kept only when Byse's details endpoint knew the code.
      if (video.host === "byse-probe" && !meta.byseOk) {
        failedTotal += 1;
        lines.push(`⚠️ Link tidak dikenal (bukan LuluStream/DoodStream/Byse): ${video.embed}`);
        continue;
      }
      const byseEmbed = (video.host === "byse" || video.host === "byse-probe") && /^https:\/\/[^/]+\/e\/[A-Za-z0-9]+/i.test(String(meta.embed || ""))
        ? String(meta.embed)
        : "";
      if (video.needsEmbedDomain && !byseEmbed) {
        // byse.sx itself does not play embeds; without the account's embed domain the video would not play.
        failedTotal += 1;
        lines.push(`⚠️ ${video.id}: link panel byse.sx — kirim link embed dari tombol Embed (domain akun Byse)`);
        continue;
      }
      video = {
        ...video,
        host: video.host === "byse-probe" ? "byse" : video.host,
        ...(byseEmbed ? { embed: byseEmbed, direct: byseEmbed } : {}),
      };
      if (meta.titleAuto) autoTitled.add(i);
    }
    // Explicit minor wording (typed or from the host): never saved, the owner is told why.
    const guardText = `${String(video.title || parsedMsg.title || "")} ${String(meta.title || "")}`;
    const rejectReason = uploadRejectReason(guardText);
    if (rejectReason) {
      rejectedTotal += 1;
      const meaning = explainTerm(rejectReason);
      lines.push(`⛔ ${video.id}: Ditolak: judul nyebut "${rejectReason}"${meaning ? ` = ${meaning}` : ""}. Video nggak dimasukin ke web.`);
      lines.push("✏️ Kalau isinya jelas orang dewasa, kirim ulang link-nya pakai judul baru. Kalau isinya memang anak sekolah/di bawah umur, jangan diupload.");
      continue;
    }
    // Judul dasar (branding situs lain + pinguin lama sudah dibuang) untuk kategori & filter minor;
    // yang disimpan/ditampilkan: judul dasar + tepat satu " - koleksidrpinguin.com" (keputusan pemilik).
    const baseTitle = normalizeEpisodeWord(cleanTitle(meta.title || `Video ${video.id}`));
    const title = brandTitle(baseTitle === "Video" ? `Video ${video.id}` : baseTitle);
    // A specific category from the message wins; a generic one ("amatir"/"umum"/"lainnya",
    // e.g. pasted from the source page) only applies when title detection finds nothing better.
    // AI GAY from the message only sticks to a video whose own title is gay (or a one-link upload):
    // a batch-wide "kategori: ai gay" / #aigay / BoyFriendTV once sent 32 straight videos there.
    const given = guardGivenCategory(parsedMsg.category, {
      title: `${String(video.title || "")} ${String(meta.title || "")} ${baseTitle}`,
      batchSize: queue.length,
    });
    if (/^ai[- ]?gay$/.test(String(parsedMsg.category || "").toLowerCase().trim()) && given !== "ai-gay") aiGayDropped += 1;
    const generic = !given || ["amatir", "umum", "lainnya", "bokep"].includes(given);
    const detected = detectCategory(baseTitle);
    const category =
      isDrpHost(video.host)
        ? drpUploadCategory(baseTitle, given)
        : video.host === "videy"
        ? "videy"
        : video.host === "putarin" || video.host === "putarin-folder"
        ? given || "jav"
        : video.host === "streamtape"
          ? given || (hasGayCue(baseTitle) ? "ai-gay" : hasEpisodeMarker(baseTitle) ? "ai-plus" : detected !== "lainnya" ? detected : "lainnya")
          : !generic
            ? given
            : detected !== "lainnya"
              ? detected
              : (given && given !== DRP_CATEGORY ? given : "") ||
                (video.host === "indoav" || video.host === "userbokep" ? "amatir" : "lainnya");
    const withPoster = isHttpPoster(meta.thumb)
      ? { ...video, poster: meta.thumb, thumbnail: meta.thumb }
      : video;
    const recordBase = toRecord({ parsed: withPoster, title, category });
    // Lulu/Dood/Byse: keep the host's own file code (meta refresh later) and Byse's duration when known.
    const baseRecord = isDrpHost(video.host)
      ? { ...recordBase, code: video.code, ...(meta.length ? { duration: meta.length } : {}) }
      : recordBase;
    // School/minor-themed titles are stored but flagged hidden (the catalog never shows them).
    const minorText = `${baseTitle} ${String(video.title || parsedMsg.title || "")} ${String(meta.title || "")}`;
    // Owner rules 2026-11-02 (catalog/moderation.js): explicit minor signals stay hidden/locked;
    // one ambiguous/translated word is not proof; a title signal that leaves the performers' age
    // unconfirmed is REVIEW_PENDING (withheld, data kept, /pemilik "Perlu dicek" with the reason).
    const typedTitle = String(video.title || parsedMsg.title || "");
    // JAV (category or studio code): genre wording never holds; only explicit minors / age < 18.
    const isJav = String(category || "").toLowerCase() === "jav" || hasJavCode(minorText);
    const mod = uploadModeration(minorText, { category });
    const hiddenReason = mod.hide;
    const reviewReason = mod.review;
    if (String(hiddenReason).startsWith("review-pending")) {
      const from = await seriesApprovedId(typedTitle || baseTitle);
      if (from) seriesOk.set(String(baseRecord.id), from);
    }
    const flaggedBase = autoTitled.has(i) ? { ...baseRecord, titleAuto: true } : baseRecord;
    const flagged = reviewReason ? { ...flaggedBase, review_reason: reviewReason } : flaggedBase;
    let record = hiddenReason
      ? { ...flagged, hidden: true, hidden_reason: hiddenReason }
      : deadVidey.has(i)
        ? { ...flagged, hidden: true, hidden_reason: DEAD_VIDEY_REASON }
        : flagged;
    // Upload-time title check (title-hold.js, NEW uploads only): school/minor-implying words hold the
    // upload as an editable hidden draft; a resend of a held draft with a clean title publishes it.
    const hold = isJav
      ? null
      : titleHold(baseTitle, hardOk) || titleHold(typedTitle, hardOk) || titleHold(String(meta.title || ""), hardOk);
    if (catalogRaw === null) catalogRaw = await rawCatalogItems();
    // A resend of a held draft is judged on the NEW title (the owner's title wins over the old one).
    const resendMod = uploadModeration(typedTitle || baseTitle, { category });
    const act = uploadAction(catalogRaw, record, title, (t) => !hold && hardOk(t) && !resendMod.hide);
    if (act.action === "hold-again") {
      heldTotal += 1;
      const seriesFrom =
        !hold && String(resendMod.hide).startsWith("review-pending") && hardOk(title)
          ? await seriesApprovedId(typedTitle || baseTitle)
          : "";
      if (hold) {
        for (const l of holdReplyLines(act.draft.id, hold)) lines.push(l);
      } else if (seriesFrom && (await approveSeriesEpisode(String(act.draft.id), title, seriesFrom))) {
        heldTotal -= 1;
        createdTotal += 1;
        lines.push(`🧠 ${act.draft.id}: lolos otomatis, episode lain dari seri ini (${seriesFrom}) udah kamu setujui, jadi yang ini ikut tayang.`);
      } else {
        lines.push(`⛔ ${act.draft.id}: Masih ditahan, judul baru masih kena cek: ${moderationWord(resendMod)}.`);
        lines.push(
          String(resendMod.hide).startsWith("review-pending")
            ? "✏️ Kalau pemerannya dewasa: Tayangkan di /pemilik (Perlu dicek). Cukup satu episode disetujui, episode lain dari seri yang sama ikut lolos otomatis."
            : "✏️ Ganti kata itu di /pemilik (Perlu dicek → Simpan judul) atau kirim ulang link-nya pakai judul lain. Judul yang lolos cek langsung tayang.",
        );
      }
      continue;
    }
    if (act.action === "publish") {
      try {
        const { publishHeldDraft } = await import("@/lib/owner-detector-review");
        const res = await publishHeldDraft(String(act.draft.id), title, record.category);
        if (res.ok) {
          createdTotal += 1;
          createdRecords.push({ id: String(act.draft.id), title, poster: "", hidden: false });
          lines.push(`✅ ${act.draft.id} — ${title} · judul baru, video yang tadinya ditahan sekarang tayang`);
        } else if (res.saved) {
          heldTotal += 1;
          lines.push(
            res.error === "review_pending_needs_proof"
              ? `🔒 ${act.draft.id}: judul baru tersimpan, tapi video ini perlu persetujuan pemilik (${String(res.reason || "").replace(/^review-pending:\s*/, "")}). Tayangkan di /pemilik → Perlu dicek dengan catatan bukti 18+.`
              : `⛔ ${act.draft.id}: judul baru tersimpan, tapi masih kena cek judul${res.reason ? ` (kata "${res.reason}")` : ""}. Ganti lagi di /pemilik atau kirim ulang link-nya pakai judul lain.`,
          );
        } else {
          failedTotal += 1;
          lines.push(`⚠️ ${act.draft.id}: gagal nayangin draft (${res.error || "unknown"}). Coba Tayangkan di /pemilik.`);
        }
      } catch (err) {
        failedTotal += 1;
        lines.push(`⚠️ ${act.draft.id}: gagal nayangin draft (${err instanceof Error ? err.message : String(err)})`.slice(0, 220));
      }
      continue;
    }
    // Only a real title-hold word makes a rename draft. A hold that comes from the moderation check
    // alone (e.g. REVIEW_PENDING "anak" + "ibu") keeps its own reason, so the bot reply and /pemilik
    // name the actual cause instead of an empty word.
    if (act.action === "hold" && hold) {
      record = { ...record, hidden: true, hidden_reason: HOLD_REASON, title_hold: hold };
    }
    // Generic embed (host "embed") from a domain the owner hasn't approved yet:
    // held as "embed-review" — it shows in /pemilik → Perlu dicek, and approving
    // one item whitelists the whole domain (owner-detector-review.ts).
    if (video.host === "embed" && record.hidden !== true) {
      const dom = embedDomainOf(video.embed || video.direct || "");
      if (dom && !embedHosts.has(dom)) {
        record = { ...record, hidden: true, hidden_reason: "embed-review" };
      }
    }
    const warn = uploadWarnReason(`${guardText} ${baseTitle}`, record.category);
    const fileName = video.file || "videos.json";
    const list = byFile.get(fileName) || [];
    list.push({ video, title, record, warn });
    byFile.set(fileName, list);
  }

  // Upload queue. Mode from KV flag bot:queue:on (kill switch "0"); default "1".
  //  "1":   Videy records go to KV (bot:q:*); the hourly cron flush commits them in one batch (one
  //         deploy) and sends the final report. Any KV write error -> that item takes the direct path.
  //  "dry": direct commit + shadow copy (bot:qdry:*) for the read-only dry-run flush.
  //  "0":   direct commit only (old path).
  let queuedTotal = 0;
  try {
    const mode = queueModeNow;
    if (mode === "1" || mode === "dry") {
      const kv = await import("@/lib/owner-analytics-shared");
      for (const [fileName, items] of byFile) {
        /** @param {import("./videy-queue.js").QueueItem} it */
        const eligible = (it) => it.record?.category === "videy" && it.record.hidden_reason !== HOLD_REASON;
        const group = groupVideyQueue && mode === "1" && items.length > 1 && items.every(eligible);
        let settled;
        if (group) {
          const queued = await enqueuePanelGroup(kv, fileName, items, chatId);
          settled = Array.from(items, it => ({ it, queued }));
        } else {
          // KV writes run 10 at a time: a few hundred queued links must not serialize into minutes.
          settled = await mapPool(items, 10, async (it) => {
            // Held drafts take the direct path so the owner gets the hold reply right away.
            if (!eligible(it)) {
              return { it, queued: false };
            }
            const prefix = mode === "1" ? "bot:q:" : "bot:qdry:";
            const key = `${prefix}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const value = JSON.stringify({ fileName, record: it.record, title: it.title, chatId });
            let ok = false;
            try {
              await kv.optionalKvPut(key, value, 7 * 86400);
              ok = mode !== "1" || (await kv.optionalKvGet(key)) === value;
            } catch {
              ok = false;
            }
            return { it, queued: mode === "1" && ok };
          });
        }
        const keep = [];
        for (const { it, queued } of settled) {
          if (!queued) {
            keep.push(it);
            continue;
          }
          queuedTotal += 1;
          lines.push(
            it.record.hidden_reason === DEAD_VIDEY_REASON
              ? `🕒 ${it.record.id} — ${it.title} · disembunyikan: video mati`
              : `🕒 ${it.record.id} — ${it.title} (antre, tayang saat flush berikutnya)`,
          );
          if (it.record.review_reason) {
            lines.push(`🔎 Belum tayang (REVIEW_PENDING), cek di /pemilik → Perlu dicek: ${it.record.review_reason}.`);
          }
          if (it.warn && !it.record.hidden) {
            lines.push(
              `⚠️ Masuk, tapi judulnya nyebut "${it.warn}". Cek dulu ya, kalau kesannya di bawah umur, nggak sadar, atau dipaksa, mending disembunyiin.`,
            );
          }
        }
        if (keep.length) byFile.set(fileName, keep);
        else byFile.delete(fileName);
      }
    }
  } catch {
    /* fall back to the direct path for everything still in byFile */
  }

  /** @type {{ ids: Set<string>, embeds: Set<string> } | null | undefined} */
  let knownKeys;
  for (const [fileName, items] of byFile) {
    try {
      // Posters ride in the same commit as the videos (one commit per upload).
      /** @type {Record<string, string>} */
      const filePosters = {};
      for (const it of items) {
        const poster = String(it.record.poster || it.record.thumbnail || "").trim();
        if (isHttpPoster(poster)) filePosters[it.record.id] = poster;
      }
      if (knownKeys === undefined) knownKeys = await catalogKeys();
      const result = await upsertVideosBatch(env, fileName, items.map((it) => it.record), {
        posters: filePosters,
        ...(knownKeys ? { knownKeys } : {}),
        ...(deferDeploy ? { skipCi: true } : {}),
      });
      if (result.ok && result.posters) {
        postersCommitted.added += result.posters.added;
        postersCommitted.updated += result.posters.updated;
        postersCommitted.total = result.posters.total;
        postersCommitted.any = true;
      }
      if (!result.ok) {
        failedTotal += items.length;
        const errMsg = (result.errors || []).join("; ") || "unknown";
        lines.push(`⚠️ Gagal batch ${fileName}: ${errMsg}`);
        for (const it of items) lines.push(`⚠️ ${it.record.id} — ${it.title}`);
        continue;
      }

      createdTotal += result.created || 0;
      skippedTotal += result.skipped || 0;

      const createdIds = new Set((result.records || []).map((r) => String(r.id || "").toLowerCase()));
      const blockedIds = new Set((result.blockedIds || []).map((id) => String(id || "").toLowerCase()));

      for (const it of items) {
        const idKey = String(it.record.id || "").toLowerCase();
        const poster = String(it.record.poster || it.record.thumbnail || "").trim();
        if (isHttpPoster(poster) && !(result.ok && result.posters)) posterBatch[it.record.id] = poster;
        if (createdIds.has(idKey) && it.record.hidden_reason === HOLD_REASON) {
          createdTotal -= 1;
          heldTotal += 1;
          for (const l of holdReplyLines(it.record.id, it.record.title_hold || { term: "", meaning: "", suggestions: [] })) lines.push(l);
          continue;
        }
        if (blockedIds.has(idKey)) {
          blockedTotal += 1;
          lines.push(`⏭️ ${it.record.id} — dikeluarkan dari katalog, tidak dimasukkan lagi`);
          continue;
        }
        if (createdIds.has(idKey)) {
          createdRecords.push({
            id: String(it.record.id),
            title: String(it.title || it.record.title || it.record.id),
            poster: isHttpPoster(poster) ? poster : "",
            hidden: Boolean(it.record.hidden),
          });
          lines.push(
            `✅ ${it.record.id} — ${it.title}${isHttpPoster(poster) ? " · poster" : ""}${it.record.hidden_reason === DEAD_VIDEY_REASON ? " · disembunyikan: video mati" : it.record.hidden_reason === "detector-review" ? " · 🔎 ditahan, perlu dicek di /pemilik (konteks sekolah/keluarga + umur)" : it.record.hidden_reason === "embed-review" ? " · 🌐 ditahan: domain embed baru (setujui massal di /pemilik)" : String(it.record.hidden_reason || "").startsWith("review-pending") ? " · 🔎 ditahan (REVIEW_PENDING)" : it.record.hidden ? " · 🙈 disembunyikan (judul menyiratkan minor/sekolah)" : ""}`,
          );
          const seriesFrom = it.record.review_reason ? seriesOk.get(String(it.record.id)) : "";
          if (seriesFrom && (await approveSeriesEpisode(String(it.record.id), String(it.title || it.record.title || ""), seriesFrom))) {
            lines.push(`🧠 Lolos otomatis: episode lain dari seri ini (${seriesFrom}) udah kamu setujui, jadi yang ini ikut tayang.`);
          } else if (it.record.review_reason) {
            lines.push(`🔎 Belum tayang (REVIEW_PENDING) karena ${it.record.review_reason}.`);
            lines.push("✏️ Kalau pemerannya dewasa dan cuma judulnya yang bikin ketahan: benerin judulnya di /pemilik (Perlu dicek → Simpan judul) atau kirim ulang link-nya pakai judul baru. Judul yang lolos cek langsung tayang.");
          } else if (it.record.hidden_reason === "detector-review") {
            lines.push("✏️ Judulnya bisa dibenerin di /pemilik (Perlu dicek → Simpan judul) atau kirim ulang link-nya pakai judul baru. Judul yang lolos cek langsung tayang.");
          }
          if (it.warn && !it.record.hidden) {
            lines.push(
              `⚠️ Masuk, tapi judulnya nyebut "${it.warn}". Cek dulu ya, kalau kesannya di bawah umur, nggak sadar, atau dipaksa, mending disembunyiin.`,
            );
          }
        } else {
          lines.push(`⏭️ ${it.record.id} — ${it.title} (sudah ada)`);
        }
      }

      if (result.rotated) lines.push(`📦 Chunk penuh → data/${result.rotated}; aktif: data/${result.file}`);
      else if (result.file) lines.push(`📂 JSON: data/${result.file} (total chunk: ${result.total})`);
      if (result.errors?.length) {
        for (const e of result.errors) lines.push(`⚠️ ${e}`);
      }
    } catch (err) {
      failedTotal += items.length;
      const msg = err instanceof Error ? err.message : String(err);
      lines.push(`⚠️ Gagal push GitHub (${fileName}): ${msg}`);
      for (const it of items) lines.push(`⚠️ ${it.record.id} — ${it.title}`);
    }
  }

  if (postersCommitted.any && (postersCommitted.added || postersCommitted.updated)) {
    lines.push(`🖼️ Poster map: +${postersCommitted.added} baru · ${postersCommitted.updated} update · total ${postersCommitted.total}`);
  }
  if (Object.keys(posterBatch).length) {
    try {
      const merged = await mergeLatestPosters(env, posterBatch);
      if (merged.ok) {
        lines.push(`🖼️ Poster map: +${merged.added} baru · ${merged.updated} update · total ${merged.total}`);
      } else {
        lines.push(`⚠️ Poster map gagal: ${merged.error || "unknown"}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lines.push(`⚠️ Poster map error: ${msg}`);
    }
  }

  // Once per upload batch: post new visible videos to the owner's channel before the final ACK,
  // so the ACK can say whether it worked (errors never break the upload).
  if (createdRecords.length) {
    try {
      const rep = await postNewVideosToChannelReport(token, createdRecords);
      const line = channelReportLine(rep);
      if (line) lines.push(line);
    } catch (err) {
      lines.push(`📣 Channel gagal: ${err instanceof Error ? err.message : String(err)}`.slice(0, 220));
    }
  }

  // Once per upload batch: web push "video baru" to subscribers (max 2/day WIB, see web-push.ts).
  if (createdRecords.length) {
    try {
      lines.push(pushReportLine(await pushNewVideos(createdRecords)));
    } catch (err) {
      lines.push(`🔔 Push gagal: ${err instanceof Error ? err.message : String(err)}`.slice(0, 220));
    }
  }

  // Once per upload batch: IndexNow ping for videos that are live now (earlier batches; see indexnow.ts).
  // Runs even with 0 created so queued ids from the previous batch still go out. Never throws.
  try {
    lines.push(await indexNowAfterBatch(createdRecords));
  } catch {
    /* never break uploads */
  }

  const recon = reconcileLine(queuedInitial, {
    created: createdTotal,
    skipped: skippedTotal,
    failed: failedTotal,
    held: heldTotal,
    queuedKv: queuedTotal,
    rejected: rejectedTotal,
    blocked: blockedTotal,
  });
  if (recon) lines.unshift(recon);

  if (aiGayDropped) {
    lines.push(`ℹ️ ${aiGayDropped} video tidak masuk AI GAY (judulnya bukan gay); kategori diambil dari judul.`);
  }
  const summary = `✅ ${createdTotal} dibuat · ⏭️ ${skippedTotal} skip · ⚠️ ${failedTotal} gagal${queuedTotal ? ` · 🕒 ${queuedTotal} antre` : ""}${heldTotal ? ` · ⛔ ${heldTotal} ditahan (judul perlu diganti)` : ""}${rejectedTotal ? ` · ⛔ ${rejectedTotal} ditolak` : ""}`;
  await tgSendChunks(
    token,
    chatId,
    [summary, "", ...lines].join("\n").trim() || "Tidak ada yang diproses.",
    { reply_markup: MAIN_KEYBOARD },
  );
  return { created: createdRecords };
}

