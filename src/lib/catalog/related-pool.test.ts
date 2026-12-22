import { it } from "node:test";
import assert from "node:assert/strict";
import { cachedPartition, samplePrefix } from "./related-pool.ts";

it("partitions once per category array and forgets removed members on rebuild", () => {
  let calls = 0;
  const split = cachedPartition<number>((n) => {
    calls++;
    return n % 2 === 0;
  });
  const items = Object.freeze([2, 1, 4, 3]);
  const first = split(items);
  assert.deepEqual(first, [[2, 4], [1, 3]]);
  assert.equal(split(items), first);
  assert.equal(calls, 4);
  assert.deepEqual(split(items.slice(1)), [[4], [1, 3]]);
});

it("matches a copied shuffle, including repeated swaps, self picks and exclusions", () => {
  const items = Object.freeze(Array.from({ length: 31 }, (_, i) => ({ id: String(i) })));
  for (let seed = 0; seed < 50; seed++) {
    const draws = items.map((_, i) => ((seed * 17 + i * 13) % 50) / 50);
    const pool = items.slice();
    for (let i = 0; i < pool.length; i++) {
      const j = i + Math.floor(draws[i]! * (pool.length - i));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    for (const n of [0, 1, 6, 12, 40]) {
      let i = 0;
      const skip = pool[0]!.id;
      assert.deepEqual(samplePrefix(items, () => draws[i++]!, n, skip), pool.slice(1, n + 1));
    }
  }
});
