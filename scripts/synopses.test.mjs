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
import {
  HUMAN_SYNOPSIS_TEMPLATES,
  eligibleSynopsisTemplates,
  humanSynopsis,
  synopsisCategoryLabel,
  synopsisTemplateIndex,
} from "../src/lib/synopses/human-synopsis.ts";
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
  assert.equal(synopsisText({ id: "teks", ms: "teks ms", en: "text" }, "ms"), "teks ms");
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

test("template eligibility follows the duration/date filter rules", () => {
  assert.deepEqual(eligibleSynopsisTemplates(true, true), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(eligibleSynopsisTemplates(true, false), [0, 1, 3, 4]);
  assert.deepEqual(eligibleSynopsisTemplates(false, true), [3, 4, 5]);
  assert.deepEqual(eligibleSynopsisTemplates(false, false), [3, 4]);
});

test("human synopsis is deterministic, 1-paragraph (>=40 words), varied, safe, and never leaves placeholders", () => {
  const base = { title: "Judul Contoh", category: "Jav" };
  const cases = [
    { duration: 790, date: "2026-10-20T00:00:00Z" },
    { duration: 790, date: null },
    { duration: null, date: "2026-10-20T00:00:00Z" },
    { duration: null, date: null },
  ];
  const unique = { id: new Set(), ms: new Set(), en: new Set() };
  for (let n = 0; n < 120; n++) {
    const id = "vid" + n;
    for (const c of cases) {
      for (const lang of ["id", "ms", "en"]) {
        const text = humanSynopsis({ id, ...base, ...c }, lang);
        assert.equal(text, humanSynopsis({ id, ...base, ...c }, lang));
        assert.doesNotMatch(text, /\{(?:title|category|duration|date)\}/);
        assert.doesNotMatch(text, /cari\/|href=|</);
        const words = text.split(/\s+/).filter(Boolean).length;
        assert.ok(words >= 40, `expected >=40 words for ${id}/${lang}, got ${words}: ${text}`);
        assert.ok(text.includes(base.title), text);
        assert.ok(text.includes(base.category), text);
        if (c.duration && c.date) unique[lang].add(text);
      }
    }
  }
  for (const lang of ["id", "ms", "en"]) assert.ok(unique[lang].size >= 25, `expected variety for ${lang}, got ${unique[lang].size}`);
  for (const lang of ["id", "ms", "en"]) {
    const safe = humanSynopsis({ id: "safe1", title: "Klip Baru Andini Permata Malam", category: "Amatir", duration: 300 }, lang);
    assert.doesNotMatch(safe, /andini[\W_]*permata/i);
  }
  assert.equal(humanSynopsis({ id: "x", title: "", category: "Jav" }, "id"), "");
  assert.equal(synopsisCategoryLabel("drpinguin videy"), "Videy");
  assert.equal(synopsisCategoryLabel("Koleksi Dr. Pinguin Bokep"), "Indo");
  assert.equal(synopsisCategoryLabel("Jilbab"), "Jilbab");
});

test("static assets hold the human templates in all three languages", () => {
  const dir = "public/synopses";
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  assert.deepEqual(
    files,
    Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, "0") + ".json"),
  );
  let count = 0;
  const robotic =
    /Di antara pilihan video|Koleksi Dr\.? Pinguin (?:menempatkan|files)|Dalam koleksi [^.]*, rekaman ini dikenal|Versi yang tersedia di halaman tonton|The version available here comes from|Waktu putar yang tercatat|cari\//i;
  for (const file of files) {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, file)));
    for (const [id, entry] of Object.entries(shard)) {
      assert.equal(synopsisShardName(id) + ".json", file);
      assert.equal(typeof entry, "object");
      for (const lang of ["id", "ms", "en"]) {
        const text = synopsisText(entry, lang);
        assert.ok(text.length > 20 && text.length <= 900, id + " " + lang);
        assert.ok(!robotic.test(text), id + " " + lang + " " + text);
        assert.doesNotMatch(text, /\{(?:title|category|duration|date)\}/);
        assert.doesNotMatch(text, /andini[\W_]*permata/i, id + " " + lang);
      }
      count++;
    }
  }
  assert.ok(count > 8000, "count " + count);
});
