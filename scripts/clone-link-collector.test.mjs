import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { collectCloneLinks } from "./clone-link-collector.mjs";
import { CLONE_COLLECTOR_AUDIENCE, normalizeCloneCandidate } from "../src/lib/bot/clone-link.ts";
import { isCloneCollectorRequest } from "../src/lib/clone-collector-auth.ts";

test("collects allowlisted video hosts from public posts and dedupes mirrors", async () => {
  const { items, sources } = await collectCloneLinks(async (input, options) => {
    const url = new URL(input);
    assert.equal(options.headers.authorization, undefined);
    if (url.href === "https://t.me/s/onvidey") {
      return new Response(`<div class="tgme_widget_message_wrap" data-post="onvidey/34">
        <time datetime="2026-12-12T00:30:00Z"></time>
        <div class="tgme_widget_message_text">Video pendek<br>
          <a href="https://doodstream.com/d/Fixture123">Video</a>
          <a href="https://vidara.to/v/FixtureVid1?ref=tracking">Video</a>
          <a href="https://videy.co/v/?id=Fixture01">Video</a>
        </div></div>
        <div class="tgme_widget_message_wrap" data-post="onvidey/35">
          <div class="tgme_widget_message_text">Ｓｉｓｗｉ ＳＭＡ https://vidara.to/e/Blocked123</div>
        </div>`);
    }
    if (url.hostname === "t.me") return new Response(null, { status: 403 });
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
  assert.equal(items[2].sourceUrl, "https://t.me/onvidey/34");
  assert.ok(sources.some(({ error }) => error === "HTTP 403"));
});

test("only candidates with an HTTPS source and supported clone host enter the queue", () => {
  const base = { url: "https://dood.to/e/Fixture123", sourceUrl: "https://t.me/test/1", title: "Contoh video" };
  assert.equal(normalizeCloneCandidate(base)?.key, "dood:fixture123");
  for (const change of [
    { url: "https://example.test/e/Fixture123" },
    { url: "https://lplaygo.com/e/Fixture123" },
    { url: "https://user:pass@dood.to/e/Fixture123" },
    { sourceUrl: "javascript:alert(1)" },
    { title: "Hidden cam" },
  ]) assert.equal(normalizeCloneCandidate({ ...base, ...change }), null);
});

test("only the signed collector identity on main can enqueue links", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const identity = {
    repository_id: "1370567285",
    workflow_ref: "fashfdhgacd/koleksi_dr_pinguinn/.github/workflows/clone-link-collector.yml@refs/heads/main",
    ref: "refs/heads/main",
    event_name: "schedule",
  };
  async function authorized(overrides = {}) {
    const token = await new SignJWT({ ...identity, ...overrides })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer("https://token.actions.githubusercontent.com")
      .setAudience(overrides.aud || CLONE_COLLECTOR_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(overrides.exp || "5m")
      .sign(privateKey);
    return isCloneCollectorRequest(new Request("https://example.test", {
      headers: { authorization: `Bearer ${token}` },
    }), async () => publicKey);
  }
  assert.equal(await authorized(), true);
  assert.equal(await authorized({ event_name: "workflow_dispatch" }), true);
  for (const claim of [
    { repository_id: "1" },
    { ref: "refs/heads/other" },
    { workflow_ref: identity.workflow_ref.replace("clone-link-collector", "other") },
    { event_name: "pull_request" },
    { aud: "unrelated-service" },
    { exp: 1 },
  ]) assert.equal(await authorized(claim), false);
  assert.equal(await isCloneCollectorRequest(new Request("https://example.test")), false);
});

test("D1 review queue skips seen links, caps new inserts, and remembers dismissals", async (t) => {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith("@/lib/")) {
        return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
      }
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { addCloneCandidates, cloneDb, dismissCloneCandidates, listCloneCandidates, markSeen } =
    await import("../src/lib/clone-link-store.ts");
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
  const items = Array.from({ length: 53 }, (_, i) => normalizeCloneCandidate({
    url: `https://vidara.to/e/Fixture${i}`,
    sourceUrl: "https://t.me/test/2",
    title: "Klip contoh",
  }));
  await markSeen(db, items[0].key, "vd-existing", "cloned");
  assert.equal(await addCloneCandidates(db, items), 50);
  assert.equal(await addCloneCandidates(db, items), 2);
  const waiting = await listCloneCandidates(db);
  assert.equal(waiting.length, 50);
  assert.ok(!waiting.some((item) => item.key === items[0].key));
  await dismissCloneCandidates(db, [waiting[0].key]);
  await markSeen(db, waiting[1].key, "vd-cloned", "cloned");
  assert.equal(await addCloneCandidates(db, items), 0);
  const remaining = await listCloneCandidates(db);
  assert.equal(remaining.length, 50);
  assert.ok(!remaining.some((item) => [waiting[0].key, waiting[1].key].includes(item.key)));
});
