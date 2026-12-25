/**
 * Offline-written unique synopses for public watch pages.
 *
 * Stored as static files public/synopses/<shard>.json (served by the ASSETS binding, NOT bundled
 * into the Worker script, so the Worker bundle size and startup CPU do not grow). Each shard is a
 * small JSON object { "<id>": { id, en } }. Legacy strings remain readable.
 * The shard name is a stable hash of the id modulo SHARD_COUNT, two hex digits.
 *
 * Cost: one ASSETS read per shard per isolate (then kept in a per-isolate Map); watch pages are
 * edge-cached, so most visits never reach the Worker. Any failure (no binding, missing shard,
 * bad JSON) returns "" and the page keeps its existing description.
 */
export const SHARD_COUNT = 256;

export type SynopsisEntry = string | { id?: string; ms?: string; en?: string };
type Shard = Record<string, SynopsisEntry>;

const shardCache = new Map<string, Promise<Shard>>();

export function synopsisShardName(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % SHARD_COUNT).toString(16).padStart(2, "0");
}

async function fetchShard(name: string): Promise<Shard | null> {
  // Client-side navigations have no ASSETS binding; the SSR pass already delivered the synopsis.
  if (!import.meta.env.SSR) return {};
  try {
    const mod = (await import("cloudflare:workers")) as {
      env?: { ASSETS?: { fetch: (r: Request | string) => Promise<Response> } };
    };
    const assets = mod.env?.ASSETS;
    // Outside Cloudflare (dev/tests) there is no binding: treat as "no shard", cached.
    if (!assets) return {};
    const res = await assets.fetch(new Request(`https://koleksidrpinguin.com/synopses/${name}.json`));
    if (res.status === 404) return {};
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Shard) : {};
  } catch {
    return null;
  }
}

function loadShard(name: string): Promise<Shard> {
  const hit = shardCache.get(name);
  if (hit) return hit;
  const p = fetchShard(name).then((s) => {
    // A transient ASSETS error is not cached, so the next render tries again.
    if (s === null) {
      shardCache.delete(name);
      return {};
    }
    return s;
  });
  shardCache.set(name, p);
  return p;
}

export function synopsisText(entry: SynopsisEntry | undefined, language: "ms" | "id" | "en"): string {
  if (!entry) return "";
  if (typeof entry === "string") return language === "en" ? "" : entry.trim();
  // Malay text when stored; older shards without `ms` fall back to the Indonesian text.
  const text = language === "en" ? entry.en : language === "ms" ? entry.ms || entry.id : entry.id;
  return typeof text === "string" ? text.trim() : "";
}

/** Synopsis for one video in the page language, or "" when none is stored. */
export async function loadSynopsis(id: string, language: "ms" | "id" | "en"): Promise<string> {
  const clean = String(id || "").trim();
  if (!clean || !/^[A-Za-z0-9_-]{3,64}$/.test(clean)) return "";
  try {
    const shard = await loadShard(synopsisShardName(clean));
    return synopsisText(shard[clean], language);
  } catch {
    return "";
  }
}
