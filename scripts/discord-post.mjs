#!/usr/bin/env node
/**
 * Manual runner for the Discord poster (the automatic run is the Cloudflare Worker hourly cron,
 * scripts/lib/discord-post-lib.mjs). Uses the same code with an in-memory KV, so it never changes
 * the Worker dedup state.
 *
 *   node scripts/discord-post.mjs --dry-run   show what the next cron run would post (no webhook needed)
 *
 * Env: DISCORD_WEBHOOK_URL (never printed).
 */
import { runDiscordPost } from "./lib/discord-post-lib.mjs";

const dryRun = process.argv.includes("--dry-run");
if (!dryRun) {
  console.error("Only --dry-run is supported here; live posting is done by the Worker cron (KV state).");
  process.exit(2);
}
const store = new Map();
const env = {
  DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL || "",
  ANALYTICS_KV: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
};
const status = await runDiscordPost(env, { dryRun: true });
console.log(JSON.stringify(status, null, 2));
