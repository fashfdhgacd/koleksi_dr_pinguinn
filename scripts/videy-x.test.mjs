import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readXPost, screenXItems } from "../src/lib/videy-antrean/x-batch.js";
import { openXSeedPr } from "../src/lib/videy-antrean/x-seed-pr.ts";

const now = Date.parse("2026-12-29T00:00:00Z");
const post = "https://x.com/studio/status/9007199254740993123";
const at = new Date(now - 60000).toISOString();
const sample = { post, at, caption: "Senja https://providey.pages.dev/TestData1?source=abc" };
const one = { id: "TestData1", caption: "Senja\nhttps://videy.co/v/?id=TestData1", channel: "x/studio", at, post };

test("X keeps exact status and case, normalizes mirrors, removes query extras and deduplicates", () => {
  const input = { ...sample, caption: sample.caption + " https://cdn.videy.co/ABcd12342.mov https://vid-x.pages.dev/TestData1" };
  const { items } = readXPost(input, now);
  assert.deepEqual(items[0], one);
  assert.deepEqual(items.map((it) => it.id), ["TestData1", "ABcd12342"]);
  assert.deepEqual(screenXItems([...items, ...items, { ...one, extra: "ignored" }], now), items);
  assert.deepEqual(screenXItems([{ ...one, id: "OtherOne1" }, { ...one, channel: "x/other" }, undefined], now), []);
});

test("only public X status format, valid IDs, resolved links, and the last seven days", () => {
  const week = 7 * 86400000;
  for (const changes of [
    { post: "https://x.com.attacker.invalid/studio/status/10" }, { post: post + "?extra=1" }, { post: "https://x.com/messages/4" },
    { at: "invalid" }, { at: new Date(now + 1).toISOString() }, { at: new Date(now - week - 1).toISOString() },
    { caption: "https://videy.co/v/?id=TestData3" }, { caption: sample.caption + " https://t.co/short" },
    { caption: "https://unknown.invalid/?id=TestData1" }, { caption: "https://videy.co.fake.invalid/?id=TestData1" },
  ]) assert.equal(readXPost({ ...sample, ...changes }, now).items.length, 0);
  assert.equal(readXPost({ ...sample, at: new Date(now - week).toISOString() }, now).items.length, 1);
});

test("rejects own sites and risk signals in the full caption, handle and display name before writing", () => {
  for (const cue of ["videyy.icu", "www.videqsss.icu", "koleksidrpinguin.com", "anak sekolah", "underage", "teen", "bocil", "kelas smp", "leak"]) {
    assert.deepEqual(readXPost({ ...sample, caption: sample.caption + " " + "a".repeat(500) + " " + cue }, now).items, []);
    assert.deepEqual(readXPost({ ...sample, displayName: cue }, now).items, []);
  }
  assert.deepEqual(readXPost({ ...sample, post: post.replace("studio", "teen") }, now).items, []);
  const unsafe = { ...one, caption: one.caption + " anak sekolah" };
  assert.deepEqual(screenXItems([unsafe, one], now), []);
  assert.deepEqual(screenXItems([one, unsafe], now), []);
});

function mockRepo(t, denyPR = false) {
  const env = globalThis.__env__;
  globalThis.__env__ = { GH_TOKEN: "fixture" };
  t.after(() => { globalThis.__env__ = env; });
  const writes = [];
  const seed = { note: "keep", items: [{ id: "Existing1", channel: "old" }] };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "manual");
    assert.ok(url.startsWith("https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn/"));
    if (options.method === "GET") {
      if (url.endsWith("/commits/main?per_page=1")) return Response.json({ sha: "base", commit: { tree: { sha: "original" } } });
      assert.ok(url.endsWith("/contents/src/lib/videy-antrean/seed.json?ref=base"));
      return Response.json(seed);
    }
    assert.equal(options.method, "POST");
    writes.push({ endpoint: url.split("/").at(-1), body: JSON.parse(options.body) });
    if (url.endsWith("/pulls")) return denyPR ? new Response("", { status: 403 }) : Response.json({ number: 42 });
    return Response.json({ sha: "snapshot" });
  });
  return { writes, seed };
}

test("owner PR appends only new IDs, preserving the main tree and all seed metadata", async (t) => {
  const { writes, seed } = mockRepo(t);
  const result = await openXSeedPr([{ id: "existing1" }, one]);
  assert.equal(result.ok, true);
  assert.equal(result.count, 1);
  assert.ok(result.url.endsWith("/pull/42"));
  assert.deepEqual(writes.map((w) => w.endpoint), ["trees", "commits", "refs", "pulls"]);
  const [tree, commit, ref, pull] = writes.map((w) => w.body);
  assert.equal(tree.base_tree, "original");
  assert.deepEqual(tree.tree.map((e) => e.path), ["src/lib/videy-antrean/seed.json"]);
  assert.deepEqual(JSON.parse(tree.tree[0].content), { ...seed, items: [...seed.items, one] });
  assert.deepEqual(commit.parents, ["base"]);
  assert.match(ref.ref, /^refs\/heads\/videy-x-[0-9a-f]{24}$/);
  assert.equal(ref.ref, "refs/heads/" + pull.head);
  assert.equal(pull.base, "main");
});

test("no mutation for duplicates and no repeat push if the PR permission is missing", async (t) => {
  const { writes } = mockRepo(t, true);
  assert.deepEqual(await openXSeedPr([{ id: "existing1" }]), { ok: true, count: 0 });
  assert.equal(writes.length, 0);
  const result = await openXSeedPr([one]);
  assert.equal(result.ok, false);
  assert.match(result.url, /\/compare\/main\.\.\.videy-x-/);
  assert.equal(writes.length, 4);
});

test("seed-only run checks the delta through bot-filter, live check and ingest, reporting the real queue count", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "videy-x-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const prev = join(dir, "before.json");
  const mock = join(dir, "mock.mjs");
  const report = join(dir, "stats.json");
  writeFileSync(prev, JSON.stringify({ items: [{ id: "existing1" }] }));
  // Intercept all disk seed reads and network calls in an isolated subprocess. No live posts or media.
  writeFileSync(mock, [
    'import fs from "node:fs";',
    'import assert from "node:assert/strict";',
    'const original = fs.readFileSync;',
    'const rows = ' + JSON.stringify([{ id: "Existing1" }, one, one, { ...one, id: "TestData2" }]) + ';',
    'fs.readFileSync = (file, ...args) => String(file).endsWith("/seed.json") ? JSON.stringify({ items: rows }) : original(file, ...args);',
    'const calls = [];',
    'globalThis.fetch = async (url, options) => {',
    '  if (url.startsWith("https://cdn.videy.co/TestData1.mp4?")) { calls.push("live"); return new Response(null, {status:206,headers:{"Content-Type":"video/mp4"}}); }',
    '  const b = JSON.parse(options.body); calls.push(b.action);',
    '  if (b.action === "bot-state") return Response.json({ok:true,allowance:{allowed:10},pendingIds:["ignored"],deadIds:["ignored"]});',
    '  if (b.action === "bot-filter") { assert.deepEqual(b.items.map(i=>i.id),["TestData1","TestData2"]); return Response.json({ok:true,unknown:["TestData1"],site:1}); }',
    '  assert.equal(b.action,"bot-ingest"); assert.deepEqual(b.items.map(i=>i.id),["TestData1"]);',
    '  return Response.json({ok:true,queued:0,skipped:1});',
    '};',
    'process.on("exit", () => assert.deepEqual(calls, ["bot-state","bot-filter","live","bot-ingest"]));',
  ].join("\n"));
  const run = spawnSync(process.execPath, ["--import", mock, "scripts/videy-collector.mjs"], {
    encoding: "utf8", timeout: 15000, env: { VIDEY_SEED_BEFORE: prev, GITHUB_TOKEN: "fixture", COLLECTOR_REPORT: report },
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const { stats } = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(stats.checked, 1);
  assert.equal(stats.queued, 0);
});

test("extension collects only on the activated search tab and forgets a risky repost", async (t) => {
  const { runInNewContext } = await import("node:vm");
  let receive, scan, session, doc, detach;
  let state = {};
  const tab = { id: 7, url: "https://x.com/search?q=demo" };
  const runtime = { id: "fixture", getURL: (name) => "chrome-extension://fixture/" + name };
  const popup = { id: runtime.id, url: runtime.getURL("popup.html") };
  const sender = { id: runtime.id, tab, frameId: 0, url: tab.url };
  const send = (msg, from = popup) => new Promise((resolve) => receive(msg, from, resolve));
  let saved;
  const chrome = {
    runtime: { ...runtime, onMessage: { addListener(fn) { receive = fn; } } },
    storage: { session: { get: async () => structuredClone(state), set: async (update) => { state = structuredClone(update); } } },
    action: { setBadgeText: async () => {} },
    tabs: { query: async () => [tab], onRemoved: { addListener() {} }, sendMessage: async (_, msg) => detach(msg) },
    scripting: { executeScript: async ({ func, args }) => {
      session = args[0];
      const page = {
        location: { href: tab.url }, URL, setTimeout, clearTimeout, clearInterval() {},
        window: { addEventListener() {}, removeEventListener() {} },
        setInterval(fn) { scan = fn; }, MutationObserver: class { observe() {} disconnect() {} },
        document: { querySelectorAll: () => doc },
        chrome: { runtime: { ...runtime, onMessage: { addListener(fn) { detach = fn; }, removeListener() {} },
          sendMessage(msg) { return saved = send(msg, sender); } } },
      };
      // chrome.scripting copies the function, not its closure.
      runInNewContext("(" + func.toString() + ")", page)(session);
    } },
  };
  function article(title, text, skip = false) {
    const link = { title, dataset: {}, textContent: "t.co/short", getAttribute: () => "https://t.co/short", replaceWith(url) { body.textContent += url; } };
    const body = { textContent: text, getClientRects: () => [1], cloneNode: () => body, querySelectorAll: (tag) => tag === "a" ? [link] : [] };
    const time = { dateTime: new Date(Date.now() - 60000).toISOString(), closest: () => ({ href: post }) };
    return { querySelectorAll: (q) => q.includes("time") ? [time] : [body], querySelector: (q) => q.includes("User-Name") ? { textContent: "studio" } : skip };
  }
  const old = globalThis.chrome;
  globalThis.chrome = chrome;
  t.after(() => { globalThis.chrome = old; });
  await import("../extensions/videy-x/worker.js");
  doc = [
    article("https://videy.co/v/?id=TestData1", "Senja"),
    article("https://videy.co/v/?id=TestData1", "Senja"),
    article("https://videy.co/v/?id=TestData2", "Dilindungi", true),
    article("", "Tanpa tujuan"),
  ];
  await send({ action: "start" });
  await saved;
  assert.deepEqual(state.items.map((it) => it.id), ["TestData1"]);
  await send({ action: "posts", id: session.id, posts: [] }, { ...sender, tab: { id: 8 } });
  assert.equal(state.active.tab, tab.id);
  doc = [article("https://videy.co/v/?id=TestData1", "anak sekolah")];
  scan();
  await saved;
  assert.equal(state.items.length, 0);
  assert.equal(JSON.stringify(state).includes("sekolah"), false);
  await send({ action: "stop" });
  assert.equal(state.active, null);
  await send({ action: "clear" });
  tab.url = "https://x.com/messages";
  assert.ok((await send({ action: "start" })).error);
  assert.equal(state.active, null);
});
