import { test } from "node:test";
import assert from "node:assert/strict";
import { breakdownSql, topPerSource } from "./traffic-referrers.mjs";

test("breakdownSql validates input and is read-only", () => {
  assert.throws(() => breakdownSql("ua", "2026-11-20", "2026-12-03"));
  assert.throws(() => breakdownSql("path", "x", "2026-12-03"));
  const sql = breakdownSql("refhost", "2026-11-20", "2026-12-03");
  assert.match(sql, /^with f as \(select/);
  assert.doesNotMatch(sql, /\b(insert|update|delete|drop)\b/i);
});

test("topPerSource keeps first N per source in order", () => {
  const rows = [
    { src: "other", k: "a", v: 5 },
    { src: "other", k: "b", v: 3 },
    { src: "other", k: "c", v: 1 },
    { src: "google", k: "/", v: 9 },
  ];
  assert.deepEqual(topPerSource(rows, 2), { other: [["a", 5], ["b", 3]], google: [["/", 9]] });
});
