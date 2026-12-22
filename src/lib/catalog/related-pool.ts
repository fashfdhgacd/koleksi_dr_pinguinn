/** Category arrays are replaced on catalog rebuild. Keep only the partition,
 * never the per-video selection, and let obsolete arrays be garbage collected. */
export function cachedPartition<T>(matches: (item: T) => boolean) {
  const memo = new WeakMap<readonly T[], [T[], T[]]>();
  return (items: readonly T[]): [T[], T[]] => {
    const hit = memo.get(items);
    if (hit) return hit;
    const pools: [T[], T[]] = [[], []];
    for (const item of items) pools[matches(item) ? 0 : 1].push(item);
    memo.set(items, pools);
    return pools;
  };
}

/** Partial Fisher-Yates. Only displaced items at future positions are needed.
 * Draw even for excluded IDs to preserve the original seeded order. */
export function samplePrefix<T extends { id: string }>(
  items: readonly T[], random: () => number, limit: number, excludeId: string,
): T[] {
  const out: T[] = [];
  const moved = new Map<number, T>();
  for (let i = 0; i < items.length && out.length < limit; i++) {
    const j = i + Math.floor(random() * (items.length - i));
    const pick = moved.get(j) ?? items[j]!;
    if (j !== i) moved.set(j, moved.get(i) ?? items[i]!);
    moved.delete(i);
    if (pick.id !== excludeId) out.push(pick);
  }
  return out;
}
