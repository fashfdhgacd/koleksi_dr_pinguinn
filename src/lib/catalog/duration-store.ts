/**
 * Real video durations measured offline from host media metadata (scripts/duration-backfill.py).
 *
 * Stored as the static file public/durations.json ({ "<catalog id>": seconds }), served by the
 * ASSETS binding and NOT bundled into the Worker script, so Worker size and startup CPU stay flat.
 * One ASSETS read per isolate, then kept in memory. Only fills videos whose catalog duration is
 * missing; an existing catalog/folder-stats duration always wins. Any failure returns no duration.
 */
type DurationMap = Record<string, number>;

let cache: Promise<DurationMap> | null = null;

async function fetchDurations(): Promise<DurationMap | null> {
  if (!import.meta.env.SSR) return {};
  try {
    const mod = (await import(
      // @ts-expect-error cloudflare:workers is provided by the Workers runtime, not by tsc.
      "cloudflare:workers"
    )) as {
      env?: { ASSETS?: { fetch: (r: Request | string) => Promise<Response> } };
    };
    const assets = mod.env?.ASSETS;
    if (!assets) return {};
    const res = await assets.fetch(new Request("https://koleksidrpinguin.com/durations.json"));
    if (res.status === 404) return {};
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const out: DurationMap = {};
    for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) out[id] = Math.round(v);
    }
    return out;
  } catch {
    return null;
  }
}

export function loadDurationMap(): Promise<DurationMap> {
  if (cache) return cache;
  const p = fetchDurations().then((m) => {
    if (m === null) {
      cache = null;
      return {};
    }
    return m;
  });
  cache = p;
  return p;
}

export async function storedDuration(id: string): Promise<number | undefined> {
  const clean = String(id || "").trim();
  if (!clean) return undefined;
  const map = await loadDurationMap();
  const v = map[clean];
  return typeof v === "number" && v > 0 ? v : undefined;
}

function fmtDuration(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}j ${m}m` : m ? `${m}m ${r}s` : `${r}s`;
}

export function durationLabelOf(sec: number): string {
  return fmtDuration(sec);
}
