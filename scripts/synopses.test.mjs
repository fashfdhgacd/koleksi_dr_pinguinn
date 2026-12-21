import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  SHARD_COUNT,
  synopsisShardName,
  synopsisText,
} from "../src/lib/synopses/synopsis-store.ts";
import { informative, syncShards } from "./generate-synopses.mjs";

test("FNV-1a modulo 256 and locale fallback", () => {
  assert.equal(SHARD_COUNT, 256);
  assert.equal(synopsisShardName("hello"), "ab");
  assert.equal(synopsisShardName("foobar"), "68");
  assert.equal(synopsisText("lama", "en"), "");
  for (const language of ["id", "ms", "en"])
    assert.equal(
      synopsisText({ id: "teks", en: "text" }, language),
      language === "en" ? "text" : "teks",
    );
});

test("descriptive titles need no duration, generic and file titles are excluded", () => {
  for (const title of [
    "Koleksi Videy #123",
    "Bokep Videy Indo 421",
    "Film baru.mp4",
    "https://example.org/video",
  ])
    assert.equal(informative(title), false);
  assert.equal(informative("Perjalanan Menuju Bandung"), true);
});

test("incremental sync writes changed shards only and drops removed IDs", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "synopses-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pair = { id: "Cerita", en: "Story" };
  const rows = new Map([["hello", pair]]);
  assert.equal(syncShards(rows, dir), 256);
  assert.equal(syncShards(rows, dir), 0);
  rows.set("foobar", pair);
  assert.equal(syncShards(rows, dir, true), 1);
  assert.equal(syncShards(rows, dir), 1);
  rows.delete("hello");
  assert.equal(syncShards(rows, dir), 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "ab.json"))), {});
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "68.json"))), { foobar: pair });
});

test("static assets match the reader in both locales", () => {
  const dir = "public/synopses";
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  assert.deepEqual(
    files,
    Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, "0") + ".json"),
  );
  const seen = { id: new Set(), en: new Set() };
  for (const file of files) {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, file)));
    for (const [id, entry] of Object.entries(shard)) {
      assert.equal(synopsisShardName(id) + ".json", file);
      for (const lang of ["id", "en"]) {
        const text = synopsisText(entry, lang);
        const n = text.split(/\s+/u).length;
        assert.ok(
          lang === "id" ? n >= 80 && n <= 130 : n >= 70 && n <= 120,
          id + " " + lang + " " + n,
        );
        assert.ok(text.length <= 1200 && text.split(/\n\n/).length <= 2, id);
        assert.ok(!seen[lang].has(text), id);
        seen[lang].add(text);
      }
    }
  }
  assert.ok(seen.id.size > 0);
});
