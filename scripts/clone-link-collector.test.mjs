import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { zipSync } from "fflate";
import { collectCloneLinks } from "./clone-link-collector.mjs";
import { CLONE_FINDINGS_NAME, normalizeCloneCandidate } from "../src/lib/bot/clone-link.ts";
import { readCloneArtifact, recentCloneArtifacts } from "../src/lib/clone-link-artifact.ts";

test("collects allowlisted video hosts from public posts and dedupes mirrors", async () => {
  const { items, sources } = await collectCloneLinks(async (input, options) => {
    const url = new URL(input);
    assert.equal(url.hostname, "api.bsky.app");
    assert.equal(options.headers.authorization, undefined);
    if (url.searchParams.get("q") === "vidara.to") {
      return Response.json({ posts: [{
        uri: "at://did:plc:testfixture/app.bsky.feed.post/oldpost",
        record: {
          text: "Contoh https://doodstream.com/d/Fixture123\nhttps://vidara.to/v/FixtureVid1?ref=tracking\nhttps://videy.co/v/?id=Fixture01",
          createdAt: "2026-12-12T00:30:00Z",
        },
      }, {
        uri: "at://did:plc:testfixture/app.bsky.feed.post/blockedpost",
        record: { text: "Ｓｉｓｗｉ ＳＭＡ https://vidara.to/e/Blocked123" },
      }] });
    }
    if (url.searchParams.get("q") === "doodstream.com") return new Response(null, { status: 403 });
    return Response.json({ posts: [{
      uri: "at://did:plc:testfixture/app.bsky.feed.post/post123",
      record: {
        text: "Tayangan percobaan",
        createdAt: "2026-12-13T00:30:00Z",
        facets: [{ features: [{ uri: "https://bysejikuar.com/d/FixtureBy1" }] }],
        embed: { external: { uri: "https://playmogo.com/e/Fixture123" } },
      },
    }] });
  });
  assert.deepEqual(items.map((item) => item.key), ["byse:fixtureby1", "dood:fixture123", "vidara:fixturevid1"]);
  assert.equal(items[1].url, "https://playmogo.com/e/Fixture123");
  assert.equal(items[2].url, "https://vidara.to/v/FixtureVid1");
  assert.equal(items[2].sourceUrl, "https://bsky.app/profile/did:plc:testfixture/post/oldpost");
  assert.ok(sources.some(({ error }) => error === "HTTP 403"));
});

test("only candidates with an HTTPS source and supported clone host enter the queue", () => {
  const base = { url: "https://dood.to/e/Fixture123", sourceUrl: "https://bsky.app/profile/example.test/post/one", title: "Contoh video" };
  assert.equal(normalizeCloneCandidate(base)?.key, "dood:fixture123");
  for (const change of [
    { url: "https://example.test/e/Fixture123" },
    { url: "https://lplaygo.com/e/Fixture123" },
    { url: "https://user:pass@dood.to/e/Fixture123" },
    { sourceUrl: "javascript:alert(1)" },
    { title: "Hidden cam" },
  ]) assert.equal(normalizeCloneCandidate({ ...base, ...change }), null);
});

test("imports only Clone Link artifacts from successful main runs and keeps the token on GitHub", async () => {
  const workflow = {
    path: ".github/workflows/clone-link-collector.yml",
    head_branch: "main",
    conclusion: "success",
    event: "workflow_dispatch",
  };
  const item = { url: "https://byse.sx/v/Fixture1", title: "Contoh video", sourceUrl: "https://bsky.app/profile/example.test/post/one" };
  const zip = zipSync({ [`${CLONE_FINDINGS_NAME}.json`]: new TextEncoder().encode(JSON.stringify([item])) });
  const meta = {
    id: 10,
    name: CLONE_FINDINGS_NAME,
    size_in_bytes: zip.byteLength,
    expired: false,
    workflow_run: { id: 100, repository_id: 1370567285, head_repository_id: 1370567285, head_branch: "main" },
  };
  const signedUrl = "https://storage.example.test/clone-link.zip";
  const requested = [];
  async function fakeFetch(input, options) {
    const url = new URL(input);
    requested.push(url.pathname);
    if (url.href === signedUrl) {
      assert.equal(options.headers, undefined);
      assert.equal(options.redirect, "manual");
      return new Response(zip);
    }
    assert.equal(url.hostname, "api.github.com");
    assert.equal(options.headers.authorization, "Bearer fixture-token");
    if (url.pathname.endsWith("/actions/artifacts")) {
      return Response.json({ artifacts: [
        meta,
        { ...meta, id: 11, workflow_run: { ...meta.workflow_run, head_branch: "other" } },
        { ...meta, id: 12, expired: true },
      ] });
    }
    if (url.pathname.endsWith("/actions/runs/101")) {
      return Response.json({ ...workflow, path: ".github/workflows/videy-collector.yml" });
    }
    if (url.pathname.endsWith("/actions/runs/100")) return Response.json(workflow);
    if (url.pathname.endsWith("/actions/artifacts/10/zip")) {
      return new Response(null, { status: 302, headers: { location: signedUrl } });
    }
    throw new Error("Unexpected request");
  }
  const artifacts = await recentCloneArtifacts("fixture-token", fakeFetch);
  assert.deepEqual(artifacts, [{ id: 10, runId: 100 }]);
  assert.deepEqual(await readCloneArtifact(artifacts[0], "fixture-token", fakeFetch), [item]);
  const before = requested.length;
  assert.equal(await readCloneArtifact({ id: 10, runId: 101 }, "fixture-token", fakeFetch), null);
  assert.equal(requested.length, before + 1);
});

test("Clone Link persists the full queue and moves processed sources to history without duplicate transfers", async (t) => {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@/lib/catalog/local-cache") {
        return nextResolve("data:text/javascript,export const loadItemsWithRaw = async () => ({raw:[{id:'dd-FixtureCatalog'}]})", context);
      }
      if (specifier.startsWith("@/lib/")) {
        const path = specifier.slice(2);
        return nextResolve(new URL("../src/" + (path.endsWith(".js") ? path : path + ".ts"), import.meta.url).href, context);
      }
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { addCloneCandidates, cloneDb, dismissCloneCandidates, importedCloneArtifacts, listCloneCandidates, listCloneHistory, markSeen } =
    await import("../src/lib/clone-link-store.ts");
  const { runCloneLinks } = await import("../src/lib/clone-link-run.ts");
  const sqlite = new DatabaseSync(":memory:");
  const binding = {
    prepare(sql) {
      const bound = (args) => ({
        run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
        all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      });
      return { ...bound([]), bind: (...args) => bound(args) };
    },
    batch: async (statements) => Promise.all(statements.map((statement) => statement.run())),
  };
  globalThis.ANALYTICS_DB = binding;
  t.after(() => {
    delete globalThis.ANALYTICS_DB;
    sqlite.close();
  });
  const db = await cloneDb();
  const items = [
    ...Array.from({ length: 53 }, (_, i) => `https://playmogo.com/e/Fixture${i}`),
    "https://vidara.to/e/Fixture1",
    "https://byse.sx/e/Fixture1",
  ].map((url) => normalizeCloneCandidate({
    url, sourceUrl: "https://bsky.app/profile/example.test/post/one", title: "Klip contoh",
  }));
  await markSeen(db, items[0].key, "vd-existing", "cloned");
  sqlite.exec("create table clone_findings_imports (artifact_id integer primary key, imported_at integer not null)");
  sqlite.prepare("insert into clone_findings_imports values (1, 0)").run();
  const old = items[1];
  sqlite.prepare("insert into clone_candidates (src, url, title, source_url, added_at) values (?, ?, ?, ?, 0)")
    .run(old.key, old.url, old.title, old.sourceUrl);

  assert.equal(await addCloneCandidates(db, items, 1), 53);
  assert.equal(await addCloneCandidates(db, items, 1), 0);
  assert.equal(await addCloneCandidates(db, items, 2), 0);
  assert.deepEqual(await importedCloneArtifacts(db, [1, 2, 3]), new Set([1, 2]));
  const waiting = await listCloneCandidates(db);
  assert.equal(waiting.length, 50);
  assert.deepEqual(new Set(waiting.slice(0, 3).map((item) => item.key.split(":")[0])), new Set(["dood", "vidara", "byse"]));
  assert.ok(!waiting.some((item) => item.key === items[0].key));
  await dismissCloneCandidates(db, [waiting[0].key]);
  await markSeen(db, waiting[1].key, "vd-cloned", "cloned");
  assert.equal(await addCloneCandidates(db, items, 3), 0);
  const remaining = await listCloneCandidates(db);
  assert.equal(remaining.length, 50);
  assert.ok(!remaining.some((item) => [waiting[0].key, waiting[1].key].includes(item.key)));

  const priorKey = process.env.DOOD_API_KEY;
  process.env.DOOD_API_KEY = "fixture";
  t.after(() => {
    if (priorKey === undefined) delete process.env.DOOD_API_KEY;
    else process.env.DOOD_API_KEY = priorKey;
  });
  const transfers = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const request = new URL(input);
    assert.equal(request.hostname, "doodapi.com");
    const code = request.searchParams.get("file_code");
    if (request.pathname === "/api/file/info") {
      return Response.json({ result: [{ file_code: code, title: "Contoh video" }] });
    }
    assert.equal(request.pathname, "/api/file/clone");
    transfers.push(code);
    if (code === "FixtureRejected") return Response.json({ status: 404, msg: "File not found" });
    if (code === "FixtureUncertain") throw new Error("Connection closed");
    return Response.json({ status: 200, result: { filecode: "FixtureCopied" } });
  });
  const imported = ["FixtureRace", "FixtureCatalog", "FixtureRejected", "FixtureUncertain"].map((code) => {
    return normalizeCloneCandidate({
      url: "https://playmogo.com/e/" + code,
      sourceUrl: "https://bsky.app/profile/example.test/post/two",
      title: "Contoh",
    });
  });
  await addCloneCandidates(db, imported, 4);
  const upload = async () => "Katalog diperbarui.";
  const race = await Promise.all([
    runCloneLinks(imported[0].url + "\nhttps://dood.to/e/FixtureRace", upload),
    runCloneLinks(imported[0].url, upload),
  ]);
  assert.deepEqual(race.flatMap((result) => result.rows.map((row) => row.status)).sort(), ["berhasil", "dilewati", "dilewati"]);
  const settled = await runCloneLinks(imported.slice(1).map((item) => item.url).join("\n"), upload);
  assert.deepEqual(settled.rows.map((row) => row.status), ["dilewati", "gagal", "diproses"]);
  const retried = await runCloneLinks(imported.map((item) => item.url).join("\n"), upload);
  assert.deepEqual(retried.rows.map((row) => row.status), ["dilewati", "dilewati", "gagal", "dilewati"]);
  assert.deepEqual(transfers.sort(), ["FixtureRace", "FixtureRejected", "FixtureRejected", "FixtureUncertain"]);
  const history = new Map((await listCloneHistory(db)).map((item) => [item.key, item]));
  assert.equal(history.get(imported[0].key)?.status, "cloned");
  assert.equal(history.get(imported[0].key)?.id, "dd-FixtureCopied");
  assert.equal(history.get(imported[0].key)?.url, imported[0].url);
  assert.equal(history.get(imported[1].key)?.status, "catalog");
  assert.equal(history.has(imported[2].key), false);
  assert.equal(history.get(imported[3].key)?.status, "processing");
  await dismissCloneCandidates(db, remaining.map((item) => item.key));
  const stillWaiting = await listCloneCandidates(db);
  assert.ok(stillWaiting.some((item) => item.key === imported[2].key));
  assert.ok(!stillWaiting.some((item) => history.has(item.key)));
});
