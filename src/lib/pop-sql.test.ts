import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { POP_CLAMPED_SUMS, POP_PER_VIDEO } from "./pop-sql.ts";

function db(rows: [string, string, string, string, number][]): DatabaseSync {
  const d = new DatabaseSync(":memory:");
  d.exec("create table player_errors (day text not null, host text not null, id text not null, event text not null, n integer not null default 0, primary key (day, id, event))");
  const ins = d.prepare("insert into player_errors (day, host, id, event, n) values (?, ?, ?, ?, ?)");
  for (const r of rows) ins.run(...r);
  return d;
}

const byHost = (d: DatabaseSync) =>
  d
    .prepare(`select host, ${POP_CLAMPED_SUMS} from (${POP_PER_VIDEO}) group by host order by host`)
    .all("2026-12-12", "2026-12-12") as { host: string; n: number; exo: number; wynq: number }[];
const byId = (d: DatabaseSync) =>
  d
    .prepare(`select id, ${POP_CLAMPED_SUMS} from (${POP_PER_VIDEO}) group by id order by id`)
    .all("2026-12-12", "2026-12-12") as { id: string; n: number; exo: number }[];

test("a multi-server video whose pop_n1 and pop_x1 rows carry different hosts keeps its ExoClick count", () => {
  // Real D1 shape, Dec 12 2026: pop_n1 last written by a "Lainnya" visitor, pop_x1 by an IndoAV visitor.
  const d = db([
    ["2026-12-12", "Lainnya", "v1", "pop_n1", 31],
    ["2026-12-12", "IndoAV", "v1", "pop_x1", 7],
    ["2026-12-12", "IndoAV", "v2", "pop_n1", 11],
    ["2026-12-12", "Lainnya", "v2", "pop_x1", 6],
  ]);
  const hosts = byHost(d);
  assert.equal(hosts.reduce((s, r) => s + r.n, 0), 42);
  assert.equal(hosts.reduce((s, r) => s + r.exo, 0), 13);
  assert.deepEqual(byId(d).map((r) => [r.id, r.n, r.exo]), [["v1", 31, 7], ["v2", 11, 6]]);
});

test("per-video clamp still caps a brand count that has no opened tab behind it", () => {
  const d = db([
    ["2026-12-12", "IndoAV", "v1", "pop_n1", 3],
    ["2026-12-12", "IndoAV", "v1", "pop_x1", 5],
    ["2026-12-12", "IndoAV", "v2", "pop_x1", 4],
  ]);
  assert.deepEqual(byId(d).map((r) => [r.id, r.n, r.exo]), [["v1", 3, 3], ["v2", 0, 0]]);
});

test("a Videy video stays on the Videy host with ExoClick as first brand", () => {
  const d = db([
    ["2026-12-12", "Videy", "y1", "pop_n1", 10],
    ["2026-12-12", "Videy", "y1", "pop_x1", 9],
    ["2026-12-12", "Videy", "y1", "pop_n2", 4],
    ["2026-12-12", "Videy", "y1", "pop_x2", 4],
    ["2026-12-12", "Videy", "y1", "tap_e", 10],
    ["2026-12-12", "Videy", "y1", "pop_f1", 1],
  ]);
  assert.deepEqual(byHost(d).map((r) => [r.host, r.n, r.exo]), [["Videy", 14, 13]]);
});
