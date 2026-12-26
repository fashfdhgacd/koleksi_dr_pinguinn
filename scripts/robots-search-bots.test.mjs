import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("robots.txt allows major search crawlers and lists the sitemap", () => {
  const robots = readFileSync(new URL("../public/robots.txt", import.meta.url), "utf8");
  for (const agent of [
    "Googlebot",
    "Bingbot",
    "Slurp",
    "DuckDuckBot",
    "Yandex",
    "Bravebot",
    "Applebot",
    "MojeekBot",
    "SeznamBot",
    "Yeti",
  ]) {
    assert.match(robots, new RegExp(`^User-agent: ${agent}$`, "m"), `missing ${agent}`);
  }
  assert.match(robots, /^Sitemap: https:\/\/koleksidrpinguin\.com\/sitemap\.xml$/m);
  // Training-only Apple crawler stays blocked in the Cloudflare-managed block, not this file.
  assert.doesNotMatch(robots, /^User-agent: Applebot-Extended$/m);
  // Yandex rejects utm_* wildcards; list the tracking params explicitly.
  const yandex = robots.split(/\n(?=User-agent:)/).find((b) => b.startsWith("User-agent: Yandex"));
  assert.ok(yandex);
  assert.match(yandex, /^Clean-param: utm_source&utm_medium&utm_campaign&utm_term&utm_content&periode&sort&q$/m);
  // Exactly one catch-all group: Yandex errors on a second User-agent: *.
  // Rules must follow a User-agent line (RFC 9309 ABNF and Yandex).
  const firstDirective = robots.split(/\n/).find((l) => l && !l.startsWith("#"));
  assert.equal(firstDirective, "User-agent: *");
  const starBlocks = [...robots.matchAll(/^User-agent: \*$/gm)];
  assert.equal(starBlocks.length, 1, "source robots.txt must have exactly one User-agent: * group");
  const star = robots.split(/\n(?=User-agent:)/).find((b) => b.startsWith("User-agent: *\n"));
  assert.ok(star);
  for (const line of ["Allow: /api/og", "Allow: /og.jpg", "Allow: /brand-poster.jpg", "Allow: /", "Disallow: /api/", "Disallow: /pemilik"]) {
    assert.match(star, new RegExp(`^${line.replace(/[.*+/]/g, "\\$&")}$`, "m"), `missing ${line} in * group`);
  }
  for (const agent of ["Googlebot", "Bingbot"]) {
    const block = robots.split(/\n(?=User-agent:)/).find((b) => b.startsWith(`User-agent: ${agent}\n`));
    assert.ok(block, `missing ${agent} group`);
    assert.match(block, /^Allow: \/api\/og$/m);
    assert.match(block, /^Allow: \/$/m);
    assert.match(block, /^Disallow: \/api\/$/m);
    assert.match(block, /^Disallow: \/pemilik$/m);
  }
});
