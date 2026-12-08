import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("ads.txt authorizes TrafficStars publisher 350216 and has no duplicate lines", () => {
  const raw = readFileSync(new URL("../public/ads.txt", import.meta.url), "utf8");
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  assert.ok(
    lines.includes("tsyndicate.com, 350216, DIRECT"),
    "missing TrafficStars ads.txt line",
  );
  assert.equal(new Set(lines).size, lines.length, "duplicate ads.txt rows");
});
