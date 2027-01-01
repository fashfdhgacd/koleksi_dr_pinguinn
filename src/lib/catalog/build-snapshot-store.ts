/**
 * Keeps the built-catalog snapshot (build-snapshot.ts) in the Cache API of the data centre, so only
 * the first cold isolate per data centre per deploy (and per owner hide/unhide/edit list) pays the
 * full catalog build; later cold isolates there read it back (~20 ms CPU instead of ~1.2 s).
 *
 * Cost: Cache API reads/writes are free (no KV, no D1, no new binding, no env var). One write per
 * data centre per catalog build, never per visit; no timers, no polling. The key carries the deploy
 * version id (CF_VERSION_METADATA, already bound for the edge page cache), so a snapshot is only ever
 * read by the same code and bundled data that wrote it. A separate named cache, never served to
 * visitors. Outside Cloudflare (dev, node tests) every call is a no-op and the catalog builds as before.
 */
import { sha256Hex } from "./catalog-hints";
import { SNAPSHOT_SCHEMA } from "./build-snapshot";

/** See CONTENT_KEY in scripts/cf-worker-entry.mjs (replaced at build by scripts/cf-patch-wrangler.mjs). */
const CONTENT_KEY = "__KDP_CONTENT_KEY__";

const CACHE_NAME = "kdp-catalog-snapshot";
/** Snapshot lives a week at most; a new deploy uses a new key anyway. */
const MAX_AGE_S = 7 * 24 * 3600;

type KvLike = {
  get(key: string, type: "text"): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
};

type WorkersModule = {
  env?: {
    ANALYTICS_KV?: KvLike;
    CF_VERSION_METADATA?: { id?: unknown };
    ASSETS?: { fetch(req: Request): Promise<Response> };
  };
  waitUntil?: (p: Promise<unknown>) => void;
};

let modPromise: Promise<WorkersModule | null> | null = null;
/** The loaded module (set once the import resolved), so waitUntil can be called synchronously. */
let loadedMod: WorkersModule | null = null;
function workersModule(): Promise<WorkersModule | null> {
  if (!import.meta.env.SSR) return Promise.resolve(null);
  // Inside try/await like analytics-kv.ts: the bundler leaves an unresolvable import() in a try alone.
  modPromise ??= (async () => {
    try {
      loadedMod = (await import("cloudflare:workers")) as unknown as WorkersModule;
      return loadedMod;
    } catch {
      return null;
    }
  })();
  return modPromise;
}

/**
 * Keeps the isolate alive for a background job until it settles (waitUntil of the current request).
 * Called synchronously while the request is still running; outside Workers it does nothing.
 */
export function keepAlive(job: Promise<unknown>): void {
  try {
    loadedMod?.waitUntil?.(job);
  } catch {
    // outside a request context: the job still runs as long as the isolate lives
  }
}

type CacheLike = {
  match(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
};

function cacheStorage(): { open(name: string): Promise<CacheLike> } | null {
  const c = (globalThis as { caches?: { open?: unknown } }).caches;
  return c && typeof c.open === "function" ? (c as { open(name: string): Promise<CacheLike> }) : null;
}

/** Deploy version id (CF_VERSION_METADATA) or null outside Workers. Used to key edge caches per deploy. */
export async function deployVersionId(): Promise<string | null> {
  try {
    const version = (await workersModule())?.env?.CF_VERSION_METADATA?.id;
    return typeof version === "string" && /^[A-Za-z0-9-]{8,64}$/.test(version) ? version : null;
  } catch {
    return null;
  }
}

/**
 * Cache key for a build made under the given owner list key (unhideKey), or null when there is no
 * deploy version or no Cache API (then: no snapshot, normal build).
 */
export async function snapshotKey(listKey: string): Promise<string | null> {
  try {
    if (!cacheStorage()) return null;
    const mod = await workersModule();
    // Content key (scripts/cf-patch-wrangler.mjs) so deploys that do not change the worker's code or
    // bundled data keep the snapshot; the deploy version id only as a fallback.
    const version = /^[a-f0-9]{16,64}$/.test(CONTENT_KEY) ? CONTENT_KEY.slice(0, 16) : mod?.env?.CF_VERSION_METADATA?.id;
    if (typeof version !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(version)) return null;
    const lists = (await sha256Hex(listKey)).slice(0, 32);
    return `https://koleksidrpinguin.com/__catalog-snapshot/s${SNAPSHOT_SCHEMA}/${version}/${lists}`;
  } catch {
    return null;
  }
}

const HINT_DIGEST = "__KDP_CATALOG_HINTS__";

/** Only on a snapshot miss. A missing binding, preview build or failed read uses the ordinary build. */
export async function readCatalogHints(): Promise<{ text: string; digest: string } | null> {
  if (!/^[a-f0-9]{64}$/.test(HINT_DIGEST)) return null;
  try {
    const assets = (await workersModule())?.env?.ASSETS;
    if (!assets) return null;
    const origin = "https://koleksidrpinguin.com";
    const res = await assets.fetch(new Request(`${origin}/catalog-hints-${HINT_DIGEST}.json`));
    return res.ok ? { text: await res.text(), digest: HINT_DIGEST } : null;
  } catch {
    return null;
  }
}

/**
 * Global copy in KV (Jan 1, 2027, CPU cost). The Cache API above is per data centre; foreign traffic
 * lands on many of them, so most cold isolates still missed and paid the full ~1.2-3 s catalog build
 * (Workers Logs Jan 1: 75% of /api/data detail/search requests used >0.5 s CPU). KV is global: one
 * build per deploy + owner-list state for the whole network. Same key as the Cache API copy (schema,
 * content version, owner lists), so it is only read by the code and data that wrote it. One KV write
 * per build (not per visit); one KV read only when this data centre has no copy yet.
 */
const KV_PREFIX = "snap:";
const KV_MAX_CHARS = 24_000_000;
async function snapshotKv(): Promise<KvLike | null> {
  try {
    const kv = (await workersModule())?.env?.ANALYTICS_KV;
    return kv && typeof kv.get === "function" && typeof kv.put === "function" ? kv : null;
  } catch {
    return null;
  }
}
function kvKey(key: string): string {
  return KV_PREFIX + key.replace(/^https:\/\/[^/]+\/__catalog-snapshot\//, "");
}

/** Snapshot text, or null (missing, expired, or any error). */
export async function readSnapshot(key: string): Promise<string | null> {
  const store = cacheStorage();
  try {
    if (store) {
      const res = await (await store.open(CACHE_NAME)).match(key);
      if (res && res.ok) return await res.text();
    }
  } catch {
    // fall through to KV
  }
  try {
    const kv = await snapshotKv();
    if (!kv) return null;
    const text = await kv.get(kvKey(key), "text");
    if (!text) return null;
    // Keep a local copy so the next cold isolate in this data centre skips the KV read.
    if (store) keepAlive(putLocal(store, key, text));
    return text;
  } catch {
    return null;
  }
}

async function putLocal(store: { open(name: string): Promise<CacheLike> }, key: string, text: string): Promise<void> {
  try {
    const res = new Response(text, {
      headers: { "content-type": "application/json", "cache-control": `public, max-age=${MAX_AGE_S}` },
    });
    await (await store.open(CACHE_NAME)).put(key, res);
  } catch {
    // best effort
  }
}

/** Stores the snapshot (local cache + global KV); never throws. Callers run it in the background (keepAlive). */
export async function writeSnapshot(key: string, text: string): Promise<void> {
  const store = cacheStorage();
  if (store) await putLocal(store, key, text);
  try {
    if (text.length > KV_MAX_CHARS) return;
    const kv = await snapshotKv();
    if (kv) await kv.put(kvKey(key), text, { expirationTtl: MAX_AGE_S });
  } catch {
    // best effort: the next cold isolate builds and tries again
  }
}
