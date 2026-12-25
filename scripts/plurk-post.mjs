#!/usr/bin/env node
/**
 * Manual runner for the Plurk poster (the automatic run is the Cloudflare Worker hourly cron,
 * scripts/lib/plurk-post-lib.mjs). Uses the same code with an in-memory KV, so it never changes
 * the Worker dedup state.
 *
 *   node scripts/plurk-post.mjs --dry-run   show the plurk text format for the newest feed videos
 *
 * Env: PLURK_* secrets (never printed).
 */
import { runPlurkPost, buildParams, parseRssItems, isPostable, FEED_URL } from "./lib/plurk-post-lib.mjs";

if (!process.argv.includes("--dry-run")) {
  console.error("Only --dry-run is supported here; live posting is done by the Worker cron (KV state).");
  process.exit(2);
}
const store = new Map();
const env = { ANALYTICS_KV: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) } };
const status = await runPlurkPost(env, { dryRun: true });
const xml = await (await fetch(FEED_URL)).text();
status.sample = parseRssItems(xml).filter(isPostable).slice(0, 3).map((it) => buildParams(it));
console.log(JSON.stringify(status, null, 2));
