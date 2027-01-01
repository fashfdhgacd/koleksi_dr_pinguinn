import { sanitizeResponse } from "./sanitize-card";
import type { CatalogResponse } from "./types";

export type ClientQuery = {
  type: string;
  page?: number;
  limit?: number;
  category?: string;
  q?: string;
  id?: string;
};

/**
 * Response-shape version, sent as `v` on every /api/data request (the route ignores it). Browsers keep
 * /api/data responses for up to an hour (categories), across deploys, so a client that cached the
 * /kategori list before covers existed (2026-10-26, #69/#71) kept drawing the penguin poster on every
 * card after a client-side navigation. Bump this whenever a response gains fields the UI relies on:
 * the new URL skips every copy cached under the old one, in the browser and at the edge.
 */
export const CATALOG_SHAPE_VERSION = "2";

export function catalogPath(query: ClientQuery): string {
  const params = new URLSearchParams();
  params.set("type", query.type);
  if (query.page != null) params.set("page", String(query.page));
  if (query.limit != null) params.set("limit", String(query.limit));
  if (query.category) params.set("category", query.category);
  if (query.q) params.set("q", query.q);
  if (query.id) params.set("id", query.id);
  params.set("v", CATALOG_SHAPE_VERSION);
  return `/api/data?${params.toString()}`;
}

/**
 * Prebuilt copy of the same response (scripts/prerender.mjs writes /_s/...json at build time and the
 * front Worker serves it without starting the app). Only the query shapes the build renders; anything
 * else, or a missing file (new/hidden video, page past the build), falls back to /api/data.
 */
export function staticCatalogPath(query: ClientQuery): string | null {
  const page = query.page ?? 1;
  const enc = (v: string) => encodeURIComponent(v);
  if (query.type === "categories") return "/_s/categories.json";
  if (query.type === "detail" && query.id) return `/_s/detail/${enc(query.id)}.json`;
  if (query.type === "related" && query.id && query.limit === 12) return `/_s/related/${enc(query.id)}.json`;
  if (!Number.isSafeInteger(page) || page < 1 || page > 400 || (query.limit ?? 30) !== 30) return null;
  if (query.type === "latest") return `/_s/latest/${page}.json`;
  if (query.type === "category" && query.category && /^[a-z0-9-]{1,80}$/.test(query.category)) {
    return `/_s/category/${query.category}/${page}.json`;
  }
  return null;
}

async function fetchStaticOnce(path: string, signal?: AbortSignal): Promise<CatalogResponse | null> {
  try {
    const res = await fetch(path, { signal, headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const body = (await res.json()) as CatalogResponse;
    return body && typeof body === "object" && body.ok === true ? sanitizeResponse(body) : null;
  } catch {
    return null;
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

const inflight = new Map<string, Promise<CatalogResponse>>();

async function fetchCatalogOnce(path: string, signal?: AbortSignal): Promise<CatalogResponse> {
  const maxAttempts = 3;
  let lastStatus = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      return { ok: false, error: "Dibatalkan.", code: "upstream" };
    }
    try {
      const res = await fetch(path, {
        signal,
        headers: { accept: "application/json" },
      });
      lastStatus = res.status;
      let body: CatalogResponse | null = null;
      try {
        body = (await res.json()) as CatalogResponse;
      } catch {
        body = null;
      }
      if (body && typeof body === "object" && "ok" in body) return sanitizeResponse(body);

      if ([499, 502, 503, 504, 408].includes(res.status) && attempt < maxAttempts) {
        await sleep(300 * attempt);
        continue;
      }

      return {
        ok: false,
        error: res.ok ? "Respons katalog tidak valid." : `Gagal memuat katalog (${res.status}).`,
        code: "upstream",
      };
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, error: "Dibatalkan.", code: "upstream" };
      }
      if (attempt < maxAttempts) {
        await sleep(300 * attempt);
        continue;
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Gagal memuat katalog.",
        code: "upstream",
      };
    }
  }

  return {
    ok: false,
    error: `Gagal memuat katalog (${lastStatus || "network"}).`,
    code: "upstream",
  };
}

/**
 * Retry 499/502/503/504 — Vercel/CF sometimes cancel (cold start / abort).
 * Without a signal, coalesce identical in-flight GETs.
 * With a signal (pagination / retry), never reuse a possibly-hung promise —
 * mobile cellular stalls used to pin the shared Map entry forever so
 * same-page retry and hard-refetch awaited a dead request.
 */
export function fetchCatalog(query: ClientQuery, signal?: AbortSignal): Promise<CatalogResponse> {
  const path = catalogPath(query);
  if (!signal) {
    const existing = inflight.get(path);
    if (existing) return existing;
  } else {
    // Drop any shared entry so this abortable attempt is what waiters attach to.
    inflight.delete(path);
  }
  const staticPath = staticCatalogPath(query);
  const load = staticPath
    ? fetchStaticOnce(staticPath, signal).then((hit) => hit ?? fetchCatalogOnce(path, signal))
    : fetchCatalogOnce(path, signal);
  const pending = load.finally(() => {
    if (inflight.get(path) === pending) inflight.delete(path);
  });
  inflight.set(path, pending);
  return pending;
}

export function prefetchCatalog(query: ClientQuery): void {
  void fetchCatalog(query);
}
