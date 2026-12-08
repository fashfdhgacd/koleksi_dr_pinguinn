import assert from "node:assert/strict";
import { test } from "node:test";
import {
  WYNQ_LINK_PATH,
  WYNQ_POP_HTML,
  WYNQ_POP_PATH,
  WYNQ_POP_PLACEMENT,
  safeAdUrl,
  wynqLinkResponse,
  wynqPopPageResponse,
} from "./wynq-pop-page.js";

test("paths are first-party and neutral, and match card-popunder WYNQ_PATH", async () => {
  for (const p of [WYNQ_POP_PATH, WYNQ_LINK_PATH]) {
    assert.ok(p.startsWith("/static/"), p);
    assert.ok(!/wynq|rapidfire|rodexchange|\bads?\b|ad[-_./]/i.test(p), p);
  }
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../components/card-popunder.ts", import.meta.url), "utf8");
  assert.ok(src.includes(`WYNQ_PATH = "${WYNQ_POP_PATH}"`));
});

test("the hand-off page only asks for the pop placement and loads no vendor script or listeners", () => {
  assert.equal(WYNQ_POP_PLACEMENT, "0SBV6AS5BEK3V");
  assert.ok(WYNQ_POP_HTML.includes(`pid=${WYNQ_POP_PLACEMENT}`));
  assert.ok(!/<script[^>]+src=/i.test(WYNQ_POP_HTML), "no external script tag");
  assert.ok(!/rapidfire|antiAdBlock|addEventListener|onclick|0SBV6AS5BEK3X|0SBV7RF557074|0SBV80XGCJ8C1/.test(WYNQ_POP_HTML));
  assert.ok(WYNQ_POP_HTML.includes("location.replace"));
  const res = wynqPopPageResponse();
  assert.equal(res.status, 200);
  assert.match(res.headers.get("x-robots-tag") || "", /noindex/);
});

test("safeAdUrl keeps http(s) only", () => {
  assert.equal(safeAdUrl("https://x.example/a?b=1"), "https://x.example/a?b=1");
  assert.equal(safeAdUrl("javascript:alert(1)"), "");
  assert.equal(safeAdUrl(""), "");
  assert.equal(safeAdUrl(null), "");
});

test("link endpoint forwards UA/IP, returns url+impUrl, and {} on failure", async () => {
  /** @type {any} */
  let seen = {};
  const req = new Request("https://koleksidrpinguin.com/static/lk7.json?cbWidth=390", {
    headers: { "user-agent": "UA-test", "cf-connecting-ip": "1.2.3.4", cookie: "secret=1" },
  });
  const ok = await wynqLinkResponse(req, {
    fetchImpl: async (u, init) => {
      seen = { u, init };
      return new Response(JSON.stringify({ url: "https://shop.example/x", impUrl: "https://imp.example/i" }), { status: 200 });
    },
  });
  assert.deepEqual(await ok.json(), { url: "https://shop.example/x", impUrl: "https://imp.example/i" });
  assert.match(seen.u, /su\.php\?pid=0SBV6AS5BEK3V&cbiframe=0&cbWidth=390$/);
  assert.equal(seen.init.headers["user-agent"], "UA-test");
  assert.equal(seen.init.headers["x-forwarded-for"], "1.2.3.4");
  assert.equal(seen.init.headers.cookie, undefined, "visitor cookies are never forwarded");
  assert.equal(ok.headers.get("cache-control"), "private, no-store");
  const bad = await wynqLinkResponse(req, { fetchImpl: async () => new Response(JSON.stringify({ url: "javascript:x" }), { status: 200 }) });
  assert.deepEqual(await bad.json(), {});
  const down = await wynqLinkResponse(req, { fetchImpl: async () => { throw new Error("down"); } });
  assert.deepEqual(await down.json(), {});
});
