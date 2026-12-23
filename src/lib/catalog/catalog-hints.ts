import { CATEGORIES } from "./categories.ts";
import { keysOf, mergeKeyOf, type ServerItem } from "./multi-server.ts";

// One row per bundled position. No titles, URLs, owner lists or IDs in the static asset.
// A row accelerates classification only AFTER the live visibility checks.
type Hint = [number, number, number, ...number[]];
export type CatalogHints = Map<string, Hint>;
const BUCKETS = 1 << 19;

function bucket(key: string): number {
  let n = 2166136261;
  for (let i = 0; i < key.length; i++) n = Math.imul(n ^ key.charCodeAt(i), 16777619);
  return n & (BUCKETS - 1);
}

export function mergeBuckets(item: ServerItem): [number, number] {
  const { key } = mergeKeyOf(item);
  if (!key) return [-1, -1];
  const [primary, flat] = keysOf(item, key);
  return [bucket(primary), bucket(flat)];
}

// Only discard singletons. A collision costs an extra exact comparison in mergeServers.
// Unhinted rows (including live edits) must meet unchanged rows on either alias.
export function possibleCopies<T extends ServerItem>(items: T[], hints: CatalogHints): T[] {
  const seen = new Uint8Array(BUCKETS);
  const pairs = items.map((item) => {
    const pair = hints.get(item.id) ?? mergeBuckets(item);
    for (let i = 0; i < 2; i++) {
      const b = pair[i];
      if (b >= 0 && seen[b] < 2) seen[b]++;
    }
    return pair;
  });
  return items.filter((_, i) => seen[pairs[i][0]] === 2 || seen[pairs[i][1]] === 2);
}

export function suggestedSlugs(row: Hint | undefined, popular: boolean): string[] | undefined {
  if (!row || row[2] !== Number(popular)) return;
  return row.slice(3).map((n) => CATEGORIES[n].slug);
}

// Bind the asset to both its exact bytes and the ordered local catalog. Never trust
// an asset from another site, an interrupted deployment or a stale cache entry.
export async function hintDigest(items: { id: string }[], text: string): Promise<string> {
  const input = JSON.stringify(items.map((it) => it.id)) + "\n" + text;
  return sha256Hex(input);
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function decodeHints(items: { id: string }[], text: string, digest: string): Promise<CatalogHints | null> {
  try {
    if ((await hintDigest(items, text)) !== digest) return null;
    const rows = JSON.parse(text);
    if (!Array.isArray(rows) || rows.length !== items.length) return null;
    const hints: CatalogHints = new Map();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row === null) continue;
      if (!Array.isArray(row) || row.length < 4 || !row.every(Number.isInteger) ||
          row[0] < -1 || row[0] >= BUCKETS || row[1] < -1 || row[1] >= BUCKETS ||
          (row[2] !== 0 && row[2] !== 1) || row.slice(3).some((n) => !CATEGORIES[n])) return null;
      hints.set(items[i].id, row as Hint);
    }
    return hints;
  } catch {
    return null;
  }
}
