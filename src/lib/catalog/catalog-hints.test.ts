import { it } from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES } from "./categories.ts";
import { decodeHints, hintDigest, mergeBuckets, possibleCopies, suggestedSlugs, type CatalogHints } from "./catalog-hints.ts";
import { mergeServers } from "./multi-server.ts";

const a = { id: "a", title: "Sunrise on the northern coast", duration: 180 };
const b = { id: "b", title: "Into the distant mountains", duration: 180 };
const c = { id: "c", title: "Summer rain in the city", duration: 180 };

it("pins rows to exact content and ordered IDs and falls back on stale or invalid input", async () => {
  const items = [a, b];
  const text = JSON.stringify([[...mergeBuckets(a), 1, 2, 0], null]);
  const digest = await hintDigest(items, text);
  const hints = await decodeHints(items, text, digest);
  assert.ok(hints);
  assert.equal(hints.size, 1);
  assert.deepEqual(suggestedSlugs(hints.get("a"), true), [CATEGORIES[2].slug, CATEGORIES[0].slug]);
  assert.equal(suggestedSlugs(hints.get("a"), false), undefined);
  assert.equal(suggestedSlugs(hints.get("b"), true), undefined);
  assert.equal(await decodeHints([b, a], text, digest), null);
  assert.equal(await decodeHints(items, text + " ", digest), null);
  for (const bad of ["{", "[]", "[null,{}]", "[null,[0,1,0,9999]]", "[[0,1,2,3],null]"]) {
    assert.equal(await decodeHints(items, bad, await hintDigest(items, bad)), null);
  }
});

it("retains live matches with an unchanged row, drops singletons and never adds hidden rows", () => {
  const hints: CatalogHints = new Map([[a.id, [...mergeBuckets(a), 0, 0]], [c.id, [...mergeBuckets(c), 0, 0]]]);
  const edited = { ...b, title: a.title };
  assert.deepEqual(possibleCopies([c, a, b], hints), []);
  assert.deepEqual(possibleCopies([edited, c], hints), []);
  const items = [edited, c, a];
  const candidates = possibleCopies(items, hints);
  assert.deepEqual(candidates, [edited, a]);
  assert.equal(mergeServers(items).groups.length, 1);
  assert.deepEqual(mergeServers(candidates).groups, mergeServers(items).groups);
});

it("checks either alias, saturates duplicate counts and lets the exact merger reject collisions", () => {
  const hints: CatalogHints = new Map([["a", [0, 7, 0, 0]], ["b", [12, 7, 0, 0]], ["c", [-1, -1, 0, 0]]]);
  const candidates = possibleCopies([a, b, c], hints);
  assert.deepEqual(candidates, [a, b]);
  assert.deepEqual(mergeServers(candidates).groups, []);
  assert.equal(possibleCopies(Array(256).fill(a), hints).length, 256);
});
