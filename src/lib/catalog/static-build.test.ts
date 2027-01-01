import { test } from "node:test";
import assert from "node:assert/strict";
import { pickStable, stableCount } from "./static-build.ts";

const flag = globalThis as { __KDP_STATIC_BUILD__?: boolean };
const mk = (n: number, p = "v") => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}` }));

test("stableCount is exact outside the static build", () => {
  flag.__KDP_STATIC_BUILD__ = false;
  assert.equal(stableCount(1749), 1749);
});

test("stableCount rounds down to visible steps in the static build", () => {
  flag.__KDP_STATIC_BUILD__ = true;
  assert.deepEqual([0, 7, 57, 99, 150, 999, 1749, 23456, 987654].map((n) => stableCount(n)), [0, 7, 50, 90, 100, 900, 1700, 23000, 980000]);
  assert.equal(stableCount(null), null);
  flag.__KDP_STATIC_BUILD__ = false;
});

test("pickStable is deterministic, excludes the id and returns k distinct items", () => {
  const arr = mk(5000);
  const a = pickStable(arr, 42, 12, "v7");
  const b = pickStable([...arr], 42, 12, "v7");
  assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id));
  assert.equal(new Set(a.map((x) => x.id)).size, 12);
  assert.ok(!a.some((x) => x.id === "v7"));
  assert.notDeepEqual(pickStable(arr, 43, 12).map((x) => x.id), a.map((x) => x.id));
});

test("adding 20 new videos changes only a few of 2,000 related lists", () => {
  const arr = mk(5000);
  const grown = [...mk(20, "new"), ...arr];
  let changed = 0;
  for (let seed = 0; seed < 2000; seed++) {
    const a = pickStable(arr, seed, 12).map((x) => x.id).join();
    const b = pickStable(grown, seed, 12).map((x) => x.id).join();
    if (a !== b) changed++;
  }
  // Expected about 2000 * (1 - (5000/5020)^12) = ~95 (under 5%); a shuffle would change all 2,000.
  assert.ok(changed < 160, `changed ${changed}`);
});
