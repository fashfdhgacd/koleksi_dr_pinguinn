import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeWatched, pageButtons, pageWatched, popOutcomes, watchId, type WatchedList } from "./owner-videos.ts";

test("watchId keeps only /watch/<id> paths", () => {
  assert.equal(watchId("/watch/abc"), "abc");
  assert.equal(watchId("/watch/abc/"), "abc");
  assert.equal(watchId("/watch/a%20b?x=1"), "a b");
  assert.equal(watchId("/kategori/bokep"), "");
  assert.equal(watchId("/watch/"), "");
});

test("mergeWatched joins views and popunders by video id", () => {
  const rows = mergeWatched(
    [
      { path: "/watch/a", views: 5, uniq: 3 },
      { path: "/watch/a/", views: 1, uniq: 1 },
      { path: "/watch/b", views: 9, uniq: 2 },
      { path: "/", views: 100, uniq: 50 },
    ],
    [
      { id: "a", n: 2 },
      { id: "c", n: 1 },
      { id: "b", n: 0 },
    ],
  );
  assert.deepEqual(
    rows.map((r) => [r.id, r.views, r.uniq, r.pops]),
    [
      ["b", 9, 2, 0],
      ["a", 6, 4, 2],
      ["c", 0, 0, 1],
    ],
  );
});

test("mergeWatched splits popunders per video: TrafficStars = opened - ExoClick fallback, plus both-failed", () => {
  const rows = mergeWatched(
    [{ path: "/watch/a", views: 5, uniq: 3 }],
    [
      { id: "a", n: 4, exo: 1, fail: 2 },
      { id: "w", n: 3, exo: 1, wynq: 1, hta: 0, fail: 1 },
      { id: "old", n: 3 }, // old rows have no pop_x / pop_f: all TrafficStars
      { id: "onlyfail", n: 0, fail: 1 }, // a video where every tap failed still shows up
    ],
  );
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual([by.a.pops, by.a.popsExo, by.a.popsFail], [4, 1, 2]);
  assert.deepEqual(popOutcomes(by.a.pops, by.a.popsExo, by.a.popsFail), { ts: 3, exo: 1, wynq: 0, hta: 0, fail: 2 });
  assert.deepEqual(popOutcomes(by.w.pops, by.w.popsExo, by.w.popsFail, by.w.popsWynq), { ts: 1, exo: 1, wynq: 1, hta: 0, fail: 1 });
  assert.deepEqual(popOutcomes(by.old.pops, by.old.popsExo, by.old.popsFail), { ts: 3, exo: 0, wynq: 0, hta: 0, fail: 0 });
  assert.deepEqual(popOutcomes(by.onlyfail.pops, by.onlyfail.popsExo, by.onlyfail.popsFail), { ts: 0, exo: 0, wynq: 0, hta: 0, fail: 1 });
});

test("popOutcomes never goes negative and tolerates missing fields", () => {
  assert.deepEqual(popOutcomes(2, 5, 0), { ts: 0, exo: 2, wynq: 0, hta: 0, fail: 0 });
  assert.deepEqual(popOutcomes(3, 2, 0, 5), { ts: 0, exo: 2, wynq: 1, hta: 0, fail: 0 });
  assert.deepEqual(popOutcomes(7, undefined as unknown as number, undefined as unknown as number), { ts: 7, exo: 0, wynq: 0, hta: 0, fail: 0 });
});

function list(n: number): WatchedList {
  return {
    period: "today",
    rows: Array.from({ length: n }, (_, i) => ({
      id: `v${i}`,
      title: i === 3 ? "Ntr di Tempat Kerja Episode 1" : `Video ${i}`,
      thumb: "",
      cat: "",
      server: "",
      up: 1000 + i,
      views: n - i,
      uniq: 1,
      pops: i % 3,
      popsExo: 0,
      popsWynq: 0,
      popsHta: 0,
      popsFail: 0,
    })),
    totals: { views: 0, prevViews: 0, pops: { videy: 0, other: 0, prevVidey: 0, prevOther: 0, exo: 0, prevExo: 0, wynq: 0, prevWynq: 0, hta: 0, prevHta: 0, fail: 0, prevFail: 0, tap: 0, prevTap: 0, revisit: 0, prevRevisit: 0 } },
    updatedAt: "",
  };
}

test("pageWatched: default most watched, 10 per page, search and sort", () => {
  const l = list(25);
  const p1 = pageWatched(l, {});
  assert.equal(p1.pages, 3);
  assert.equal(p1.total, 25);
  assert.equal(p1.rows.length, 10);
  assert.equal(p1.rows[0].id, "v0");
  const p3 = pageWatched(l, { page: 99 });
  assert.equal(p3.page, 3);
  assert.equal(p3.rows.length, 5);
  const s = pageWatched(l, { q: "tempat KERJA" });
  assert.equal(s.total, 1);
  assert.equal(s.totalAll, 25);
  assert.equal(s.rows[0].id, "v3");
  assert.equal(pageWatched(l, { sort: "upload", dir: "desc" }).rows[0].id, "v24");
  assert.equal(pageWatched(l, { sort: "views", dir: "asc" }).rows[0].id, "v24");
  assert.equal(pageWatched(l, { sort: "pop" }).rows[0].pops, 2);
});

test("pageButtons shows first, last and around the current page", () => {
  assert.deepEqual(pageButtons(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageButtons(10, 20), [1, 2, 0, 9, 10, 11, 0, 19, 20]);
  assert.deepEqual(pageButtons(1, 20), [1, 2, 0, 19, 20]);
});

test("mergeWatched clamps per video: a brand count can never exceed what was opened, TrafficStars never negative", () => {
  // Dec 11-12 2026 (PR #372 retries): pop_x / pop_w were logged without their pop_n.
  const rows = mergeWatched([], [
    { id: "legacy1", n: 1, exo: 1, wynq: 1 },
    { id: "legacy2", n: 2, exo: 0, wynq: 5 },
    { id: "legacy3", n: 3, exo: 9, wynq: 9 },
    { id: "fine", n: 5, exo: 1, wynq: 2 },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    const o = popOutcomes(r.pops, r.popsExo, r.popsFail, r.popsWynq);
    assert.ok(o.ts >= 0 && r.popsExo + r.popsWynq <= r.pops, r.id);
    assert.equal(o.ts + o.exo + o.wynq, r.pops, r.id + " outcomes add up to opened");
  }
  assert.deepEqual([by.legacy1.popsExo, by.legacy1.popsWynq], [1, 0]);
  assert.deepEqual([by.legacy2.popsExo, by.legacy2.popsWynq], [0, 2]);
  assert.deepEqual([by.legacy3.popsExo, by.legacy3.popsWynq], [3, 0]);
  assert.deepEqual(popOutcomes(by.fine.pops, by.fine.popsExo, 0, by.fine.popsWynq), { ts: 2, exo: 1, wynq: 2, hta: 0, fail: 0 });
});

test("popunder SQL clamps per video (day, id) before summing", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  const sql = read("./pop-sql.ts");
  assert.ok(sql.includes("sum(min(exo, n)) as exo"));
  assert.ok(sql.includes("sum(min(wynq, max(0, n - min(exo, n)))) as wynq"));
  assert.ok(sql.includes("group by day, id"), "one row per video and day (host must not split a video)");
  assert.ok(read("./stats14-d1.ts").includes("(${POP_PER_VIDEO}) group by day, host"), "readPopDays groups per video first");
  assert.ok(read("../routes/api/owner-videos.ts").includes("(${POP_PER_VIDEO}) group by id"), "/pemilik per-video list groups per video first");
});

test("HilltopAds: TrafficStars = opened - ExoClick - Wynq - HilltopAds, clamped >= 0; old rows unchanged", () => {
  const rows = mergeWatched([], [
    { id: "h1", n: 6, exo: 2, hta: 1 },
    { id: "h2", n: 3, exo: 1, wynq: 1, hta: 4 },
    { id: "h3", n: 2, hta: 5 },
    { id: "old", n: 3 },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(popOutcomes(by.h1.pops, by.h1.popsExo, by.h1.popsFail, by.h1.popsWynq, by.h1.popsHta), { ts: 3, exo: 2, wynq: 0, hta: 1, fail: 0 });
  assert.deepEqual(popOutcomes(by.h2.pops, by.h2.popsExo, by.h2.popsFail, by.h2.popsWynq, by.h2.popsHta), { ts: 0, exo: 1, wynq: 1, hta: 1, fail: 0 });
  assert.deepEqual(popOutcomes(by.h3.pops, by.h3.popsExo, by.h3.popsFail, by.h3.popsWynq, by.h3.popsHta), { ts: 0, exo: 0, wynq: 0, hta: 2, fail: 0 });
  assert.deepEqual(popOutcomes(by.old.pops, by.old.popsExo, by.old.popsFail, by.old.popsWynq, by.old.popsHta), { ts: 3, exo: 0, wynq: 0, hta: 0, fail: 0 });
  assert.deepEqual(popOutcomes(4, 1, 0, 0, undefined as unknown as number), { ts: 3, exo: 1, wynq: 0, hta: 0, fail: 0 });
});

test("popunder SQL counts pop_h1..h6 as HilltopAds and clamps it per video", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { POP_CLAMPED_SUMS, POP_PER_VIDEO } = await import("./pop-sql.ts");
  const d = new DatabaseSync(":memory:");
  d.exec("create table player_errors (day text not null, host text not null, id text not null, event text not null, n integer not null default 0, primary key (day, id, event))");
  const ins = d.prepare("insert into player_errors (day, host, id, event, n) values (?, ?, ?, ?, ?)");
  for (const r of [
    ["2026-12-27", "Videy", "v1", "pop_n1", 5],
    ["2026-12-27", "IndoAV", "v1", "pop_x1", 2],
    ["2026-12-27", "Videy", "v1", "pop_h1", 1],
    ["2026-12-27", "Videy", "v1", "pop_h2", 1],
    ["2026-12-27", "IndoAV", "v2", "pop_n1", 2],
    ["2026-12-27", "IndoAV", "v2", "pop_h1", 7],
  ] as [string, string, string, string, number][]) ins.run(...r);
  const rows = d.prepare(`select id, ${POP_CLAMPED_SUMS} from (${POP_PER_VIDEO}) group by id order by id`).all("2026-12-27", "2026-12-27") as { id: string; n: number; exo: number; hta: number }[];
  assert.deepEqual(rows.map((r) => [r.id, r.n, r.exo, r.hta, r.n - r.exo - r.hta]), [["v1", 5, 2, 2, 1], ["v2", 2, 0, 2, 0]]);
});
