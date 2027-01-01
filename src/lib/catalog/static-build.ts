/**
 * Build-time prerender flag (scripts/prerender.mjs sets KDP_PRERENDER=1 on its local workerd; the
 * Worker entry copies it to globalThis). Production never sets it, so live behaviour is unchanged.
 * Under it the catalog avoids output that changes every build (5-min rotation, exact counters),
 * so unchanged pages stay byte-identical and Workers Builds skips re-uploading them.
 */
export function isStaticBuild(): boolean {
  return (globalThis as { __KDP_STATIC_BUILD__?: boolean }).__KDP_STATIC_BUILD__ === true;
}

/**
 * Counter shown on a prerendered page, rounded down so it only changes at visible steps:
 * under 10 exact, under 100 by tens, under 1,000 by hundreds, then two significant digits
 * (1,749 becomes 1,700, shown as "1.7k" as before). Live pages keep exact numbers.
 */
export function stableCount(n: number | null | undefined): number | null | undefined {
  if (!isStaticBuild() || typeof n !== "number" || !Number.isFinite(n) || n < 10) return n;
  if (n < 100) return Math.floor(n / 10) * 10;
  if (n < 1000) return Math.floor(n / 100) * 100;
  const step = 10 ** (Math.floor(Math.log10(n)) - 1);
  return Math.floor(n / step) * step;
}

/** stableCount on views/likes of each card (new objects, input untouched). */
export function stableCards<T extends { views?: number | null; likes?: number | null }>(cards: T[]): T[] {
  if (!isStaticBuild()) return cards;
  return cards.map((c) => (c ? { ...c, views: stableCount(c.views), likes: stableCount(c.likes) } : c));
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** FNV hash of every item id, once per pool array (pools only change on a catalog rebuild). */
const idHashMemo = new WeakMap<object, Uint32Array>();
function idHashes<T extends { id: string }>(arr: T[]): Uint32Array {
  let h = idHashMemo.get(arr);
  if (!h || h.length !== arr.length) {
    h = new Uint32Array(arr.length);
    for (let i = 0; i < arr.length; i++) h[i] = hashId(arr[i]!.id);
    idHashMemo.set(arr, h);
  }
  return h;
}

/**
 * Static build only: the k items with the lowest hash(id, seed). Unlike a shuffle, adding or removing
 * one video leaves every other page's pick unchanged unless that video itself ranks into its top k,
 * so a new upload re-renders (and re-uploads) only a handful of pages instead of all of them.
 */
export function pickStable<T extends { id: string }>(arr: T[], seed: number, k: number, excludeId = ""): T[] {
  if (k <= 0 || !arr.length) return [];
  const hashes = idHashes(arr);
  const s = Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  const topScore: number[] = [];
  const topIdx: number[] = [];
  for (let i = 0; i < arr.length; i++) {
    let x = (hashes[i]! ^ s) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    if (topScore.length >= k && x >= topScore[topScore.length - 1]!) continue;
    if (arr[i]!.id === excludeId) continue;
    let j = topScore.length;
    if (j >= k) j--;
    else { topScore.push(0); topIdx.push(0); }
    while (j > 0 && topScore[j - 1]! > x) { topScore[j] = topScore[j - 1]!; topIdx[j] = topIdx[j - 1]!; j--; }
    topScore[j] = x;
    topIdx[j] = i;
  }
  return topIdx.map((i) => arr[i]!);
}
