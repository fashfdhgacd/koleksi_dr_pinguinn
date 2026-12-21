/**
 * IndexNow ping (Bing, Yandex, Seznam, Naver; DuckDuckGo reads Bing's index), once per bot upload batch.
 *
 * New videos only exist on the site after the GitHub commit is built and deployed, so pinging a
 * batch's own URLs right away would send crawlers to a 404. Instead each batch:
 *   1. reads the ids queued by earlier batches (KV `seo:indexnow:pending`),
 *   2. submits the ones that are now live in this deployed catalog, plus their category pages and
 *      the homepage, in ONE POST,
 *   3. queues this batch's new ids (and anything not live yet) for the next batch.
 * So a batch's videos are announced on the next upload batch. Videos also stay in the sitemap,
 * which search engines read on their own; nothing here is required for them to be indexed.
 *
 * Cost: one KV read + one KV write + IndexNow fetches + one WebSub publish POST per upload batch (not per visit), no timers.
 * Every failure is caught and only reported as a line in the bot's batch summary.
 */
import { SITE_ORIGIN } from "@/lib/seo";
import { isBlockedId } from "@/lib/catalog/catalog-block.js";
import { pingWebSub } from "@/lib/bot/websub";
import { watchPath } from "@/lib/watch-slug";

/** Key file served from /public (already verified by Bing). Not a secret: IndexNow keys are public. */
export const INDEXNOW_KEY = "73356680884e9de90f845b0907eb4053";
/** Shared IndexNow endpoint, plus Yandex's own endpoint (same public key, no new Worker env). */
export const INDEXNOW_ENDPOINTS = ["https://api.indexnow.org/indexnow", "https://yandex.com/indexnow"] as const;
const INDEXNOW_ENDPOINT = INDEXNOW_ENDPOINTS[0];
const PENDING_KEY = "seo:indexnow:pending";
/** Pending ids older than this are dropped (sitemap still covers them). */
const PENDING_TTL_SEC = 14 * 24 * 3600;
const MAX_PENDING = 400;
/** Well under the IndexNow limit of 10,000 URLs per POST. */
const MAX_URLS = 500;

type Created = { id?: string | null; hidden?: boolean | null };
type Pending = { id: string; at: number };

export type IndexNowBuild = {
  urls: string[];
  /** Ids submitted now (live in this deploy). */
  submittedIds: string[];
  /** Ids to keep for the next batch. */
  pending: Pending[];
};

export function indexNowBody(urls: string[]) {
  return {
    host: new URL(SITE_ORIGIN).host,
    key: INDEXNOW_KEY,
    keyLocation: `${SITE_ORIGIN}/${INDEXNOW_KEY}.txt`,
    urlList: urls,
  };
}

function parsePending(raw: string | null, now: number): Pending[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const out: Pending[] = [];
    for (const p of arr) {
      const id = typeof p?.id === "string" ? p.id : "";
      const at = Number(p?.at) || 0;
      if (id && /^[A-Za-z0-9_-]{3,64}$/.test(id) && now - at < PENDING_TTL_SEC * 1000) out.push({ id, at });
    }
    return out;
  } catch {
    return [];
  }
}

/** Pure part: decide which URLs to send and what stays queued. */
export function buildIndexNow(
  live: Map<string, { category?: string; title?: string }>,
  pendingIn: Pending[],
  created: Created[],
  now: number,
  blocked?: Set<string> | null,
): IndexNowBuild {
  const seen = new Set<string>();
  const queue: Pending[] = [];
  const blockedId = (id: string) => Boolean(blocked && isBlockedId(id, blocked));
  for (const p of pendingIn) {
    if (seen.has(p.id) || blockedId(p.id)) continue;
    seen.add(p.id);
    queue.push(p);
  }
  for (const c of created) {
    const id = String(c?.id || "").trim();
    if (!id || c?.hidden || blockedId(id) || seen.has(id)) continue;
    seen.add(id);
    queue.push({ id, at: now });
  }
  const submittedIds: string[] = [];
  const pending: Pending[] = [];
  const cats = new Set<string>();
  for (const p of queue) {
    if (blockedId(p.id)) continue;
    const hit = live.get(p.id);
    if (hit && submittedIds.length < MAX_URLS - 40) {
      submittedIds.push(p.id);
      if (hit.category) cats.add(hit.category);
    } else pending.push(p);
  }
  const urls: string[] = [];
  if (submittedIds.length) {
    urls.push(`${SITE_ORIGIN}/`);
    for (const c of cats) urls.push(`${SITE_ORIGIN}/kategori/${encodeURIComponent(c)}`);
    // Canonical keyword-slug URL (/watch/<id>/<slug>), so IndexNow does not announce a 301.
    for (const id of submittedIds) urls.push(SITE_ORIGIN + watchPath(id, live.get(id)?.title));
  }
  return { urls: urls.slice(0, MAX_URLS), submittedIds, pending: pending.slice(-MAX_PENDING) };
}

/** One line for the bot's batch summary; never throws. */
export async function indexNowAfterBatch(created: Created[]): Promise<string> {
  try {
    const now = Date.now();
    const [{ listSitemapWatchEntries }, kv] = await Promise.all([
      import("@/lib/catalog/sitemap-entries"),
      import("@/lib/owner-analytics-shared"),
    ]);
    const live = new Map<string, { category?: string; title?: string }>();
    for (const e of await listSitemapWatchEntries()) live.set(e.id, { category: e.category, title: e.title });
    const pendingIn = parsePending(await kv.optionalKvGet(PENDING_KEY), now);
    const { seoBlockedIdSet } = await import("@/lib/catalog/seo-block");
    const plan = buildIndexNow(live, pendingIn, created, now, seoBlockedIdSet());

    let status = "";
    if (plan.urls.length) {
      const body = JSON.stringify(indexNowBody(plan.urls));
      const statuses: string[] = [];
      let primaryOk = false;
      for (const endpoint of INDEXNOW_ENDPOINTS) {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json; charset=utf-8" },
            body,
          });
          statuses.push(`${new URL(endpoint).host} ${res.status}`);
          if (endpoint === INDEXNOW_ENDPOINT && (res.status === 200 || res.status === 202)) primaryOk = true;
        } catch {
          statuses.push(`${new URL(endpoint).host} gagal`);
        }
      }
      status = statuses.join(", ");
      // 200/202 on the shared endpoint = accepted. Yandex is best-effort in the same POST body.
      // On a shared-endpoint failure keep the ids queued so the next batch retries them.
      if (!primaryOk) {
        plan.pending = [...plan.submittedIds.map((id) => ({ id, at: now })), ...plan.pending].slice(-MAX_PENDING);
      }
    }
    if (pendingIn.length || plan.pending.length) {
      await kv.optionalKvPut(PENDING_KEY, JSON.stringify(plan.pending), PENDING_TTL_SEC);
    }
    const sent = plan.urls.length ? `${plan.urls.length} URL (${plan.submittedIds.length} video) → ${status}` : "0 URL";
    const websub = await pingWebSub().catch(() => ({ ok: false, status: 0 }));
    return `🔎 IndexNow: ${sent} · ${plan.pending.length} nunggu deploy · WebSub ${websub.status || "gagal"}`;
  } catch (err) {
    const websub = await pingWebSub().catch(() => ({ ok: false, status: 0 }));
    const fail = `🔎 IndexNow gagal: ${err instanceof Error ? err.message : String(err)}`.slice(0, 220);
    return `${fail} · WebSub ${websub.status || "gagal"}`;
  }
}
